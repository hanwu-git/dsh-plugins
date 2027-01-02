/**
 * Verify that the model center only lists models the Host's model directory
 * actually registers (i.e. models a channel can really route), and that the
 * "常用 · 按使用频率" block is derived from those filtered models only.
 *
 * Run: node scripts/verify-supported-models.mjs
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let captured
let helpers
const noop = () => {}
const fakeReact = {
  createElement: (...a) => ({ a }),
  useState: (v) => [v, noop],
  useEffect: noop,
  useLayoutEffect: noop,
  useRef: (v) => ({ current: v }),
  useSyncExternalStore: (sub, get) => get(),
  useCallback: (f) => f,
  Fragment: 'Fragment',
}
const sandbox = {
  window: {
    __ModuleLoader__: { load(def) { captured = def } },
    __UMC_TEST_HOOK__: (h) => { helpers = h },
    addEventListener: noop,
    setTimeout,
    clearTimeout,
    innerWidth: 1200,
    innerHeight: 800,
  },
  document: { getElementById: () => null, createElement: () => ({ style: {} }), head: { appendChild: noop }, body: null, querySelector: () => null },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  console,
  fetch: async () => { throw new Error('no fetch in static check') },
  AbortSignal: { timeout: () => ({}) },
  Date, Math, JSON, String, Number, Array, Object, Promise, Set, Map, Intl, RegExp,
  setTimeout, clearTimeout,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(code, sandbox, { filename: 'client.js' })
captured.factory((name) => {
  if (name === 'react') return fakeReact
  if (name === 'react-dom') return { createPortal: () => null }
  return {}
})

let failures = 0
const check = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

check('test hook exposes filterRegisteredModels + topFrequent',
  !!helpers && typeof helpers.filterRegisteredModels === 'function' && typeof helpers.topFrequent === 'function')
if (!helpers) process.exit(1)

const idsOf = p => p.models.map(m => m.id).join(',')

// ---- 1. connectors whose HTTP catalog is ahead of ctx.llm registration ----
const providers = [
  { id: 'tabbitCn', providerIds: ['tabbit-cn'], models: [
    { id: 'glm-5-3-flash' }, { id: 'qwen4-max' }, { id: 'kimi-k3.2-flash' }, { id: 'deepseek-v4-1-flash-1214' }, { id: 'glm-5-4' },
  ] },
  { id: 'workbuddy', providerIds: ['workbuddy', 'workbuddy-global'], models: [
    { id: 'hy4flash-free' }, { id: 'deepseek-v4.1-flash' }, { id: 'hy4.1-flash' }, { id: 'glm-5.3-flash' },
  ] },
  { id: 'loomy', providerIds: ['loomy'], models: [{ id: 'GLM-5.3-Flash' }, { id: 'iflytek-spark-loomy-2' }] },
  { id: 'longcat', providerIds: ['longcat'], models: [{ id: 'LongCat-2.5' }, { id: 'LongCat-2.6-Flash-Preview' }] },
  { id: 'doubao', providerIds: ['doubao'], models: [{ id: '3' }, { id: '5' }, { id: 'person-qwen3-8-flash' }] },
  { id: 'tabbitGlobal', providerIds: ['tabbit-global'], models: [{ id: 'some-model' }] },
]
const groups = [
  { id: 'tabbit-cn', models: [{ id: 'glm-5-3-flash' }, { id: 'deepseek-v4-1-flash-1214' }, { id: 'glm-5-4' }] },
  { id: 'workbuddy', models: [{ id: 'hy4flash-free' }, { id: 'deepseek-v4.1-flash' }] },
  { id: 'workbuddy-global', models: [{ id: 'hy4.1-flash' }] },
  { id: 'loomy', models: [{ id: 'GLM-5.3-Flash' }] },
  { id: 'longcat', models: [{ id: 'LongCat-2.5' }] },
  { id: 'doubao', models: [{ id: '3' }, { id: '5' }] },
]
const out = helpers.filterRegisteredModels(providers, groups)
const byId = id => out.find(p => p.id === id)
check('Tabbit: unenabled Qwen4-Max / Kimi-K3.2-Flash / GLM-5.3? kept only when registered',
  idsOf(byId('tabbitCn')) === 'glm-5-3-flash,deepseek-v4-1-flash-1214,glm-5-4', idsOf(byId('tabbitCn')))
check('WorkBuddy unions workbuddy + workbuddy-global groups',
  idsOf(byId('workbuddy')) === 'hy4flash-free,deepseek-v4.1-flash,hy4.1-flash', idsOf(byId('workbuddy')))
check('Loomy drops models missing from its registered group', idsOf(byId('loomy')) === 'GLM-5.3-Flash', idsOf(byId('loomy')))
check('LongCat drops unregistered preview model', idsOf(byId('longcat')) === 'LongCat-2.5', idsOf(byId('longcat')))
check('Doubao drops models not registered with ctx.llm', idsOf(byId('doubao')) === '3,5', idsOf(byId('doubao')))
check('Provider absent from the Host directory shows no models', byId('tabbitGlobal').models.length === 0)
check('Original provider objects are not mutated', providers[0].models.length === 5)

// empty / missing catalog snapshot = "not loaded yet" → passthrough
check('null groups → unfiltered passthrough', helpers.filterRegisteredModels(providers, null) === providers)
check('empty groups → unfiltered passthrough', helpers.filterRegisteredModels(providers, []) === providers)
check('groups with providers but no models still filters to empty', helpers.filterRegisteredModels(providers, [{ id: 'tabbit-cn', models: [] }]).find(p => p.id === 'tabbitCn').models.length === 0)

// ---- 2. 常用 block is restricted to the filtered provider.models ----
const freqMap = { a: 1, b: 5, c: 3, d: 99, e: 100 }
const freqOf = (pid, id) => freqMap[id] || 0
const provider = { id: 'p', models: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }] }
const top = helpers.topFrequent(provider, freqOf, 3)
check('topFrequent sorts by count desc and takes 3', top.map(([m]) => m.id).join(',') === 'd,b,c', top.map(([m, f]) => `${m.id}:${f}`).join(','))
check('topFrequent ignores frequency keys not in provider.models', !top.some(([m]) => m.id === 'e'))
const filteredProvider = { id: 'p', models: [{ id: 'a' }, { id: 'c' }] } // d, b unsupported now
const top2 = helpers.topFrequent(filteredProvider, freqOf, 3)
check('topFrequent over filtered models drops stale favorites', top2.map(([m]) => m.id).join(',') === 'c,a', top2.map(([m]) => m.id).join(','))
check('topFrequent respects custom limit', helpers.topFrequent(provider, freqOf, 2).length === 2)
check('topFrequent tolerates empty models', helpers.topFrequent({ id: 'x', models: [] }, freqOf).length === 0)
check('topFrequent skips zero counts', helpers.topFrequent({ id: 'x', models: [{ id: 'z' }] }, freqOf).length === 0)

// ---- 3. component wiring ----
check('popup intersects prefs-filtered providers with Host groups',
  /const visibleProviders = filterRegisteredModels\(applyPrefs\(store\.providers, prefs\), hostGroups\)/.test(code))
check('directory effect records Host groups', /setHostGroups\(st\.groups\)/.test(code))
check('directory effect loads the Host catalog', /dir\.load\(\)\)\.then\(sync\)/.test(code))
check('refresh asks the Host catalog to re-read', /modelDirectories\.refreshCatalog\(\)/.test(code))
check('常用 uses topFrequent (no inline favorite loop)', /const favs = topFrequent\(activeProvider, getFreq, 3\)/.test(code) && !/for \(const m of activeProvider\.models\)/.test(code))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
