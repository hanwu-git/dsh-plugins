/**
 * @local/verify-new — Host half.
 *
 * Four routes behind the connection trust fence:
 * - POST /verify-new/scan    — enumerate installed plugins, query latest,
 *                              classify verdict, fetch changelog; NDJSON stream.
 * - POST /verify-new/models  — model catalog for the AI-analysis selector
 *                              (ctx.llm.listProviders + listModels, no session).
 * - POST /verify-new/analyze — one plugin's diff + changelog through the model.
 * - POST /verify-new/report  — render the Markdown report and write it to disk.
 * - POST /verify-new/open    — hand a report path to the OS default opener.
 *
 * The scan is read-only and side-effect free; the report write is the only
 * filesystem mutation, confined to the configured reportsDir. The open route
 * spawns a detached OS opener and confines the target to reportsDir.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join, dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import z from '@deepseek-ai/schemastery'

export const SCAN_PATH = '/verify-new/scan'
export const PLUGINS_PATH = '/verify-new/plugins'
export const MODELS_PATH = '/verify-new/models'
export const ANALYZE_PATH = '/verify-new/analyze'
export const REPORT_PATH = '/verify-new/report'
export const OPEN_PATH = '/verify-new/open'
export const UPDATE_PATH = '/verify-new/update'
export const UPDATABLE_PATH = '/verify-new/updatable'

export const inject = ['webServer', 'connection', 'llm']

const MAX_BODY_BYTES = 256 * 1024
const MAX_CHANGELOG_BYTES = 8 * 1024
const OWN_INDEX_URL = 'https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/index.json'
const NPM_REGISTRY = 'https://registry.npmjs.org'

export const Config = z.object({
  /**
   * Where the Markdown report is written. Empty means `<profile>/verify-new-reports`,
   * resolved at runtime: a published plugin cannot carry one machine's absolute
   * path, and a relative default would land in the process working directory.
   */
  reportsDir: z.string().default(''),
  /** Scan-result cache lifetime, minutes. */
  cacheTtlMin: z.number().default(60).volatile(),
  /** Polite delay between registry queries, milliseconds. */
  requestDelayMs: z.number().default(300).volatile(),
  /** Single AI-analysis call timeout, milliseconds. */
  analyzeTimeoutMs: z.number().default(120000).volatile(),
})

/* ------------------------------------------------------------------ *
 * Small utilities
 * ------------------------------------------------------------------ */

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readBoundedBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * The directory reports are written to.
 *
 * An explicit `reportsDir` wins. Otherwise reports go under the profile, which
 * is per-machine and always writable by the user running DSH.
 */
function resolveReportsDir(ctx, config) {
  const configured = typeof config?.reportsDir === 'string' ? config.reportsDir.trim() : ''
  if (configured) return configured
  return join(resolveProfileDir(ctx), 'verify-new-reports')
}

/**
 * Whether a target path stays inside the configured reports directory.
 * Both sides are resolved first so `..` traversal cannot escape the root
 * before the prefix check runs.
 */
function isInsideReportsDir(target, reportsDir) {
  const root = resolve(reportsDir)
  const resolved = resolve(target)
  return resolved === root || resolved.startsWith(root + sep)
}

/**
 * Resolve the profile root that owns this plugin.
 *
 * `DSH_PROFILE_DIR` is injected into shell-call environments only, NOT into
 * the Host process — the profile context service carries the same directory at
 * runtime, so it wins. The env var and the walk-up below are fallbacks for
 * harnesses without the service.
 */
function resolveProfileDir(ctx) {
  try {
    const profile = ctx?.get?.('profileContext')
    if (profile && profile.dir) return profile.dir
  } catch { /* service unavailable */ }
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    try {
      const j = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      if (j.dsh && j.dsh.profile) return dir
    } catch { /* not a profile root yet */ }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return dirname(fileURLToPath(import.meta.url))
}

/**
 * Resolve the running host DSH version, best effort.
 *
 * The launcher hands every profile its `installAnchor`: the absolute path of
 * the dsh app's own `package.json`. In Desktop that file lives inside
 * `app.asar`, so `profileDir/node_modules/@deepseek-ai/dsh/package.json` does
 * NOT exist — the old lookup always returned undefined and every
 * `engines.dsh` check degraded to "未知，未阻断".
 */
function resolveHostDshVersion(ctx) {
  try {
    if (ctx?.app?.version) return String(ctx.app.version)
  } catch { /* ignore */ }
  try {
    if (ctx?.version) return String(ctx.version)
  } catch { /* ignore */ }
  const candidates = []
  try {
    const anchor = ctx?.get?.('profileContext')?.installAnchor
    if (typeof anchor === 'string' && anchor) candidates.push(anchor)
  } catch { /* service unavailable */ }
  // Shell-only fallback: the launcher exports this to spawned shells, not to
  // the Host process, so it is a last resort rather than the primary source.
  if (process.env.DSH_INSTALL_DIR) candidates.push(join(process.env.DSH_INSTALL_DIR, 'package.json'))
  candidates.push(join(resolveProfileDir(ctx), 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  for (const file of candidates) {
    try {
      const pj = JSON.parse(readFileSync(file, 'utf8'))
      if (pj.version) return String(pj.version)
    } catch { /* try the next candidate */ }
  }
  return undefined
}

/* ------------------------------------------------------------------ *
 * Semver
 * ------------------------------------------------------------------ */

function parseSemver(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim())
  if (!m) return null
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || null }
}

function cmpSemver(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return null
  for (const k of ['major', 'minor', 'patch']) {
    if (pa[k] !== pb[k]) return pa[k] > pb[k] ? 1 : -1
  }
  if (pa.pre === null && pb.pre !== null) return 1
  if (pa.pre !== null && pb.pre === null) return -1
  if (pa.pre === pb.pre) return 0
  return pa.pre > pb.pre ? 1 : -1
}

/** Satisfies an AND-comparator range such as `>=0.2.2-0 <0.3.0`. */
function satisfiesRange(version, range) {
  if (!range) return true
  const tokens = String(range).trim().split(/\s+/).filter(Boolean)
  for (const tok of tokens) {
    const m = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(tok)
    if (!m) return false
    const op = m[1] || '='
    const c = cmpSemver(version, m[2])
    if (c === null) return false
    if (op === '>=' && c < 0) return false
    if (op === '<=' && c > 0) return false
    if (op === '>' && c <= 0) return false
    if (op === '<' && c >= 0) return false
    if (op === '=' && c !== 0) return false
    if (op === '^') {
      if (c < 0) return false
      const pv = parseSemver(version)
      const pt = parseSemver(m[2])
      if (!pv || !pt || pv.major !== pt.major) return false
    }
    if (op === '~') {
      if (c < 0) return false
      const pv = parseSemver(version)
      const pt = parseSemver(m[2])
      if (!pv || !pt || pv.major !== pt.major || pv.minor !== pt.minor) return false
    }
  }
  return true
}

/** The three-tier verdict from the rule engine. */
function classifyVerdict(current, latest, engine) {
  if (latest === null || latest === undefined) return { verdict: 'fail', reason: '查询最新版本失败' }
  if (current === latest) return { verdict: 'none', reason: '已是最新版本' }
  const c = cmpSemver(current, latest)
  if (c === null) return { verdict: 'opt', reason: '版本号无法解析，按可选处理' }
  // The "latest" reported by the registry is older than what is installed
  // (common with prerelease versions where npm's latest tag lags behind).
  // There is nothing to upgrade to — treat it as up-to-date, not optional.
  if (c > 0) return { verdict: 'none', reason: '查询到的最新版低于本地版本，无需升级' }
  const lp = parseSemver(latest)
  if (lp && lp.pre) return { verdict: 'hold', reason: '目标版本为预发布（rc/alpha/beta）' }
  if (engine && engine.ok === false) return { verdict: 'hold', reason: engine.note || 'engines.dsh 与当前宿主不兼容' }
  const cp = parseSemver(current)
  if (cp && lp && cp.major !== lp.major) return { verdict: 'sug', reason: '主版本升级，可能含破坏性变更' }
  if (cp && lp && cp.minor !== lp.minor) return { verdict: 'sug', reason: '次版本升级' }
  return { verdict: 'opt', reason: '补丁版本升级' }
}

/* ------------------------------------------------------------------ *
 * Latest-version sources
 * ------------------------------------------------------------------ */

async function npmLatest(name) {
  const res = await fetch(`${NPM_REGISTRY}/${encodeURIComponent(name)}/latest`, {
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`npm registry HTTP ${res.status}`)
  const j = await res.json()
  return { version: j.version, engines: j.engines }
}

async function gitLatest(ownerRepo) {
  for (const branch of ['main', 'master']) {
    const url = `https://raw.githubusercontent.com/${ownerRepo}/${branch}/package.json`
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' } })
      if (res.ok) {
        const j = await res.json()
        return { version: j.version, engines: j.engines }
      }
    } catch { /* try next branch */ }
  }
  throw new Error('GitHub 查询失败（未找到 package.json）')
}

/** Fetch our own published index once; map name -> { latest, engines, directory }. */
async function fetchOwnIndex() {
  const res = await fetch(OWN_INDEX_URL, { headers: { accept: 'application/json' } })
  if (!res.ok) return null
  const j = await res.json()
  const map = new Map()
  for (const p of j.plugins || []) {
    const latest = p['dist-tags']?.latest ?? p.distTags?.latest
    if (!latest) continue
    const ver = (p.versions || []).find(v => v.version === latest)
    map.set(p.name, {
      latest,
      engines: ver?.engines,
      directory: p.repository?.directory,
    })
  }
  return map
}

/* ------------------------------------------------------------------ *
 * Changelog
 * ------------------------------------------------------------------ */

async function fetchChangelog(source, name, latest, ownDir) {
  let url = null
  if (source === 'npm') {
    url = `https://unpkg.com/${encodeURIComponent(name)}@${encodeURIComponent(latest)}/CHANGELOG.md`
  } else if (source === 'git') {
    url = `https://raw.githubusercontent.com/${name}/main/CHANGELOG.md`
    if (!url) return null
  } else if (source === 'own') {
    if (ownDir) url = `https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/${ownDir}/CHANGELOG.md`
  }
  if (!url) return null
  try {
    const res = await fetch(url, { headers: { accept: 'text/plain' } })
    if (!res.ok) return null
    const text = await res.text()
    return text.slice(0, MAX_CHANGELOG_BYTES)
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ *
 * Plugin metadata: description + local-modification detection
 * ------------------------------------------------------------------ */

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

/**
 * Resolve a plugin's primary purpose for the report. Prefers the locally
 * installed package.json; falls back to the published manifest when the local
 * copy has no description.
 */
async function fetchPluginDescription(plugin, profileDir) {
  try {
    const local = JSON.parse(await readFile(join(profileDir, 'node_modules', plugin.name, 'package.json'), 'utf8'))
    if (local.description) return local.description.slice(0, 400)
  } catch { /* fall through to remote */ }
  const source = classifySource(plugin.spec, plugin.name)
  let url = null
  if (source === 'npm' || source === 'official') {
    url = `https://unpkg.com/${encodeURIComponent(plugin.name)}/package.json`
  } else if (source === 'git') {
    url = `https://raw.githubusercontent.com/${plugin.spec.replace(/^github:/, '')}/main/package.json`
  }
  if (!url) return null
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } })
    if (!res.ok) return null
    const j = await res.json()
    return typeof j.description === 'string' ? j.description.slice(0, 400) : null
  } catch {
    return null
  }
}

/**
 * Decide whether this plugin has been modified on this machine (local patches,
 * hand-edits, local development). The verdict is a key input to the AI upgrade
 * analysis: a patched plugin usually needs its patches re-applied after upgrade.
 *
 * Strategy:
 * - `link:`/own local packages are inherently local → modified.
 * - Otherwise compare the local files against the published package: read the
 *   local `files` manifest, hash each core JS entry against the same file from
 *   the published source (unpkg / GitHub raw). Any mismatch → modified.
 * The comparison is bounded (max MAX_PROBE_FILES files) and polite (serial +
 * delay) so a full scan stays reasonable.
 */
const MAX_PROBE_FILES = 8

async function detectLocalModification(plugin, profileDir, delayMs) {
  const source = classifySource(plugin.spec, plugin.name)
  if (source === 'local' || source === 'own') {
    return { modified: true, note: '本地开发/自有插件，视为已修改' }
  }
  let files = []
  try {
    const pj = JSON.parse(await readFile(join(profileDir, 'node_modules', plugin.name, 'package.json'), 'utf8'))
    files = (Array.isArray(pj.files) ? pj.files : [])
      .filter(f => /\.(js|cjs|mjs)$/.test(f))
      .slice(0, MAX_PROBE_FILES)
  } catch {
    return { modified: null, note: '无法读取插件文件清单' }
  }
  if (files.length === 0) return { modified: null, note: '无可比对的核心文件' }
  const base = source === 'git'
    ? `https://raw.githubusercontent.com/${plugin.spec.replace(/^github:/, '')}/main/`
    : `https://unpkg.com/${encodeURIComponent(plugin.name)}/`
  let checked = 0
  let anyDiff = false
  for (const f of files) {
    const localPath = join(profileDir, 'node_modules', plugin.name, f)
    try {
      const localBuf = await readFile(localPath)
      const localHash = sha256(localBuf)
      try {
        const res = await fetch(base + f, { headers: { accept: '*/*' } })
        if (res.ok) {
          const remoteBuf = Buffer.from(await res.arrayBuffer())
          if (sha256(remoteBuf) !== localHash) anyDiff = true
          checked++
        }
      } catch { /* skip this file */ }
    } catch { /* local file missing */ }
    await new Promise(r => setTimeout(r, delayMs))
  }
  if (checked === 0) return { modified: null, note: '官方源比对失败，无法判定' }
  return {
    modified: anyDiff,
    note: anyDiff ? '本机文件与官方版本不一致（可能打过补丁或手改）' : '与官方版本一致，未修改',
  }
}

/* ------------------------------------------------------------------ *
 * Plugin enumeration + scan
 * ------------------------------------------------------------------ */

async function enumeratePlugins(profileDir, include) {
  const pjPath = join(profileDir, 'package.json')
  let deps = {}
  try {
    deps = JSON.parse(await readFile(pjPath, 'utf8')).dependencies || {}
  } catch {
    return []
  }
  const plugins = []
  for (const [name, spec] of Object.entries(deps)) {
    if (Array.isArray(include) && include.length > 0 && !include.includes(name)) continue
    let installed = spec
    try {
      const nm = JSON.parse(await readFile(join(profileDir, 'node_modules', name, 'package.json'), 'utf8'))
      if (nm.version) installed = nm.version
    } catch { /* fall back to the declared spec */ }
    plugins.push({ name, spec, installed })
  }
  return plugins
}

function classifySource(spec, name) {
  const s = String(spec)
  if (s.startsWith('link:') || s.startsWith('file:')) return 'local'
  if (s.startsWith('github:')) return 'git'
  if (name.startsWith('@deepseek-ai/')) return 'official'
  return 'npm'
}

/**
 * Query the latest version for one plugin. Returns
 * { source, latest, engines, ownDir } or throws.
 */
async function queryLatest(plugin, ownIndex, cache, cacheTtlMs) {
  const name = plugin.name
  const cacheKey = `${name}@${plugin.spec}`
  if (cache.has(cacheKey) && Date.now() - cache.get(cacheKey).at < cacheTtlMs) {
    return cache.get(cacheKey).data
  }
  const source = classifySource(plugin.spec, name)
  let data
  if (source === 'local') {
    const own = ownIndex.get(name)
    if (own) {
      data = { source: 'own', latest: own.latest, engines: own.engines, ownDir: own.directory }
    } else {
      data = { source: 'local', latest: null, engines: undefined, ownDir: undefined }
    }
  } else if (source === 'git') {
    const ownerRepo = plugin.spec.replace(/^github:/, '')
    const r = await gitLatest(ownerRepo)
    data = { source: 'git', latest: r.version, engines: r.engines, ownDir: undefined }
  } else {
    const r = await npmLatest(name)
    data = { source: source === 'official' ? 'official' : 'npm', latest: r.version, engines: r.engines, ownDir: undefined }
  }
  cache.set(cacheKey, { at: Date.now(), data })
  return data
}

async function scanPlugin(plugin, ownIndex, cache, cacheTtlMs, config, hostVersion, delayMs, profileDir) {
  const result = {
    name: plugin.name,
    current: plugin.installed,
    source: classifySource(plugin.spec, plugin.name),
    latest: null,
    verdict: 'fail',
    reason: '',
    engine: null,
    changelog: null,
    description: null,
    modified: null,
    error: null,
  }
  try {
    // Primary purpose + local-modification state are independent of the
    // version query and always populated, so the report can describe every
    // plugin even when the latest-version lookup fails.
    result.description = await fetchPluginDescription(plugin, profileDir)
    result.modified = await detectLocalModification(plugin, profileDir, delayMs)
    const q = await queryLatest(plugin, ownIndex, cache, cacheTtlMs)
    result.source = q.source
    result.latest = q.latest
    result.engine = q.engines
    // engines.dsh compatibility against the host
    if (q.engines && q.engines.dsh) {
      if (hostVersion) {
        const ok = satisfiesRange(hostVersion, q.engines.dsh)
        result.engine = { dsh: q.engines.dsh, ok, note: ok ? null : `要求 ${q.engines.dsh}，当前宿主 ${hostVersion} 不满足` }
      } else {
        result.engine = { dsh: q.engines.dsh, ok: null, note: '宿主版本未知，未阻断' }
      }
    }
    const v = classifyVerdict(plugin.installed, q.latest, result.engine)
    result.verdict = v.verdict
    result.reason = v.reason
    if (v.verdict !== 'none' && v.verdict !== 'fail' && q.latest) {
      await new Promise(r => setTimeout(r, delayMs))
      result.changelog = await fetchChangelog(q.source, plugin.name, q.latest, q.ownDir)
    }
  } catch (error) {
    result.error = String(error?.message ?? error).slice(0, 300)
    result.verdict = 'fail'
    result.reason = '查询失败'
  }
  return result
}

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

export function apply(ctx, config) {
  const rejected = (req, res) => {
    const rejection = ctx.connection?.requestRejection?.(req)
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }

  const cacheTtlMs = Math.max(0, Number(config.cacheTtlMin) || 0) * 60 * 1000
  const delayMs = Math.max(0, Number(config.requestDelayMs) || 0)
  const analyzeTimeoutMs = Math.max(1000, Number(config.analyzeTimeoutMs) || 120000)
  const hostVersion = resolveHostDshVersion(ctx)
  const cache = new Map()
  let ownIndexPromise = null
  const getOwnIndex = () => {
    if (!ownIndexPromise) {
      ownIndexPromise = fetchOwnIndex().catch(() => null)
    }
    return ownIndexPromise
  }

  /* ---- scan: NDJSON stream ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SCAN_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }
      let parsed = {}
      try {
        parsed = JSON.parse(text || '{}')
      } catch {
        sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON' })
        return
      }
      const include = Array.isArray(parsed.include) ? parsed.include : []
      const profileDir = resolveProfileDir(ctx)
      const plugins = await enumeratePlugins(profileDir, include)
      const ownIndex = (await getOwnIndex()) || new Map()
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      const started = Date.now()
      for (const plugin of plugins) {
        const row = await scanPlugin(plugin, ownIndex, cache, cacheTtlMs, config, hostVersion, delayMs, profileDir)
        res.write(JSON.stringify(row) + '\n')
      }
      const summary = {
        type: 'summary',
        at: Date.now(),
        elapsedMs: Date.now() - started,
        hostVersion: hostVersion || '未知',
        total: plugins.length,
      }
      res.write(JSON.stringify(summary) + '\n')
      res.end()
    },
  }), 'verify-new: POST scan')

  /* ---- plugins: local inventory only (no network), for the selection list ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PLUGINS_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }
      let parsed = {}
      try {
        parsed = JSON.parse(text || '{}')
      } catch {
        sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON' })
        return
      }
      const include = Array.isArray(parsed.include) ? parsed.include : []
      const profileDir = resolveProfileDir(ctx)
      const plugins = await enumeratePlugins(profileDir, include)
      const rows = plugins.map(p => ({
        name: p.name,
        installed: p.installed,
        source: classifySource(p.spec, p.name),
      }))
      sendJson(res, 200, { rows, hostVersion: hostVersion || '未知' })
    },
  }), 'verify-new: POST plugins')

  /* ---- models: model catalog for the selector ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: MODELS_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const llm = ctx.llm
      if (!llm || typeof llm.listProviders !== 'function') {
        sendJson(res, 502, { code: 'no-llm', message: 'Host LLM 服务不可用' })
        return
      }
      try {
        const providers = await llm.listProviders()
        const groups = []
        for (const p of providers) {
          const pid = p.id ?? p.providerId ?? p.name
          if (!pid) continue
          let models = []
          try {
            const listed = await llm.listModels(pid)
            models = (listed || []).map(m => ({ id: m.id, name: m.name || m.id }))
          } catch { /* provider lists models lazily; keep empty group */ }
          groups.push({ id: pid, label: p.label || p.name || pid, models })
        }
        sendJson(res, 200, { groups })
      } catch (error) {
        sendJson(res, 502, { code: 'catalog-failed', message: String(error?.message ?? error).slice(0, 300) })
      }
    },
  }), 'verify-new: POST models')

  /* ---- analyze: one plugin through the model ---- */
  const ANALYZE_SYSTEM = [
    '你是 DSH 插件的升级评估助手。请全程用中文输出所有文字字段。',
    '输入是某个插件的原始功能描述、当前版本、最新版本、本机是否被修改过、以及升级日志（CHANGELOG）原文。',
    '任务：',
    '1. 根据功能描述，用中文写一段简洁准确的「功能说明」（feature），讲清这个插件做什么、解决什么问题；',
    '2. 逐条读懂升级日志里实际改了什么（新增、修复、破坏性变更、配置/依赖变化），结合本机是否被修改过，综合判断「是否值得升级」，不要只比较版本号大小；',
    '3. 用中文写一段「升级日志总结」（changelogSummary），概括新版主要变化；',
    '4. 若本机打过补丁或手改过，在风险里提示「升级后需重新应用本地改动」；',
    '5. 若日志为空或无法获取，据实说明，不要编造。',
    '只输出一个 JSON 对象，不要任何多余文字：{"feature":"中文功能说明","verdict":"建议升级|可选升级|暂缓","changelogSummary":"中文升级日志总结","reasons":["中文理由"],"risks":["中文风险"],"summary":"中文一句话结论"}。',
    'verdict 只能是「建议升级」「可选升级」「暂缓」三者之一；所有文字字段必须是中文。',
  ].join('\n')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ANALYZE_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }
      let parsed
      try {
        parsed = JSON.parse(text || '{}')
      } catch {
        sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON' })
        return
      }
      const route = parsed.route
      const plugin = parsed.plugin
      if (!route || !route.provider || !route.model) {
        sendJson(res, 400, { code: 'bad-request', message: '缺少 model route（provider/model）' })
        return
      }
      if (!plugin || !plugin.name) {
        sendJson(res, 400, { code: 'bad-request', message: '缺少 plugin 信息' })
        return
      }
      const llm = ctx.llm
      if (!llm || typeof llm.stream !== 'function') {
        sendJson(res, 502, { code: 'no-llm', message: 'Host LLM 服务不可用（stream）' })
        return
      }
      const userContent = [
        '请用中文分析以下插件（所有输出字段用中文）：',
        `插件名：${plugin.name}`,
        `原始功能描述：${plugin.description || '（未提供，请根据插件名与升级日志合理推断）'}`,
        `当前版本：${plugin.current}`,
        `最新版本：${plugin.latest}`,
        `本机插件是否被修改过：${plugin.modified ? (plugin.modified.modified ? '是（' + (plugin.modified.note || '已修改') + '）' : '否（' + (plugin.modified.note || '与官方一致') + '）') : '未知'}`,
        '升级日志（CHANGELOG）原文：',
        plugin.changelog || '（未取到升级日志）',
      ].join('\n')
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('timeout')), analyzeTimeoutMs)
      let textOut = ''
      try {
        // `ctx.llm.stream()` yields the documented `StreamChunk` union:
        // `text-delta` carries `.text` (NOT `.delta`), failures arrive as a
        // terminal `finish` whose `reason.kind` is `error`/`aborted`, and the
        // request-level system prompt field is `system` (NOT `systemPrompt`).
        // Getting any of the three wrong produced `undefinedundefined…`.
        const options = {
          provider: route.provider,
          model: route.model,
          messages: [{ role: 'user', content: [{ type: 'text', text: userContent }] }],
          system: ANALYZE_SYSTEM,
          signal: controller.signal,
        }
        if (route.reasoningEffort) options.reasoningEffort = route.reasoningEffort
        let finish = null
        for await (const chunk of llm.stream(options)) {
          if (chunk.type === 'text-delta') textOut += chunk.text ?? chunk.delta ?? ''
          else if (chunk.type === 'reasoning-delta') { /* thinking text is not the answer */ }
          else if (chunk.type === 'finish') finish = chunk.reason
        }
        if (finish === null) throw new Error('模型流在 finish 前结束（未收到终止块）')
        if (finish.kind === 'error' || finish.kind === 'aborted') {
          const failure = finish.failure || {}
          const err = new Error(failure.message || `模型流以 ${finish.kind} 终止`)
          err.code = failure.code
          throw err
        }
        if (finish.kind === 'max-tokens') throw new Error('模型输出达到 maxTokens 上限，JSON 被截断；请换用输出上限更高的模型')
      } catch (error) {
        const aborted = controller.signal.aborted
        sendJson(res, aborted ? 504 : 502, {
          code: aborted ? 'timeout' : 'model-failed',
          message: String(error?.message ?? error).slice(0, 400),
        })
        return
      } finally {
        clearTimeout(timer)
      }
      if (textOut.trim() === '') {
        sendJson(res, 502, { code: 'empty-result', message: '模型返回了空文本（可能被内容策略拦截或路由无输出）' })
        return
      }
      const parsedJson = parseJsonBlock(textOut)
      if (parsedJson === null) {
        sendJson(res, 200, { ok: true, raw: textOut.slice(0, 4000), parsed: null, note: '模型未返回合法 JSON，仅保留原文' })
        return
      }
      sendJson(res, 200, { ok: true, parsed: normalizeAnalysis(parsedJson) })
    },
  }), 'verify-new: POST analyze')

  /* ---- report: render Markdown and write to disk ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REPORT_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }
      let parsed
      try {
        parsed = JSON.parse(text || '{}')
      } catch {
        sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON' })
        return
      }
      const rows = Array.isArray(parsed.rows) ? parsed.rows : []
      const generatedAt = parsed.generatedAt || new Date().toISOString()
      const md = renderReport(rows, generatedAt, hostVersion)
      const dir = resolveReportsDir(ctx, config)
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
      const fileName = `插件验新报告_${stamp}.md`
      const fullPath = join(dir, fileName)
      try {
        await mkdir(dir, { recursive: true })
        await writeFile(fullPath, md, 'utf8')
        sendJson(res, 200, { ok: true, path: fullPath })
      } catch (error) {
        sendJson(res, 500, { code: 'write-failed', message: String(error?.message ?? error).slice(0, 400), path: fullPath })
      }
    },
  }), 'verify-new: POST report')

  /* ---- open: hand a report path to the OS default opener ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: OPEN_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }
      let parsed
      try {
        parsed = JSON.parse(text || '{}')
      } catch {
        sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON' })
        return
      }
      const target = parsed.path
      if (typeof target !== 'string' || target.trim() === '') {
        sendJson(res, 400, { code: 'bad-request', message: 'missing path' })
        return
      }
      // Confine the opener to the configured reports directory: the renderer
      // cannot reach arbitrary local paths through this route.
      if (!isInsideReportsDir(target, resolveReportsDir(ctx, config))) {
        sendJson(res, 403, { code: 'forbidden', message: 'path is outside the reports directory' })
        return
      }
      const resolved = resolve(target)
      // `cmd /c start "" <path>` opens a directory in the file manager and a
      // file with its default application. Detached + ignore so the Host
      // process never waits on the GUI window (same pattern as restart helpers).
      const child = spawn('cmd.exe', ['/c', 'start', '', resolved], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
      child.on('error', (error) => {
        sendJson(res, 500, { code: 'open-failed', message: String(error?.message ?? error).slice(0, 300) })
      })
      child.unref()
      sendJson(res, 200, { ok: true, path: resolved })
    },
  }), 'verify-new: POST open')

  /* ---- updatable: which scanned plugins the Host can actually upgrade ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: UPDATABLE_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }
      let parsed = {}
      try {
        parsed = JSON.parse(text || '{}')
      } catch {
        sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON' })
        return
      }
      const manager = getPluginManager(ctx)
      if (manager === null) {
        sendJson(res, 200, { available: false, reason: 'no-plugin-manager', plugins: {} })
        return
      }
      const names = Array.isArray(parsed.names) ? parsed.names.filter(n => typeof n === 'string') : []
      try {
        const bundles = await manager.listBundles()
        const plugins = {}
        for (const name of names) plugins[name] = updatability(bundles, name)
        sendJson(res, 200, { available: true, plugins })
      } catch (error) {
        sendJson(res, 502, { code: 'list-failed', message: String(error?.message ?? error).slice(0, 300) })
      }
    },
  }), 'verify-new: POST updatable')

  /* ---- update: upgrade one plugin to its latest version ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: UPDATE_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }
      let parsed = {}
      try {
        parsed = JSON.parse(text || '{}')
      } catch {
        sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON' })
        return
      }
      const name = typeof parsed.name === 'string' ? parsed.name.trim() : ''
      const version = typeof parsed.version === 'string' ? parsed.version.trim() : ''
      if (!name || !version) {
        sendJson(res, 400, { code: 'bad-request', message: '缺少插件名或目标版本' })
        return
      }
      const manager = getPluginManager(ctx)
      if (manager === null) {
        sendJson(res, 502, { code: 'no-plugin-manager', message: 'Host 插件管理器不可用，无法执行更新' })
        return
      }
      try {
        // Refuse before touching anything: `updateBundle` would only fail
        // halfway, and the reason is knowable from the bundle list.
        const state = updatability(await manager.listBundles(), name)
        if (!state.ok) {
          sendJson(res, 409, { code: state.code, message: state.reason })
          return
        }
        const result = await manager.updateBundle(name, version)
        sendJson(res, 200, { ok: result.result?.application !== 'failed', result })
      } catch (error) {
        sendJson(res, 502, { code: 'update-failed', message: String(error?.message ?? error).slice(0, 400) })
      }
    },
  }), 'verify-new: POST update')
}

/* ------------------------------------------------------------------ *
 * Plugin updates
 * ------------------------------------------------------------------ */

/**
 * Read the Host's plugin manager, the service the plugin page itself uses.
 * @returns the manager, or null when this install does not provide it.
 */
function getPluginManager(ctx) {
  try {
    const manager = ctx.get?.('pluginManager')
    if (manager && typeof manager.updateBundle === 'function' && typeof manager.listBundles === 'function') return manager
  } catch { /* service unavailable */ }
  return null
}

/**
 * Decide whether `updateBundle` can replace one plugin, mirroring the Host's
 * own admission rules so the panel can disable the button and say why.
 *
 * `updateBundle` only replaces a third-party profile dependency installed as a
 * registry spec under its own name, or as a Git spec pinned to a full commit.
 * A `link:` plugin has no published target to move to, and an official bundle
 * follows the DSH version, so neither can be updated from here.
 * @param bundles The Host's bundle list.
 * @param name The package name as the scan reports it.
 * @returns whether an update is possible, and the reason when it is not.
 */
function updatability(bundles, name) {
  const list = Array.isArray(bundles) ? bundles : []
  const bundle = list.find(item => item && item.name === name)
  if (bundle === undefined) {
    return { ok: false, code: 'unknown-plugin', reason: '宿主未把这个插件列为可管理的 bundle' }
  }
  if (bundle.official === true) {
    return { ok: false, code: 'official', reason: '官方插件随 DSH 版本发布，请随宿主一起升级' }
  }
  if (bundle.installed !== true || bundle.availability !== 'profile') {
    return { ok: false, code: 'not-profile', reason: '该插件不是本 profile 安装的第三方包' }
  }
  if (bundle.readOnlyReason !== undefined) {
    return { ok: false, code: 'read-only', reason: '该插件承载插件管理功能，不能在此替换' }
  }
  const source = String(bundle.source || '')
  if (source.startsWith('link:') || source.startsWith('file:')) {
    return { ok: false, code: 'local-link', reason: '本地 link 安装的插件没有可升级的发布源' }
  }
  const update = bundle.update
  if (update !== 'registry' && update !== 'git') {
    return { ok: false, code: 'not-updatable', reason: '该插件的安装方式不支持一键更新' }
  }
  return { ok: true, kind: update, installed: bundle.version }
}

/* ------------------------------------------------------------------ *
 * Report rendering
 * ------------------------------------------------------------------ */

function renderReport(rows, generatedAt, hostVersion) {
  const lines = []
  const verdictText = v => ({ sug: '建议升级', opt: '可选升级', hold: '暂缓', none: '无需升级', fail: '查询失败' }[v] || v)
  const hasUpdate = r => r.verdict === 'sug' || r.verdict === 'opt' || r.verdict === 'hold'

  lines.push('# 插件验新报告')
  lines.push('')
  lines.push(`- 生成时间：${generatedAt}`)
  lines.push(`- 宿主版本：${hostVersion || '未知'}`)
  lines.push(`- 扫描插件数：${rows.length}`)
  lines.push('')

  const counts = { sug: 0, opt: 0, hold: 0, none: 0, fail: 0 }
  for (const r of rows) {
    if (counts[r.verdict] !== undefined) counts[r.verdict] += 1
  }
  const updated = rows.filter(hasUpdate)
  const mustUpgrade = rows.filter(r => r.verdict === 'sug' || (r.ai && r.ai.parsed && r.ai.parsed.verdict === '建议升级'))
  lines.push('## 汇总')
  lines.push('')
  // Top-line verdict: the one thing the reader wants to know first.
  lines.push(`**结论：本次扫描 ${rows.length} 个插件，${updated.length} 个有新版本；其中 ${mustUpgrade.length} 个建议升级、${counts.opt} 个可选升级、${counts.hold} 个暂缓、${counts.none} 个无需升级、${counts.fail} 个查询失败。**`)
  lines.push('')
  if (updated.length === 0) {
    lines.push('没有需要升级的插件，下面是完整清单。')
  } else {
    lines.push('建议优先处理「建议升级」的插件；完整逐项分析见后文「逐插件说明」。')
  }
  lines.push('')
  // Main summary table: plugins with updates, carrying the AI verdict inline.
  lines.push('### 有新版本的插件')
  lines.push('')
  lines.push('| 插件 | 当前 → 最新 | 规则结论 | 升级建议（AI） | 一句话结论 | 本机修改 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  for (const r of updated) {
    const modified = r.modified ? (r.modified.modified === true ? '已修改' : r.modified.modified === false ? '未修改' : '未知') : '—'
    const aiVerdict = r.ai && r.ai.parsed
      ? (r.ai.parsed.verdict || `${verdictText(r.verdict)}（规则初判）`)
      : (r.ai && r.ai.error ? 'AI 失败' : '未分析')
    const oneLiner = r.ai && r.ai.parsed && r.ai.parsed.summary
      ? r.ai.parsed.summary
      : (r.ai && r.ai.error ? `AI 失败：${r.ai.error}` : (r.reason || ''))
    // Escape pipes so tables are not broken.
    const cell = v => String(v || '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
    lines.push(`| ${cell(r.name)} | ${cell(r.current)} → ${cell(r.latest)} | ${verdictText(r.verdict)} | ${cell(aiVerdict)} | ${cell(oneLiner)} | ${modified} |`)
  }
  lines.push('')
  // Remaining plugins, compact list only (no detailed analysis).
  const others = rows.filter(r => !hasUpdate(r))
  if (others.length) {
    lines.push('### 其余插件（无新版本 / 查询失败 / 本地插件，仅列出不分析）')
    lines.push('')
    lines.push('| 插件 | 当前版本 | 结论 |')
    lines.push('| --- | --- | --- |')
    for (const r of others) {
      lines.push(`| ${r.name} | ${r.current || '—'} | ${verdictText(r.verdict)} |`)
    }
    lines.push('')
  }

  lines.push('## 逐插件说明（仅有新版本的插件）')
  lines.push('')
  lines.push('按「插件名称 / 主要功能（AI 中文）/ 升级建议（AI 中文结论）/ 插件日志升级总结（AI 中文）」逐个展开。无新版本、查询失败及本地插件仅在上方汇总列出，不单独分析。')
  lines.push('')

  if (updated.length === 0) {
    lines.push('本次扫描没有发现任何有新版本的插件。')
    lines.push('')
  }

  for (const r of updated) {
    lines.push(`### ${r.name}`)
    lines.push('')
    // ① 插件名称
    lines.push(`**插件名称**：${r.name}（${r.current || '—'} → ${r.latest || '—'}）`)
    lines.push('')
    // ② 主要功能：优先 AI 生成的中文，回退原始描述
    const feature = r.ai && r.ai.parsed && r.ai.parsed.feature
    lines.push('**主要功能**：')
    lines.push('')
    lines.push(feature || r.description || '（未获取到插件功能说明）')
    lines.push('')
    // ③ 升级建议：AI 中文结论，缺失时回退规则引擎
    lines.push('**升级建议**：')
    lines.push('')
    if (r.ai && r.ai.parsed) {
      lines.push(`- **${r.ai.parsed.verdict || `${verdictText(r.verdict)}（规则初判）`}**`)
      if (Array.isArray(r.ai.parsed.reasons) && r.ai.parsed.reasons.length) {
        lines.push(`- 理由：${r.ai.parsed.reasons.join('；')}`)
      }
      if (Array.isArray(r.ai.parsed.risks) && r.ai.parsed.risks.length) {
        lines.push(`- 风险：${r.ai.parsed.risks.join('；')}`)
      }
      if (r.ai.parsed.summary) lines.push(`- 一句话结论：${r.ai.parsed.summary}`)
    } else if (r.ai && r.ai.raw) {
      lines.push(`- ${r.ai.note || 'AI 未返回结构化结论，以下为原文'}：`)
      lines.push('')
      lines.push('```')
      lines.push(r.ai.raw)
      lines.push('```')
    } else if (r.ai && r.ai.error) {
      lines.push(`- **${verdictText(r.verdict)}**（规则引擎初判；AI 深度分析失败）`)
      lines.push(`- AI 失败原因：${r.ai.error}`)
      if (r.reason) lines.push(`- 规则依据：${r.reason}`)
    } else {
      lines.push(`- **${verdictText(r.verdict)}**（规则引擎初判，未执行 AI 深度分析）`)
      if (r.reason) lines.push(`- 依据：${r.reason}`)
    }
    lines.push('')
    // ④ 插件日志升级总结：优先 AI 中文总结，附原始日志供核对
    lines.push('**插件日志升级总结**：')
    lines.push('')
    const summaryText = r.ai && r.ai.parsed && r.ai.parsed.changelogSummary
    if (summaryText) {
      lines.push(summaryText)
      lines.push('')
    }
    if (r.changelog) {
      lines.push('<details><summary>升级日志原文</summary>')
      lines.push('')
      lines.push('```')
      lines.push(r.changelog)
      lines.push('```')
      lines.push('')
      lines.push('</details>')
    } else if (r.error) {
      lines.push(`（升级日志未取到：${r.error}）`)
    }
    lines.push('')
    // 补充信息
    const extra = []
    if (r.engine && r.engine.dsh) extra.push(`engines.dsh：${r.engine.dsh}${r.engine.note ? ` —— ${r.engine.note}` : ''}`)
    if (r.modified && r.modified.modified !== null) extra.push(`本机修改：${r.modified.note || ''}`)
    if (extra.length) {
      lines.push('> 补充：' + extra.join('；') + '')
      lines.push('')
    }
  }

  lines.push('')
  return lines.join('\n')
}

/**
 * Coerce the model's JSON into the shape the report and the panel rely on.
 *
 * Models drift: a verdict outside the three allowed labels, `reasons` as a
 * bare string instead of an array, non-string fields. Left as-is those leak
 * into the report as raw junk, so every field is normalized here once.
 * `verdict` is left undefined when unrecognizable so the caller falls back to
 * the rule engine's conclusion instead of inventing one.
 */
const VERDICTS = ['建议升级', '可选升级', '暂缓']
function normalizeAnalysis(value) {
  const src = value && typeof value === 'object' ? value : {}
  const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
  const list = (v) => {
    const items = Array.isArray(v) ? v : (typeof v === 'string' ? [v] : [])
    const out = items
      .map(item => (typeof item === 'string' ? item.trim() : ''))
      .filter(item => item !== '')
      .map(item => item.slice(0, 400))
    return out.length ? out : undefined
  }
  const verdict = VERDICTS.includes(str(src.verdict, 20)) ? src.verdict.trim() : undefined
  return {
    feature: str(src.feature, 2000),
    verdict,
    changelogSummary: str(src.changelogSummary, 4000),
    reasons: list(src.reasons),
    risks: list(src.risks),
    summary: str(src.summary, 400),
  }
}

/** Parse the first JSON object out of model text, tolerating a fenced block. */
function parseJsonBlock(text) {
  if (!text) return null
  const trimmed = text.trim()
  try {
    return JSON.parse(trimmed)
  } catch { /* fall through */ }
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed)
  if (fence) {
    try {
      return JSON.parse(fence[1].trim())
    } catch { /* fall through */ }
  }
  const first = trimmed.indexOf('{')
  const last = trimmed.lastIndexOf('}')
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1))
    } catch { /* fall through */ }
  }
  return null
}
