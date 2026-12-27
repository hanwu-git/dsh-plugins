/**
 * dsh-guess-next — Host half of 「猜你下一步~」.
 *
 * Two jobs only:
 * 1. Register the model tool `propose_next_steps`. The model calls it ONLY when
 *    the reply really offers the user a choice of next steps (2–3 complete
 *    follow-up instructions, priority order). No call → no options state → no UI.
 * 2. Register a client-visible `sessionProjections` unit that folds the tool's
 *    committed `tool/call` / `tool/result` events into the latest confirmed
 *    proposal `{ turn, seq, options }`. The session log is the only source of
 *    truth, so options survive reload, fork and resume.
 */
import { z } from 'zod'
import {
  TOOL_NAME, PROPOSAL_KEY, STATE_VERSION,
  TOOL_DESCRIPTION, TOOL_PARAMETERS, GUIDANCE_TEXT,
  validateProposalArgs, presentProposalCall, renderProposalResult,
} from './src/host/options.js'
import { initState, applyEvent, viewState } from './src/host/projection.js'

export { TOOL_NAME, PROPOSAL_KEY, STATE_VERSION }

export const name = 'guess-next'
export const inject = ['tools', 'sessionProjections', 'systemPrompt']

const optionSchema = z.object({ text: z.string() })
const proposalSchema = z.object({
  turn: z.number(),
  seq: z.number(),
  options: z.array(optionSchema),
})
const pendingSchema = z.record(z.string(), proposalSchema)

/** Host-only projection state; only `latest` is exposed through wire.view. */
const stateSchema = z.object({
  pending: pendingSchema,
  latest: proposalSchema.nullable(),
})

/** Host projection definition: state folds synchronously, view is pure. */
export const projectionDefinition = {
  key: PROPOSAL_KEY,
  stateVersion: STATE_VERSION,
  stateSchema,
  init: () => initState(),
  apply: (state, event) => applyEvent(state, event),
  wire: {
    viewSchema: proposalSchema.nullable(),
    view: (state) => viewState(state),
    summary: false,
  },
}

/** Tool definition built without any DSH module import (profile plugins). */
export function buildToolDefinition() {
  return {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: TOOL_PARAMETERS,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          recorded: { type: 'boolean', required: true },
          count: { type: 'number', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: renderProposalResult(typeof value?.count === 'number' ? value.count : 0),
      }],
    },
    presentCall(args) {
      return presentProposalCall(args)
    },
    presentResult(_args, result) {
      if (!result || result.isError === true) return undefined
      return { card: 'generic', title: '猜你下一步~ · 已记录下一步选项' }
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const options = validateProposalArgs(args)
      return { recorded: true, count: options.length }
    },
  }
}

export async function apply(ctx) {
  // Await registration before anything can read the projection or the tool can
  // be called; disposal belongs to this fiber (and is also released via handle).
  const handle = await ctx.sessionProjections.register(projectionDefinition)
  ctx.effect(() => () => handle.dispose(), 'guess-next: projection disposal')

  ctx.effect(() => ctx.tools.register(buildToolDefinition()), 'guess-next: propose_next_steps tool')

  // Short standing instruction next to the tool schema: only real choices,
  // priority order, complete instructions, never spoken twice in the reply.
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'guess-next:guidance',
    order: 950,
    text: GUIDANCE_TEXT,
  }), 'guess-next: guidance section')
}
