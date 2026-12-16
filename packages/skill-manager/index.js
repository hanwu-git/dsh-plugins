/**
 * @local/skill-manager — Host half.
 *
 * Two routes behind the connection trust fence:
 * - POST /skill-manager/list   — the live skill catalog plus, for every
 *                                entry, its source root and whether this
 *                                plugin is allowed to delete it.
 * - POST /skill-manager/remove — delete one user-installed skill directory.
 *
 * The catalog is read through `ctx.skills`, so the page shows exactly what the
 * agent can invoke — including plugin-provided and bundled skills that never
 * appear in `~/.agents/skills`. Deletion is confined to skills that live in a
 * user-writable skill root: bundled, plugin-provided and custom-root entries
 * are reported as read-only instead of being silently removed.
 */
import { readdir, rm, stat, readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'

export const LIST_PATH = '/skill-manager/list'
export const REMOVE_PATH = '/skill-manager/remove'
export const DETAIL_PATH = '/skill-manager/detail'
export const SUMMARIZE_PATH = '/skill-manager/summarize'
export const MODELS_PATH = '/skill-manager/models'
export const README_PATH = '/skill-manager/readme'
export const CACHE_PATH = '/skill-manager/cache'

/* ---- test hooks: the offline suite drives these directly ---- */
export const flushSummaryCacheForTest = () => flushSummaryCache()
export const summaryKeyForTest = (name, description) => summaryKey(name, description)
/**
 * Point the cache at a directory and forget what was loaded.
 *
 * The cache path is module state, resolved once per process, so a test that
 * exercises several profiles must be able to reset it; production code never
 * calls this.
 */
export function resetSummaryCacheForTest(dir) {
  summaryCache.clear()
  summaryCacheLoad = null
  summaryCacheDirty = false
  if (summaryCacheTimer !== null) {
    clearTimeout(summaryCacheTimer)
    summaryCacheTimer = null
  }
  summaryCachePath = dir === '' ? '' : join(dir, 'skill-manager-summaries.json')
}

export const inject = ['webServer', 'connection', 'skills', 'agents', 'llm', 'agentDefaultModel']

const MAX_BODY_BYTES = 64 * 1024

/**
 * Skill sources whose directories this plugin may delete.
 *
 * `user-agents` (~/.agents/skills) and `user-dsh` (~/.dsh/skills) are the two
 * roots a user owns. Project roots belong to a repository and bundled or
 * plugin-provided skills belong to a package, so both stay read-only here:
 * deleting a file inside `node_modules` or inside a checked-out repo would
 * break a plugin or a build, not remove a skill the user installed.
 */
const DELETABLE_SOURCES = new Set(['user-agents', 'user-dsh'])

export const Config = z.object({
  /**
   * Extra skill roots this deployment treats as user-owned, matching the
   * `customSkillDirs` given to the filesystem skill provider. Empty by
   * default: a published plugin cannot know another machine's layout.
   */
  extraUserRoots: z.array(z.string()).default([]),
  /**
   * Whether to translate English skill descriptions into a short Chinese
   * summary through the Host model service. Off means the page shows the
   * original description only, which needs no model and costs nothing.
   */
  summarize: z.boolean().default(true),
  /**
   * Which model writes the summaries, as `<provider>/<model>`. Empty means the
   * first model the Host LLM service reports, so the feature works without
   * configuration on a machine that has any model connected.
   */
  summaryModel: z.string().default(''),
  /** Timeout for one summary request, milliseconds. */
  summaryTimeoutMs: z.number().default(120000).volatile(),
  /**
   * Total time one batch may spend, milliseconds. The page asks for summaries in
   * batches; capping the batch keeps the table from sitting on "generating" and
   * lets the rest arrive on the next pass.
   */
  summaryBatchMs: z.number().default(45000).volatile(),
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
 * Reject a request that did not come from this app's own page.
 *
 * The routes mutate the filesystem, so a cross-origin caller must not reach
 * them even though the server binds to loopback.
 */
function rejected(req, res) {
  const origin = req.headers.origin
  if (origin === undefined) return false
  let host
  try {
    host = new URL(origin).host
  } catch {
    sendJson(res, 403, { code: 'forbidden', message: 'bad origin' })
    return true
  }
  const allowed = req.headers.host
  if (allowed && host === allowed) return false
  sendJson(res, 403, { code: 'forbidden', message: 'cross-origin request rejected' })
  return true
}

/**
 * The user-owned skill roots on this machine.
 *
 * Derived from the catalog itself rather than hardcoded, so the page agrees
 * with whatever roots the filesystem provider actually scanned. The well-known
 * pair is added for the case where a root exists but currently holds no skill.
 */
function userRoots(ctx, config) {
  const roots = new Set()
  for (const raw of Array.isArray(config?.extraUserRoots) ? config.extraUserRoots : []) {
    if (typeof raw === 'string' && raw.trim()) roots.add(resolve(raw.trim()))
  }
  const home = process.env.USERPROFILE || process.env.HOME || ''
  if (home) {
    roots.add(resolve(join(home, '.agents', 'skills')))
    roots.add(resolve(join(home, '.dsh', 'skills')))
  }
  return [...roots]
}

/**
 * Whether `target` is the skill directory itself inside one of `roots`.
 *
 * The comparison runs on resolved paths and requires the skill directory to be
 * a *direct child* of a user root: a skill nested deeper, or a path that
 * escapes through `..`, is not something this page may delete.
 */
function isDeletablePath(target, roots) {
  if (typeof target !== 'string' || !target) return false
  const resolvedTarget = resolve(target)
  const parent = dirname(resolvedTarget)
  return roots.some(root => resolve(root) === parent)
}

/**
 * A short, stable category for the page.
 *
 * The catalog's own `source` is the honest answer — it is where discovery
 * actually found the skill — so the page groups by it instead of guessing from
 * the name. `bundled` and plugin-provided entries are reported as such.
 */
function categoryOf(summary) {
  const source = typeof summary?.source === 'string' ? summary.source : 'unknown'
  switch (source) {
    case 'user-agents':
    case 'user-dsh':
      return 'user'
    case 'project-agents':
    case 'project-dsh':
      return 'project'
    case 'bundled':
      return 'bundled'
    case 'custom':
      return 'custom'
    default:
      // A provider that is not the filesystem one (a plugin registering a
      // virtual skill) reports its own provider name.
      return 'plugin'
  }
}

/**
 * Count the files under a skill directory, so the confirmation dialog can say
 * what is about to be removed. Bounded: a huge tree stops counting rather than
 * delaying the response.
 */
async function countEntries(dir, budget = 2000) {
  let files = 0
  let dirs = 0
  const queue = [dir]
  while (queue.length && files + dirs < budget) {
    const current = queue.pop()
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        dirs += 1
        queue.push(join(current, entry.name))
      } else {
        files += 1
      }
      if (files + dirs >= budget) break
    }
  }
  return { files, dirs, truncated: files + dirs >= budget }
}

/**
 * Read one skill's frontmatter `description` when the catalog did not supply
 * one. Only the first fenced block is inspected, and the read is size-capped.
 */
async function readFrontmatterDescription(skillPath) {
  try {
    const info = await stat(skillPath)
    if (!info.isFile() || info.size > 256 * 1024) return ''
  } catch {
    return ''
  }
  let raw
  try {
    raw = readFileSync(skillPath, 'utf8')
  } catch {
    return ''
  }
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(raw)
  if (!match) return ''
  const body = match[1]
  // Folded scalars (`>-`) continue on indented lines.
  const folded = /^description:\s*[>|]-?\s*\r?\n((?:[ \t]+.*\r?\n?)+)/m.exec(body)
  if (folded) {
    return folded[1].split(/\r?\n/).map(line => line.trim()).filter(Boolean).join(' ').trim()
  }
  const plain = /^description:\s*(.+)$/m.exec(body)
  return plain ? plain[1].trim().replace(/^['"]|['"]$/g, '') : ''
}

/* ------------------------------------------------------------------ *
 * Catalog aggregation
 * ------------------------------------------------------------------ */

/**
 * Collect the skill catalog as every live agent sees it.
 *
 * `ctx.skills.snapshot({})` reads the global layer alone, which holds only
 * plugin-registered and bundled skills. User skills (`~/.agents/skills`,
 * `~/.dsh/skills`) and project skills are registered by the agent preset's
 * standing composition, so they live in a per-agent scope layer and appear
 * only when the lookup names that scope. The agent itself is the scope key.
 *
 * One entry per skill name is returned. When several agents resolve the same
 * name, the first agent that reported it wins — every agent in one profile
 * shares the same user roots, so the entries are identical in practice.
 *
 * @returns the merged summaries plus whether every read completed.
 */
async function collectCatalog(ctx) {
  const merged = new Map()
  let complete = true

  // The global layer first: it is the only layer an unscoped read reaches, and
  // it is what a fresh install shows before any agent exists.
  try {
    const global = await ctx.skills.snapshot({})
    complete = global.complete !== false
    for (const summary of global.skills) merged.set(summary.name, summary)
  } catch {
    complete = false
  }

  let agents = []
  try {
    agents = typeof ctx.agents?.list === 'function' ? ctx.agents.list() : []
  } catch {
    agents = []
  }

  for (const agent of agents) {
    // The agent is its own scope key; `cwd` makes project roots resolve the
    // way this agent's tool calls see them.
    let cwd
    try {
      cwd = ctx.workingDirectory?.get?.(agent.session)
    } catch {
      cwd = undefined
    }
    const options = cwd ? { scope: agent, cwd } : { scope: agent }
    try {
      const snapshot = await ctx.skills.snapshot(options)
      if (snapshot.complete === false) complete = false
      for (const summary of snapshot.skills) {
        if (!merged.has(summary.name)) merged.set(summary.name, summary)
      }
    } catch {
      complete = false
    }
  }

  return { skills: [...merged.values()], complete }
}

/* ------------------------------------------------------------------ *
 * Chinese summaries
 * ------------------------------------------------------------------ */

/**
 * Await a promise, but give up after `ms`.
 *
 * A model route that is not logged in can leave a discovery call pending
 * indefinitely. The picker must still render, so every such call is capped and
 * the timeout is reported as a per-channel note rather than a hung request.
 *
 * @param promise - the operation to bound.
 * @param ms - timeout in milliseconds.
 * @returns the resolved value.
 * @throws when the timeout wins.
 */
function withTimeout(promise, ms) {
  let timer
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`超时（${ms}ms）`)), ms)
  })
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer))
}

/**
 * Read the whole `SKILL.md` body, stripped of its frontmatter.
 *
 * The list only needs the frontmatter `description`, but the detail view and
 * the summarizer both want the body: that is where a skill explains when to
 * use it and what it does step by step.
 *
 * @param skillPath - absolute path to `SKILL.md`.
 * @param limit - maximum characters to return.
 * @returns the body text, or an empty string when unreadable.
 */
async function readSkillBody(skillPath, limit = 4000) {
  try {
    const raw = await readFile(skillPath, 'utf8')
    // Drop a leading YAML frontmatter block if there is one.
    const body = raw.startsWith('---')
      ? raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
      : raw
    return body.trim().slice(0, limit)
  } catch {
    return ''
  }
}

/**
 * Whether a string already reads as Chinese, so it needs no translation.
 *
 * A description that is mostly CJK characters is already what the user wants;
 * sending it to a model would only risk rewriting a good summary into a worse
 * one. The threshold is deliberately low: one or two Chinese words inside an
 * English sentence must not count.
 *
 * @param text - the description to test.
 * @returns whether the text is predominantly Chinese.
 */
function isMostlyChinese(text) {
  const value = String(text || '')
  if (value.trim() === '') return false
  const cjk = (value.match(/[\u4e00-\u9fff]/g) || []).length
  const letters = (value.match(/[A-Za-z\u4e00-\u9fff]/g) || []).length
  if (letters === 0) return false
  return cjk / letters >= 0.3
}

/**
 * The Chinese-summary cache.
 *
 * Keyed by skill name plus a hash of the description, so an upgraded skill whose
 * description changed is re-summarized instead of showing a stale blurb — that
 * is the whole point of the key. The map is a write-through view over a JSON
 * file in the profile directory: a summary costs a model call, so it must
 * survive a restart instead of being regenerated every launch.
 */
const summaryCache = new Map()
/** Where the cache is persisted; empty until `apply` resolves the profile. */
let summaryCachePath = ''
/** The in-flight or completed load, so callers can await it exactly once. */
let summaryCacheLoad = null
/** A pending write, so bursts of summaries become one file write. */
let summaryCacheTimer = null
let summaryCacheDirty = false

/**
 * Resolve the profile directory, which is where user-owned state belongs.
 *
 * A published plugin cannot carry one machine's absolute path, so this asks the
 * Host. When the service is unavailable the cache stays in memory only, which
 * is a graceful degradation rather than a failure.
 *
 * @param ctx - plugin context.
 * @returns the directory, or an empty string.
 */
function resolveProfileDir(ctx) {
  try {
    const profile = ctx?.get?.('profileContext')
    if (profile && typeof profile.dir === 'string' && profile.dir !== '') return profile.dir
  } catch {
    // The service is optional; fall back to memory-only caching.
  }
  return ''
}

/**
 * Load the persisted cache once, and let every caller await that same load.
 *
 * Returning the in-flight promise matters: the list and summarize routes call
 * this before deciding what needs a model call, so a request that arrives while
 * the file is still being read must wait for it instead of seeing an empty cache
 * and re-translating skills that a previous session already did.
 *
 * A corrupt or unreadable file is ignored on purpose: the cache is an
 * optimization, so losing it costs one regeneration, never correctness.
 *
 * @returns a promise that settles when the cache is in memory.
 */
function loadSummaryCache() {
  if (summaryCachePath === '') return Promise.resolve()
  if (summaryCacheLoad !== null) return summaryCacheLoad
  summaryCacheLoad = (async () => {
    try {
      const raw = await readFile(summaryCachePath, 'utf8')
      const parsed = JSON.parse(raw)
      const entries = parsed && typeof parsed.entries === 'object' ? parsed.entries : {}
      for (const [key, value] of Object.entries(entries)) {
        if (typeof value === 'string' && value !== '') summaryCache.set(key, value)
      }
    } catch {
      // No file yet, or unreadable: start empty.
    }
  })()
  return summaryCacheLoad
}

/** Write the cache to disk, coalescing bursts into one write. */
function scheduleSummaryCacheWrite() {
  if (summaryCachePath === '') return
  summaryCacheDirty = true
  if (summaryCacheTimer !== null) return
  summaryCacheTimer = setTimeout(() => {
    summaryCacheTimer = null
    flushSummaryCache().catch(() => { /* a failed write only costs a regeneration */ })
  }, 800)
  // Do not hold the process open just to flush a cache.
  if (typeof summaryCacheTimer.unref === 'function') summaryCacheTimer.unref()
}

/** Write the cache immediately. */
async function flushSummaryCache() {
  if (summaryCachePath === '' || !summaryCacheDirty) return
  summaryCacheDirty = false
  const entries = {}
  for (const [key, value] of summaryCache) entries[key] = value
  const body = JSON.stringify({ version: 1, entries }, null, 0)
  try {
    await mkdir(dirname(summaryCachePath), { recursive: true })
    // Write beside the target and rename, so a crash mid-write cannot leave a
    // truncated file that would lose the whole cache.
    const temp = `${summaryCachePath}.tmp`
    await writeFile(temp, body, 'utf8')
    await rename(temp, summaryCachePath)
  } catch {
    summaryCacheDirty = true
  }
}

/**
 * Store one summary and persist it.
 *
 * @param key - cache key from {@link summaryKey}.
 * @param value - the Chinese summary.
 */
function rememberSummary(key, value) {
  summaryCache.set(key, value)
  scheduleSummaryCacheWrite()
}

/** Drop cached summaries for skills that no longer exist. */
function pruneSummaryCache(liveKeys) {
  let removed = 0
  for (const key of [...summaryCache.keys()]) {
    if (!liveKeys.has(key)) {
      summaryCache.delete(key)
      removed += 1
    }
  }
  if (removed > 0) scheduleSummaryCacheWrite()
  return removed
}

/**
 * The cache key for one skill's Chinese summary.
 *
 * Keyed on the name and the description text: an upgraded skill whose
 * description changed gets a fresh summary instead of showing a stale blurb,
 * and the list route can compute the same key without reading the body.
 *
 * @param name - skill name.
 * @param description - the original description.
 * @returns a stable key.
 */
function summaryKey(name, description) {
  const seed = `${name}\u0000${description}`
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0
  }
  return `${name}:${hash}`
}

/**
 * Decide which provider/model writes the summaries.
 *
 * Order of preference:
 * 1. the route the page sent (a model the user picked),
 * 2. `config.summaryModel`,
 * 3. the user's own current model selection — the route the app is already
 *    using, so it is far likelier to be authenticated than "the first provider
 *    in the registry",
 * 4. the first provider that reports at least one model.
 *
 * @returns `{ ok: true, provider, model, source }` or `{ ok: false, code, reason }`.
 */
async function resolveRoute(ctx, config, route) {
  const llm = ctx.llm
  if (!llm || typeof llm.stream !== 'function') {
    return { ok: false, code: 'no-llm-service', reason: 'Host 没有提供 llm 服务（ctx.llm 不可用）' }
  }

  const chosen = route && typeof route.provider === 'string' && typeof route.model === 'string'
    ? route
    : null
  if (chosen && chosen.provider !== '' && chosen.model !== '') {
    return { ok: true, provider: chosen.provider, model: chosen.model, source: 'page' }
  }

  const configured = String(config?.summaryModel || '').trim()
  if (configured.includes('/')) {
    const cut = configured.indexOf('/')
    const provider = configured.slice(0, cut)
    const model = configured.slice(cut + 1)
    if (provider !== '' && model !== '') return { ok: true, provider, model, source: 'config' }
  }

  try {
    const current = ctx.agentDefaultModel?.currentSelection?.()
    if (current && typeof current.provider === 'string' && typeof current.model === 'string'
      && current.provider !== '' && current.model !== '') {
      return { ok: true, provider: current.provider, model: current.model, source: 'default-selection' }
    }
  } catch {
    // The service is optional; fall through to the registry scan.
  }

  let providers
  try {
    providers = await llm.listProviders()
  } catch (error) {
    return {
      ok: false,
      code: 'no-providers',
      reason: `listProviders() 失败：${error instanceof Error ? error.message : String(error)}`,
    }
  }
  if (!Array.isArray(providers) || providers.length === 0) {
    return { ok: false, code: 'no-providers', reason: '当前没有任何可用的模型渠道，请先在模型中心连接一个' }
  }
  const skipped = []
  for (const entry of providers) {
    const pid = entry?.id ?? entry?.providerId ?? entry?.name
    if (!pid) continue
    let models
    try {
      models = await withTimeout(llm.listModels(pid), 8000)
    } catch (error) {
      skipped.push(`${pid}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    const first = Array.isArray(models) ? models[0] : undefined
    if (!first?.id) {
      skipped.push(`${pid}: 没有模型`)
      continue
    }
    return { ok: true, provider: pid, model: first.id, source: 'first-available' }
  }
  return {
    ok: false,
    code: 'no-model',
    reason: `渠道都没有可用模型${skipped.length ? `（${skipped.slice(0, 4).join('；')}）` : ''}`,
  }
}

/**
 * Ask the Host model service for a short Chinese summary of one skill.
 *
 * @returns `{ ok: true, summary }` on success, or `{ ok: false, code, reason }`
 *          describing exactly which step failed. The reason is surfaced to the
 *          page so a misconfigured model route is diagnosable from the UI
 *          instead of showing a generic "model unavailable".
 */
async function summarizeSkill(ctx, config, row, body, route) {
  const llm = ctx.llm
  const resolved = await resolveRoute(ctx, config, route)
  if (!resolved.ok) return resolved
  const provider = resolved.provider
  const model = resolved.model

  const system = [
    '你是 DSH 技能目录的说明撰写助手。请全程用中文。',
    '输入是一个技能的名称、原始说明（可能是英文）和 SKILL.md 正文节选。',
    '任务：用一到两句话写一个中文概括，讲清这个技能做什么、什么时候该用。',
    '要求：不超过 80 个汉字；不要重复技能名；不要罗列步骤；不要出现「该技能」这类空话。',
    '只输出概括正文，不要 JSON、不要引号、不要前缀。',
  ].join('\n')
  const userContent = [
    `技能名：${row.name}`,
    `类别：${row.category}`,
    `原始说明：${row.description || '（无）'}`,
    body ? `正文节选：\n${body}` : '正文：（未读到）',
  ].join('\n')

  const controller = new AbortController()
  // A caller may hand us a partial config (tests, or an older patch row), so the
  // timeout falls back to the documented default instead of aborting at once.
  const timeoutMs = Number(config?.summaryTimeoutMs) > 0 ? Number(config.summaryTimeoutMs) : 120000
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('timeout')) }, timeoutMs)
  let text = ''
  let failure = ''
  try {
    for await (const chunk of llm.stream({
      provider,
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: userContent }] }],
      system,
      signal: controller.signal,
    })) {
      if (chunk.type === 'text-delta') text += chunk.text ?? chunk.delta ?? ''
      else if (chunk.type === 'finish') {
        const kind = chunk.reason?.kind
        if (kind === 'error' || kind === 'aborted') {
          const detail = chunk.reason?.failure?.message || chunk.reason?.failure?.code || kind
          failure = `模型流以 ${kind} 结束：${detail}`
        }
      }
    }
  } catch (error) {
    failure = timedOut
      ? `调用超时（${timeoutMs}ms）`
      : `调用抛错：${error instanceof Error ? error.message : String(error)}`
  } finally {
    clearTimeout(timer)
  }
  if (failure !== '') {
    return { ok: false, code: timedOut ? 'timeout' : 'model-failed', reason: `${provider}/${model} — ${failure}` }
  }
  const clean = text.trim().replace(/^["'「『]|["'」』]$/g, '').replace(/\s+/g, ' ')
  if (clean === '') {
    return { ok: false, code: 'empty-result', reason: `${provider}/${model} 返回了空文本` }
  }
  return { ok: true, summary: clean.slice(0, 240) }
}

/* ------------------------------------------------------------------ *
 * Plugin body
 * ------------------------------------------------------------------ */

export function apply(ctx, config) {
  const roots = userRoots(ctx, config)

  // Summaries cost a model call, so they are cached on disk in the profile
  // directory and survive a restart. Only a new or changed skill is translated
  // again; everything else is read back from the cache.
  const profileDir = resolveProfileDir(ctx)
  if (profileDir !== '') {
    const target = join(profileDir, 'skill-manager-summaries.json')
    if (target !== summaryCachePath) {
      summaryCachePath = target
      summaryCacheLoad = null
    }
  }
  loadSummaryCache().catch(() => { /* start empty; the cache is only an optimization */ })

  /* ---- list: the live catalog ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: LIST_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      if (await readBoundedBody(req) === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }

      let summaries = []
      let complete = true
      try {
        const catalog = await collectCatalog(ctx)
        summaries = catalog.skills
        complete = catalog.complete
      } catch (error) {
        sendJson(res, 500, {
          code: 'catalog-failed',
          message: error instanceof Error ? error.message : String(error),
        })
        return
      }

      const rows = []
      // Load the persisted summaries first, so the list already carries the
      // Chinese text an earlier session produced instead of asking for it again.
      await loadSummaryCache()
      for (const summary of summaries) {
        const skillPath = typeof summary.path === 'string' ? summary.path : ''
        const dir = skillPath ? dirname(resolve(skillPath)) : ''
        const deletable = DELETABLE_SOURCES.has(summary.source) && isDeletablePath(dir, roots)
        let description = typeof summary.description === 'string' ? summary.description : ''
        if (!description && skillPath) description = await readFrontmatterDescription(skillPath)
        // A Chinese description is already what the page wants; only English
        // ones are worth a model round-trip, and only when the cache has it.
        const englishOnly = config.summarize !== false && description !== '' && !isMostlyChinese(description)
        const cached = englishOnly ? summaryCache.get(summaryKey(summary.name, description)) : undefined
        // `needsSummary` drives the page's fill-in pass, so a row that already
        // has a cached summary must not ask for one — otherwise every open of
        // the page would queue a translation the cache could answer.
        const needsSummary = englishOnly && typeof cached !== 'string'
        rows.push({
          name: summary.name,
          description,
          // The short Chinese line the table shows; empty means "not generated
          // yet" and the page falls back to `description`.
          summaryZh: typeof cached === 'string' ? cached : '',
          needsSummary,
          whenToUse: typeof summary.whenToUse === 'string' ? summary.whenToUse : '',
          category: categoryOf(summary),
          source: typeof summary.source === 'string' ? summary.source : 'unknown',
          provider: typeof summary.provider === 'string' ? summary.provider : '',
          path: skillPath,
          dir,
          modelInvocable: summary.invocation?.modelInvocable !== false,
          userInvocable: summary.invocation?.userInvocable !== false,
          deletable,
          reason: deletable ? '' : readOnlyReason(summary),
        })
      }

      rows.sort((a, b) => {
        const rank = { user: 0, project: 1, custom: 2, plugin: 3, bundled: 4 }
        const byCategory = (rank[a.category] ?? 9) - (rank[b.category] ?? 9)
        return byCategory !== 0 ? byCategory : a.name.localeCompare(b.name)
      })

      sendJson(res, 200, {
        rows,
        complete,
        roots,
        counts: {
          total: rows.length,
          deletable: rows.filter(row => row.deletable).length,
        },
      })
    },
  }), 'skill-manager: POST list')

  /* ---- remove: delete one user-owned skill directory ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REMOVE_PATH,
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
      const name = typeof parsed.name === 'string' ? parsed.name.trim() : ''
      if (!name) {
        sendJson(res, 400, { code: 'bad-request', message: 'name is required' })
        return
      }

      // Re-read the catalog and look the skill up by name. Trusting a path sent
      // by the browser would let any page delete any directory; the catalog is
      // the only authority for where a skill actually lives. The lookup spans
      // every agent scope for the same reason the list does.
      let summary
      try {
        const catalog = await collectCatalog(ctx)
        summary = catalog.skills.find(entry => entry.name === name)
      } catch (error) {
        sendJson(res, 500, {
          code: 'catalog-failed',
          message: error instanceof Error ? error.message : String(error),
        })
        return
      }
      if (!summary) {
        sendJson(res, 404, { code: 'not-found', message: `no skill named "${name}"` })
        return
      }
      if (!DELETABLE_SOURCES.has(summary.source)) {
        sendJson(res, 403, {
          code: 'read-only',
          message: readOnlyReason(summary),
        })
        return
      }
      const skillPath = typeof summary.path === 'string' ? summary.path : ''
      if (!skillPath) {
        sendJson(res, 403, { code: 'read-only', message: 'this skill has no file on disk' })
        return
      }
      const dir = dirname(resolve(skillPath))
      if (!isDeletablePath(dir, roots)) {
        sendJson(res, 403, {
          code: 'read-only',
          message: 'this skill does not live in a user-writable skill root',
        })
        return
      }
      // Never delete the filesystem root or a root itself.
      if (basename(dir) === '' || resolve(dir) === resolve(dirname(dir))) {
        sendJson(res, 403, { code: 'read-only', message: 'refusing to delete this directory' })
        return
      }

      const counted = await countEntries(dir)
      try {
        await rm(dir, { recursive: true, force: false })
      } catch (error) {
        // A stale catalog can name a skill whose directory is already gone.
        // That is not a failure of this request, so report it as not-found
        // rather than as an internal error.
        const code = error && typeof error === 'object' ? error.code : ''
        if (code === 'ENOENT') {
          sendJson(res, 404, { code: 'not-found', message: `the directory for "${name}" no longer exists` })
          return
        }
        sendJson(res, 500, {
          code: 'delete-failed',
          message: error instanceof Error ? error.message : String(error),
        })
        return
      }

      sendJson(res, 200, {
        ok: true,
        name,
        removed: dir,
        files: counted.files,
        dirs: counted.dirs,
      })
    },
  }), 'skill-manager: POST remove')

  /* ---- detail: the full SKILL.md body for one skill ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: DETAIL_PATH,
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
      const name = typeof parsed.name === 'string' ? parsed.name.trim() : ''
      if (!name) {
        sendJson(res, 400, { code: 'bad-request', message: 'name is required' })
        return
      }

      // The catalog, not the browser, decides where a skill lives.
      let summary
      try {
        const catalog = await collectCatalog(ctx)
        summary = catalog.skills.find(entry => entry.name === name)
      } catch (error) {
        sendJson(res, 500, {
          code: 'catalog-failed',
          message: error instanceof Error ? error.message : String(error),
        })
        return
      }
      if (!summary) {
        sendJson(res, 404, { code: 'not-found', message: `no skill named "${name}"` })
        return
      }
      const skillPath = typeof summary.path === 'string' ? summary.path : ''
      if (!skillPath) {
        sendJson(res, 200, {
          ok: true,
          name,
          path: '',
          body: '',
          note: '这个技能由插件注册，没有磁盘上的 SKILL.md',
        })
        return
      }
      const body = await readSkillBody(skillPath, 20000)
      const description = typeof summary.description === 'string' ? summary.description : ''
      const cached = summaryCache.get(summaryKey(name, description))
      sendJson(res, 200, {
        ok: true,
        name,
        path: skillPath,
        description,
        summaryZh: typeof cached === 'string' ? cached : '',
        body,
        note: body === '' ? 'SKILL.md 为空或无法读取' : '',
      })
    },
  }), 'skill-manager: POST detail')

  /* ---- summarize: generate the short Chinese line on demand ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SUMMARIZE_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      if (config.summarize === false) {
        sendJson(res, 200, { ok: false, code: 'disabled', message: '中文概括已在插件配置里关闭' })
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
      // `dryRun` resolves the model route and reports it without calling the
      // model. It answers "which model would write this, and is one available"
      // in milliseconds, which is what a broken setup needs to see first. It
      // needs no skill name, so it is handled before the name check.
      if (parsed.dryRun === true) {
        const probe = await resolveRoute(ctx, config, parsed.route)
        sendJson(res, 200, probe)
        return
      }

      // Accept either one name or a batch, so the page can fill the whole table
      // in a single round-trip instead of one request per row.
      const names = Array.isArray(parsed.names)
        ? parsed.names.filter(value => typeof value === 'string').slice(0, 40)
        : typeof parsed.name === 'string' ? [parsed.name] : []
      if (names.length === 0) {
        sendJson(res, 400, { code: 'bad-request', message: 'name or names is required' })
        return
      }

      let catalog
      try {
        catalog = await collectCatalog(ctx)
      } catch (error) {
        sendJson(res, 500, {
          code: 'catalog-failed',
          message: error instanceof Error ? error.message : String(error),
        })
        return
      }

      const results = {}
      // Make sure the persisted cache is in memory before deciding what needs a
      // model call: otherwise a request that races the initial load would
      // re-translate skills that were already done in an earlier session.
      await loadSummaryCache()
      // A batch can name up to 40 skills. Running them all under one deadline
      // keeps the page from sitting on "generating" for many minutes: whatever
      // finished is returned, the rest are reported as deferred and retried on
      // the next pass.
      const budgetMs = Math.max(5000, Number(config?.summaryBatchMs) > 0 ? Number(config.summaryBatchMs) : 45000)
      const deadline = Date.now() + budgetMs
      for (const name of names) {
        if (Date.now() > deadline) {
          results[name] = { ok: false, code: 'deferred', reason: '本轮时间预算用完，下次继续' }
          continue
        }
        const summary = catalog.skills.find(entry => entry.name === name)
        if (!summary) {
          results[name] = { ok: false, code: 'not-found' }
          continue
        }
        const description = typeof summary.description === 'string' ? summary.description : ''
        if (description === '') {
          results[name] = { ok: false, code: 'no-description' }
          continue
        }
        // Already Chinese, or already cached: no model call needed.
        const key = summaryKey(name, description)
        const cached = summaryCache.get(key)
        if (typeof cached === 'string') {
          results[name] = { ok: true, summaryZh: cached, cached: true }
          continue
        }
        if (isMostlyChinese(description)) {
          results[name] = { ok: true, summaryZh: description, cached: true, native: true }
          continue
        }
        const skillPath = typeof summary.path === 'string' ? summary.path : ''
        const body = skillPath ? await readSkillBody(skillPath, 3000) : ''
        const row = {
          name,
          description,
          category: categoryOf(summary),
        }
        const produced = await summarizeSkill(ctx, config, row, body, parsed.route)
        if (!produced.ok) {
          // The reason travels to the page so a bad model route is diagnosable
          // from the UI instead of a bare "unavailable".
          results[name] = { ok: false, code: produced.code, reason: produced.reason }
          continue
        }
        // Persist immediately: a summary that cost a model call must not be
        // lost if the app closes before the debounced write fires.
        rememberSummary(key, produced.summary)
        results[name] = { ok: true, summaryZh: produced.summary }
      }
      sendJson(res, 200, { ok: true, results })
    },
  }), 'skill-manager: POST summarize')

  /* ---- models: the providers and models the page may choose from ---- */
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
        sendJson(res, 200, { groups: [], note: 'Host 没有提供 llm 服务' })
        return
      }
      let providers
      try {
        providers = await llm.listProviders()
      } catch (error) {
        sendJson(res, 200, {
          groups: [],
          note: `读取模型渠道失败：${error instanceof Error ? error.message : String(error)}`,
        })
        return
      }
      const groups = []
      for (const entry of Array.isArray(providers) ? providers : []) {
        const pid = entry?.id ?? entry?.providerId ?? entry?.name
        if (!pid) continue
        let models = []
        let note = ''
        try {
          // A channel that is not logged in can leave listModels pending for a
          // long time; a short cap keeps the picker responsive and reports the
          // channel as unusable instead of hanging the whole request.
          const listed = await withTimeout(llm.listModels(pid), 8000)
          models = (Array.isArray(listed) ? listed : [])
            .filter(model => model && typeof model.id === 'string')
            .map(model => ({ id: model.id, name: model.name || model.id }))
          if (models.length === 0) note = '没有可用模型'
        } catch (error) {
          note = error instanceof Error ? error.message : String(error)
        }
        groups.push({ id: pid, label: entry.label || entry.name || pid, models, note })
      }
      sendJson(res, 200, { groups })
    },
  }), 'skill-manager: POST models')

  /* ---- cache: inspect and clear the persisted summaries ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CACHE_PATH,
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
      await loadSummaryCache()

      if (parsed.action === 'clear') {
        summaryCache.clear()
        scheduleSummaryCacheWrite()
        await flushSummaryCache()
        sendJson(res, 200, { ok: true, count: 0, path: summaryCachePath })
        return
      }

      // Default action: report what is cached and where it lives.
      sendJson(res, 200, {
        ok: true,
        count: summaryCache.size,
        path: summaryCachePath,
        persistent: summaryCachePath !== '',
      })
    },
  }), 'skill-manager: POST cache')

  /* ---- readme: the plugin's own documentation, for the "?" button ---- */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: README_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      // The README ships beside this module, so resolve it from the module URL
      // rather than a machine-specific path: the same code runs from a profile
      // symlink, a market install, and the source tree.
      let markdown = ''
      let note = ''
      try {
        const here = dirname(fileURLToPath(import.meta.url))
        markdown = await readFile(join(here, 'README.md'), 'utf8')
      } catch (error) {
        note = `读取 README 失败：${error instanceof Error ? error.message : String(error)}`
      }
      sendJson(res, 200, { ok: markdown !== '', markdown, note })
    },
  }), 'skill-manager: POST readme')
}

/**
 * Why a skill cannot be deleted, phrased for the page.
 */
function readOnlyReason(summary) {
  const source = typeof summary?.source === 'string' ? summary.source : 'unknown'
  switch (source) {
    case 'bundled':
      return '内置技能，随 DSH 一起发布'
    case 'project-agents':
    case 'project-dsh':
      return '项目级技能，属于仓库，请在仓库里修改'
    case 'custom':
      return '来自自定义技能目录，请到该目录删除'
    default:
      return '由插件提供，请卸载或禁用对应插件'
  }
}

export default { apply, inject, Config }
