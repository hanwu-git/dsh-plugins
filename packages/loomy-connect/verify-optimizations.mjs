// Offline regression harness for dsh-loomy-connect 0.5.4 transport optimizations.
// Run with the workspace node (ESM, Node >= 22).
//
//   B1..B5  prepareLoomyBody normalization + default reasoning effort
//   A1      declared model compat (max_tokens, no store/stream_options)
//   S1      shim retries a 429 and rotates accounts before succeeding
//   S2      exhausted 429 is forwarded verbatim (not collapsed into 502)
//   S3      5xx is forwarded verbatim with its status
//   S4      mid-stream upstream error does NOT synthesize [DONE]
//   S5      gateway auth hardening (401 / 403)
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const plugin = await import(pathToFileURL(path.join(here, 'lib', 'index.js')).href)

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' :: ' + detail : '')) }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
}
function checkEqual(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), JSON.stringify(actual))
}

// ---------- B1..B5 request-body normalization ----------
const sample = {
  model: 'deepseek-v4.1-flash-1214',
  stream: true,
  max_completion_tokens: 400,
  store: false,
  stream_options: { include_usage: true },
  messages: [{ role: 'developer', content: 'be brief' }, { role: 'user', content: 'hi' }],
}
const normalized = JSON.parse(plugin.prepareLoomyBody(JSON.stringify(sample), { reasoningEffort: 'none' }))
checkEqual('B1 max_completion_tokens -> max_tokens', normalized.max_tokens, 400)
check('B1 old fields removed', normalized.max_completion_tokens === undefined && normalized.store === undefined && normalized.stream_options === undefined)
checkEqual('B3 default reasoning effort injected', [normalized.reasoning_effort, normalized.reasoningEffort], ['none', 'none'])
checkEqual('B5 developer -> system', normalized.messages[0].role, 'system')

const auto = JSON.parse(plugin.prepareLoomyBody(JSON.stringify(sample), { reasoningEffort: 'auto' }))
check('B3 auto leaves reasoning untouched', auto.reasoning_effort === undefined && auto.reasoningEffort === undefined)

const explicit = JSON.parse(plugin.prepareLoomyBody(JSON.stringify({ ...sample, reasoning_effort: 'low' }), { reasoningEffort: 'none' }))
checkEqual('B4 explicit effort wins over default', [explicit.reasoning_effort, explicit.reasoningEffort], ['low', 'low'])

const keepMax = JSON.parse(plugin.prepareLoomyBody(JSON.stringify({ ...sample, max_tokens: 128 }), { reasoningEffort: 'low' }))
checkEqual('B2 explicit max_tokens preserved', keepMax.max_tokens, 128)

// ---------- A1 declared compat ----------
const CATALOG_ROWS = [{ id: 'm1', name: 'M1', contextWindow: 1000, maxTokens: 100, supportsImages: false, reasoning: true }]
const fakeCatalog = { current: () => CATALOG_ROWS.map(r => ({ ...r })) }
const fakeShim = { baseUrl: () => 'http://127.0.0.1:1', token: () => 'stub-token', close: async () => {} }
const fakeCtx = { get: () => undefined }
const adapterHandle = plugin.createLoomyAdapter(fakeCatalog, fakeShim, fakeCtx, {})
const native = adapterHandle.adapter.current().models.getModel('loomy', 'm1')
checkEqual('A1 compat maxTokensField', native.compat?.maxTokensField, 'max_tokens')
check('A1 compat disables store/stream_options/developer', native.compat?.supportsStore === false
  && native.compat?.supportsUsageInStreaming === false && native.compat?.supportsDeveloperRole === false)

// ---------- S1..S5 shim transport ----------
const realFetch = globalThis.fetch
const calls = []
let handler = () => new Response('{}', { status: 200 })
globalThis.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input.url
  if (url.startsWith('https://loomyad.xunfei.cn/')) {
    calls.push({ url, init })
    return handler(url, init)
  }
  return realFetch(input, init)
}

const shim = plugin.createLoomyShim({
  catalog: fakeCatalog,
  credential: async () => ({ session: 'sess-primary', userId: '111' }),
  credentials: async () => [
    { session: 'sess-primary', userId: '111' },
    { session: 'sess-backup', userId: '222' },
  ],
  reasoningEffort: () => 'none',
})
await shim.ready
const base = shim.baseUrl()
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${shim.token()}` }
const chatBody = JSON.stringify({ model: 'm1', stream: true, max_completion_tokens: 200, messages: [{ role: 'user', content: 'hi' }] })
async function chat(extraHeaders = {}, body = chatBody) {
  return realFetch(`${base}/v1/chat/completions`, {
    method: 'POST', headers: { ...auth, ...extraHeaders }, body,
  })
}

const busy = () => new Response(JSON.stringify({ error: { message: '模型服务当前繁忙，请稍候', type: 'rate_limit_error', code: 429 } }), {
  status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '2' },
})
const okSse = () => new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n', {
  status: 200, headers: { 'Content-Type': 'text/event-stream' },
})

// S5 hardening
check('S5 no secret -> 401', (await realFetch(`${base}/v1/models`)).status === 401)
check('S5 foreign origin -> 403', (await realFetch(`${base}/v1/models`, { headers: { Authorization: `Bearer ${shim.token()}`, Origin: 'https://evil.example' } })).status === 403)

// S1 429 -> rotate -> 200
calls.length = 0
let n = 0
handler = () => (++n === 1 ? busy() : okSse())
let r = await chat()
let text = await r.text()
checkEqual('S1 retried 429 and returned 200', r.status, 200)
check('S1 response carries content', text.includes('"content":"OK"'))
checkEqual('S1 rotated to second account', calls.map(c => c.init.headers['X-User-Id']), ['111', '222'])
const sent = JSON.parse(calls[0].init.body)
check('S1 normalized body reached upstream', sent.max_tokens === 200 && sent.reasoning_effort === 'none' && sent.store === undefined)

// S2 exhausted 429 forwarded with status + Retry-After
calls.length = 0
handler = busy
r = await chat()
text = await r.text()
checkEqual('S2 429 forwarded verbatim', r.status, 429)
checkEqual('S2 Retry-After preserved', r.headers.get('retry-after'), '2')
check('S2 busy message preserved', text.includes('模型服务当前繁忙'))
check('S2 tried default 3 attempts', calls.length === 3)

// S3 5xx forwarded verbatim
handler = () => new Response('{"error":{"message":"upstream oops"}}', { status: 503, headers: { 'Content-Type': 'application/json' } })
r = await chat()
checkEqual('S3 503 forwarded verbatim', r.status, 503)

// S4 mid-stream failure must not synthesize [DONE]
handler = () => new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'))
    controller.error(new Error('upstream dropped'))
  },
}), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
let sawDone = false
let streamThrew = false
try {
  const resp = await chat()
  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (decoder.decode(value).includes('[DONE]')) sawDone = true
  }
} catch { streamThrew = true }
check('S4 mid-stream error does not synthesize [DONE]', !sawDone && streamThrew, `sawDone=${sawDone} threw=${streamThrew}`)

globalThis.fetch = realFetch
await shim.close()
console.log(`\n==== loomy-connect 0.5.4 optimizations: ${pass} passed, ${fail} failed ====`)
process.exit(fail > 0 ? 1 : 0)
