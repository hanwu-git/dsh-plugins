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
export const STATE_VERSION = 3

/**
 * Initial projection state. `files` maps a dedup key to one record;
 * `changes` lists announced change-summary coordinates; `edits` maps a dedup
 * key to the last successful file-tool edit; `pending` tracks in-flight
 * write/edit/apply_patch calls until their tool/result arrives.
 */
export function initState(cwd) {
  return { cwd: cwd || '', files: {}, changes: [], edits: {}, pending: {} }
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

/** True when an absolute path stays inside cwd; an empty cwd keeps everything. */
function isWithinCwd(absolutePath, cwd) {
  if (!cwd) return true
  const root = dedupKey(cwd, '')
  const target = dedupKey(absolutePath, '')
  if (target === root) return true
  return target.startsWith(root.endsWith(sep) ? root : root + sep)
}

/** Tool arguments arrive as a JSON string in durable events, or as an object. */
function parseToolArguments(raw) {
  if (isRecord(raw)) return raw
  if (typeof raw !== 'string' || raw.length === 0) return null
  try {
    const parsed = JSON.parse(raw)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Extract the raw paths touched by write/edit/apply_patch calls. */
function toolCallPaths(name, data) {
  const args = parseToolArguments(data.arguments)
  if (!args) return []
  if (name === 'write' || name === 'edit') {
    const raw = typeof args.file_path === 'string' ? args.file_path
      : typeof args.path === 'string' ? args.path
        : typeof args.filePath === 'string' ? args.filePath : ''
    return raw ? [raw] : []
  }
  if (name === 'apply_patch') {
    if (typeof args.input !== 'string') return []
    const paths = []
    const pattern = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/
    for (const line of args.input.split(/\r?\n/)) {
      const match = pattern.exec(line)
      if (match) paths.push(match[1].trim())
    }
    return paths
  }
  return []
}

/**
 * Fold one committed session event into state.
 * Valid `deliverables/presented`, `workspace/changes`, and file-tool
 * `tool/call` + `tool/result` events contribute. Within one event a later
 * index overwrites an earlier one; across events a larger seq wins.
 * Returns the SAME reference for events it ignores (cheap for the drive).
 */
export function applyEvent(state, event) {
  if (!event) return state
  if (event.type === 'tool/call') {
    const data = event.data
    if (!isRecord(data)) return state
    const callId = typeof data.callId === 'string' && data.callId.length > 0 ? data.callId : ''
    if (!callId) return state
    const name = typeof data.name === 'string' ? data.name : ''
    const rawPaths = toolCallPaths(name, data)
    if (rawPaths.length === 0) return state
    const seq = Number(event.seq)
    if (!Number.isFinite(seq)) return state
    const cwd = state.cwd || ''
    const paths = []
    const seen = new Set()
    for (const raw of rawPaths) {
      if (typeof raw !== 'string' || raw.trim().length === 0) continue
      const absolute = normalize(isAbsolute(raw) ? raw : resolve(cwd || process.cwd(), raw))
      if (!isWithinCwd(absolute, cwd)) continue
      const key = dedupKey(absolute, cwd)
      if (seen.has(key)) continue
      seen.add(key)
      paths.push(absolute)
    }
    if (paths.length === 0) return state
    const turn = Number.isSafeInteger(data.turn) && data.turn >= 0 ? data.turn : 0
    const time = Number(event.time)
    const entry = {
      paths,
      turn,
      seq,
      ...Number.isFinite(time) ? { time } : {},
    }
    const pending = state.pending || {}
    const prev = pending[callId]
    if (prev && prev.seq === entry.seq && prev.turn === entry.turn
      && prev.time === entry.time && JSON.stringify(prev.paths) === JSON.stringify(entry.paths)) return state
    return { ...state, pending: { ...pending, [callId]: entry } }
  }
  if (event.type === 'tool/result') {
    const data = event.data
    if (!isRecord(data)) return state
    const message = isRecord(data.message) ? data.message : null
    const source = message && isRecord(message.source) ? message.source : null
    const callId = typeof (message && message.toolCallId) === 'string' && message.toolCallId.length > 0
      ? message.toolCallId
      : typeof (source && source.callId) === 'string' && source.callId.length > 0
        ? source.callId
        : typeof data.callId === 'string' && data.callId.length > 0 ? data.callId : ''
    if (!callId) return state
    const pending = state.pending || {}
    const call = pending[callId]
    if (!call) return state
    const nextPending = { ...pending }
    delete nextPending[callId]
    if (message && message.isError) return { ...state, pending: nextPending }
    const seq = Number(event.seq)
    if (!Number.isFinite(seq)) return { ...state, pending: nextPending }
    const time = Number(event.time)
    const cwd = state.cwd || ''
    const edits = { ...(state.edits || {}) }
    let changed = false
    for (const path of call.paths || []) {
      if (typeof path !== 'string' || path.length === 0) continue
      const key = dedupKey(path, cwd)
      const prev = edits[key]
      if (prev && Number.isFinite(prev.lastEditSeq) && prev.lastEditSeq >= seq) continue
      edits[key] = {
        path,
        lastEditSeq: seq,
        lastEditTurn: call.turn,
        ...Number.isFinite(time) ? { lastEditAtMs: time } : {},
      }
      changed = true
    }
    return { ...state, pending: nextPending, ...changed ? { edits } : {} }
  }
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
