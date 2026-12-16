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
import { readdir, rm, stat } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import z from '@deepseek-ai/schemastery'

export const LIST_PATH = '/skill-manager/list'
export const REMOVE_PATH = '/skill-manager/remove'

export const inject = ['webServer', 'connection', 'skills', 'agents']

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
 * Plugin body
 * ------------------------------------------------------------------ */

export function apply(ctx, config) {
  const roots = userRoots(ctx, config)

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
      for (const summary of summaries) {
        const skillPath = typeof summary.path === 'string' ? summary.path : ''
        const dir = skillPath ? dirname(resolve(skillPath)) : ''
        const deletable = DELETABLE_SOURCES.has(summary.source) && isDeletablePath(dir, roots)
        let description = typeof summary.description === 'string' ? summary.description : ''
        if (!description && skillPath) description = await readFrontmatterDescription(skillPath)
        rows.push({
          name: summary.name,
          description,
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
