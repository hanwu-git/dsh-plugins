// Verify the profileContext fix: resolveProfileDir(ctx) must return the real
// profile dir when the Cordis profileContext service is present (the Host
// process path), not the plugin source dir or an empty env fallback.
const fs = require('node:fs')
const vm = require('node:vm')
const { readFile } = require('node:fs/promises')

const SRC = 'D:\\obj\\dsh-mod-sel\\packages\\verify-new\\index.js'
const PROFILE = 'C:\\Users\\hhwxx\\.dsh\\profiles\\desktop'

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
  fetch: globalThis.fetch,
  readFile,
}
vm.createContext(sandbox)
vm.runInContext(code, sandbox)

// In-context driver: resolveProfileDir and enumeratePlugins are module-scope
// declarations, visible to a second script in the same context.
const driver = `
(async () => {
  const profileCtx = { get: (name) => name === 'profileContext' ? { dir: ${JSON.stringify(PROFILE)} } : undefined };
  const noCtx = { get: () => { throw new Error('no service') } };
  const emptyCtx = {};
  const dirA = resolveProfileDir(profileCtx);
  const dirB = resolveProfileDir(noCtx);
  const dirC = resolveProfileDir(emptyCtx);
  const plugins = await enumeratePlugins(dirA, []);
  return { dirA, dirB, dirC, pluginsCount: plugins.length, hasDoubao: plugins.some(p => p.name === 'dsh-doubao-dock') };
})()
`

;(async () => {
const result = await vm.runInContext(driver, sandbox)

let pass = 0, fail = 0
function eq(name, got, want) {
  const ok = got === want
  if (ok) { pass++; console.log('PASS ' + name + ' = ' + got) }
  else { fail++; console.log('FAIL ' + name + ' got=' + got + ' want=' + want) }
}

console.log('profileContext dir:', result.dirA)
console.log('noCtx fallback:', result.dirB)
console.log('emptyCtx fallback:', result.dirC)
eq('profileContext resolves real profile', result.dirA, PROFILE)
eq('enumeratePlugins finds all 21', result.pluginsCount, 21)
eq('enumeration includes dsh-doubao-dock', result.hasDoubao, true)
eq('noCtx does not return plugin source dir', result.dirB.includes('packages\\verify-new'), false)

console.log('\n==== profile fix: ' + pass + ' passed, ' + fail + ' failed ====')
process.exit(fail > 0 ? 1 : 0)
})().catch(e => { console.error('THREW:', e); process.exit(2) })
