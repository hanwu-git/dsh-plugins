/**
 * Regression test for the dshModelCenter cross-plugin service.
 *
 * memory-nodes' compile-model picker consumes this service instead of
 * enumerating ctx.llm itself, so the dropdown must be exactly the model
 * center's selectable list:
 *   - connector catalogs (Loomy / WorkBuddy / Doubao / longcat static ...)
 *   - filtered by channel/model preferences (hidden / disabledProviders)
 *   - intersected with the host's registered model groups (modelDirectories)
 *   - resolved to the real host provider id (workbuddy vs workbuddy-global etc.)
 *
 * Run: node scripts/verify-model-center-service.mjs
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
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

function boot(storedPrefs) {
  let captured = null
  const prefsStore = {}
  if (storedPrefs !== undefined) prefsStore['umc:prefs:v1'] = JSON.stringify(storedPrefs)
  const sandbox = {
    window: {
      __ModuleLoader__: { load(def) { captured = def } },
      addEventListener: noop, setTimeout, clearTimeout, innerWidth: 1200, innerHeight: 800,
    },
    document: { getElementById: () => null, createElement: () => ({ style: {} }), head: { appendChild: noop }, body: null, querySelector: () => null },
    localStorage: { getItem: (k) => prefsStore[k] ?? null, setItem: (k, v) => { prefsStore[k] = v }, removeItem: (k) => { delete prefsStore[k] } },
    console: { log: noop, warn: noop, error: noop, info: noop },
    fetch: async (url) => {
      const models = (id, name) => ({ ok: true, status: 200, json: async () => ({ models: [{ id, name }] }) })
      if (url.includes('loomy-connect/status')) return models('loomy-a', 'Loomy A')
      if (url.includes('workbuddy/usage')) return { ok: true, status: 200, json: async () => ({ models: [{ id: 'wb-a', name: 'WB A', contextWindow: 1000 }] }) }
      if (url.includes('doubao-plus/catalog')) return { ok: true, status: 200, json: async () => ({ models: [{ id: 'db-a', name: 'Doubao A' }] }) }
      if (url.includes('doubao-plus/__save')) return { ok: true, status: 200, json: async () => ({ value: { enabledModelIds: ['db-a'] } }) }
      if (url.includes('doubao-plus/auth')) return { ok: true, status: 200, json: async () => ({ signedIn: true }) }
      return { ok: true, status: 200, json: async () => ({ models: [], ok: true, signedIn: true }) }
    },
    AbortSignal: { timeout: () => ({}) },
    Date, Math, JSON, String, Number, Array, Object, Promise, Set, Map, Intl, RegExp, setTimeout, clearTimeout,
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'client.js' })
  const mod = captured.factory((name) => name === 'react' ? fakeReact : name === 'react-dom' ? { createPortal: () => null } : {})
  const provided = {}
  const ctx = {
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    get: (n) => n === 'modelDirectories' ? ctx.modelDirectories : undefined,
    provide: (n, v) => { provided[n] = v; return () => {} },
    inject: noop,
    locale: { register: () => () => {}, bind: () => (k) => k },
    configForms: { get: () => ({ getSnapshot: () => ({ value: {} }), subscribe: () => () => {} }) },
    slots: { inject: noop, register: () => () => {} },
    modelDirectories: { readCatalog: async () => ({ value: { groups: [] } }), refreshCatalog: async () => {} },
  }
  mod.apply(ctx)
  return { sandbox, provided, ctx }
}

let failures = 0
const check = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}
const names = (r) => r.models.map(m => m.provider + '/' + m.model).sort()

const { sandbox, provided, ctx } = boot()
const center = provided.dshModelCenter || sandbox.window.__dshModelCenter
check('apply provides dshModelCenter via ctx.provide', provided.dshModelCenter === center && !!center)
check('window fallback mirrors the service', sandbox.window.__dshModelCenter === center)
check('service exposes listAvailable/refresh/subscribe',
  typeof center?.listAvailable === 'function' && typeof center?.refresh === 'function' && typeof center?.subscribe === 'function')

{
  const all = await center.listAvailable()
  check('connector catalogs become selectable rows',
    names(all).join(',') === ['doubao/db-a', 'longcat/LongCat-2.5', 'longcat/LongCat-2.6-Flash-Preview', 'loomy/loomy-a', 'workbuddy/wb-a'].sort().join(','), names(all).join(','))
  check('rows carry provider/model/label used by the picker',
    all.models.every(m => m.id === m.provider + '\u0001' + m.model && m.label.includes(' · ')), JSON.stringify(all.models[0]))
}

{
  // Host registered groups: only loomy-a and wb-a stay; static/unregistered rows drop.
  ctx.modelDirectories.readCatalog = async () => ({ value: { groups: [
    { id: 'loomy', name: 'Loomy', models: [{ id: 'loomy-a' }] },
    { id: 'workbuddy-global', name: 'WorkBuddy', models: [{ id: 'wb-a' }] },
  ] } })
  const filtered = await center.listAvailable()
  check('host groups restrict the list and resolve the real provider id',
    names(filtered).join(',') === 'loomy/loomy-a,workbuddy-global/wb-a', names(filtered).join(','))
}

{
  // A channel switched off in the model center never appears in the picker.
  const off = boot({ hidden: [], modelOrder: [], providerOrder: [], disabledProviders: ['workbuddy'] })
  const c2 = off.provided.dshModelCenter || off.sandbox.window.__dshModelCenter
  const list = await c2.listAvailable()
  check('disabledProviders excludes that channel', !names(list).some(n => n.startsWith('workbuddy/')), names(list).join(','))
}

{
  // Hidden single model is excluded too.
  const hidden = boot({ hidden: ['loomy::loomy-a'], modelOrder: [], providerOrder: [], disabledProviders: [] })
  const c3 = hidden.provided.dshModelCenter || hidden.sandbox.window.__dshModelCenter
  const list = await c3.listAvailable()
  check('hidden model key excluded', !names(list).includes('loomy/loomy-a'), names(list).join(','))
}

{
  // Source guard: memory-nodes picker reads from the model center service, not ctx.llm RPC.
  const mn = readFileSync(new URL('../../memory-nodes/client.js', import.meta.url), 'utf8')
  check('memory-nodes reads the model center service', /__dshModelCenter/.test(mn) && /dshModelCenter/.test(mn) && /listAvailable\(\)/.test(mn))
  check('memory-nodes no longer asks host to enumerate models', !/action: 'models'/.test(mn) && !/api\.models\(/.test(mn))
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
