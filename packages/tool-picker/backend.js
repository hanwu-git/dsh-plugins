/**
 * Tool picker — Host half.
 *
 * Serves the settings page's tool list as an exact Fetch route on the shared
 * /api channel (the same pattern dsh-plugin-market uses) and hides the tools
 * the user unchecked from every agent's model-facing catalog with a per-agent
 * `tools.restrict()` mask. Tool plugins stay mounted and configured; only
 * what the model sees changes, so unchecked tools never appear in the
 * conversation. The checked state lives in this plugin's own `hidden` config
 * field — nothing else in the profile is touched.
 */
import { scopeOf } from '@deepseek-ai/dsh-scope'
import z from '@deepseek-ai/schemastery'

/** Live preferences projected to the browser. */
export const Config = z.object({
  /** Tool names the model must not see; edits apply to live agents immediately. */
  hidden: z.array(z.string()).default([]).volatile(),
})

/** Required services. `connection` joins through its own inject scope below. */
export const inject = ['tools', 'agents']

/** Exact /api Fetch route serving the settings page. */
const ENDPOINT = 'tool-picker-list'
const ROUTE_PATH = '/api/tool-picker-list'
const MAX_DESCRIPTION = 240

/**
 * Plugin body.
 * @param ctx - plugin context.
 * @param config - validated configuration; `hidden` is a live reference.
 */
export function apply(ctx, config) {
  /** agent.id → { dispose(), deny } for the mask this plugin applied. */
  const restrictions = new Map()

  const readHidden = () => {
    try {
      const value = config.hidden.get()
      return Array.isArray(value)
        ? value.filter(name => typeof name === 'string' && name.length > 0)
        : []
    } catch {
      return []
    }
  }

  /** Names visible to one agent right now (best effort). */
  const visibleNames = (agent) => {
    const names = new Set()
    try {
      for (const definition of ctx.tools.definitions(scopeOf(agent.ctx))) names.add(definition.name)
    } catch { /* the scope may already be tearing down */ }
    return names
  }

  const clearAgent = (id) => {
    const record = restrictions.get(id)
    if (record === undefined) return
    restrictions.delete(id)
    try { record.dispose() } catch { /* already gone with the agent */ }
  }

  const applyToAgent = (agent) => {
    const previousDeny = restrictions.get(agent.id)?.deny ?? []
    clearAgent(agent.id)
    const hidden = readHidden()
    if (hidden.length === 0) return
    let record
    try {
      record = { dispose: agent.ctx.tools.restrict({ deny: hidden }), deny: hidden }
    } catch {
      // Some names are unknown to this agent's scope: never visible here, or
      // registered on the agent itself (agent-local tools cannot be masked).
      // Keep the names that are still restrictable and report the rest.
      const visible = visibleNames(agent)
      const keep = hidden.filter(name => previousDeny.includes(name) || visible.has(name))
      const dropped = hidden.filter(name => !keep.includes(name))
      if (dropped.length > 0) {
        ctx.logger.warn(`tool-picker: not restrictable for agent ${agent.id}: ${dropped.join(', ')}`)
      }
      if (keep.length === 0) return
      try {
        record = { dispose: agent.ctx.tools.restrict({ deny: keep }), deny: keep }
      } catch (error) {
        ctx.logger.warn(`tool-picker: restrict failed for agent ${agent.id}: ${error?.message ?? error}`)
        return
      }
    }
    // Anchor the mask on the agent's scope so it dies with the agent even if
    // this plugin unloads first; keep the anchor here too so a config change
    // can replace it without a window where hidden tools are visible again.
    const inner = record.dispose
    const anchor = agent.ctx.effect(
      () => () => { try { inner() } catch { /* already disposed */ } },
      `tool-picker: mask ${agent.id}`,
    )
    restrictions.set(agent.id, {
      deny: record.deny,
      dispose: () => {
        try { anchor() } catch { /* anchor already gone */ }
        try { inner() } catch { /* already disposed */ }
      },
    })
  }

  ctx.effect(() => ctx.on('agent/created', ({ agent }) => {
    try { applyToAgent(agent) } catch (error) {
      ctx.logger.warn(`tool-picker: agent/created apply failed: ${error?.message ?? error}`)
    }
  }), 'tool-picker: agent/created')

  ctx.effect(() => ctx.on('agent/disposed', ({ agent }) => {
    restrictions.delete(agent.id)
  }), 'tool-picker: agent/disposed')

  // A volatile-only config change commits the new reference live and emits
  // this event on this plugin's fiber; re-mask every live agent from it.
  ctx.effect(() => ctx.on('loader/volatile-update', () => {
    for (const agent of ctx.agents.list()) {
      try { applyToAgent(agent) } catch (error) {
        ctx.logger.warn(`tool-picker: reapply failed for ${agent.id}: ${error?.message ?? error}`)
      }
    }
  }), 'tool-picker: live config refresh')

  ctx.effect(() => () => {
    for (const id of [...restrictions.keys()]) clearAgent(id)
  }, 'tool-picker: own every mask')

  // Agents that were already live when this plugin activated.
  for (const agent of ctx.agents.list()) {
    try { applyToAgent(agent) } catch (error) {
      ctx.logger.warn(`tool-picker: initial apply failed for ${agent.id}: ${error?.message ?? error}`)
    }
  }

  // The tool list for the settings page, served as an exact Fetch route on
  // the shared /api channel. The client speaks the Connection RPC envelope
  // (ctx.connection.rpc.call), so the Desktop IPC transport keeps working;
  // authentication and the owner check belong to the /api carrier itself.
  // Registration follows the dsh-plugin-market pattern: an exact route only
  // touches connection's own route table, so it never needs webServer here.
  ctx.inject(['connection'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: ROUTE_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        let message
        try { message = await request.json() } catch {
          return new Response('body is not JSON', { status: 400 })
        }
        const rpcId = typeof message?.rpcId === 'string' ? message.rpcId : 'invalid-request'
        const reply = result => Response.json({ type: 'server-response', rpcId, result })
        if (message?.type !== 'client-request' || message.method !== ENDPOINT) {
          return reply({
            ok: false,
            error: { code: 'gateway/bad-request', message: `expected ${ENDPOINT}`, details: {} },
          })
        }
        try {
          return reply({ ok: true, value: { tools: collectTools() } })
        } catch (error) {
          return reply({
            ok: false,
            error: { code: 'tool-picker/internal', message: String(error?.message ?? error), details: {} },
          })
        }
      },
    }), 'tool-picker: fetch route')
  })

  /** Names and short descriptions visible somewhere right now, sorted by name. */
  function collectTools() {
    const seen = new Map()
    const add = (definition) => {
      const name = definition?.name
      if (typeof name !== 'string' || name.length === 0 || seen.has(name)) return
      seen.set(name, {
        name,
        description: typeof definition.description === 'string'
          ? definition.description.slice(0, MAX_DESCRIPTION)
          : '',
      })
    }
    try { for (const definition of ctx.tools.definitions()) add(definition) } catch { /* registry unavailable */ }
    for (const agent of ctx.agents.list()) {
      try { for (const definition of ctx.tools.definitions(scopeOf(agent.ctx))) add(definition) } catch { /* scope unavailable */ }
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  }
}
