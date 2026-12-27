/**
 * Weekly backup + optional pre-write temporary backup.
 *
 * Weekly file: `<backupDir>/backup_YYYY-Www.md`, one per ISO week.
 * If the app was not open on Monday 09:00, the first open of that week
 * performs the missed backup. Retention is unlimited by default (backupKeep=0).
 */
import { copyFile, mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beijingNow } from './store.js'

const TEMP_PREFIX = 'backup_temp_'
const TEMP_TTL_MS = 24 * 3600 * 1000
const TZ_OFFSET_MS = 8 * 3600 * 1000

export function weeklyName(now = beijingNow()) {
  return `backup_${now.isoWeek}.md`
}

export async function ensureDir(dir) {
  await mkdir(dir, { recursive: true })
  return dir
}

/** List weekly backup names in descending order. */
async function weeklyFiles(dir) {
  try {
    const names = await readdir(dir)
    return names.filter(n => /^backup_\d{4}-W\d{2}\.md$/.test(n)).sort().reverse()
  } catch {
    return []
  }
}

async function pruneWeekly(dir, keep) {
  const n = Number(keep)
  if (!Number.isFinite(n) || n <= 0) return // unlimited
  const files = await weeklyFiles(dir)
  for (const name of files.slice(Math.floor(n))) {
    await unlink(join(dir, name)).catch(() => {})
  }
}

/** Clean up temporary pre-write backups older than 24 hours. */
async function pruneTemp(dir, nowMs = Date.now()) {
  let names
  try { names = await readdir(dir) } catch { return }
  for (const name of names) {
    if (!name.startsWith(TEMP_PREFIX) || !name.endsWith('.md')) continue
    const m = /^backup_temp_(\d{8})_(\d{6})\.md$/.exec(name)
    if (!m) continue
    const stamp = `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}T${m[2].slice(0, 2)}:${m[2].slice(2, 4)}:${m[2].slice(4, 6)}+08:00`
    const at = Date.parse(stamp)
    if (Number.isFinite(at) && nowMs - at > TEMP_TTL_MS) {
      await unlink(join(dir, name)).catch(() => {})
    }
  }
}

/**
 * Ensure the weekly backup for the current ISO week exists.
 * Returns { created, path, weekKey, lastBackup }.
 */
export function weeklyDueAt(now = beijingNow(), weekday = 1, hour = 9, minute = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(now.date)
  if (!m) return Date.now()
  const calendarUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const dow = new Date(calendarUtc).getUTCDay() || 7
  const monday = calendarUtc - (dow - 1) * 86400000 - TZ_OFFSET_MS
  const wd = Math.max(1, Math.min(7, Number(weekday) || 1))
  const hh = Math.max(0, Math.min(23, Number(hour) || 0))
  const mm = Math.max(0, Math.min(59, Number(minute) || 0))
  return monday + (wd - 1) * 86400000 + hh * 3600000 + mm * 60000
}

export async function ensureWeeklyBackup({ filePath, backupDir, keep = 0, weekday = 1, hour = 9, minute = 0, now = beijingNow() }) {
  await ensureDir(backupDir)
  const name = weeklyName(now)
  const target = join(backupDir, name)
  const due = weeklyDueAt(now, weekday, hour, minute)
  const nowMs = Date.now()
  let created = false
  try {
    const info = await stat(target)
    // A new scheduled slot in the same week triggers one fresh snapshot once
    // the configured time has passed and the existing snapshot is older.
    if (nowMs >= due && info.mtimeMs < due) {
      await copyFile(filePath, target)
      created = true
    }
  } catch {
    await copyFile(filePath, target)
    created = true
    await pruneWeekly(backupDir, keep)
  }
  await pruneTemp(backupDir)
  const files = await weeklyFiles(backupDir)
  const nextAt = due > nowMs ? due : due + 7 * 86400000
  return { created, path: target, weekKey: now.isoWeek, lastBackup: files[0] || name, count: files.length, due, nextAt }
}

/** Optional pre-write temporary snapshot; does not consume a weekly slot. */
export async function tempBackup({ filePath, backupDir, now = beijingNow() }) {
  await ensureDir(backupDir)
  const target = join(backupDir, `${TEMP_PREFIX}${now.stamp}.md`)
  const text = await readFile(filePath, 'utf8')
  await writeFile(target, text, 'utf8')
  return target
}

/** Restore a file from a backup snapshot (used on write failure). */
export async function restoreFrom(filePath, backupPath) {
  const text = await readFile(backupPath, 'utf8')
  await writeFile(filePath, text, 'utf8')
}
