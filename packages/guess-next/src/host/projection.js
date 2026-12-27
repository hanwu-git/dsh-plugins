/**
 * 猜你下一步~ — pure session-projection fold.
 *
 * State:
 *   pending: { [callId]: { turn, seq, options } }  — tool calls awaiting result
 *   latest:  { turn, seq, options } | null          — latest confirmed proposal
 *
 * A proposal counts only after its tool call succeeds (tool/result without
 * error flags). Invalid arguments never enter `pending`, so a bad model call
 * can never make the button block appear.
 *
 * Ignored events return the SAME state reference (required by the projection
 * driver to avoid needless view publication). `viewState` returns the exact
 * `state.latest` reference so an unchanged view compares equal by Object.is.
 */
import { TOOL_NAME, parseOptionsInput } from './options.js'

export const STATE_VERSION = 1

export function initState() {
  return { pending: {}, latest: null }
}

function isObject(value) {
  return value !== null && typeof value === 'object'
}

function resultCallId(event) {
  const data = event && event.data
  if (!isObject(data) || !isObject(data.message)) return ''
  if (typeof data.message.toolCallId === 'string') return data.message.toolCallId
  if (isObject(data.message.source) && typeof data.message.source.callId === 'string') return data.message.source.callId
  return ''
}

function resultFailed(event) {
  const data = event.data
  if (data.error !== undefined && data.error !== null) return true
  return isObject(data.message) && data.message.isError === true
}

export function applyEvent(state, event) {
  if (!isObject(state) || !isObject(state.pending) || !isObject(event) || !isObject(event.data)) return state

  if (event.type === 'tool/call') {
    if (event.data.name !== TOOL_NAME || typeof event.data.callId !== 'string' || event.data.callId === '') return state
    const options = parseOptionsInput(event.data.arguments)
    if (options === null) return state
    const turn = typeof event.data.turn === 'number' ? event.data.turn : 0
    const seq = typeof event.seq === 'number' ? event.seq : 0
    return {
      ...state,
      pending: {
        ...state.pending,
        [event.data.callId]: { turn, seq, options },
      },
    }
  }

  if (event.type === 'tool/result') {
    const callId = resultCallId(event)
    if (callId === '' || !Object.prototype.hasOwnProperty.call(state.pending, callId)) return state
    const pending = state.pending[callId]
    const rest = { ...state.pending }
    delete rest[callId]
    if (resultFailed(event)) return { ...state, pending: rest }
    const seq = typeof event.seq === 'number' ? event.seq : 0
    return {
      ...state,
      pending: rest,
      latest: { turn: pending.turn, seq, options: pending.options },
    }
  }

  if (event.type === 'turn/end') {
    const turn = event.data.turn
    const keys = Object.keys(state.pending).filter((callId) => state.pending[callId].turn === turn)
    if (keys.length === 0) return state
    const pending = { ...state.pending }
    for (const callId of keys) delete pending[callId]
    return { ...state, pending }
  }

  return state
}

/** Client-visible view: the exact latest confirmed proposal reference (or null). */
export function viewState(state) {
  return isObject(state) ? state.latest ?? null : null
}
