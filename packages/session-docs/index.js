/**
 * @local/session-docs — Host half.
 *
 * - Registers a host-only `ctx.sessionProjections` unit that folds successful
 *   `deliverables/presented` events into a deduplicated file map. The fold is
 *   synchronous and pure; no fs.stat happens in the projection.
 * - Exposes POST /session-docs/list, an authenticated read-only route that
 *   takes only a sessionId, stats each recorded file's mtime, sorts by
 *   mtime descending, and returns a serializable response. No arbitrary path
 *   is accepted from the browser.
 */
import { stat } from 'node:fs/promises'
import { z } from 'zod'
import { initState, applyEvent, dedupKey, STATE_VERSION } from './src/host/records.js'
import { buildList } from './src/host/list.js'

export const LIST_PATH = '/session-docs/list'
export const inject = ['sessionProjections', 'sessions', 'workspaceChanges', 'webServer', 'connection']

const fileRecordSchema = z.object({
  path: z.string(),
  description: z.string().optional(),
  lastPresentedSeq: z.number(),
  lastPresentedIndex: z.number(),
  lastPresentedAtMs: z.number().optional(),
})
const changeRecordSchema = z.object({
  seq: z.number(),
  turn: z.number(),
  time: z.number().optional(),
})
const editRecordSchema = z.object({
  path: z.string(),
  lastEditSeq: z.number(),
  lastEditTurn: z.number(),
  lastEditAtMs: z.number().optional(),
})
const pendingRecordSchema = z.object({
  paths: z.array(z.string()),
  turn: z.number(),
  seq: z.number(),
  time: z.number().optional(),
})
const stateSchema = z.object({
  cwd: z.string(),
  files: z.record(fileRecordSchema),
  changes: z.array(changeRecordSchema),
  edits: z.record(editRecordSchema),
  pending: z.record(pendingRecordSchema),
})

/** Host-only projection: no `wire`, its state never reaches the Client. */
const projectionDefinition = {
  key: 'sessionDocs',
  stateVersion: STATE_VERSION,
  stateSchema,
  init: (header) => initState(header && header.cwd),
  apply: (state, event) => applyEvent(state, event),
}

function statFn(path) {
  return stat(path)
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 16 * 1024) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export async function apply(ctx) {
  // Await registration before publishing the read route, so a request can
  // never observe an unready projection. Disposal is owned by this fiber.
  const handle = await ctx.sessionProjections.register(projectionDefinition)
  ctx.effect(() => () => handle.dispose(), 'session-docs: projection disposal')

  const rejected = (req, res) => {
    const rejection = ctx.connection && ctx.connection.requestRejection
      ? ctx.connection.requestRejection(req)
      : undefined
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }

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
      const text = await readBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large' })
        return
      }
      let body
      try {
        body = JSON.parse(text || '{}')
      } catch {
        sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON' })
        return
      }
      const sessionId = body && typeof body.sessionId === 'string' ? body.sessionId : ''
      if (!sessionId) {
        sendJson(res, 400, { code: 'bad-request', message: 'sessionId required' })
        return
      }
      const session = ctx.sessions.get(sessionId)
      if (!session) {
        sendJson(res, 404, { code: 'session-not-live' })
        return
      }
      const state = handle.stateOf(session)
      // workspace/changes file lists live in the Host recorder, not in the
      // projection (the event only carries { turn }).
      const changesReader = (sid, seq) => ctx.workspaceChanges.summary(sid, seq)
      const result = await buildList(state, statFn, sessionId, changesReader, dedupKey)
      sendJson(res, 200, result)
    },
  }), 'session-docs: POST list')
}
