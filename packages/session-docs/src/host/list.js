/**
 * Pure list building: merge present + workspace-change paths, stat
 * classification, deterministic ordering, response shape. The I/O (fs.stat
 * and the change-summary reader) is injected so this module stays
 * unit-testable and no filesystem is touched during folding.
 */
import { isAbsolute, resolve } from 'node:path'
import { displayName } from './records.js'

/** Sort key: file mtime first, then the present/change event time as fallback. */
export function sortTime(doc) {
  if (doc.status === 'ok' && doc.mtimeMs !== null && Number.isFinite(doc.mtimeMs)) return doc.mtimeMs
  if (doc.lastPresentedAtMs !== undefined && Number.isFinite(doc.lastPresentedAtMs)) return doc.lastPresentedAtMs
  return Number.NEGATIVE_INFINITY
}

/** Deterministic total order. */
export function compareDocs(a, b) {
  const at = sortTime(a)
  const bt = sortTime(b)
  if (at !== bt) return bt - at
  const as = a.lastPresentedSeq === undefined ? Number.NEGATIVE_INFINITY : a.lastPresentedSeq
  const bs = b.lastPresentedSeq === undefined ? Number.NEGATIVE_INFINITY : b.lastPresentedSeq
  if (as !== bs) return bs - as
  const ai = a.lastPresentedIndex === undefined ? Number.NEGATIVE_INFINITY : a.lastPresentedIndex
  const bi = b.lastPresentedIndex === undefined ? Number.NEGATIVE_INFINITY : b.lastPresentedIndex
  if (ai !== bi) return bi - ai
  return String(a.path).localeCompare(String(b.path))
}

/** Classify one stat result. Never throws for per-file failures. */
export function classifyStat(result) {
  if (result && result.ok === true && result.stats) {
    const mtimeMs = Number(result.stats.mtimeMs)
    const size = Number(result.stats.size)
    return {
      status: 'ok',
      mtimeMs: Number.isFinite(mtimeMs) ? mtimeMs : null,
      size: Number.isFinite(size) ? size : null,
    }
  }
  const code = result && result.error && result.error.code
  if (code === 'ENOENT' || code === 'ENOTDIR') return { status: 'missing', mtimeMs: null, size: null }
  return { status: 'inaccessible', mtimeMs: null, size: null }
}

/**
 * Merge present records and workspace-change summaries into one deduplicated
 * path map. Present wins for description/open coordinates; a path present in
 * both is marked `source: 'both'`.
 * @param {object} recordsState - projection state `{ cwd, files, changes }`.
 * @param {(sessionId:string, seq:number)=>object|undefined} changesReader
 * @param {string} sessionId
 * @param {(path:string, cwd:string)=>string} keyFn - dedup key function.
 */
export function collectPaths(recordsState, changesReader, sessionId, keyFn) {
  const merged = new Map()
  const state = recordsState || {}
  const cwd = state.cwd || ''
  const files = state.files || {}

  // 1) present records (authoritative for description and open coordinates)
  for (const key of Object.keys(files)) {
    const rec = files[key]
    merged.set(key, {
      path: rec.path,
      description: rec.description,
      source: 'present',
      fromEdits: false,
      lastPresentedAtMs: rec.lastPresentedAtMs,
      lastPresentedSeq: rec.lastPresentedSeq,
      lastPresentedIndex: rec.lastPresentedIndex,
    })
  }

  // 2) workspace-change summaries: each announced seq -> summary.files[]
  // A readable summary is authoritative for its turn, so edits folded from
  // tool calls in the same turn are skipped later.
  const resolvedTurns = new Set()
  for (const change of state.changes || []) {
    let summary
    try { summary = changesReader ? changesReader(sessionId, change.seq) : undefined } catch { summary = undefined }
    if (!summary || !Array.isArray(summary.files)) continue
    if (Number.isSafeInteger(change.turn)) resolvedTurns.add(change.turn)
    const base = summary.cwd || cwd
    for (const cf of summary.files) {
      if (!cf || typeof cf.path !== 'string' || cf.path.length === 0) continue
      const absolute = isAbsolute(cf.path) ? cf.path : resolve(base, cf.path)
      const key = keyFn(absolute, base)
      const existing = merged.get(key)
      if (existing) {
        // Keep present's coordinates; only enrich the source marker. A path
        // already marked `changed` (e.g. from edits) stays `changed`.
        if (existing.source === 'present') existing.source = 'both'
        continue
      }
      merged.set(key, {
        path: absolute,
        display: cf.display,
        source: 'changed',
        fromEdits: false,
        lastPresentedAtMs: Number.isFinite(Number(change.time)) ? Number(change.time) : undefined,
        lastPresentedSeq: undefined,
        lastPresentedIndex: undefined,
      })
    }
  }

  // 3) persistent fallback edits folded from tool/call + tool/result. Turns
  // already covered by a readable workspace/changes summary are skipped to
  // avoid duplicates and ignored-file noise.
  const edits = state.edits || {}
  for (const key of Object.keys(edits)) {
    const rec = edits[key]
    if (!rec || typeof rec.path !== 'string' || rec.path.length === 0) continue
    if (resolvedTurns.has(rec.lastEditTurn)) continue
    const existing = merged.get(key)
    if (existing) {
      if (existing.source === 'present') existing.source = 'both'
      continue
    }
    merged.set(key, {
      path: rec.path,
      source: 'changed',
      // Only the fallback knows about this path: a later deletion is scratch
      // noise, so `buildList` drops the row once the file is gone.
      fromEdits: true,
      lastPresentedAtMs: Number.isFinite(Number(rec.lastEditAtMs)) ? Number(rec.lastEditAtMs) : undefined,
      lastPresentedSeq: undefined,
      lastPresentedIndex: undefined,
    })
  }
  return merged
}

/**
 * Build a serializable SessionDocsListResponse.
 * @param {object} recordsState - state from records.js.
 * @param {(path: string) => Promise<{ok:boolean,stats?:object,error?:object}>} statFn
 * @param {string} sessionId
 * @param {(sessionId:string, seq:number)=>object|undefined} changesReader
 * @param {(path:string, cwd:string)=>string} keyFn
 */
export async function buildList(recordsState, statFn, sessionId, changesReader, keyFn) {
  const merged = collectPaths(recordsState, changesReader, sessionId, keyFn)
  const items = []
  for (const rec of merged.values()) {
    let result
    try {
      const stats = await statFn(rec.path)
      result = { ok: true, stats }
    } catch (error) {
      result = { ok: false, error: error && typeof error === 'object' ? error : { code: 'UNKNOWN' } }
    }
    const { status, mtimeMs, size } = classifyStat(result)
    // A fallback edit whose file no longer exists was scratch work, not a
    // delivered document. Official change records and present declarations
    // keep their `missing` row, so a removed deliverable still shows up.
    if (status === 'missing' && rec.fromEdits === true) continue
    items.push({
      path: rec.path,
      displayName: displayName(rec.path),
      ...rec.description !== undefined ? { description: rec.description } : {},
      ...rec.display !== undefined && rec.description === undefined ? { description: rec.display } : {},
      source: rec.source,
      status,
      mtimeMs,
      size,
      ...rec.lastPresentedAtMs !== undefined ? { lastPresentedAtMs: rec.lastPresentedAtMs } : {},
      ...rec.lastPresentedSeq !== undefined ? { lastPresentedSeq: rec.lastPresentedSeq } : {},
      ...rec.lastPresentedIndex !== undefined ? { lastPresentedIndex: rec.lastPresentedIndex } : {},
    })
  }
  items.sort(compareDocs)
  return {
    schemaVersion: 1,
    sessionId,
    items,
    generatedAtMs: Date.now(),
  }
}
