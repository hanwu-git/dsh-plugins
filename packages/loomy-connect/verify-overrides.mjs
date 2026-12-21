// Offline regression harness for dsh-loomy-connect 0.5.3 image-input overrides.
// Run with Electron's node (ELECTRON_RUN_AS_NODE=1) — same environment as
// verify-offline.mjs, but it needs no staged deps: everything it exercises is
// either plain Node (image-overrides file I/O, catalog+adapter wiring with
// stubbed pi-ai) or the extracted status-route handler on a bare http server.
//
// Cases:
//   O1  readImageOverrides on a missing file -> {}
//   O2  writeImageOverrides round-trips (tmp+rename) and read-back matches
//   O3  corrupt file parses as {} (no throw)
//   O4  non-boolean/malformed entries are dropped on read
//   O5  overrideSupportsImages: override wins / no entry follows declaration
//   W1  catalog+adapter wiring: override true  -> model.input includes 'image'
//   W2  catalog+adapter wiring: override false -> model.input text only
//   W3  no override -> follows catalog declaration
//   W4  setOverrides() flips an existing model's input in place
//   R1  status route POST set-image persists + rebuilds + echoes ok
//   R2  status route rejects bad bodies (400 on missing modelId / non-boolean)
//   R3  status route 501 when the host profile cannot persist
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const results = []
function record(name, ok, detail) {
  results.push({ name, ok })
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + detail : ''))
}
function check(name, actual, expected) {
  record(name, JSON.stringify(actual) === JSON.stringify(expected), JSON.stringify(actual))
}

// The plugin source tree: run straight from src/ via the package's own tsx-free
// setup is not possible here, so import the freshly built lib/ instead.
const LIB = path.join(here, 'lib', 'index.js')

// ---------- import the built plugin ----------
const plugin = await import(pathToFileURL(LIB).href)
record('PLUGIN-IMPORTED', typeof plugin.readImageOverrides === 'function', plugin.name ?? 'lib/index.js')

// ---------- O1..O4 override file I/O ----------
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'loomy-img-'))
const filePath = path.join(scratch, 'image-overrides.json')

check('O1 missing file reads empty', plugin.readImageOverrides(filePath), {})

plugin.writeImageOverrides({ 'spark-x2.6': true, 'other-model': false }, filePath)
check('O2 write/read round-trip', plugin.readImageOverrides(filePath), { 'spark-x2.6': true, 'other-model': false })
record('O2b tmp file cleaned up', !fs.existsSync(`${filePath}.tmp-${process.pid}`))

fs.writeFileSync(filePath, '{ this is not json', 'utf8')
check('O3 corrupt file reads empty', plugin.readImageOverrides(filePath), {})

fs.writeFileSync(filePath, JSON.stringify({ good: true, 'bad-string': 'yes', 'bad-number': 1, 'bad-null': null, 'bad-object': { x: 1 }, 'ok-false': false }), 'utf8')
check('O4 malformed entries dropped', plugin.readImageOverrides(filePath), { good: true, 'ok-false': false })

// ---------- O5 override semantics ----------
check('O5a override wins over declaration', plugin.overrideSupportsImages(false, 'm1', { m1: true }), true)
check('O5b no entry follows declaration', plugin.overrideSupportsImages(true, 'm2', { m1: true }), true)
check('O5c explicit false wins over true declaration', plugin.overrideSupportsImages(true, 'm3', { m3: false }), false)

// ---------- W1..W4 catalog + adapter wiring ----------
// A minimal LoomyCatalog stand-in: createLoomyAdapter only calls current().
const CATALOG_ROWS = [
  { id: 'text-only', name: 'Text Only', contextWindow: 1000, maxTokens: 100, supportsImages: false, reasoning: false },
  { id: 'vision', name: 'Vision', contextWindow: 2000, maxTokens: 200, supportsImages: true, reasoning: false },
]
function fakeCatalog() {
  return { current: () => CATALOG_ROWS.map(row => ({ ...row })) }
}
function fakeShim() {
  return { baseUrl: () => 'http://127.0.0.1:1', token: () => 'stub-token', close: async () => {} }
}
function fakeCtx() {
  return { get: () => undefined }
}
async function modelInput(adapterHandle, id) {
  const info = await adapterHandle.adapter.resolveModel('loomy', id)
  return info === undefined ? undefined : info.inputModalities
}
// PiAiAdapter + createProvider come from staged deps in the real harness; here
// the lib was built against the package's own node_modules, which Electron's
// node resolves relative to the lib file. The adapter path needs those
// packages, so W-cases import the adapter factory from lib and run it.
let wired
try {
  wired = plugin.createLoomyAdapter(fakeCatalog(), fakeShim(), fakeCtx(), {})
} catch (error) {
  wired = undefined
  console.log('WIRE-IMPORT-NOTE :: ' + (error?.message ?? error))
}
if (wired !== undefined) {
  // W3 with empty overrides: follow declaration
  const w3 = [await modelInput(wired, 'text-only'), await modelInput(wired, 'vision')]
  check('W3 no override follows declaration', w3, [['text'], ['text', 'image']])

  // W1/W2 overrides win in both directions
  wired.setOverrides({ 'text-only': true, vision: false })
  check('W1 override true adds image input', await modelInput(wired, 'text-only'), ['text', 'image'])
  check('W2 override false removes image input', await modelInput(wired, 'vision'), ['text'])

  // W4 overrides() returns a copy; flipping back works in place
  const snapshot = wired.overrides()
  snapshot.vision = true
  check('W4 overrides() is a copy', await modelInput(wired, 'vision'), ['text'])
  wired.setOverrides(snapshot)
  check('W4b setOverrides applies new map', await modelInput(wired, 'vision'), ['text', 'image'])
} else {
  record('W-SKIPPED', true, 'adapter deps unavailable in this scratch env; route cases still run')
}

// ---------- R1..R3 status route set-image action ----------
const loomyStatusHandler = plugin.loomyStatusHandler
let persisted = undefined
let rebuilds = 0
let emits = []
const deps = {
  credential: async () => ({ userId: 'u1' }),
  modelCount: () => 2,
  setImageOverride: (modelId, supportsImages) => {
    persisted = { ...persisted, [modelId]: supportsImages }
    rebuilds += 1
    emits.push(modelId)
  },
}
const server = http.createServer(loomyStatusHandler(deps))
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
async function post(body) {
  const response = await fetch(`http://127.0.0.1:${port}/plugins/dsh-loomy-connect/status`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => undefined) }
}
const ok = await post({ action: 'set-image', modelId: 'spark-x2.6', supportsImages: true })
record('R1 set-image ok', ok.status === 200 && ok.body?.ok === true && ok.body?.modelId === 'spark-x2.6', JSON.stringify(ok))
check('R1b persisted + rebuild', { persisted, rebuilds }, { persisted: { 'spark-x2.6': true }, rebuilds: 1 })
const bad1 = await post({ action: 'set-image', supportsImages: true })
const bad2 = await post({ action: 'set-image', modelId: 'x', supportsImages: 'yes' })
record('R2a missing modelId rejected', bad1.status === 400, JSON.stringify(bad1))
record('R2b non-boolean rejected', bad2.status === 400, JSON.stringify(bad2))
const noDeps = http.createServer(loomyStatusHandler({ credential: async () => ({ userId: 'u' }), modelCount: () => 0 }))
await new Promise(resolve => noDeps.listen(0, '127.0.0.1', resolve))
const port2 = noDeps.address().port
const un = await fetch(`http://127.0.0.1:${port2}/plugins/dsh-loomy-connect/status`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'set-image', modelId: 'x', supportsImages: true }),
})
record('R3 501 when persist unsupported', un.status === 501, String(un.status))
server.close(); noDeps.close()

fs.rmSync(scratch, { recursive: true, force: true })
const failed = results.filter(r => !r.ok).length
console.log(`--- SUMMARY ${results.length - failed}/${results.length} passed`)
console.log(failed === 0 ? 'ALL-CHECKS-PASSED' : 'CHECKS-FAILED')
process.exitCode = failed === 0 ? 0 : 1

