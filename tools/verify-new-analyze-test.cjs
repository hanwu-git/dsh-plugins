// Route-level regression test for /verify-new/analyze.
//
// It drives the REAL handler from packages/verify-new/index.js with a fake
// Host context whose `ctx.llm.stream()` yields the documented StreamChunk
// union (`text-delta` carries `.text`). Before the fix the handler read
// `.delta`, so every analysis produced "undefinedundefined…"; it also passed
// `systemPrompt` (a field GenerateOptions does not have) and listened for a
// non-existent `error` chunk type.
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

const sandbox = {
  console, setTimeout, clearTimeout, Date, Math, JSON, Map, Set, Object, Array,
  String, Number, RegExp, Buffer, process, AbortController,
  fetch: () => Promise.reject(new Error('no network in test')),
  readFile,
}
vm.createContext(sandbox)
vm.runInContext(code, sandbox)

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' :: ' + detail : '')) }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
}

/** Build a fake Host ctx that captures registered routes. */
function makeCtx(streamFactory) {
  const routes = new Map()
  const ctx = {
    webServer: {
      register(desc) { routes.set(desc.path, desc.handler); return () => routes.delete(desc.path) },
    },
    connection: { requestRejection: () => undefined },
    effect(fn) { fn() },
    get() { return undefined },
    llm: {
      listProviders: () => [],
      listModels: async () => [],
      stream: streamFactory,
    },
  }
  return { ctx, routes }
}

/** Fake ServerResponse that resolves to the parsed JSON body. */
function makeReqRes(body) {
  const chunks = []
  const res = {
    statusCode: 200,
    headers: {},
    writeHead(code, headers) { this.statusCode = code; Object.assign(this.headers, headers || {}) },
    setHeader(k, v) { this.headers[k] = v },
    end(text) { if (text) chunks.push(text) },
    body() { return chunks.length ? JSON.parse(chunks.join('')) : null },
  }
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() { yield payload },
  }
  return { req, res }
}

const PLUGIN = {
  name: 'dsh-better-sidebar',
  description: 'Better Sidebar for DSH',
  current: '0.32.1',
  latest: '0.33.0',
  changelog: '## 0.33.0\n- 新增文件树折叠',
  modified: { modified: true, note: '本机文件与官方版本不一致' },
}
const ROUTE = { provider: 'trae', model: 'deepseek-v4.1-flash' }
const GOOD_JSON = JSON.stringify({
  feature: '侧边栏文件树',
  verdict: '可选升级',
  changelogSummary: '新增文件树折叠',
  reasons: ['补丁级改动'],
  risks: ['升级后需重新应用本地补丁'],
  summary: '可以升，但先备份本地改动',
})

;(async () => {
  // ---- case 1: documented chunk shape (text-delta carries .text) ----
  {
    const seen = []
    const { ctx, routes } = makeCtx(function stream(options) {
      seen.push(options)
      return (async function* () {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: GOOD_JSON.slice(0, 20) }
        yield { type: 'text-delta', index: 0, text: GOOD_JSON.slice(20) }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: GOOD_JSON } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const handler = routes.get('/verify-new/analyze')
    check('analyze route registered', typeof handler === 'function')
    const { req, res } = makeReqRes({ route: ROUTE, plugin: PLUGIN })
    await handler(req, res)
    const body = res.body()
    check('HTTP 200', res.statusCode === 200, 'status=' + res.statusCode)
    check('parsed JSON returned', body && body.parsed !== null, JSON.stringify(body && body.parsed))
    check('no undefined dump', !JSON.stringify(body).includes('undefinedundefined'), '')
    check('verdict preserved', body && body.parsed && body.parsed.verdict === '可选升级')
    check('feature is Chinese text', body && body.parsed && body.parsed.feature === '侧边栏文件树')
    // system prompt must ride the documented `system` field
    const opts = seen[0] || {}
    check('system prompt sent via `system`', typeof opts.system === 'string' && opts.system.includes('JSON'), '')
    check('no bogus systemPrompt field', !('systemPrompt' in opts), '')
    check('provider/model forwarded', opts.provider === ROUTE.provider && opts.model === ROUTE.model)
    check('abort signal forwarded', opts.signal instanceof AbortSignal)
  }

  // ---- case 2: fenced JSON with prose around it ----
  {
    const { ctx, routes } = makeCtx(function stream() {
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: '好的，分析如下：\n```json\n' + GOOD_JSON + '\n```\n以上。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const { req, res } = makeReqRes({ route: ROUTE, plugin: PLUGIN })
    await routes.get('/verify-new/analyze')(req, res)
    const body = res.body()
    check('fenced JSON parsed', body && body.parsed && body.parsed.summary === '可以升，但先备份本地改动')
  }

  // ---- case 3: terminal error finish surfaces a real message ----
  {
    const { ctx, routes } = makeCtx(function stream() {
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: '部分输出' }
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: '上游限流' } } }
      })()
    })
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const { req, res } = makeReqRes({ route: ROUTE, plugin: PLUGIN })
    await routes.get('/verify-new/analyze')(req, res)
    const body = res.body()
    check('error finish -> 502', res.statusCode === 502, 'status=' + res.statusCode)
    check('error message surfaced', body && body.message === '上游限流', JSON.stringify(body))
  }

  // ---- case 4: empty text is a failure, not a silent "no JSON" ----
  {
    const { ctx, routes } = makeCtx(function stream() {
      return (async function* () {
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const { req, res } = makeReqRes({ route: ROUTE, plugin: PLUGIN })
    await routes.get('/verify-new/analyze')(req, res)
    const body = res.body()
    check('empty text -> empty-result', res.statusCode === 502 && body && body.code === 'empty-result', JSON.stringify(body))
  }

  // ---- case 5: stream that never finishes ----
  {
    const { ctx, routes } = makeCtx(function stream() {
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: '半截' }
      })()
    })
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const { req, res } = makeReqRes({ route: ROUTE, plugin: PLUGIN })
    await routes.get('/verify-new/analyze')(req, res)
    const body = res.body()
    check('unfinished stream -> 502', res.statusCode === 502 && /finish/.test(body && body.message), JSON.stringify(body))
  }

  // ---- case 6: max-tokens truncation is reported as such ----
  {
    const { ctx, routes } = makeCtx(function stream() {
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: '{"feature":"x"' }
        yield { type: 'finish', reason: { kind: 'max-tokens' } }
      })()
    })
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const { req, res } = makeReqRes({ route: ROUTE, plugin: PLUGIN })
    await routes.get('/verify-new/analyze')(req, res)
    const body = res.body()
    check('max-tokens reported', res.statusCode === 502 && /maxTokens/.test(body && body.message), JSON.stringify(body))
  }

  // ---- case 7: model drift is normalized, never leaked raw ----
  {
    const drift = JSON.stringify({
      feature: '  侧边栏  ',
      verdict: '值得升级',
      changelogSummary: '新增折叠',
      reasons: '单条理由（不是数组）',
      risks: [1, '  真正的风险  ', ''],
      summary: ' 一句话 ',
      extra: 'ignored',
    })
    const { ctx, routes } = makeCtx(function stream() {
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: drift }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })
    sandbox.apply(ctx, { reportsDir: 'D:\\x', cacheTtlMin: 0, requestDelayMs: 0, analyzeTimeoutMs: 5000 })
    const { req, res } = makeReqRes({ route: ROUTE, plugin: PLUGIN })
    await routes.get('/verify-new/analyze')(req, res)
    const p = res.body().parsed
    check('verdict outside the 3 labels -> undefined (rule engine wins)', p.verdict === undefined, String(p.verdict))
    check('feature trimmed', p.feature === '侧边栏', JSON.stringify(p.feature))
    check('string reasons -> array', JSON.stringify(p.reasons) === '["单条理由（不是数组）"]', JSON.stringify(p.reasons))
    check('non-string risks dropped and trimmed', JSON.stringify(p.risks) === '["真正的风险"]', JSON.stringify(p.risks))
    check('summary trimmed', p.summary === '一句话', JSON.stringify(p.summary))
    check('unknown keys dropped', !('extra' in p), JSON.stringify(Object.keys(p)))
  }

  console.log(`\n==== analyze route: ${pass} passed, ${fail} failed ====`)
  process.exit(fail > 0 ? 1 : 0)
})().catch(e => { console.error('THREW:', e); process.exit(2) })
