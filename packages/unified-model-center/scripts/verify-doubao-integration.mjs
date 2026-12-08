/**
 * Verify the umc client doubao-work integration by extracting the pure helpers
 * from client.js source and driving them with stubs.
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

// ---- 1. extract and eval the doubao parse arrow (pure, no closure refs) ----
const parseMatch = src.match(/id: 'doubao'[\s\S]*?parse: j => (\(j\.models[\s\S]*?\}\)),\n      \},\n    \]/)
check('doubao parse extracted', !!parseMatch)
if (parseMatch) {
  const parse = (0, eval)(`(j => ${parseMatch[1]})`)
  const state = {
    models: [
      { id: '5', name: '豆包 2.1 Pro', modelItemKey: '5', enabled: true, contextWindow: 256000, images: false, reasoningLevels: [{ id: 'low' }, { id: 'high' }], badge: null },
      { id: '3', name: '订阅模型', modelItemKey: '3', enabled: true, contextWindow: 128000, images: false, reasoningLevels: [], badge: 'x', subscriptionRequired: true },
      { id: 'image-gen', name: '豆包 生图（Seedream）', modelItemKey: 'carrier', enabled: true, contextWindow: 32000, images: false, reasoningLevels: [] },
      { id: 'off-model', name: '已关闭', modelItemKey: 'off', enabled: false, contextWindow: 8000, images: false, reasoningLevels: [] },
    ],
  }
  const models = parse(state)
  check('parse keeps enabled only', models.length === 3, String(models.length))
  const pro = models[0]
  check('parse maps ctx/effort/key', pro.ctx === 256000 && pro.effort.length === 2 && pro.modelItemKey === '5')
  check('parse rate starts null', pro.rate === null && pro.promo === false)
  check('parse badge 订阅专享 for subscription models', models[1].badge === '订阅专享')
}

// ---- 2. extract and eval applyDoubaoRate with a stubbed rates store ----
const rateFnMatch = src.match(/function applyDoubaoRate\(model\) \{[\s\S]*?\n    \}/)
check('applyDoubaoRate extracted', !!rateFnMatch)
if (rateFnMatch) {
  const make = (map) => (0, eval)(`(function(){ const doubaoRates = { map: new Map(${JSON.stringify(map)}) }; return ${rateFnMatch[0]}; })()`)
  const withMap = make([['5', { text: '0.65x', kind: 'ratio' }], ['9', { text: '小额免费', kind: 'promo' }]])
  const joined = withMap({ id: '5', modelItemKey: '5', rate: null, promo: false })
  check('rate joined by modelItemKey', joined.rate === '0.65x' && joined.promo === false)
  const promo = withMap({ id: 'auto', modelItemKey: '9', rate: null, promo: false })
  check('promo flag from kind', promo.rate === '小额免费' && promo.promo === true)
  const miss = withMap({ id: 'img', modelItemKey: 'carrier', rate: null, promo: false })
  check('missing key leaves row unchanged', miss.rate === null && miss.promo === false)
  const noKey = make([])({ id: 'x', modelItemKey: '', rate: null, promo: false })
  check('empty key safe', noKey.rate === null)
}

// ---- 3. wiring checks (source presence) ----
check('loadOne merges rates for doubao only', /p\.id === 'doubao' \? models\.map\(applyDoubaoRate\) : models/.test(src))
check('fetchAll preheats rates', /void ensureDoubaoRates\(false\)/.test(src))
check('provider points at dock /state', /path: '\/plugins\/dsh-doubao-dock\/state'/.test(src))
check('old doubao endpoint gone', !src.includes('/plugins/dsh-connect-doubao'))
check('label is 豆包工作', src.includes("id: 'doubao', label: '豆包工作'"))

// ---- 4. health channel uses dock health verdicts ----
check('health reads dock /state', /jsonGet\('\/plugins\/dsh-doubao-dock\/state'\)/.test(src))
check('rate_limited maps to bad', /hState === 'rate_limited'\) return \{ level: 'bad', reason: 'rateLimited' \}/.test(src))
check('credentials/network/error map to warn', /hState === 'credentials' \|\| hState === 'network' \|\| hState === 'error'/.test(src))
check('empty models map to signedOut warn', /level: 'warn', reason: 'signedOut' \}\n          \}\n          return \{ level: 'ok' \}/.test(src))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
