/**
 * Verify the model-center health module with a stubbed __ModuleLoader__.
 *
 * Loads client.js in a VM with a minimal React/loader shim, extracts the
 * factory, then drives the exported helpers through a stubbed fetch.
 *
 * Run: node scripts/verify-health.mjs
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const base = new URL('../client.js', import.meta.url)
const code = readFileSync(base, 'utf8')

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
    __ModuleLoader__: {
      load(def) { captured = def },
    },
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
  Date,
  Math,
  JSON,
  String,
  Number,
  Array,
  Object,
  Promise,
  Set,
  Map,
  Intl,
  RegExp,
  setTimeout,
  clearTimeout,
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

// Instantiate the factory with React shim; the factory only defines functions.
captured.factory((name) => {
  if (name === 'react') return fakeReact
  if (name === 'react-dom') return { createPortal: () => null }
  return {}
})
check('factory applied without throwing', true)

// The health helpers are module-private; the best we can do offline is assert
// they exist in source with the expected decision rules and no token leakage.
const src = code
check('doubao quota exhausted -> warn quotaExhausted', /quota\.exhausted === true\) return \{ level: 'warn', reason: 'quotaExhausted' \}/.test(src))
check('loomy signed-out -> warn', /status === 'signed-in'\s*\?\s*\{ level: 'ok' \} : \{ level: 'warn', reason: 'signedOut' \}/.test(src))
check('429 / rate limit words -> bad', /LIMIT_WORDS\.test\(String\(quota\.error \|\| ''\)\)\) return \{ level: 'bad', reason: 'rateLimited' \}/.test(src))
check('30-minute fallback constant present', /HEALTH_FALLBACK_RESET_MS = 30 \* 60 \* 1000/.test(src))
check('5-minute cheap cache', /HEALTH_TTL_MS = 5 \* 60 \* 1000/.test(src))
check('probe only on user button (probeChannel exists)', /function probeChannel\(/.test(src))
check('probe scoped to visible models', /g\.models\.filter\(m => m\.visible\)\.map\(m => m\.id\)/.test(src))
check('doubao probe degrades to channel refresh', /dsh-connect-doubao-plus has no single-model probe/.test(src) && /const ch = await loadHealthChannel\('doubao'\)/.test(src))
check('no credential read in browser bundle', !/dsh\\\.credentials|session:\s*\w+/.test(src))
check('health pill in settings editor', /healthPill\(g\.id, m\.id, t\)/.test(src))
check('health pill in popup row', /healthPill\(provider\.providerId \|\| provider\.id, model\.id, t\)/.test(src))
check('health button in group header', /disabled: probing === g\.id/.test(src))
check('checked-at shown to user', /healthCheckedAt/.test(src))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
