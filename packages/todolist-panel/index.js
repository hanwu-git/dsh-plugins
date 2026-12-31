/**
 * @local/todolist-panel — Host half.
 *
 * Owns the local todolist.md file: parsing, urgency sorting, weekly backup,
 * validated atomic writes with rollback, report generation and short model
 * calls. The browser half only sends actions and field values; it never sends
 * arbitrary file paths or raw Markdown to overwrite the ledger with.
 */
import { spawn } from 'node:child_process'
import { copyFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import z from '@deepseek-ai/schemastery'
// Nested modules are loaded with a cache-busting query on each activation so
// local HMR recomposition picks up edits to src/host/* without an app restart.
async function loadModules() {
  const q = `?v=2-${Date.now()}`
  const [store, backup, chat, report, llm] = await Promise.all([
    import(`./src/host/store.js${q}`),
    import(`./src/host/backup.js${q}`),
    import(`./src/host/chat.js${q}`),
    import(`./src/host/report.js${q}`),
    import(`./src/host/llm.js${q}`),
  ])
  return { store, backup, chat, report, llm }
}

export const BASE = '/plugins/todolist-panel'
export const STATE_PATH = `${BASE}/state`
export const MODELS_PATH = `${BASE}/models`
export const CHAT_PATH = `${BASE}/chat`
export const REANALYZE_PATH = `${BASE}/reanalyze`
export const WRITE_PATH = `${BASE}/write`
export const BACKUP_PATH = `${BASE}/backup`
export const REPORT_PATH = `${BASE}/report`
export const OPEN_PATH = `${BASE}/open`
export const ONLINE_DOCS_PATH = `${BASE}/online-docs`
export const BROWSE_PATH = `${BASE}/browse`
export const INIT_PATH = `${BASE}/init`

export const inject = ['webServer', 'connection', 'llm']

export const Config = z.object({
  filePath: z.string().default('D:\\BD_work\\TODOLIST\\todolist.md').volatile(),
  reportDir: z.string().default('D:\\BD_work\\TODOLIST\\reports').volatile(),
  backupDir: z.string().default('D:\\BD_work\\TODOLIST\\.dsh\\backup').volatile(),
  backupWeekly: z.boolean().default(true).volatile(),
  backupWeekday: z.number().default(1).volatile(),
  backupHour: z.number().default(9).volatile(),
  backupMinute: z.number().default(0).volatile(),
  backupKeep: z.number().default(0).volatile(),
  backupBeforeWrite: z.boolean().default(false).volatile(),
  mode: z.string().default('overlay').volatile(),
  provider: z.string().default('').volatile(),
  model: z.string().default('').volatile(),
  followSessionModel: z.boolean().default(true).volatile(),
  showClosed: z.boolean().default(false).volatile(),
  defaultListLimit: z.number().default(50).volatile(),
})

const MAX_BODY = 256 * 1024

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function isLoopback(req) {
  const host = String(req.headers.host || '')
  const origin = req.headers.origin
  if (!/(^|\.)localhost(:\d+)?$|^127\.0\.0\.1(:\d+)?$/i.test(host)) return false
  if (origin !== undefined && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(String(origin))) return false
  return true
}

function safePath(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || !isAbsolute(text) || text.includes('..') || /[\0<>|*?"\r\n]/.test(text)) return fallback
  return resolve(text)
}

/** Reject a user-supplied location that is not a clean absolute path. */
function requireAbsolutePath(value, label) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) throw new Error(`请填写${label}`)
  if (!isAbsolute(text)) throw new Error(`${label}请填写绝对路径，例如 D:\\BD_work\\TODOLIST`)
  if (text.includes('..') || /[\0<>|*?"\r\n]/.test(text)) throw new Error(`${label}包含非法字符`)
  return resolve(text)
}

/**
 * Accept either a directory or a file path: a directory resolves to
 * `<dir>/todolist.md`, a `.md` file is used as-is, and anything else on disk
 * that is missing is treated as a directory when it has no `.md` suffix.
 */
async function resolveLedgerPath(value) {
  const raw = requireAbsolutePath(value, '目录或文件路径')
  let info = null
  try { info = await stat(raw) } catch { info = null }
  if (info?.isDirectory()) return join(raw, M.store.DEFAULT_FILE_NAME)
  if (info?.isFile()) return raw
  if (/[\\/]$/.test(raw) || !/\.md$/i.test(raw)) return join(raw, M.store.DEFAULT_FILE_NAME)
  return raw
}

/** Where a directory's ledger would live, plus the Markdown files already there. */
async function browseDirectory(value) {
  const dir = requireAbsolutePath(value, '目录')
  let info = null
  try { info = await stat(dir) } catch { info = null }
  if (info && !info.isDirectory()) throw new Error('这是一个文件，请填写它所在的目录')
  const exists = !!info
  const names = exists ? await readdir(dir).catch(() => []) : []
  const mdFiles = names.filter(n => /\.md$/i.test(n)).sort((a, b) => a.localeCompare(b)).slice(0, 50)
  const target = join(dir, M.store.DEFAULT_FILE_NAME)
  return {
    ok: true,
    dir,
    exists,
    mdFiles,
    target,
    targetExists: mdFiles.includes(M.store.DEFAULT_FILE_NAME),
  }
}

function settingsOf(body, config) {
  const s = body?.settings && typeof body.settings === 'object' ? body.settings : {}
  return {
    filePath: safePath(s.filePath, config.filePath),
    reportDir: safePath(s.reportDir, config.reportDir),
    backupDir: safePath(s.backupDir, config.backupDir),
    backupWeekly: s.backupWeekly !== undefined ? !!s.backupWeekly : config.backupWeekly !== false,
    backupWeekday: Number.isFinite(Number(s.backupWeekday)) ? Number(s.backupWeekday) : (Number(config.backupWeekday) || 1),
    backupHour: Number.isFinite(Number(s.backupHour)) ? Number(s.backupHour) : (Number(config.backupHour) ?? 9),
    backupMinute: Number.isFinite(Number(s.backupMinute)) ? Number(s.backupMinute) : (Number(config.backupMinute) ?? 0),
    backupKeep: Number.isFinite(Number(s.backupKeep)) ? Number(s.backupKeep) : (Number(config.backupKeep) || 0),
    backupBeforeWrite: s.backupBeforeWrite !== undefined ? !!s.backupBeforeWrite : !!config.backupBeforeWrite,
    followSessionModel: s.followSessionModel !== undefined ? !!s.followSessionModel : config.followSessionModel !== false,
    showClosed: s.showClosed !== undefined ? !!s.showClosed : !!config.showClosed,
    provider: typeof s.provider === 'string' ? s.provider : (config.provider || ''),
    model: typeof s.model === 'string' ? s.model : (config.model || ''),
  }
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function loadTasks(settings, now = M.store.beijingNow()) {
  const text = await readFile(settings.filePath, 'utf8').then(t => t.replace(/^\uFEFF/, ''))
  const parsed = M.store.parseTodolist(text)
  return M.store.sortTasks(parsed.tasks, now)
}

async function loadState(ctx, body, config) {
  const settings = settingsOf(body, config)
  const now = M.store.beijingNow()
  let text
  try {
    text = await readFile(settings.filePath, 'utf8').then(t => t.replace(/^\uFEFF/, ''))
  } catch (error) {
    const missing = error?.code === 'ENOENT'
    const hint = missing
      ? `找不到待办文件：${settings.filePath}。请在「设置」里改成你自己的 todolist.md 路径，或先建一个同格式的 Markdown 文件。`
      : `读取待办文件失败：${error.message}`
    return { ok: false, missing, error: hint, filePath: settings.filePath }
  }
  const parsed = M.store.parseTodolist(text)
  const check = M.store.validateText(text)
  let backup = null
  if (settings.backupWeekly) {
    try {
      backup = await M.backup.ensureWeeklyBackup({
        filePath: settings.filePath,
        backupDir: settings.backupDir,
        keep: settings.backupKeep,
        weekday: settings.backupWeekday,
        hour: settings.backupHour,
        minute: settings.backupMinute,
        now,
      })
    } catch (error) {
      backup = { error: String(error.message || error) }
    }
  }
  const catalog = await M.llm.modelCatalog(ctx, body?.umc)
  const route = M.llm.resolveRoute(body?.route, settings, catalog, settings.followSessionModel)
  const sorted = M.store.sortTasks(parsed.tasks, now)
  const isActive = (t) => !['已完成', '已关闭'].includes(t.status)
  const summary = {
    total: sorted.length,
    active: sorted.filter(isActive).length,
    overdue: sorted.filter(t => isActive(t) && t.group === 'overdue').length,
    noDeadline: sorted.filter(t => isActive(t) && t.group === 'none').length,
    closed: sorted.filter(t => t.status === '已关闭').length,
    completed: sorted.filter(t => t.status === '已完成').length,
  }
  return {
    ok: true,
    filePath: settings.filePath,
    reportDir: settings.reportDir,
    backupDir: settings.backupDir,
    now: now.time,
    weekKey: now.isoWeek,
    backup,
    validation: check,
    summary,
    tasks: sorted,
    onlineDocs: M.store.parseOnlineDocs(text).docs,
    catalog: { groups: catalog.groups, current: catalog.current, route },
  }
}

async function performWrite(ctx, body, config) {
  const settings = settingsOf(body, config)
  const now = M.store.beijingNow()
  const items = Array.isArray(body?.items) && body.items.length > 0
    ? body.items
    : [{ action: body?.action, fields: body?.fields }]
  for (const item of items) {
    if (!['create', 'update', 'close'].includes(item?.action)) throw new Error('非法写入动作')
    if (!item.fields || typeof item.fields !== 'object') throw new Error('缺少写入字段')
  }
  const before = await readFile(settings.filePath, 'utf8').then(t => t.replace(/^\uFEFF/, ''))
  const parsed = M.store.parseTodolist(before)
  const check = M.store.validateText(before)
  if (!check.ok) throw new Error(`原文件结构异常，已停止写入：${check.errors[0]}`)

  const weekly = settings.backupWeekly
    ? await M.backup.ensureWeeklyBackup({ filePath: settings.filePath, backupDir: settings.backupDir, keep: settings.backupKeep, weekday: settings.backupWeekday, hour: settings.backupHour, minute: settings.backupMinute, now })
    : null
  const temp = settings.backupBeforeWrite
    ? await M.backup.tempBackup({ filePath: settings.filePath, backupDir: settings.backupDir, now })
    : null
  const rollbackPath = temp || weekly?.path
  const tmpPath = `${settings.filePath}.dsh-tmp-${now.stamp}`

  const { text, affectedIds } = M.store.applyWrites(parsed, items, now)
  try {
    await writeFile(tmpPath, text, 'utf8')
    const tmpCheck = M.store.validateText(await readFile(tmpPath, 'utf8'))
    if (!tmpCheck.ok) throw new Error(`临时文件校验失败：${tmpCheck.errors[0]}`)
    await rename(tmpPath, settings.filePath)
    const after = await readFile(settings.filePath, 'utf8').then(t => t.replace(/^\uFEFF/, ''))
    const afterCheck = M.store.validateText(after)
    const afterParsed = M.store.parseTodolist(after)
    for (const id of affectedIds) {
      if (!afterParsed.tasks.some(t => t.id === id)) {
        throw new Error(`回读校验失败：${afterCheck.errors[0] || `目标行 ${id} 丢失`}`)
      }
    }
    return {
      ok: true,
      affectedId: affectedIds[0],
      affectedIds,
      action: items[0].action,
      backupPath: rollbackPath || null,
      weeklyBackup: weekly?.path || null,
      updatedAt: now.time,
      state: await loadState(ctx, { settings }, config),
    }
  } catch (error) {
    if (rollbackPath) await M.backup.restoreFrom(settings.filePath, rollbackPath).catch(() => {})
    throw error
  } finally {
    await unlink(tmpPath).catch(() => {})
  }
}

let M = null

function openTarget(path, allowed) {
  const target = resolve(path)
  const root = dirname(allowed.filePath)
  const ok = allowed.set.has(target) || target.startsWith(root + '\\') || target.startsWith(root + '/')
  if (!ok) throw new Error('只允许打开已配置的待办文件、备份目录或报告目录')
  return target
}

export async function apply(ctx, config) {
  M = await loadModules()
  const guard = (req, res) => {
    const rejection = ctx.connection?.requestRejection?.(req)
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }
  const post = (path, handler) => ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path,
    handler: (req, res) => (async () => {
      if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'request-not-trusted' })
      if (guard(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const text = await readBody(req)
      if (text === null) return sendJson(res, 413, { ok: false, error: 'payload-too-large' })
      let body
      try { body = JSON.parse(text || '{}') } catch { return sendJson(res, 400, { ok: false, error: 'bad-request' }) }
      try {
        const value = await handler(body)
        sendJson(res, 200, value)
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error?.message || error).slice(0, 400) })
      }
    })().catch((error) => {
      try {
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error?.message || error).slice(0, 400) })
        else res.destroy()
      } catch { /* socket gone */ }
    })
  }), `todolist-panel: ${path}`)

  post(STATE_PATH, (body) => loadState(ctx, body, config))
  post(MODELS_PATH, (body) => M.llm.modelCatalog(ctx, body?.umc))
  post(CHAT_PATH, async (body) => {
    const settings = settingsOf(body, config)
    const now = M.store.beijingNow()
    let tasks
    try {
      tasks = await loadTasks(settings, now)
    } catch (error) {
      return { ok: false, error: `读取待办文件失败：${error.message}` }
    }
    const catalog = await M.llm.modelCatalog(ctx, body?.umc)
    const route = M.llm.resolveRoute(body?.route, settings, catalog, settings.followSessionModel)
    const result = await M.chat.interpretChat({
      text: body?.text,
      history: body?.history,
      draft: body?.draft,
      drafts: body?.drafts,
      tasks,
      route: body?.route || route,
      config: settings,
      followSessionModel: settings.followSessionModel,
      umc: body?.umc,
      ctx,
    })
    return { ok: true, ...result }
  })
  post(REANALYZE_PATH, async (body) => {
    const settings = settingsOf(body, config)
    const now = M.store.beijingNow()
    let tasks
    try {
      tasks = await loadTasks(settings, now)
    } catch (error) {
      return { ok: false, error: `读取待办文件失败：${error.message}` }
    }
    const catalog = await M.llm.modelCatalog(ctx, body?.umc)
    const route = M.llm.resolveRoute(body?.route, settings, catalog, settings.followSessionModel)
    const result = await M.chat.reanalyzeChat({
      text: body?.text,
      history: body?.history,
      draft: body?.draft,
      drafts: body?.drafts,
      tasks,
      route: body?.route || route,
      config: settings,
      followSessionModel: settings.followSessionModel,
      umc: body?.umc,
      ctx,
      filePath: settings.filePath,
    })
    return { ok: true, ...result }
  })
  post(WRITE_PATH, (body) => performWrite(ctx, body, config))
  post(BACKUP_PATH, async (body) => {
    const settings = settingsOf(body, config)
    const now = M.store.beijingNow()
    if (body?.kind === 'temp') {
      const path = await M.backup.tempBackup({ filePath: settings.filePath, backupDir: settings.backupDir, now })
      return { ok: true, path, kind: 'temp' }
    }
    // Force re-snapshot of the current week (e.g. "立即备份" in the footer).
    await M.backup.ensureDir(settings.backupDir)
    const path = join(settings.backupDir, M.backup.weeklyName(now))
    await copyFile(settings.filePath, path)
    return { ok: true, path, kind: 'weekly', weekKey: now.isoWeek }
  })
  post(REPORT_PATH, async (body) => {
    const settings = settingsOf(body, config)
    const state = await loadState(ctx, { settings }, config)
    if (!state.ok) return state
    const result = await M.report.generateReport({
      tasks: state.tasks,
      range: body?.range,
      custom: body?.custom,
      reportDir: settings.reportDir,
      config: settings,
      followSessionModel: settings.followSessionModel,
      umc: body?.umc,
      route: body?.route,
      ctx,
    })
    return { ok: true, ...result, state }
  })
  post(ONLINE_DOCS_PATH, async (body) => {
    const settings = settingsOf(body, config)
    const now = M.store.beijingNow()
    const op = body?.op || 'update'
    if (!['update', 'add', 'delete'].includes(op)) throw new Error('非法在线文档操作')
    const url = String(body?.url || '')
    if (op !== 'add' && !url) throw new Error('缺少在线文档链接')
    const before = await readFile(settings.filePath, 'utf8').then(t => t.replace(/^\uFEFF/, ''))
    const weekly = settings.backupWeekly
      ? await M.backup.ensureWeeklyBackup({ filePath: settings.filePath, backupDir: settings.backupDir, keep: settings.backupKeep, weekday: settings.backupWeekday, hour: settings.backupHour, minute: settings.backupMinute, now })
      : null
    const temp = settings.backupBeforeWrite
      ? await M.backup.tempBackup({ filePath: settings.filePath, backupDir: settings.backupDir, now })
      : null
    const rollbackPath = temp || weekly?.path
    const tmpPath = `${settings.filePath}.dsh-tmp-${now.stamp}`
    let result
    if (op === 'add') result = M.store.applyOnlineDocAdd(before, body?.doc || {}, now)
    else if (op === 'delete') result = M.store.applyOnlineDocDelete(before, url, now)
    else result = M.store.applyOnlineDocWrite(before, url, {
      status: body?.status,
      note: body?.note,
    }, now)
    const { text, affected } = result
    try {
      await writeFile(tmpPath, text, 'utf8')
      await rename(tmpPath, settings.filePath)
      const after = await readFile(settings.filePath, 'utf8').then(t => t.replace(/^\uFEFF/, ''))
      const afterDocs = M.store.parseOnlineDocs(after).docs
      if (op === 'delete') {
        if (afterDocs.some(d => d.url === url)) throw new Error('删除回读校验失败')
      } else {
        const check = afterDocs.find(d => d.url === (affected.url || url))
        if (!check || check.status !== affected.status || check.note !== affected.note) {
          throw new Error('在线文档回读校验失败')
        }
      }
      return {
        ok: true,
        affected,
        backupPath: rollbackPath || null,
        state: await loadState(ctx, { settings }, config),
      }
    } catch (error) {
      if (rollbackPath) await M.backup.restoreFrom(settings.filePath, rollbackPath).catch(() => {})
      throw error
    } finally {
      await unlink(tmpPath).catch(() => {})
    }
  })
  post(OPEN_PATH, async (body) => {
    const settings = settingsOf(body, config)
    const allowed = {
      filePath: settings.filePath,
      set: new Set([settings.filePath, settings.reportDir, settings.backupDir]),
    }
    const target = openTarget(String(body?.path || ''), allowed)
    if (process.platform !== 'win32') throw new Error('仅支持 Windows 资源管理器打开')
    const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' })
    child.unref()
    return { ok: true, path: target }
  })
  post(BROWSE_PATH, (body) => browseDirectory(body?.dir || body?.path || ''))
  // Create an empty, structurally valid ledger so a fresh machine never has to
  // author the file by hand. Never overwrites: an existing file is an error.
  post(INIT_PATH, async (body) => {
    const now = M.store.beijingNow()
    const target = await resolveLedgerPath(body?.path || body?.dir || '')
    if (await stat(target).then(() => true).catch(() => false)) {
      throw new Error(`该位置已有文件，未覆盖：${target}`)
    }
    await mkdir(dirname(target), { recursive: true })
    const tmp = `${target}.dsh-tmp-${now.stamp}`
    try {
      await writeFile(tmp, M.store.renderTemplate(now), 'utf8')
      const check = M.store.validateText(await readFile(tmp, 'utf8'))
      if (!check.ok) throw new Error(`模板校验失败：${check.errors[0]}`)
      await rename(tmp, target)
    } finally {
      await unlink(tmp).catch(() => {})
    }
    const created = await readFile(target, 'utf8')
    if (M.store.parseTodolist(created).tasks.length !== 0) throw new Error('模板回读校验失败：不应包含任务行')
    const settings = settingsOf({ settings: { filePath: target } }, config)
    return { ok: true, created: target, state: await loadState(ctx, { settings }, config) }
  })
}
