// Integration test: run the verify-new scan pipeline against the REAL profile
// directory and live registries (no DSH restart needed). Validates enumeration,
// source classification, and the network latest-version query.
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

const { enumeratePlugins, classifySource, queryLatest, fetchOwnIndex, detectLocalModification, fetchPluginDescription } = sandbox

;(async () => {
  let pass = 0, fail = 0
  const log = (ok, name, extra) => {
    if (ok) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')) }
    else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')) }
  }

  // 1. enumerate the real profile
  const plugins = await enumeratePlugins(PROFILE, [])
  log(plugins.length >= 15, 'enumeratePlugins found plugins', `count=${plugins.length}`)
  const names = plugins.map(p => p.name)
  log(names.includes('dsh-doubao-dock'), 'enumeration includes dsh-doubao-dock')
  log(names.includes('@local/unified-model-center'), 'enumeration includes scoped @local plugin')
  const installed = plugins.find(p => p.name === 'dsh-doubao-dock')
  log(installed && installed.installed === '0.7.3', 'installed version read from node_modules', installed && installed.installed)

  // 2. classify sources
  log(classifySource('0.7.3', 'dsh-doubao-dock') === 'npm', 'classify npm version spec')
  log(classifySource('github:maoyaoweii/dsh-connect-tabbit', 'dsh-connect-tabbit') === 'git', 'classify github spec')
  log(classifySource('link:D:/obj/x', '@local/composer-buttons') === 'local', 'classify link spec')
  log(classifySource('0.2.2-rc.3', '@deepseek-ai/dsh-browser-use') === 'official', 'classify @deepseek-ai official')

  // 3. live query for a few representative plugins
  const ownIndex = (await fetchOwnIndex()) || new Map()
  log(ownIndex.size > 0, 'own index fetched', `entries=${ownIndex.size}`)

  const cases = [
    ['dsh-doubao-dock', 'npm'],
    ['dsh-connect-trae', 'npm'],
    ['dsh-connect-tabbit', 'git'],
    ['@deepseek-ai/dsh-browser-use', 'official'],
  ]
  for (const [name, expectSource] of cases) {
    const plugin = plugins.find(p => p.name === name)
    if (!plugin) { log(false, 'found plugin ' + name); continue }
    try {
      const q = await queryLatest(plugin, ownIndex, new Map(), 0)
      log(q.source === expectSource || q.source === 'own', 'queryLatest ' + name, `source=${q.source} latest=${q.latest}`)
    } catch (e) {
      log(false, 'queryLatest ' + name, String(e.message || e))
    }
    await new Promise(r => setTimeout(r, 300))
  }

  // 4. local link plugin resolves to own or local, no network throw
  const localP = plugins.find(p => p.name === '@local/composer-buttons')
  if (localP) {
    try {
      const q = await queryLatest(localP, ownIndex, new Map(), 0)
      log(q.source === 'own' || q.source === 'local', 'queryLatest local link plugin', `source=${q.source}`)
    } catch (e) {
      log(false, 'queryLatest local link plugin', String(e.message || e))
    }
  }

  // 5. local-modification detection: a link: plugin is inherently modified
  const linkP = plugins.find(p => p.name === '@local/composer-buttons')
  if (linkP) {
    const m = await detectLocalModification(linkP, PROFILE, 10)
    log(m.modified === true, 'detectLocalModification link plugin is modified', JSON.stringify(m))
  }
  // 6. description comes from the local package.json when present
  const doubao = plugins.find(p => p.name === 'dsh-doubao-dock')
  if (doubao) {
    const d = await fetchPluginDescription(doubao, PROFILE)
    log(typeof d === 'string' && d.length > 0, 'fetchPluginDescription returns text', d ? d.slice(0, 40) : '(empty)')
  }

  console.log('\n==== integration: ' + pass + ' passed, ' + fail + ' failed ====')
  process.exit(fail > 0 ? 1 : 0)
})().catch(e => { console.error('INTEGRATION THREW:', e); process.exit(2) })
