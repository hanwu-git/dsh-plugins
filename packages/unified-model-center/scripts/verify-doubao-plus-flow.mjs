/**
 * Verify the umc doubao channel against the route contracts of
 * dsh-connect-doubao-plus: /catalog (GET/POST), /__save, /auth, /quota.
 * Loads client.js in a VM with a stubbed fetch and drives the real loadOne().
 *
 * Run: node scripts/verify-doubao-plus-flow.mjs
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

const calls = []
let routes = {}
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
  fetch: async (url, opts = {}) => {
    calls.push({ url: String(url), opts })
    const path = String(url).split('?')[0]
    const handler = routes[path]
    if (!handler) return { ok: false, status: 404, json: async () => ({}) }
    const r = typeof handler === 'function' ? handler(opts) : handler
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.body }
  },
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

check('test hook exposes loadOne', !!helpers && typeof helpers.loadOne === 'function')
const doubao = helpers.PROVIDERS.find(p => p.id === 'doubao')
check('doubao tab keeps providerId doubao', !!doubao && doubao.providerId === 'doubao' && doubao.label === '豆包工作')

const levels = [{ id: 'low' }, { id: 'mid' }, { id: 'high' }]
const catalog = {
  ok: true,
  error: null,
  models: [
    { id: 'seed-lite-7b', name: '豆包 2.1 Lite', badge: '工作任务', rate: { text: '限时优惠 0.01x', kind: 'promo' }, reasoningLevels: levels },
    { id: '5', name: '豆包 2.1 Pro', badge: '工作任务', rate: { text: '0.65x', kind: 'ratio' }, reasoningLevels: levels },
    { id: '9', name: '自动', badge: '工作任务', rate: { text: '小额免费', kind: 'promo' }, reasoningLevels: levels },
    { id: 'person-deepseek-v4-1-flash-261017', name: 'DeepSeek V4.1 Flash', badge: '工作任务', rate: { text: '1214 更新 0.01x', kind: 'promo' }, reasoningLevels: levels },
    { id: '3', name: '豆包 2.1 Turbo', badge: '专家', rate: { text: '即将升级到工作模式', kind: 'promo' }, reasoningLevels: levels },
    { id: 'person-glm-5-3-flash-261111', name: 'GLM 5.3 Flash', badge: '工作任务', rate: { text: '0.08x', kind: 'ratio' }, reasoningLevels: levels },
    { id: '0', name: '豆包 快速', badge: null, rate: null, reasoningLevels: [] },
    { id: 'image-gen', name: '豆包 生图（Seedream 5.5）', badge: null, rate: null, reasoningLevels: [] },
    { id: 'person-qwen3-8-flash', name: 'Qwen 3.8 Flash', badge: '工作任务', rate: { text: '0.05x', kind: 'ratio' }, reasoningLevels: levels },
  ],
}
const enabled = ['3', 'seed-lite-7b', '5', 'person-deepseek-v4-1-flash-261017', 'person-glm-5-3-flash-261111', 'person-qwen3-8-flash']

const setRoutes = (overrides = {}) => {
  routes = {
    '/plugins/dsh-connect-doubao-plus/catalog': { body: catalog },
    '/plugins/dsh-connect-doubao-plus/__save': { body: { ok: true, value: { enabledModelIds: enabled } } },
    '/plugins/dsh-connect-doubao-plus/auth': { body: { ok: true, signedIn: true } },
    '/plugins/dsh-connect-doubao-plus/quota': { body: { ok: true, exhausted: false, error: null } },
    '/plugins/unified-model-center/doubao-rates': { body: { ok: true, source: 'live', rates: [{ key: '9', name: '自动', text: '小额免费', kind: 'promo' }] } },
    ...overrides,
  }
}

// ---- A. signed-in + enabledModelIds: only ticked ids, catalog metadata mapped ----
setRoutes()
calls.length = 0
await helpers.ensureDoubaoRates(false)
const a = await helpers.loadOne(doubao, false)
check('enabled list keeps 6 models in catalog order',
  a.models.length === 6 && a.models.map(m => m.id).join(',') === 'seed-lite-7b,5,person-deepseek-v4-1-flash-261017,3,person-glm-5-3-flash-261111,person-qwen3-8-flash',
  a.models.map(m => m.id).join(','))
check('signed in with no error', a.signedIn === true && a.error === null)
const lite = a.models.find(m => m.id === 'seed-lite-7b')
const qwen = a.models.find(m => m.id === 'person-qwen3-8-flash')
check('catalog rate / promo mapped', lite.rate === '限时优惠 0.01x' && lite.rateSource === 'catalog' && lite.promo === true)
check('ratio rate kept as ratio', qwen.rate === '0.05x' && qwen.promo === false)
check('effort levels + 256K ctx + badge mapped', lite.effort.join(',') === 'low,mid,high' && lite.ctx === 256000 && lite.badge === '工作任务')
const loadCalls = calls.map(c => (c.opts.method || 'GET') + ' ' + c.url)
check('initial load uses GET catalog + GET __save + GET auth',
  loadCalls.includes('GET /plugins/dsh-connect-doubao-plus/catalog')
  && loadCalls.includes('GET /plugins/dsh-connect-doubao-plus/__save')
  && loadCalls.includes('GET /plugins/dsh-connect-doubao-plus/auth')
  && !loadCalls.includes('POST /plugins/dsh-connect-doubao-plus/catalog'),
  loadCalls.join(' | '))

// ---- B. refresh (useRefresh=true) forces POST /catalog with the write header ----
calls.length = 0
const b = await helpers.loadOne(doubao, true)
const post = calls.find(c => c.url === '/plugins/dsh-connect-doubao-plus/catalog' && c.opts.method === 'POST')
check('refresh POSTs /catalog with x-dsh-doubao-write', !!post && post.opts.headers['x-dsh-doubao-write'] === '1', post ? JSON.stringify(post.opts.headers) : 'no POST')
check('refresh still returns the filtered list', b.models.length === 6)

// ---- C. no enabledModelIds stored: whole catalog served ----
setRoutes({ '/plugins/dsh-connect-doubao-plus/__save': { body: { ok: true, value: {} } } })
const c = await helpers.loadOne(doubao, false)
check('no stored enabledModelIds → all 9 catalog rows', c.models.length === 9, String(c.models.length))
const img = c.models.find(m => m.id === 'image-gen')
const fast = c.models.find(m => m.id === '0')
check('image-gen marked as image, 快速 has no effort', img.image === true && img.rate === null && fast.effort === null && fast.image === false)

// ---- D. explicit empty enabledModelIds: nothing registered ----
setRoutes({ '/plugins/dsh-connect-doubao-plus/__save': { body: { ok: true, value: { enabledModelIds: [] } } } })
const d = await helpers.loadOne(doubao, false)
check('empty enabledModelIds → no models (signed in)', d.models.length === 0 && d.signedIn === true)

// ---- E. signed out via /auth → treated as not signed in even if catalog answers ----
setRoutes({ '/plugins/dsh-connect-doubao-plus/auth': { body: { ok: true, signedIn: false } } })
const e = await helpers.loadOne(doubao, false)
check('signed out → no models + 未登录', e.models.length === 0 && e.signedIn === false && e.error === '未登录')

// ---- F. /auth unreachable → catalog still decides (no false sign-out) ----
setRoutes({ '/plugins/dsh-connect-doubao-plus/auth': { status: 404, body: {} } })
const f = await helpers.loadOne(doubao, false)
check('/auth failure falls back to catalog ok', f.models.length === 6 && f.signedIn === true)

// ---- G. catalog 404 → error surfaced, no throw ----
setRoutes({ '/plugins/dsh-connect-doubao-plus/catalog': { status: 404, body: {} } })
const g = await helpers.loadOne(doubao, false)
check('catalog 404 → signedIn false + HTTP 404 error', g.models.length === 0 && g.signedIn === false && /HTTP 404/.test(g.error || ''), String(g.error))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
