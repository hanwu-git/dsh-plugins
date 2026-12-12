// Route-level regression test for /verify-new/updatable and /verify-new/update.
//
// The update button must not be a lie: `updateBundle` only replaces a
// third-party profile dependency installed from a registry under its own name
// or from a Git commit pinned to a full SHA. A `link:` plugin (which is how
// every local plugin here is installed) cannot be updated, so the routes must
// refuse it up front with a readable reason instead of failing halfway.
const fs = require('node:fs')
const vm = require('node:vm')
const { readFile } = require('node:fs/promises')

const SRC = 'D:\\obj\\dsh-mod-sel\\packages\\verify-new\\index.js'

let code = fs.readFileSync(SRC, 'utf8')
code = code.replace(/import z from '@deepseek-ai\/schemastery'/, 'const z = new Proxy({}, { get: () => (...a) => z })')
code = code.replace(/import \{ readFile, writeFile, mkdir \} from 'node:fs\/promises'/, 'const writeFile = () => Promise.reject(new Error("no fs")); const mkdir = () => Promise.reject(new Error("no fs"))')
code = code.replace(/import \{ readFileSync \} from 'node:fs'/, 'const readFileSync = () => { throw new Error("no fs") }')
code = code.replace(/import \{ join, dirname, resolve, sep \} from 'node:path'/, 'const join = (...a) => a.join("/"); const dirname = (p) => p.replace(/[\\/][^\\/]+$/, ""); const resolve = (...a) => a.join("/"); const sep = "/"')
code = code.replace(/import \{ spawn \} from 'node:child_process'/, 'const spawn = () => { throw new Error("no spawn in test") }')
code = code.replace(/import \{ createHash \} from 'node:crypto'/, 'const createHash = () => ({ update: () => ({ digest: () => "hash" }) })')
code = code.replace(/import \{ fileURLToPath \} from 'node:url'/, 'const fileURLToPath = (u) => u')
code = code.replace(/export const /g, 'const ')
code = code.replace(/export function /g, 'function ')
code = code.replace(/fileURLToPath\(import\.meta\.url\)/g, '"D:\\\\x"')

const sandbox = { console, setTimeout, clearTimeout, Date, Math, JSON, Map, Set, Object, Array, String, Number, RegExp, Buffer, process, AbortController, fetch: () => Promise.reject(new Error('no network in test')), readFile }
vm.createContext(sandbox)
vm.runInContext(code, sandbox)

let pass = 0, fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' :: ' + detail : '')) }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
}

const BUNDLES = [
  // registry-installed third-party plugin: updatable
  { name: 'dsh-better-sidebar', installed: true, availability: 'profile', official: false, version: '0.32.1', source: 'dsh-better-sidebar@0.32.1', update: 'registry', rows: [] },
  // git-installed plugin pinned to a commit: updatable
  { name: 'dsh-connect-tabbit', installed: true, availability: 'profile', official: false, version: '0.4.11', source: 'github:maoyaoweii/dsh-connect-tabbit#abc123', update: 'git', rows: [] },
  // local link plugin: NOT updatable
  { name: 'dsh-loomy-connect', installed: true, availability: 'profile', official: false, version: '0.5.1', source: 'link:D:/obj/dsh-mod-sel/packages/loomy-connect', rows: [] },
  // official bundle: NOT updatable
  { name: '@deepseek-ai/dsh-base', installed: true, availability: 'profile', official: true, version: '0.2.2-rc.5', source: '@deepseek-ai/dsh-base@0.2.2-rc.5', rows: [] },
  // carries plugin management: NOT updatable
  { name: '@local/plugin-market', installed: true, availability: 'profile', official: false, version: '1.0.0', source: '@local/plugin-market@1.0.0', readOnlyReason: 'management-required', rows: [] },
]

function makeCtx(manager) {
  const routes = new Map()
  const ctx = {
    webServer: { register(desc) { routes.set(desc.path, desc.handler); return () => routes.delete(desc.path) } },
    connection: { requestRejection: () => undefined },
    effect(fn) { fn() },
    get(name) { return name === 'pluginManager' ? manager : undefined },
    llm: { listProviders: () => [], listModels: async () => [], stream: () => { throw new Error('unused') } },
  }
  return { ctx, routes }
}

function makeReqRes(body) {
  const chunks = []
  const res = {
    statusCode: 200, headers: {},
    writeHead(c, hh) { this.statusCode = c; Object.assign(this.headers, hh || {}) },
    setHeader(k, v) { this.headers[k] = v },
    end(t) { if (t) chunks.push(t) },
    body() { return chunks.length ? JSON.parse(chunks.join('')) : null },
  }
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  const req = { method: 'POST', headers: { 'content-type': 'application/json' }, async *[Symbol.asyncIterator]() { yield payload } }
  return { req, res }
}

function makeManager(overrides = {}) {
  const calls = []
  return {
    calls,
    async listBundles() { return BUNDLES },
    async updateBundle(name, version) {
      calls.push({ name, version })
      return { from: '0.32.1', to: version, step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: name } }
    },
    ...overrides,
  }
}

;(async () => {
  // ---- updatable: classify every installation kind ----
  {
    const manager = makeManager()
    const { ctx, routes } = makeCtx(manager)
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const handler = routes.get('/verify-new/updatable')
    check('updatable route registered', typeof handler === 'function')
    const { req, res } = makeReqRes({ names: BUNDLES.map(b => b.name) })
    await handler(req, res)
    const body = res.body()
    check('updatable available', body.available === true)
    check('registry plugin updatable', body.plugins['dsh-better-sidebar'].ok === true && body.plugins['dsh-better-sidebar'].kind === 'registry')
    check('git plugin updatable', body.plugins['dsh-connect-tabbit'].ok === true && body.plugins['dsh-connect-tabbit'].kind === 'git')
    check('link plugin refused', body.plugins['dsh-loomy-connect'].ok === false && body.plugins['dsh-loomy-connect'].code === 'local-link', JSON.stringify(body.plugins['dsh-loomy-connect']))
    check('official refused', body.plugins['@deepseek-ai/dsh-base'].ok === false && body.plugins['@deepseek-ai/dsh-base'].code === 'official')
    check('management plugin refused', body.plugins['@local/plugin-market'].ok === false && body.plugins['@local/plugin-market'].code === 'read-only')
    check('refusals carry a Chinese reason', /本地|官方|管理/.test(body.plugins['dsh-loomy-connect'].reason + body.plugins['@deepseek-ai/dsh-base'].reason + body.plugins['@local/plugin-market'].reason))
    check('unknown plugin refused', (await (async () => {
      const r2 = makeReqRes({ names: ['nope'] })
      await handler(r2.req, r2.res)
      const b2 = r2.res.body()
      return b2.plugins.nope.ok === false && b2.plugins.nope.code === 'unknown-plugin'
    })()))
  }

  // ---- no plugin manager: panel must degrade, not crash ----
  {
    const { ctx, routes } = makeCtx(null)
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const r = makeReqRes({ names: ['dsh-better-sidebar'] })
    await routes.get('/verify-new/updatable')(r.req, r.res)
    const b = r.res.body()
    check('no manager -> available:false', b.available === false && b.reason === 'no-plugin-manager', JSON.stringify(b))
    const r2 = makeReqRes({ name: 'dsh-better-sidebar', version: '0.33.0' })
    await routes.get('/verify-new/update')(r2.req, r2.res)
    check('no manager -> 502 on update', r2.res.statusCode === 502 && r2.res.body().code === 'no-plugin-manager')
  }

  // ---- update: happy path reaches updateBundle ----
  {
    const manager = makeManager()
    const { ctx, routes } = makeCtx(manager)
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const r = makeReqRes({ name: 'dsh-better-sidebar', version: '0.33.0' })
    await routes.get('/verify-new/update')(r.req, r.res)
    const b = r.res.body()
    check('update 200', r.res.statusCode === 200, 'status=' + r.res.statusCode)
    check('updateBundle called with exact target', manager.calls.length === 1 && manager.calls[0].name === 'dsh-better-sidebar' && manager.calls[0].version === '0.33.0', JSON.stringify(manager.calls))
    check('update reports ok', b.ok === true)
  }

  // ---- update: a link plugin is refused before anything is touched ----
  {
    const manager = makeManager()
    const { ctx, routes } = makeCtx(manager)
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const r = makeReqRes({ name: 'dsh-loomy-connect', version: '0.6.0' })
    await routes.get('/verify-new/update')(r.req, r.res)
    const b = r.res.body()
    check('link update refused 409', r.res.statusCode === 409, 'status=' + r.res.statusCode)
    check('link refusal names the reason', b.code === 'local-link' && /link/.test(b.message), JSON.stringify(b))
    check('updateBundle NOT called for link', manager.calls.length === 0)
  }

  // ---- update: missing fields are rejected ----
  {
    const manager = makeManager()
    const { ctx, routes } = makeCtx(manager)
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const r = makeReqRes({ name: 'dsh-better-sidebar' })
    await routes.get('/verify-new/update')(r.req, r.res)
    check('missing version -> 400', r.res.statusCode === 400 && manager.calls.length === 0)
  }

  // ---- update: a thrown updateBundle surfaces its message ----
  {
    const manager = makeManager({ async updateBundle() { throw new Error('pnpm 超时') } })
    const { ctx, routes } = makeCtx(manager)
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const r = makeReqRes({ name: 'dsh-better-sidebar', version: '0.33.0' })
    await routes.get('/verify-new/update')(r.req, r.res)
    const b = r.res.body()
    check('thrown error -> 502 with message', r.res.statusCode === 502 && b.message === 'pnpm 超时', JSON.stringify(b))
  }

  console.log(`\n==== update routes: ${pass} passed, ${fail} failed ====`)
  process.exit(fail > 0 ? 1 : 0)
})().catch(e => { console.error('THREW:', e); process.exit(2) })
