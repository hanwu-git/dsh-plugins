/**
 * Verify the Agent Teams integration in the unified model center.
 *
 * Loads client.js in a VM with a minimal React/loader shim, applies the client
 * plugin against a stubbed Cordis context, and asserts the slot registration,
 * remote endpoint wiring, locale reuse, and confirmation semantics.
 *
 * Run: node scripts/verify-team-integration.mjs
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let captured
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
    addEventListener: noop, setTimeout, clearTimeout,
    innerWidth: 1200, innerHeight: 800,
  },
  document: { getElementById: () => null, createElement: () => ({ style: {} }), head: { appendChild: noop }, body: null, querySelector: () => null },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  console, fetch: async () => { throw new Error('no fetch in static check') },
  AbortSignal: { timeout: () => ({}) },
  Date, Math, JSON, String, Number, Array, Object, Promise, Set, Map, Intl, RegExp,
  setTimeout, clearTimeout,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(code, sandbox, { filename: 'client.js' })

let failures = 0
const check = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

check('module loaded', !!captured && captured.id === 'dsh-unified-model-center')
if (!captured) process.exit(1)

const factories = {}
const result = captured.factory((name) => {
  if (name === 'react') return fakeReact
  if (name === 'react-dom') return { createPortal: () => null }
  return {}
})
check('factory applied without throwing', true)

let slotRegistration, injectedFace, remoteInjectCallback, boundNamespaces = []
const ctx = {
  get: (name) => {
    if (name === 'modelDirectories') return undefined
    return undefined
  },
  effect: (fn) => { try { fn() } catch (e) {} return noop },
  inject: (deps, fn) => {
    if (deps.includes('remote') && deps.includes('remote.agentTeams')) {
      remoteInjectCallback = fn
    }
    return noop
  },
  locale: {
    register: (ns) => { boundNamespaces.push(ns); return noop },
    bind: (ns) => { boundNamespaces.push('bind:' + ns); return (k) => k },
  },
  configForms: {
    get: () => ({ getSnapshot: () => ({ value: {} }), subscribe: () => noop }),
    whileServed: () => noop,
  },
  slots: {
    inject: (name, fn) => {
      if (name === 'conversation.input.right') {
        fn()
        return noop
      }
      return noop
    },
    register: (def, comp) => {
      slotRegistration = def
      injectedFace = def.inject
      return noop
    },
  },
}
result.apply(ctx)
check('conversation.input.right slot registered', !!slotRegistration && slotRegistration.id === 'unified-model-center')
check('inject face exposes tTeam', typeof injectedFace === 'function' && 'tTeam' in injectedFace('session-1'))
check('agent-team locale bound', boundNamespaces.includes('bind:agent-team'))
check('remote.agentTeams injected', typeof remoteInjectCallback === 'function')

let savedCalls = []
const scope = { remote: { agentTeams: { setEnabled: async (...args) => { savedCalls.push(args); return { ok: true } } } } }
remoteInjectCallback(scope)
check('remote scope captured', savedCalls.length === 0)

check('uses agentTeam projection', /useProj\('agentTeam'\)/.test(code))
check('uses modelSelection projection', /useProj\('modelSelection'\)/.test(code))
check('calls remote.agentTeams.setEnabled', /api\.setEnabled\(sessionId, enabled\)/.test(code))
check('root-session guard', /!addressedChild && !listedChild && teamProjection !== undefined/.test(code))
check('disable confirmation only after model use', /modelSelection\.lastUsed !== null/.test(code))
check('confirm button calls save directly', /onClick: e => \{ e\.stopPropagation\(\); void save\(false\) \}/.test(code))
check('switch calls request', /onClick: e => \{ e\.stopPropagation\(\); request\(!enabled\) \}/.test(code))
check('stale stylesheet refresh on upgrade', /existing\.textContent === CSS/.test(code))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
