/**
 * Host-route test for @local/composer-buttons 0.2.7 attachment-bytes.
 *
 * Loads the real index.js with stub ctx/services, captures the registered
 * route handler, and drives it with fake req/res objects. Offline; no DSH.
 */
const fs = require('node:fs')
const path = require('node:path')

const SOURCE = path.join(__dirname, '..', 'index.js')
const code = fs.readFileSync(SOURCE, 'utf8')
const moduleObj = { exports: {} }
const requireShim = name => {
  if (name === '@deepseek-ai/schemastery') {
    // Minimal schemastery stand-in: build an object schema whose defaults come
    // from the declared fields; the route logic only reads config values.
    const node = (def = {}) => ({
      ...def,
      default(v) { this.defaultValue = v; return this },
      volatile() { this.isVolatile = true; return this },
    })
    const z = {
      object(shape) {
        const n = node()
        n.shape = shape
        n.toJSON = () => ({})
        return n
      },
      number: () => node(),
      string: () => node(),
      boolean: () => node(),
      array: () => node(),
    }
    return z
  }
  return require(name)
}
// index.js uses ESM export syntax; transpile just the export statements by
// wrapping in a Function with a fake module/exports and rewriting `export const`
// / `export function` to plain declarations.
let transformed = code
  // Convert static ESM imports to CommonJS requires (Node builtins + schemastery).
  .replace(/^import \{([^}]*)\} from '([^']+)'/gm, (m, names, from) => {
    const clean = names.split(',').map(s => s.trim()).filter(Boolean).join(', ')
    return `const { ${clean} } = require('${from}')`
  })
  .replace(/^import (\w+) from '([^']+)'/gm, (m, name, from) => `const ${name} = require('${from}')`)
  .replace(/^import z from '([^']+)'/gm, (m, from) => `const z = require('${from}')`)
  .replace(/import\.meta\.url/g, 'require("node:url").pathToFileURL(__filename).href')
  .replace(/^export const /gm, 'const ')
  .replace(/^export function /gm, 'function ')
  // `export async function` predates 0.3.5 (writeWmiEscape); the crude
  // transpiler never stripped it, so this harness failed on HEAD as well.
  .replace(/^export async function /gm, 'async function ')
  .replace(/^export \{[^}]*\};?$/gm, '')
transformed += '\nmodule.exports = { apply, REWRITE_PATH, RESTART_PATH, REPORT_PATH, ATTACHMENT_PATH, parseAttachmentBody };\n'

const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transformed)
fn(requireShim, moduleObj, moduleObj.exports, SOURCE, path.dirname(SOURCE))
const mod = moduleObj.exports

const results = []
function check(name, ok, detail) {
  results.push({ name, ok: ok === true })
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : ''))
}

/* ---- capture registered route handlers ---- */
const routes = {}
let rejectedCalls = 0
const attachments = {
  readFileStream: async function* (ref) {
    if (ref.attachmentId === 'bad') throw new Error('integrity failure')
    yield Buffer.from('DATA')
  },
}
const ctx = {
  webServer: {
    register(def) {
      routes[def.path] = def.handler
      return () => {}
    },
  },
  connection: {
    // Return a status when the request carries the rejection flag, proving the
    // handler actually blocks rejected requests (not merely that it calls the fence).
    requestRejection: (req) => {
      rejectedCalls += 1
      return req.__rejected ? 401 : undefined
    },
  },
  llm: {},
  attachments,
  get: name => (name === 'attachments' ? attachments : undefined),
  effect: handler => { handler(); return () => {} },
}
const config = { timeoutMs: 45000, maxOutputTokens: 1500, exePath: 'x', delayMs: 3000 }
mod.apply(ctx, config)

function fakeRes() {
  return {
    statusCode: 200,
    headersSent: false,
    headers: {},
    writeHead(status, headers) { this.statusCode = status; this.headers = headers || {} },
    setHeader(k, v) { this.headers[k] = v },
    end(body) { this.body = body },
    destroy() { this.destroyed = true },
  }
}
function fakeReq(body, method = 'POST', contentType = 'application/json', rejected = false) {
  const chunks = [Buffer.isBuffer(body) ? body : Buffer.from(String(body))]
  return {
    method,
    headers: { 'content-type': contentType },
    __rejected: rejected,
    async *[Symbol.asyncIterator]() { for (const c of chunks) yield c },
  }
}
async function call(body, opts = {}) {
  const req = fakeReq(body, opts.method, opts.contentType, opts.rejected)
  const res = fakeRes()
  await routes[mod.ATTACHMENT_PATH](req, res)
  let json
  try { json = JSON.parse(res.body) } catch { /* non-json */ }
  return { res, json }
}

async function main() {
  // 1. Happy path: base64 bytes returned with name.
  {
    const { res, json } = await call(JSON.stringify({ ref: { attachmentId: 'abc', name: 'doc.txt', bytes: 4 } }))
    check('happy path status 200', res.statusCode === 200, 'status=' + res.statusCode)
    check('happy path returns base64', json && json.data === Buffer.from('DATA').toString('base64'), JSON.stringify(json))
    check('happy path returns name', json && json.name === 'doc.txt', JSON.stringify(json))
    check('happy path passes trust fence', rejectedCalls >= 1, 'calls=' + rejectedCalls)
  }
  // 1b. Trust fence actually blocks: rejected request never reaches the store.
  {
    let readCalls = 0
    const original = attachments.readFileStream
    attachments.readFileStream = async function* (ref) { readCalls += 1; yield* original.call(this, ref) }
    const { res } = await call(JSON.stringify({ ref: { attachmentId: 'abc', name: 'doc.txt', bytes: 4 } }), { rejected: true })
    attachments.readFileStream = original
    check('fenced request blocked by trust fence', res.statusCode === 401, 'status=' + res.statusCode)
    check('fenced request never reads bytes', readCalls === 0, 'reads=' + readCalls)
  }
  // 2. GET is rejected with 405.
  {
    const { res } = await call('', { method: 'GET' })
    check('GET rejected with 405', res.statusCode === 405, 'status=' + res.statusCode)
  }
  // 3. Non-JSON content type rejected with 415.
  {
    const { res } = await call('{}', { contentType: 'text/plain' })
    check('non-JSON content type rejected', res.statusCode === 415, 'status=' + res.statusCode)
  }
  // 4. Invalid ref rejected with 400.
  {
    const { res } = await call(JSON.stringify({ ref: {} }))
    check('invalid ref rejected with 400', res.statusCode === 400, 'status=' + res.statusCode)
  }
  // 4b. Ref missing `bytes` is rejected (DSH verifies bytes against the store).
  {
    const { res } = await call(JSON.stringify({ ref: { attachmentId: 'abc', name: 'doc.txt' } }))
    check('ref missing bytes rejected', res.statusCode === 400, 'status=' + res.statusCode)
  }
  // 5. Oversize declared bytes rejected with 413 before reading.
  {
    const { res } = await call(JSON.stringify({ ref: { attachmentId: 'abc', bytes: 300 * 1024 * 1024 } }))
    check('oversize declared bytes rejected', res.statusCode === 413, 'status=' + res.statusCode)
  }
  // 5b. Streamed bytes exceeding the cap are rejected even when declared small.
  {
    const original = attachments.readFileStream
    attachments.readFileStream = async function* () { yield Buffer.alloc(60 * 1024 * 1024) }
    const { res } = await call(JSON.stringify({ ref: { attachmentId: 'abc', name: 'big.bin', bytes: 1 } }))
    attachments.readFileStream = original
    check('oversize streamed bytes rejected', res.statusCode === 413, 'status=' + res.statusCode)
  }
  // 6. Store read failure returns 502 with a clear code.
  {
    const { res, json } = await call(JSON.stringify({ ref: { attachmentId: 'bad', bytes: 4 } }))
    check('store failure returns 502', res.statusCode === 502, 'status=' + res.statusCode)
    check('store failure carries code', json && json.code === 'attachment-read-failed', JSON.stringify(json))
  }

  const failed = results.filter(r => !r.ok)
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' PASS')
  if (failed.length) process.exitCode = 1
}
main().catch(error => {
  console.error('TEST THREW', error)
  process.exitCode = 1
})
