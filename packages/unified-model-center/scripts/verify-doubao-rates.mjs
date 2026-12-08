/**
 * Verify the doubao-rates host module: the parser against synthetic items, and
 * against the real DoubaoWork Preferences file on this machine.
 *
 * Run: node scripts/verify-doubao-rates.mjs
 */
import vm from 'node:vm'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
// Strip ESM imports/exports so the module body can run in a plain context.
const body = src
  .replace(/^import[\s\S]*?from\s+'[^']+'\s*$/gm, '')
  .replace(/^export /gm, '')
const sandbox = {
  process,
  console,
  Date,
  JSON,
  Object,
  Array,
  Set,
  Map,
  Buffer,
  z: new Proxy({}, { get: () => () => new Proxy(() => {}, { get: () => () => new Proxy(() => {}, { get: () => () => {} }) }) }),
  require: (name) => {
    if (name === 'node:fs/promises') return { readFile: async () => { throw new Error('not needed') } }
    if (name === 'node:fs') return { readFileSync }
    if (name === 'node:path') return { join: (...a) => a.filter(Boolean).join('/') }
    throw new Error('unexpected require: ' + name)
  },
}
vm.createContext(sandbox)
// Trailing expression hands the module-private consts out of the VM.
const exported = vm.runInContext(body + '\n;[DOUBAO_RATES_SNAPSHOT, DOUBAO_RATES_SNAPSHOT_AS_OF]', sandbox, { filename: 'index.js' })

let failures = 0
const check = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

const parse = sandbox.parseDoubaoMenuItems

// 1. Synthetic parser behavior.
const items = [
  { model_item_key: '5', name: '豆包 2.1 Pro', tag_list: [{ text: '0.65x' }] },
  { model_item_key: '9', name: '自动', tag_list: [{ text: '小额免费' }] },
  { model_item_key: 'seed-lite-7b', name: '豆包 2.1 Lite', tag_list: [{ text: '限时优惠 0.01x' }] },
  { model_item_key: '5', name: '重复', tag_list: [{ text: '9.99x' }] },
  { model_item_key: 'no-tag', name: '无倍率', tag_list: [] },
  { model_item_key: 'bad key!', name: '坏键名', tag_list: [{ text: '1x' }] },
  { name: '缺键名', tag_list: [{ text: '1x' }] },
]
const parsed = parse(items)
check('keeps 3 valid entries', parsed.length === 3, JSON.stringify(parsed.length))
check('ratio kind for plain multiplier', parsed[0].kind === 'ratio' && parsed[0].text === '0.65x')
check('promo kind for campaign label', parsed[1].kind === 'promo' && parsed[1].text === '小额免费')
check('promo for prefix + multiplier', parsed[2].kind === 'promo' && parsed[2].text === '限时优惠 0.01x')
check('dedupes by key', !parsed.some(x => x.key === '5' && x.name === '重复'))
check('numeric key coerced to string', typeof parsed[0].key === 'string')

// 2. Real DoubaoWork Preferences on this machine.
let liveOk = false
let live = []
try {
  const file = `${process.env.LOCALAPPDATA}\\DoubaoWork\\User Data\\Default\\Preferences`
  const outer = JSON.parse(readFileSync(file, 'utf8'))
  const cache = JSON.parse(outer.saman.local_storage_for_web['frontend-request-cache'])
  for (const key of Object.keys(cache).filter(k => k.includes('BriefListRequestCache'))) {
    const entry = cache[key]
    const list = entry?.data?.modeSelectData?.menuConfV2?.model_list?.item_list
      ?? entry?.data?.modeSelectData?.menuConf?.item_list
    live = live.concat(parse(list))
  }
  liveOk = live.length > 0
} catch { liveOk = false }
check('real Preferences parses', liveOk, `${live.length} models`)
if (liveOk) {
  const kimi = live.find(x => x.key === 'person-kimi-k3-1-pro-261111')
  check('kimi k3.1 pro at 0.95x ratio', !!kimi && kimi.text === '0.95x' && kimi.kind === 'ratio', JSON.stringify(kimi))
  const lite = live.find(x => x.key === 'seed-lite-7b')
  check('lite promo 限时优惠 0.01x', !!lite && lite.text === '限时优惠 0.01x' && lite.kind === 'promo')
  check('at least 14 models', live.length >= 14, String(live.length))
}

// 3. Snapshot fallback exists and is labelled.
const snap = exported?.[0]
check('snapshot has 18 entries', Array.isArray(snap) && snap.length === 18, String(snap?.length))
check('snapshot asOf labelled', exported?.[1] === '2026-12-08')

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
