/**
 * Verify the umc client doubao-work integration with dsh-connect-doubao-plus:
 * pure parser / rate / health helpers extracted from client.js source, driven
 * with stubs shaped like the plus plugin's actual routes.
 *
 * Run: node scripts/verify-doubao-integration.mjs
 */
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let failures = 0
const check = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

// ---- 1. extract and eval the doubao-plus catalog parser (pure) ----
const parseMatch = src.match(/const parseDoubaoPlusModels = ([\s\S]*?)\n    const PROVIDERS = \[/)
check('doubao-plus parser extracted', !!parseMatch)
if (parseMatch) {
  const parse = (0, eval)(`(function(){ const DOUBAO_CONTEXT_WINDOW = 256000; return ${parseMatch[1]}; })()`)
  const catalog = {
    ok: true,
    models: [
      {
        id: '3', name: '豆包 2.1 Turbo', badge: '专家',
        rate: { text: '0.80x', kind: 'ratio' },
        reasoningLevels: [{ id: 'low' }, { id: 'mid' }, { id: 'high' }],
      },
      {
        id: 'seed-lite-7b', name: '豆包 2.1 Lite', badge: '工作任务',
        rate: { text: '限时优惠 0.01x', kind: 'promo' },
        reasoningLevels: [{ id: 'low' }, { id: 'mid' }, { id: 'high' }],
      },
      { id: 'image-gen', name: '豆包 生图（Seedream 5.5）', badge: null, rate: null, reasoningLevels: [] },
      { id: 'off-model', name: '未勾选模型', badge: null, rate: null, reasoningLevels: [] },
    ],
  }

  const all = parse(catalog, null)
  check('no enabledModelIds → every catalog row kept', all.length === 4, String(all.length))

  const enabled = new Set(['3', 'seed-lite-7b', 'image-gen'])
  const models = parse(catalog, enabled)
  check('enabledModelIds filters the catalog', models.length === 3 && !models.some(m => m.id === 'off-model'), String(models.length))
  const turbo = models[0]
  check('maps id / name / modelItemKey', turbo.id === '3' && turbo.name === '豆包 2.1 Turbo' && turbo.modelItemKey === '3')
  check('maps catalog rate as ratio', turbo.rate === '0.80x' && turbo.rateSource === 'catalog' && turbo.promo === false)
  check('maps reasoning level ids', Array.isArray(turbo.effort) && turbo.effort.join(',') === 'low,mid,high')
  check('maps badge and context window', turbo.badge === '专家' && turbo.ctx === 256000)
  check('promo flag from rate kind', models[1].rate === '限时优惠 0.01x' && models[1].promo === true)
  const img = models[2]
  check('image-gen marked as image model only', img.image === true && img.ctx === 256000 && img.effort === null && img.rate === null && img.rateSource === null)
  check('empty enabled set keeps nothing', parse(catalog, new Set()).length === 0)
}

// ---- 2. extract and eval applyDoubaoRate with a stubbed rates store ----
const rateFnMatch = src.match(/function applyDoubaoRate\(model\) \{[\s\S]*?\n    \}/)
check('applyDoubaoRate extracted', !!rateFnMatch)
if (rateFnMatch) {
  const make = (map) => (0, eval)(`(function(){ const doubaoRates = { map: new Map(${JSON.stringify(map)}) }; return ${rateFnMatch[0]}; })()`)
  const withMap = make([['5', { text: '0.65x', kind: 'ratio' }], ['9', { text: '小额免费', kind: 'promo' }]])
  const joined = withMap({ id: '5', modelItemKey: '5', rate: null, promo: false })
  check('rate joined by modelItemKey when catalog has none', joined.rate === '0.65x' && joined.rateSource === 'cache' && joined.promo === false)
  const promo = withMap({ id: 'auto', modelItemKey: '9', rate: null, promo: false })
  check('promo flag from kind', promo.rate === '小额免费' && promo.promo === true)
  const catalogRate = withMap({ id: '5', modelItemKey: '5', rate: '0.10x', rateSource: 'catalog', promo: false })
  check('catalog rate wins over the cache', catalogRate.rate === '0.10x' && catalogRate.rateSource === 'catalog')
  const miss = withMap({ id: 'img', modelItemKey: 'carrier', rate: null, promo: false })
  check('missing key leaves row unchanged', miss.rate === null && miss.promo === false)
  const noKey = make([])({ id: 'x', modelItemKey: '', rate: null, promo: false })
  check('empty key safe', noKey.rate === null)
}

// ---- 3. wiring: doubao channel targets dsh-connect-doubao-plus ----
check('plus base route declared', /const DOUBAO_PLUS = '\/plugins\/dsh-connect-doubao-plus'/.test(src))
check('catalog route derived from plus base', /const DOUBAO_CATALOG_PATH = DOUBAO_PLUS \+ '\/catalog'/.test(src))
check('save route derived from plus base', /const DOUBAO_SAVE_PATH = DOUBAO_PLUS \+ '\/__save'/.test(src))
check('auth + quota routes derived from plus base', /const DOUBAO_AUTH_PATH = DOUBAO_PLUS \+ '\/auth'/.test(src) && /const DOUBAO_QUOTA_PATH = DOUBAO_PLUS \+ '\/quota'/.test(src))
check('write header declared', /const DOUBAO_WRITE_HEADERS = \{ 'x-dsh-doubao-write': '1' \}/.test(src))
check('provider points at the plus catalog', /path: DOUBAO_CATALOG_PATH/.test(src))
check('refresh is a forced POST with the write header', /refreshPath: DOUBAO_CATALOG_PATH, refreshMethod: 'POST'/.test(src) && /refreshHeaders: DOUBAO_WRITE_HEADERS/.test(src))
check('provider uses the plus parser', /parse: parseDoubaoPlusModels/.test(src))
check('enabled ids come from /__save', /jsonGet\(DOUBAO_SAVE_PATH\)/.test(src) && /Array\.isArray\(ids\)\) enabledIds = new Set\(/.test(src))
check('sign-in verdict comes from /auth', /auth\.signedIn === false/.test(src))
check('label is 豆包工作', src.includes("id: 'doubao', label: '豆包工作'"))
check('old dock endpoint gone', !src.includes('dsh-doubao-dock'))
check('loadOne merges rates for doubao only', /isDoubao \? models\.map\(applyDoubaoRate\) : models/.test(src))
check('fetchAll preheats rates', /void ensureDoubaoRates\(false\)/.test(src))
check('catalog rate tooltip wired', /rateFromCatalog/.test(src))

// ---- 4. health channel uses plus auth/quota/catalog ----
const limitMatch = src.match(/const LIMIT_WORDS = (\/.*\/i)/)
const healthMatch = src.match(/function doubaoPlusHealth\(auth, quota, catalog\) \{[\s\S]*?\n    \}/)
check('doubaoPlusHealth extracted', !!limitMatch && !!healthMatch)
if (limitMatch && healthMatch) {
  const health = (0, eval)(`(function(){ const LIMIT_WORDS = ${limitMatch[1]}; return ${healthMatch[0]}; })()`)
  const okModels = { models: [{ id: '3' }] }
  check('signed-out auth → warn signedOut', health({ signedIn: false }, {}, okModels).reason === 'signedOut')
  const ex = health({ signedIn: true }, { exhausted: true }, okModels)
  check('exhausted quota → warn quotaExhausted', ex.level === 'warn' && ex.reason === 'quotaExhausted')
  const rl = health({ signedIn: true }, { ok: false, error: 'Doubao risk challenge (710022004)' }, okModels)
  check('risk-challenge quota error → bad rateLimited', rl.level === 'bad' && rl.reason === 'rateLimited')
  const good = health({ signedIn: true }, { ok: true, exhausted: false }, okModels)
  check('healthy session → ok', good.level === 'ok')
  const empty = health({ signedIn: true }, { ok: true }, { models: [] })
  check('empty catalog → warn signedOut', empty.level === 'warn' && empty.reason === 'signedOut')
}
check('health reads plus auth/quota/catalog', /jsonGet\(DOUBAO_AUTH_PATH\)/.test(src) && /jsonGet\(DOUBAO_QUOTA_PATH\)/.test(src) && /loadHealthChannel\('doubao'\)/.test(src) && /doubaoPlusHealth\(auth, quota, catalog\)/.test(src))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
