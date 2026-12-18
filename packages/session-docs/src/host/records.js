/**
 * Host domain logic for @local/session-docs — pure, synchronous, no I/O.
 *
 * The state accumulates two kinds of facts across all turns of one session:
 *  - `files`: successful `deliverables/presented` declarations, deduplicated by
 *    normalized path, keeping the latest coordinates used by `present.open`.
 *  - `changes`: `workspace/changes` announcements (seq/turn/time only). The
 *    actual changed-file list is read from `ctx.workspaceChanges.summary` at
 *    query time — the event itself carries no file list.
 * It is designed as the `state` of a host-only `ctx.sessionProjections` unit:
 * `init` and `apply` are pure and synchronous, so no fs.stat happens here.
 */
import { isAbsolute, normalize, resolve, sep } from 'node:path'

/** State version for the projection cache; bump when fold semantics change. */
export const STATE_VERSION = 2

/**
 * Initial projection state. `files` maps a dedup key to one record;
 * `changes` lists announced change-summary coordinates.
 */
export function initState(cwd) {
  return { cwd: cwd || '', files: {}, changes: [] }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Validate the durable event shape, mirroring official isPresentedData. */
export function isPresentedData(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const { turn, callId, files } = value
  return typeof turn === 'number' && Number.isSafeInteger(turn) && turn >= 1
    && typeof callId === 'string' && callId.length > 0
    && Array.isArray(files)
}

/** Validate one declared file, mirroring official isPresentedFile. */
export function isPresentedFile(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const { path, description } = value
  return typeof path === 'string' && path.trim().length > 0
    && (description === undefined || typeof description === 'string')
}

/**
 * Normalize a declared path into a dedup key.
 * Relative paths resolve against the session cwd; Windows keys are folded to
 * lower case. The returned key is for comparison only, never displayed.
 */
export function dedupKey(rawPath, cwd) {
  const absolute = isAbsolute(rawPath) ? rawPath : resolve(cwd || process.cwd(), rawPath)
  const normalized = normalize(absolute)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

/** Last path segment for display; handles both slash styles and trailing sep. */
export function displayName(path) {
  const trimmed = path.replace(/[\\/]+$/, '')
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return at === -1 ? trimmed : trimmed.slice(at + 1)
}

/**
 * Fold one committed session event into state.
 * Only valid `deliverables/presented` events contribute. Within one event a
 * later index overwrites an earlier one; across events a larger seq wins.
 * Returns the SAME reference for events it ignores (cheap for the drive).
 */
export function applyEvent(state, event) {
  if (!event) return state
  // workspace/changes carries only { turn }; the file list lives in the Host
  // recorder, read at query time. Keep one coordinate per announcement seq.
  if (event.type === 'workspace/changes') {
    const data = event.data
    if (!isRecord(data) || !Number.isSafeInteger(data.turn) || data.turn < 1) return state
    const seq = Number(event.seq)
    if (!Number.isFinite(seq)) return state
    const changes = state.changes || []
    if (changes.some((c) => c.seq === seq)) return state
    return { ...state, changes: [...changes, {
      seq,
      turn: data.turn,
      ...Number.isFinite(Number(event.time)) ? { time: Number(event.time) } : {},
    }] }
  }
  if (event.type !== 'deliverables/presented') return state
  if (!isPresentedData(event.data)) return state
  const { files } = event.data
  const cwd = state.cwd
  const seq = Number(event.seq)
  const time = Number(event.time)
  let next = null
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    if (!isPresentedFile(file)) continue
    const key = dedupKey(file.path, cwd)
    const prev = (next || state).files[key]
    if (prev && (prev.lastPresentedSeq > seq
      || (prev.lastPresentedSeq === seq && prev.lastPresentedIndex >= index))) continue
    if (next === null) next = { ...state, files: { ...state.files } }
    next.files[key] = {
      path: file.path,
      description: file.description,
      lastPresentedSeq: seq,
      lastPresentedIndex: index,
      ...Number.isFinite(time) ? { lastPresentedAtMs: time } : {},
    }
  }
  return next === null ? state : next
}

/** Fold several events, returning the final state reference. */
export function foldEvents(events, cwd, start = initState(cwd)) {
  let state = start
  for (const event of events) state = applyEvent(state, event)
  return state
}
