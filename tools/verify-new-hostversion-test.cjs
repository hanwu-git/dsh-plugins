// Regression test for resolveHostDshVersion(): the Desktop layout keeps the
// dsh app's package.json inside app.asar, so the old lookup
// (profileDir/node_modules/@deepseek-ai/dsh/package.json) always failed and
// every engines.dsh check degraded to "未知，未阻断".
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const os = require('node:os')

const SRC = 'D:\\obj\\dsh-mod-sel\\packages\\verify-new\\index.js'
const REAL_ANCHOR = 'D:\\Program Files\\DHS\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh\\package.json'

let code = fs.readFileSync(SRC, 'utf8')
code = code.replace(/import z from '@deepseek-ai\/schemastery'/, 'const z = new Proxy({}, { get: () => (...a) => z })')
code = code.replace(/import \{ readFile, writeFile, mkdir \} from 'node:fs\/promises'/, 'const readFile = () => Promise.reject(new Error("no fs")); const writeFile = () => Promise.reject(new Error("no fs")); const mkdir = () => Promise.reject(new Error("no fs"))')
code = code.replace(/import \{ readFileSync \} from 'node:fs'/, 'const readFileSync = __readFileSync')
code = code.replace(/import \{ join, dirname, resolve, sep \} from 'node:path'/, 'const join = __join; const dirname = __dirname2; const resolve = __resolve; const sep = __sep')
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
  __readFileSync: fs.readFileSync,
  __join: path.join,
  __dirname2: path.dirname,
  __resolve: path.resolve,
  __sep: path.sep,
}
vm.createContext(sandbox)
vm.runInContext(code, sandbox)

let pass = 0, fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' :: ' + detail : '')) }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
}

// 1. profileContext.installAnchor (the real Desktop value)
{
  const ctx = { get: (n) => (n === 'profileContext' ? { dir: os.tmpdir(), installAnchor: REAL_ANCHOR } : undefined) }
  const v = sandbox.resolveHostDshVersion(ctx)
  check('installAnchor resolves version', v === '0.2.2-rc.5', String(v))
}

// 2. DSH_INSTALL_DIR fallback (shell-only variable)
{
  const prev = process.env.DSH_INSTALL_DIR
  process.env.DSH_INSTALL_DIR = 'D:\\Program Files\\DHS\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh'
  const ctx = { get: () => undefined }
  const v = sandbox.resolveHostDshVersion(ctx)
  check('DSH_INSTALL_DIR fallback', v === '0.2.2-rc.5', String(v))
  if (prev === undefined) delete process.env.DSH_INSTALL_DIR
  else process.env.DSH_INSTALL_DIR = prev
}

// 3. no source at all -> undefined, never a throw
{
  const prev = process.env.DSH_INSTALL_DIR
  delete process.env.DSH_INSTALL_DIR
  // A temp profile dir has no node_modules/@deepseek-ai/dsh/package.json.
  const ctx = { get: () => undefined }
  const v = sandbox.resolveHostDshVersion(ctx)
  check('no source -> undefined, no throw', v === undefined, String(v))
  if (prev !== undefined) process.env.DSH_INSTALL_DIR = prev
}

// 4. engines check now actually runs against the real host version
{
  const ctx = { get: (n) => (n === 'profileContext' ? { dir: os.tmpdir(), installAnchor: REAL_ANCHOR } : undefined) }
  const host = sandbox.resolveHostDshVersion(ctx)
  check('host satisfies >=0.2.2-0 <0.3.0', sandbox.satisfiesRange(host, '>=0.2.2-0 <0.3.0') === true)
  check('host rejects >=0.3.0', sandbox.satisfiesRange(host, '>=0.3.0') === false)
}

console.log(`\n==== host version: ${pass} passed, ${fail} failed ====`)
process.exit(fail > 0 ? 1 : 0)
