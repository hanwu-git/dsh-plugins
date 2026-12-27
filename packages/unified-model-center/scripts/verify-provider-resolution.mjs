/**
 * Regression test for provider-scoped model resolution.
 *
 * Reproduces the "pick a model under Trae, land on Loomy" bug: several
 * connectors advertise the same model id (`deepseek-v4.1-flash-1214`,
 * `qwen3.8-flash`, `glm-5.3-flash`), and UMC's HTTP catalogs can be ahead of
 * the Host's `ctx.llm` catalog. Resolution must never fall back to a foreign
 * provider group.
 *
 * Run: node scripts/verify-provider-resolution.mjs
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
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}
const tab = id => helpers.PROVIDERS.find(p => p.id === id)
const model = (id, effort) => ({ id, name: id, ...(effort ? { reasoning: { defaultEffort: effort } } : {}) })
const group = (id, ids) => ({ id, name: id, models: ids.map(x => typeof x === 'string' ? model(x) : x) })

check('factory + test hook loaded', !!helpers && helpers.PROVIDERS.length >= 9)

const loomy = group('loomy', ['deepseek-v4.1-flash-1214', 'qwen3.8-flash', 'GLM-5.3-Flash'])
const trae = group('trae', ['deepseek-v4.1-flash-1214', 'qwen3.8-flash', model('glm-5.3-flash', 'xhigh')])
const workbuddy = group('workbuddy', ['glm-5.3-flash', 'deepseek-v4.1-flash'])
const groups = [loomy, trae, workbuddy]

// 1. Exact provider wins even when another group has the same id earlier in order.
const r1 = helpers.resolveSelection(groups, tab('trae'), model('deepseek-v4.1-flash-1214'))
check('Trae colliding id resolves to Trae, not Loomy', r1 && r1.selection.provider === 'trae' && r1.selection.model === 'deepseek-v4.1-flash-1214', JSON.stringify(r1))
check('default reasoning effort preserved', r1 && helpers.resolveSelection(groups, tab('trae'), model('glm-5.3-flash')).selection.reasoningEffort === 'xhigh')

// 2. Trae tab + model absent from Host's Trae group but present in Loomy -> NO hijack.
const staleTrae = group('trae', ['deepseek-v4.1-flash', 'glm-5.3-flash'])
const r2 = helpers.resolveSelection([loomy, staleTrae], tab('trae'), model('deepseek-v4.1-flash-1214'))
check('stale Trae catalog never falls back to Loomy', r2 === null, JSON.stringify(r2))

// 3. Trae group missing (catalog failure) -> NO hijack.
const r3 = helpers.resolveSelection([loomy, workbuddy], tab('trae'), model('deepseek-v4.1-flash-1214'))
check('missing Trae group never falls back to Loomy', r3 === null, JSON.stringify(r3))

// 4. WorkBuddy single tab covers both CN and global region variants.
const wbGlobal = group('workbuddy-global', ['hy4.1-flash'])
const r4 = helpers.resolveSelection([wbGlobal], tab('workbuddy'), model('hy4.1-flash'))
check('WorkBuddy tab accepts workbuddy-global', r4 && r4.selection.provider === 'workbuddy-global')

// 5. Region-split tabs must not match each other.
const qoderCn = group('qoder', ['gfmodel'])
const qoderGlobal = group('qoder-global', ['gfmodel'])
check('Qoder CN tab does not match qoder-global', !helpers.matchesProvider(tab('qoder'), 'qoder-global'))
check('Qoder Global tab does not match qoder', !helpers.matchesProvider(tab('qoderGlobal'), 'qoder'))
check('Trae CN tab does not match trae-global', !helpers.matchesProvider(tab('trae'), 'trae-global'))
check('Tabbit CN tab maps to tabbit-cn', helpers.matchesProvider(tab('tabbitCn'), 'tabbit-cn') && !helpers.matchesProvider(tab('tabbitCn'), 'tabbit-global'))
check('Tabbit Global tab maps to tabbit-global', helpers.matchesProvider(tab('tabbitGlobal'), 'tabbit-global'))
check('WorkBuddy tab matches both region variants', helpers.matchesProvider(tab('workbuddy'), 'workbuddy') && helpers.matchesProvider(tab('workbuddy'), 'workbuddy-global'))
check('Loomy tab does not match loomy-anything', !helpers.matchesProvider(tab('loomy'), 'loomy-global'))

// 6. Source-level guard: no global model-id fallback loop remains in doPick.
const doPick = code.slice(code.indexOf('const doPick = useCallback'), code.indexOf('const isCurrent ='))
check('doPick has no cross-provider fallback loop', !/for \(const g of groups\)/.test(doPick) && /resolveSelection\(state\.groups/.test(doPick))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
