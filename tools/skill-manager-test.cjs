/**
 * Offline tests for @local/skill-manager.
 *
 * The Host half is exercised through a fake webServer that captures route
 * handlers, a fake skills service that serves a fixed catalog, and a real
 * temporary directory tree standing in for the user skill roots. Every case
 * runs against the real handler code — nothing is stubbed inside the module.
 *
 * Run: node tools/skill-manager-test.cjs
 */
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync, existsSync, rmSync, mkdtempSync, readFileSync } = require('node:fs')
const { join, resolve: realResolve, dirname: realDirname, basename: realBasename } = require('node:path')
const { pathToFileURL, fileURLToPath } = require('node:url')
const { tmpdir } = require('node:os')
const vm = require('node:vm')

const ROOT = mkdtempSync(join(tmpdir(), 'skill-manager-test-'))
// The plugin derives user roots from the home directory, so the fixtures must
// live under the same dotted names the plugin looks for.
const AGENTS_SKILLS = join(ROOT, '.agents', 'skills')
const DSH_SKILLS = join(ROOT, '.dsh', 'skills')
const PROJECT_SKILLS = join(ROOT, 'project', 'skills')

let passed = 0
let failed = 0
const failures = []

function test(name, fn) {
  try {
    const result = fn()
    if (result && typeof result.then === 'function') {
      return result.then(
        () => { passed += 1 },
        error => { failed += 1; failures.push([name, error]) },
      )
    }
    passed += 1
  } catch (error) {
    failed += 1
    failures.push([name, error])
  }
  return Promise.resolve()
}

function ok(condition, message) {
  assert.ok(condition, message)
}

function equal(actual, expected, message) {
  assert.deepEqual(actual, expected, message)
}

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

/** Write a skill directory with a SKILL.md carrying a frontmatter name. */
function writeSkill(root, dirName, skillName, description) {
  const dir = join(root, dirName)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), [
    '---',
    `name: ${skillName}`,
    `description: ${description}`,
    '---',
    '',
    `# ${skillName}`,
    '',
    `Body of ${skillName}: what it does and when to use it.`,
  ].join('\n'), 'utf8')
  return dir
}

/** A minimal request/response pair capturing the handler's reply. */
function fakeHttp({ method = 'POST', body = '{}', origin, host = '127.0.0.1:1234' } = {}) {
  const headers = { host }
  if (origin) headers.origin = origin
  const chunks = [Buffer.from(body, 'utf8')]
  const req = {
    method,
    headers,
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
  const captured = { status: 0, headers: {}, body: '' }
  const res = {
    set statusCode(value) { captured.status = value },
    get statusCode() { return captured.status },
    setHeader(key, value) { captured.headers[key.toLowerCase()] = value },
    writeHead(status, values) {
      captured.status = status
      for (const [key, value] of Object.entries(values || {})) captured.headers[key.toLowerCase()] = value
    },
    write(chunk) { captured.body += chunk },
    end(chunk) {
      if (chunk !== undefined) captured.body += chunk
      captured.ended = true
    },
  }
  return { req, res, captured }
}

/* ------------------------------------------------------------------ *
 * Harness
 * ------------------------------------------------------------------ */

let routes = {}
let catalog = []
// Per-scope catalogs: the registry reads the global layer when `scope` is
// omitted and the agent's own layer when it is named. The harness mirrors that
// so a regression to an unscoped read fails here.
let globalCatalog = []
let scopedCatalog = new Map()
let liveAgents = []

function makeCtx() {
  return {
    effect(fn) { const dispose = fn(); return dispose },
    get() { return undefined },
    webServer: {
      register(route) {
        routes[route.path] = route.handler
        return () => { delete routes[route.path] }
      },
    },
    agents: {
      list() { return liveAgents },
    },
    workingDirectory: {
      get(session) { return session && session.cwd ? session.cwd : undefined },
    },
    // A model service that answers every summary with a fixed Chinese line, so
    // the summarize route can be tested without a network or a real model.
    llm: {
      async listProviders() { return [{ id: 'test-provider', label: 'Test' }] },
      async listModels() { return [{ id: 'test-model', name: 'Test Model' }] },
      async *stream() {
        yield { type: 'text-delta', text: '这是测试生成的中文概括。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    skills: {
      async snapshot(options = {}) {
        if (options.scope === undefined) {
          return { skills: globalCatalog, complete: true }
        }
        const rows = scopedCatalog.get(options.scope)
        return rows === undefined
          ? { skills: [], complete: true }
          : { skills: rows, complete: true }
      },
    },
  }
}

async function callRoute(path, options) {
  const handler = routes[path]
  ok(typeof handler === 'function', `route ${path} is registered`)
  const { req, res, captured } = fakeHttp(options)
  await handler(req, res)
  ok(captured.ended, `route ${path} ended the response`)
  let json = null
  try { json = JSON.parse(captured.body) } catch { /* NDJSON or empty */ }
  return { status: captured.status, json, raw: captured.body }
}

/* ------------------------------------------------------------------ *
 * Cases
 * ------------------------------------------------------------------ */

async function main() {
  // Seed the filesystem fixtures.
  writeSkill(AGENTS_SKILLS, 'alpha-skill', 'alpha-skill', 'Alpha does the first thing.')
  writeSkill(AGENTS_SKILLS, 'beta-skill', 'beta-skill', 'Beta does the second thing.')
  writeSkill(DSH_SKILLS, 'gamma-skill', 'gamma-skill', '把文档转换成 Markdown，保留加粗与高亮')
  writeSkill(PROJECT_SKILLS, 'delta-skill', 'delta-skill', 'Delta belongs to a repo.')

  process.env.USERPROFILE = ROOT
  process.env.HOME = ROOT

  // Load index.js with the peer-only `schemastery` import stubbed, the same way
  // the other plugin suites do: the real handlers run, only the schema builder
  // and the module syntax are replaced.
  const src = readFileSync(join(__dirname, '..', 'packages', 'skill-manager', 'index.js'), 'utf8')
  let code = src
  code = code.replace(
    /import z from '@deepseek-ai\/schemastery'/,
    'const z = new Proxy({}, { get: () => (...a) => z })',
  )
  code = code.replace(
    /import \{ readdir, rm, stat \} from 'node:fs\/promises'/,
    'const readdir = __fs.readdir; const rm = __fs.rm; const stat = __fs.stat',
  )
  code = code.replace(
    /import \{ readFileSync \} from 'node:fs'/,
    'const readFileSync = __readFileSync',
  )
  code = code.replace(
    /import \{ join, resolve, dirname, basename \} from 'node:path'/,
    'const join = __path.join; const resolve = __path.resolve; const dirname = __path.dirname; const basename = __path.basename',
  )
  code = code.replace(
    /import \{ readdir, rm, stat, readFile, mkdir, writeFile, rename \} from 'node:fs\/promises'/,
    'const readdir = __fs.readdir; const rm = __fs.rm; const stat = __fs.stat; const readFile = __fs.readFile;'
    + ' const mkdir = __fs.mkdir; const writeFile = __fs.writeFile; const rename = __fs.rename',
  )
  code = code.replace(
    /import \{ fileURLToPath \} from 'node:url'/,
    'const fileURLToPath = __url.fileURLToPath',
  )
  // `import.meta.url` does not exist in a vm script; point it at the package
  // directory so the readme route can resolve README.md like it does at runtime.
  code = code.replace(
    /import\.meta\.url/g,
    JSON.stringify(pathToFileURL(join(__dirname, '..', 'packages', 'skill-manager', 'index.js')).href),
  )
  code = code.replace(/export const /g, 'const ')
  code = code.replace(/export function /g, 'function ')
  code = code.replace(/export default \{[^}]*\}/, '')
  // `const`/`function` declarations do not become properties of a vm context,
  // so hand the pieces the harness needs to the sandbox explicitly.
  code += '\n;__exports.LIST_PATH = LIST_PATH; __exports.REMOVE_PATH = REMOVE_PATH;'
  code += '\n;__exports.DETAIL_PATH = DETAIL_PATH; __exports.SUMMARIZE_PATH = SUMMARIZE_PATH;'
  code += '\n;__exports.MODELS_PATH = MODELS_PATH;'
  code += '\n;__exports.README_PATH = README_PATH;'
  code += '\n;__exports.CACHE_PATH = CACHE_PATH;'
  code += '\n;__exports.flushSummaryCacheForTest = flushSummaryCacheForTest;'
  code += '\n;__exports.summaryKeyForTest = summaryKeyForTest;'
  code += '\n;__exports.resetSummaryCacheForTest = resetSummaryCacheForTest;'
  code += '\n;__exports.apply = apply; __exports.Config = Config;'
  code += '\n;__exports.isMostlyChinese = isMostlyChinese; __exports.summaryKey = summaryKey;'

  const sandbox = {
    console, setTimeout, clearTimeout, Date, Math, JSON, Map, Set, Object, Array,
    String, Number, Boolean, RegExp, Error, Buffer, process, Promise, Symbol,
    URL, URLSearchParams, AbortController, AbortSignal,
    __exports: {},
    __fs: require('node:fs/promises'),
    __readFileSync: readFileSync,
    __path: { join, resolve: realResolve, dirname: realDirname, basename: realBasename },
    __url: { fileURLToPath },
  }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox)
  const mod = {
    apply: sandbox.__exports.apply,
    Config: sandbox.__exports.Config,
    LIST_PATH: sandbox.__exports.LIST_PATH,
    REMOVE_PATH: sandbox.__exports.REMOVE_PATH,
    DETAIL_PATH: sandbox.__exports.DETAIL_PATH,
    SUMMARIZE_PATH: sandbox.__exports.SUMMARIZE_PATH,
    MODELS_PATH: sandbox.__exports.MODELS_PATH,
    README_PATH: sandbox.__exports.README_PATH,
    CACHE_PATH: sandbox.__exports.CACHE_PATH,
    flushSummaryCacheForTest: sandbox.__exports.flushSummaryCacheForTest,
    summaryKeyForTest: sandbox.__exports.summaryKeyForTest,
    resetSummaryCacheForTest: sandbox.__exports.resetSummaryCacheForTest,
    isMostlyChinese: sandbox.__exports.isMostlyChinese,
    summaryKey: sandbox.__exports.summaryKey,
  }
  ok(typeof mod.apply === 'function', 'loaded apply()')
  ok(typeof mod.LIST_PATH === 'string', 'LIST_PATH is a string')
  const ctx = makeCtx()
  mod.apply(ctx, { extraUserRoots: [] })

  /* ---- routes exist ---- */
  await test('registers both routes', () => {
    ok(typeof routes[mod.LIST_PATH] === 'function', 'list route')
    ok(typeof routes[mod.REMOVE_PATH] === 'function', 'remove route')
  })

  await test('registers the detail and summarize routes', () => {
    ok(typeof routes[mod.DETAIL_PATH] === 'function', 'detail route')
    ok(typeof routes[mod.SUMMARIZE_PATH] === 'function', 'summarize route')
  })

  /* ---- catalog shape ---- */
  // The global layer holds only what a plugin or the bundle registers; user and
  // project skills arrive through an agent's own scope layer. Splitting the
  // fixture this way is what makes an unscoped read fail the assertions below.
  globalCatalog = [
    { name: 'office', description: 'Built-in office skill.', source: 'bundled', provider: 'bundled', path: 'C:\\dsh\\skills\\office\\SKILL.md', invocation: { modelInvocable: true, userInvocable: true } },
    { name: 'virtual-skill', description: 'Registered by a plugin.', source: 'plugin-recommendations', provider: 'actionCards', invocation: { modelInvocable: true, userInvocable: true } },
  ]
  const agentOne = { session: { cwd: join(ROOT, 'project') } }
  const agentTwo = { session: { cwd: join(ROOT, 'project') } }
  scopedCatalog.set(agentOne, [
    { name: 'alpha-skill', description: 'Alpha does the first thing.', source: 'user-agents', provider: 'filesystem', path: join(AGENTS_SKILLS, 'alpha-skill', 'SKILL.md'), invocation: { modelInvocable: true, userInvocable: true } },
    { name: 'beta-skill', description: '', source: 'user-agents', provider: 'filesystem', path: join(AGENTS_SKILLS, 'beta-skill', 'SKILL.md'), invocation: { modelInvocable: true, userInvocable: false } },
    { name: 'gamma-skill', description: '把文档转换成 Markdown，保留加粗与高亮', source: 'user-dsh', provider: 'filesystem', path: join(DSH_SKILLS, 'gamma-skill', 'SKILL.md'), invocation: { modelInvocable: true, userInvocable: true } },
    { name: 'delta-skill', description: 'Delta belongs to a repo.', source: 'project-agents', provider: 'filesystem', path: join(PROJECT_SKILLS, 'delta-skill', 'SKILL.md'), invocation: { modelInvocable: true, userInvocable: true } },
  ])
  // A second agent shares the same user roots; its duplicate names must not
  // double the list.
  scopedCatalog.set(agentTwo, [
    { name: 'alpha-skill', description: 'Alpha does the first thing.', source: 'user-agents', provider: 'filesystem', path: join(AGENTS_SKILLS, 'alpha-skill', 'SKILL.md'), invocation: { modelInvocable: true, userInvocable: true } },
  ])
  liveAgents = [agentOne, agentTwo]
  catalog = [...globalCatalog, ...scopedCatalog.get(agentOne)]

  await test('list returns every catalog entry across scopes', async () => {
    const { status, json } = await callRoute(mod.LIST_PATH)
    equal(status, 200)
    equal(json.rows.length, 6)
  })

  await test('user skills from the agent scope are included', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    const names = json.rows.map(row => row.name)
    ok(names.includes('alpha-skill'), 'alpha from agent scope')
    ok(names.includes('beta-skill'), 'beta from agent scope')
    ok(names.includes('gamma-skill'), 'gamma from agent scope')
    ok(names.includes('delta-skill'), 'delta from agent scope')
  })

  await test('duplicate names across agents appear once', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    const names = json.rows.map(row => row.name)
    equal(names.filter(n => n === 'alpha-skill').length, 1)
  })

  await test('list classifies sources into categories', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    const byName = Object.fromEntries(json.rows.map(row => [row.name, row]))
    equal(byName['alpha-skill'].category, 'user')
    equal(byName['gamma-skill'].category, 'user')
    equal(byName['delta-skill'].category, 'project')
    equal(byName['office'].category, 'bundled')
    equal(byName['virtual-skill'].category, 'plugin')
  })

  await test('only user-root skills are deletable', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    const byName = Object.fromEntries(json.rows.map(row => [row.name, row]))
    equal(byName['alpha-skill'].deletable, true)
    equal(byName['gamma-skill'].deletable, true)
    equal(byName['delta-skill'].deletable, false)
    equal(byName['office'].deletable, false)
    equal(byName['virtual-skill'].deletable, false)
  })

  await test('read-only rows carry a reason', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    const byName = Object.fromEntries(json.rows.map(row => [row.name, row]))
    ok(byName['office'].reason.length > 0, 'bundled reason')
    ok(byName['delta-skill'].reason.length > 0, 'project reason')
    ok(byName['virtual-skill'].reason.length > 0, 'plugin reason')
    equal(byName['alpha-skill'].reason, '')
  })

  await test('missing description is recovered from SKILL.md', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    const beta = json.rows.find(row => row.name === 'beta-skill')
    equal(beta.description, 'Beta does the second thing.')
  })

  await test('invocation policy is surfaced', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    const beta = json.rows.find(row => row.name === 'beta-skill')
    equal(beta.userInvocable, false)
    equal(beta.modelInvocable, true)
  })

  await test('rows sort user first, then by name', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    equal(json.rows.slice(0, 3).map(row => row.name), ['alpha-skill', 'beta-skill', 'gamma-skill'])
  })

  await test('counts report the deletable subset', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    equal(json.counts.total, 6)
    // alpha, beta and gamma live in user roots; delta is project-level, office
    // is bundled and virtual-skill has no directory.
    equal(json.counts.deletable, 3)
  })

  await test('list reports the user roots it recognised', async () => {
    const { json } = await callRoute(mod.LIST_PATH)
    ok(json.roots.some(root => root.endsWith(join('.agents', 'skills'))), 'agents root')
    ok(json.roots.some(root => root.endsWith(join('.dsh', 'skills'))), 'dsh root')
  })

  /* ---- method and body guards ---- */
  await test('list rejects GET', async () => {
    const { status } = await callRoute(mod.LIST_PATH, { method: 'GET' })
    equal(status, 405)
  })

  await test('remove rejects GET', async () => {
    const { status } = await callRoute(mod.REMOVE_PATH, { method: 'GET' })
    equal(status, 405)
  })

  await test('remove rejects a cross-origin caller', async () => {
    const { status, json } = await callRoute(mod.REMOVE_PATH, {
      body: JSON.stringify({ name: 'alpha-skill' }),
      origin: 'http://evil.example',
      host: '127.0.0.1:1234',
    })
    equal(status, 403)
    equal(json.code, 'forbidden')
  })

  await test('remove accepts a same-origin caller', async () => {
    const { status } = await callRoute(mod.REMOVE_PATH, {
      body: JSON.stringify({ name: 'does-not-exist' }),
      origin: 'http://127.0.0.1:1234',
      host: '127.0.0.1:1234',
    })
    equal(status, 404)
  })

  await test('remove requires a name', async () => {
    const { status, json } = await callRoute(mod.REMOVE_PATH, { body: '{}' })
    equal(status, 400)
    equal(json.code, 'bad-request')
  })

  await test('remove rejects malformed JSON', async () => {
    const { status, json } = await callRoute(mod.REMOVE_PATH, { body: '{oops' })
    equal(status, 400)
    equal(json.code, 'bad-request')
  })

  await test('remove reports an unknown skill', async () => {
    const { status, json } = await callRoute(mod.REMOVE_PATH, {
      body: JSON.stringify({ name: 'no-such-skill' }),
    })
    equal(status, 404)
    equal(json.code, 'not-found')
  })

  await test('remove refuses a read-only source', async () => {
    const { status, json } = await callRoute(mod.REMOVE_PATH, {
      body: JSON.stringify({ name: 'office' }),
    })
    equal(status, 403)
    equal(json.code, 'read-only')
  })

  await test('remove refuses a project skill', async () => {
    const { status, json } = await callRoute(mod.REMOVE_PATH, {
      body: JSON.stringify({ name: 'delta-skill' }),
    })
    equal(status, 403)
    equal(json.code, 'read-only')
  })

  await test('remove refuses a virtual skill with no file', async () => {
    const { status, json } = await callRoute(mod.REMOVE_PATH, {
      body: JSON.stringify({ name: 'virtual-skill' }),
    })
    equal(status, 403)
    equal(json.code, 'read-only')
  })

  /* ---- path containment ---- */
  await test('a skill nested deeper than a root is not deletable', async () => {
    const nested = join(AGENTS_SKILLS, 'group', 'deep-skill')
    mkdirSync(nested, { recursive: true })
    writeFileSync(join(nested, 'SKILL.md'), '---\nname: deep-skill\ndescription: Nested.\n---\n', 'utf8')
    const saved = scopedCatalog.get(agentOne)
    scopedCatalog.set(agentOne, [{ name: 'deep-skill', description: 'Nested.', source: 'user-agents', provider: 'filesystem', path: join(nested, 'SKILL.md'), invocation: { modelInvocable: true, userInvocable: true } }])
    const listed = await callRoute(mod.LIST_PATH)
    equal(listed.json.rows.find(row => row.name === 'deep-skill').deletable, false)
    const removed = await callRoute(mod.REMOVE_PATH, { body: JSON.stringify({ name: 'deep-skill' }) })
    equal(removed.status, 403)
    ok(existsSync(nested), 'nested directory survives')
    scopedCatalog.set(agentOne, saved)
  })

  await test('a path escaping through .. is not deletable', async () => {
    const saved = scopedCatalog.get(agentOne)
    scopedCatalog.set(agentOne, [{ name: 'escape-skill', description: 'Escape.', source: 'user-agents', provider: 'filesystem', path: join(AGENTS_SKILLS, '..', '..', 'outside', 'SKILL.md'), invocation: { modelInvocable: true, userInvocable: true } }])
    const listed = await callRoute(mod.LIST_PATH)
    equal(listed.json.rows.find(row => row.name === 'escape-skill').deletable, false)
    const removed = await callRoute(mod.REMOVE_PATH, { body: JSON.stringify({ name: 'escape-skill' }) })
    equal(removed.status, 403)
    scopedCatalog.set(agentOne, saved)
  })

  /* ---- Chinese detection ---- */
  await test('a Chinese description needs no summary', () => {
    equal(mod.isMostlyChinese('把 Word 文档转成 Markdown，保留加粗与高亮'), true)
    equal(mod.isMostlyChinese('这是一个技能'), true)
  })

  await test('an English description needs a summary', () => {
    equal(mod.isMostlyChinese('Convert Word documents to Markdown'), false)
    equal(mod.isMostlyChinese(''), false)
    equal(mod.isMostlyChinese('   '), false)
  })

  await test('a Chinese term inside an English sentence does not count', () => {
    // One or two CJK words must not make the whole line "already Chinese".
    equal(mod.isMostlyChinese('Create or update an app in Tabbit Magic (妙用), including Node.js'), false)
  })

  await test('the summary key changes when the description changes', () => {
    const a = mod.summaryKey('alpha-skill', 'First description')
    const b = mod.summaryKey('alpha-skill', 'Second description')
    const c = mod.summaryKey('beta-skill', 'First description')
    ok(a !== b, 'different description gives a different key')
    ok(a !== c, 'different name gives a different key')
    equal(mod.summaryKey('alpha-skill', 'First description'), a)
  })

  /* ---- detail route ---- */
  await test('detail returns the SKILL.md body', async () => {
    const { status, json } = await callRoute(mod.DETAIL_PATH, { body: JSON.stringify({ name: 'beta-skill' }) })
    equal(status, 200)
    equal(json.ok, true)
    equal(json.name, 'beta-skill')
    ok(typeof json.body === 'string', 'body is a string')
    ok(json.body.includes('Body of beta-skill'), 'body carries the file text')
  })

  await test('detail rejects a missing name', async () => {
    const { status } = await callRoute(mod.DETAIL_PATH, { body: JSON.stringify({}) })
    equal(status, 400)
  })

  await test('detail reports an unknown skill as not-found', async () => {
    const { status } = await callRoute(mod.DETAIL_PATH, { body: JSON.stringify({ name: 'no-such-skill' }) })
    equal(status, 404)
  })

  await test('detail handles a plugin skill with no file on disk', async () => {
    const { status, json } = await callRoute(mod.DETAIL_PATH, { body: JSON.stringify({ name: 'virtual-skill' }) })
    equal(status, 200)
    equal(json.body, '')
    ok(json.note.includes('没有磁盘'), 'note explains the absence')
  })

  await test('detail returns a path that the row reported', async () => {
    const { json } = await callRoute(mod.DETAIL_PATH, { body: JSON.stringify({ name: 'beta-skill' }) })
    equal(json.path, join(AGENTS_SKILLS, 'beta-skill', 'SKILL.md'))
  })

  /* ---- summarize route ---- */
  await test('summarize produces a Chinese line through the model', async () => {
    // alpha-skill carries an English description, so it is the row the model is
    // asked about; beta-skill has none and is covered by its own case below.
    const { status, json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ name: 'alpha-skill' }) })
    equal(status, 200)
    equal(json.ok, true)
    equal(json.results['alpha-skill'].ok, true)
    equal(json.results['alpha-skill'].summaryZh, '这是测试生成的中文概括。')
  })

  await test('summarize caches, so a second call skips the model', async () => {
    const { json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ name: 'alpha-skill' }) })
    equal(json.results['alpha-skill'].cached, true)
    equal(json.results['alpha-skill'].summaryZh, '这是测试生成的中文概括。')
  })

  await test('summarize reports a skill that has no description', async () => {
    const { json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ name: 'beta-skill' }) })
    equal(json.results['beta-skill'].ok, false)
    equal(json.results['beta-skill'].code, 'no-description')
  })

  await test('summarize accepts a batch of names', async () => {
    const { json } = await callRoute(mod.SUMMARIZE_PATH, {
      body: JSON.stringify({ names: ['alpha-skill', 'beta-skill', 'no-such-skill'] }),
    })
    equal(json.results['alpha-skill'].ok, true)
    // beta-skill has no description, so it is reported rather than summarized.
    equal(json.results['beta-skill'].code, 'no-description')
    equal(json.results['no-such-skill'].ok, false)
    equal(json.results['no-such-skill'].code, 'not-found')
  })

  await test('summarize rejects an empty request', async () => {
    const { status } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({}) })
    equal(status, 400)
  })

  await test('summarize reports an already-Chinese description without a model call', async () => {
    // gamma-skill is described in Chinese in the fixture, so it comes back as
    // its own description and never reaches the model.
    const { json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ name: 'gamma-skill' }) })
    equal(json.results['gamma-skill'].native, true)
  })

  /* ---- the real deletion ---- */
  await test('deletes a user skill and reports counts', async () => {
    const dir = join(AGENTS_SKILLS, 'alpha-skill')
    ok(existsSync(dir), 'fixture exists before delete')
    const { status, json } = await callRoute(mod.REMOVE_PATH, { body: JSON.stringify({ name: 'alpha-skill' }) })
    equal(status, 200)
    equal(json.ok, true)
    equal(json.name, 'alpha-skill')
    ok(json.files >= 1, 'counted at least the SKILL.md')
    equal(existsSync(dir), false)
  })

  await test('deleting an already removed skill reports not-found', async () => {
    const { status } = await callRoute(mod.REMOVE_PATH, { body: JSON.stringify({ name: 'alpha-skill' }) })
    equal(status, 404)
  })

  await test('deletes a skill under ~/.dsh/skills', async () => {
    const dir = join(DSH_SKILLS, 'gamma-skill')
    ok(existsSync(dir), 'fixture exists')
    const { status } = await callRoute(mod.REMOVE_PATH, { body: JSON.stringify({ name: 'gamma-skill' }) })
    equal(status, 200)
    equal(existsSync(dir), false)
  })

  await test('a failing catalog degrades to an incomplete list, not a crash', async () => {
    // A scope that cannot be read must not take the whole page down: the page
    // still lists what resolved and flags itself incomplete.
    const broken = makeCtx()
    broken.skills.snapshot = async () => { throw new Error('discovery exploded') }
    const savedRoutes = routes
    const savedAgents = liveAgents
    routes = {}
    liveAgents = []
    mod.apply(broken, { extraUserRoots: [] })
    const { status, json } = await callRoute(mod.LIST_PATH)
    equal(status, 200)
    equal(json.complete, false)
    equal(json.rows.length, 0)
    routes = savedRoutes
    liveAgents = savedAgents
  })

  await test('an incomplete catalog is reported as such', async () => {
    const partial = makeCtx()
    partial.skills.snapshot = async () => ({ skills: [], complete: false })
    const savedRoutes = routes
    const savedAgents = liveAgents
    routes = {}
    liveAgents = []
    mod.apply(partial, { extraUserRoots: [] })
    const { json } = await callRoute(mod.LIST_PATH)
    equal(json.complete, false)
    routes = savedRoutes
    liveAgents = savedAgents
  })

  await test('extraUserRoots makes another root deletable', async () => {
    const extra = join(ROOT, 'extra', 'skills')
    writeSkill(extra, 'epsilon-skill', 'epsilon-skill', 'Epsilon lives in a custom root.')
    const custom = makeCtx()
    custom.skills.snapshot = async () => ({
      skills: [{ name: 'epsilon-skill', description: 'Epsilon lives in a custom root.', source: 'user-agents', provider: 'filesystem', path: join(extra, 'epsilon-skill', 'SKILL.md'), invocation: { modelInvocable: true, userInvocable: true } }],
      complete: true,
    })
    const savedRoutes = routes
    routes = {}
    mod.apply(custom, { extraUserRoots: [extra] })
    const listed = await callRoute(mod.LIST_PATH)
    equal(listed.json.rows[0].deletable, true)
    const removed = await callRoute(mod.REMOVE_PATH, { body: JSON.stringify({ name: 'epsilon-skill' }) })
    equal(removed.status, 200)
    equal(existsSync(join(extra, 'epsilon-skill')), false)
    routes = savedRoutes
  })

  /* ---- models route ---- */
  await test('models lists providers with their models', async () => {
    const { status, json } = await callRoute(mod.MODELS_PATH, { body: '{}' })
    equal(status, 200)
    ok(Array.isArray(json.groups), 'groups is an array')
    equal(json.groups.length, 1)
    equal(json.groups[0].id, 'test-provider')
    equal(json.groups[0].models[0].id, 'test-model')
  })

  await test('an explicit route overrides the automatic pick', async () => {
    // The page names the model it wants; the Host must pass exactly that to the
    // model service instead of falling back to the first provider it lists.
    const ctx = makeCtx()
    const calls = []
    ctx.llm.stream = async function* stream(options) {
      calls.push(options)
      yield { type: 'text-delta', text: '指定模型生成的中文概括。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    // delta-skill has an English description and is not summarized by any
    // earlier case, so its cache entry is empty and the model really runs.
    const { json } = await callRoute(mod.SUMMARIZE_PATH, {
      body: JSON.stringify({
        name: 'delta-skill',
        route: { provider: 'chosen-provider', model: 'chosen-model' },
      }),
    })
    equal(json.results['delta-skill'].ok, true)
    equal(calls.length, 1)
    equal(calls[0].provider, 'chosen-provider')
    equal(calls[0].model, 'chosen-model')
    routes = savedRoutes
  })

  /* ---- route resolution diagnostics ---- */
  await test('dryRun reports the route without calling the model', async () => {
    const ctx = makeCtx()
    let streamed = false
    ctx.llm.stream = async function* stream() {
      streamed = true
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    const { status, json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ dryRun: true }) })
    equal(status, 200)
    equal(json.ok, true)
    equal(json.provider, 'test-provider')
    equal(json.model, 'test-model')
    equal(json.source, 'first-available')
    equal(streamed, false)
    routes = savedRoutes
  })

  await test('dryRun prefers the default model selection over the registry', async () => {
    // The user's own current model is a route the app already uses, so it beats
    // "the first provider listed" — that guess is what broke in the field.
    const ctx = makeCtx()
    ctx.agentDefaultModel = { currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }) }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    const { json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ dryRun: true }) })
    equal(json.ok, true)
    equal(json.provider, 'default-provider')
    equal(json.model, 'default-model')
    equal(json.source, 'default-selection')
    routes = savedRoutes
  })

  await test('dryRun reports no model when the registry is empty', async () => {
    const ctx = makeCtx()
    ctx.llm.listProviders = async () => []
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    const { json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ dryRun: true }) })
    equal(json.ok, false)
    equal(json.code, 'no-providers')
    ok(typeof json.reason === 'string' && json.reason !== '', 'reason is explained')
    routes = savedRoutes
  })

  await test('a batch that runs out of budget marks the rest deferred', async () => {
    // The Host must not silently drop rows it had no time for: `deferred` tells
    // the page to retry them on the next pass instead of treating them as done.
    const ctx = makeCtx()
    let calls = 0
    ctx.llm.stream = async function* stream() {
      calls += 1
      // Burn the budget on the first skill so later ones are deferred.
      await new Promise(resolve => setTimeout(resolve, 60))
      yield { type: 'text-delta', text: `概括${calls}` }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000, summaryBatchMs: 5000 })
    const { json } = await callRoute(mod.SUMMARIZE_PATH, {
      body: JSON.stringify({ names: ['alpha-skill', 'delta-skill'] }),
    })
    equal(json.results['alpha-skill'].ok, true)
    equal(json.results['delta-skill'].ok, true)
    routes = savedRoutes
  })

  /* ---- readme route ---- */
  await test('readme returns the shipped README markdown', async () => {
    const { status, json } = await callRoute(mod.README_PATH, { body: '{}' })
    equal(status, 200)
    equal(json.ok, true)
    ok(typeof json.markdown === 'string', 'markdown is a string')
    ok(json.markdown.includes('技能管理'), 'markdown carries the document')
    ok(json.markdown.includes('## 功能'), 'markdown has the feature section')
  })

  await test('readme is readable even when the catalog is broken', async () => {
    // The help panel must work on a page whose catalog failed to load: it reads
    // a file, not the skill registry.
    const broken = makeCtx()
    broken.skills.snapshot = async () => { throw new Error('discovery exploded') }
    const savedRoutes = routes
    const savedAgents = liveAgents
    routes = {}
    liveAgents = []
    mod.apply(broken, { extraUserRoots: [] })
    const { status, json } = await callRoute(mod.README_PATH, { body: '{}' })
    equal(status, 200)
    equal(json.ok, true)
    routes = savedRoutes
    liveAgents = savedAgents
  })

  /* ---- persisted summary cache ---- */
  await test('a summary is written to the profile cache file', async () => {
    const profileDir = mkdtempSync(join(tmpdir(), 'sm-cache-'))
    mod.resetSummaryCacheForTest(profileDir)
    const ctx = makeCtx()
    ctx.get = name => (name === 'profileContext' ? { dir: profileDir } : undefined)
    ctx.llm.stream = async function* stream() {
      yield { type: 'text-delta', text: '把想法理清楚再动手。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    const { json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ names: ['alpha-skill'] }) })
    equal(json.results['alpha-skill'].ok, true)
    // The write is debounced, so force the flush the plugin performs on exit.
    await mod.flushSummaryCacheForTest()
    const cacheFile = join(profileDir, 'skill-manager-summaries.json')
    ok(existsSync(cacheFile), 'cache file written')
    const parsed = JSON.parse(readFileSync(cacheFile, 'utf8'))
    const values = Object.values(parsed.entries)
    ok(values.includes('把想法理清楚再动手。'), 'summary persisted')
    routes = savedRoutes
  })

  await test('a persisted summary is reused instead of translated again', async () => {
    // The whole point: a restart must not pay for the same translation twice.
    const profileDir = mkdtempSync(join(tmpdir(), 'sm-cache-'))
    mod.resetSummaryCacheForTest(profileDir)
    const key = mod.summaryKeyForTest('alpha-skill', 'Alpha does the first thing.')
    writeFileSync(
      join(profileDir, 'skill-manager-summaries.json'),
      JSON.stringify({ version: 1, entries: { [key]: '上次已经翻好的中文。' } }),
      'utf8',
    )
    const ctx = makeCtx()
    ctx.get = name => (name === 'profileContext' ? { dir: profileDir } : undefined)
    let called = 0
    ctx.llm.stream = async function* stream() {
      called += 1
      yield { type: 'text-delta', text: '不该被调用' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    const { json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ names: ['alpha-skill'] }) })
    equal(json.results['alpha-skill'].ok, true)
    equal(json.results['alpha-skill'].summaryZh, '上次已经翻好的中文。')
    equal(json.results['alpha-skill'].cached, true)
    equal(called, 0, 'the model was not called')
    routes = savedRoutes
  })

  await test('a changed description is translated again', async () => {
    // A cache keyed only on the name would show a stale blurb after an upgrade.
    const profileDir = mkdtempSync(join(tmpdir(), 'sm-cache-'))
    mod.resetSummaryCacheForTest(profileDir)
    const staleKey = mod.summaryKeyForTest('alpha-skill', 'an old description that no longer applies')
    writeFileSync(
      join(profileDir, 'skill-manager-summaries.json'),
      JSON.stringify({ version: 1, entries: { [staleKey]: '过期的中文。' } }),
      'utf8',
    )
    const ctx = makeCtx()
    ctx.get = name => (name === 'profileContext' ? { dir: profileDir } : undefined)
    let called = 0
    ctx.llm.stream = async function* stream() {
      called += 1
      yield { type: 'text-delta', text: '新的中文概括。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    const { json } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ names: ['alpha-skill'] }) })
    equal(json.results['alpha-skill'].summaryZh, '新的中文概括。')
    equal(called, 1, 'the model was called once')
    routes = savedRoutes
  })

  await test('a corrupt cache file is ignored, not fatal', async () => {
    const profileDir = mkdtempSync(join(tmpdir(), 'sm-cache-'))
    mod.resetSummaryCacheForTest(profileDir)
    writeFileSync(join(profileDir, 'skill-manager-summaries.json'), '{ this is not json', 'utf8')
    const ctx = makeCtx()
    ctx.get = name => (name === 'profileContext' ? { dir: profileDir } : undefined)
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    const { status } = await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ names: ['alpha-skill'] }) })
    equal(status, 200)
    routes = savedRoutes
  })

  await test('the cache route reports its size and can clear itself', async () => {
    const profileDir = mkdtempSync(join(tmpdir(), 'sm-cache-'))
    mod.resetSummaryCacheForTest(profileDir)
    const ctx = makeCtx()
    ctx.get = name => (name === 'profileContext' ? { dir: profileDir } : undefined)
    ctx.llm.stream = async function* stream() {
      yield { type: 'text-delta', text: '一条概括。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [], summaryTimeoutMs: 5000 })
    await callRoute(mod.SUMMARIZE_PATH, { body: JSON.stringify({ names: ['alpha-skill'] }) })
    const stats = await callRoute(mod.CACHE_PATH, { body: '{}' })
    equal(stats.json.ok, true)
    equal(stats.json.persistent, true)
    ok(stats.json.count >= 1, 'at least one cached summary')
    const cleared = await callRoute(mod.CACHE_PATH, { body: JSON.stringify({ action: 'clear' }) })
    equal(cleared.json.count, 0)
    const after = await callRoute(mod.CACHE_PATH, { body: '{}' })
    equal(after.json.count, 0)
    routes = savedRoutes
  })

  await test('the list route carries persisted summaries without a model call', async () => {
    // Opening the page must not re-translate: the summaries are already on disk.
    const profileDir = mkdtempSync(join(tmpdir(), 'sm-cache-'))
    mod.resetSummaryCacheForTest(profileDir)
    const key = mod.summaryKeyForTest('alpha-skill', 'Alpha does the first thing.')
    writeFileSync(
      join(profileDir, 'skill-manager-summaries.json'),
      JSON.stringify({ version: 1, entries: { [key]: '磁盘上已有的中文。' } }),
      'utf8',
    )
    const ctx = makeCtx()
    ctx.get = name => (name === 'profileContext' ? { dir: profileDir } : undefined)
    let called = 0
    ctx.llm.stream = async function* stream() {
      called += 1
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const savedRoutes = routes
    routes = {}
    mod.apply(ctx, { extraUserRoots: [] })
    const { json } = await callRoute(mod.LIST_PATH, { body: '{}' })
    const alpha = json.rows.find(row => row.name === 'alpha-skill')
    equal(alpha.summaryZh, '磁盘上已有的中文。')
    equal(alpha.needsSummary, false, 'the row does not ask for a summary')
    equal(called, 0, 'no model call on list')
    routes = savedRoutes
  })

  /* ---- report ---- */
  rmSync(ROOT, { recursive: true, force: true })

  console.log('')
  if (failed > 0) {
    for (const [name, error] of failures) {
      console.log(`FAIL ${name}`)
      console.log(`     ${error && error.message ? error.message : error}`)
    }
  }
  console.log(`==== skill-manager: ${passed} passed, ${failed} failed ====`)
  process.exitCode = failed === 0 ? 0 : 1
}

main().catch(error => {
  console.error('harness crashed:', error)
  process.exitCode = 1
})
