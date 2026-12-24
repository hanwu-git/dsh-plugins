/** Loomy's OpenAI-compatible iModel endpoint. */
import type { LoomyCredential } from './auth.ts'

export const LOOMY_API_BASE = 'https://loomyad.xunfei.cn/api/v1'

/**
 * Loomy 2.0 moved the authoritative model catalog — including the displayed
 * rate and per-token pricing — to `/desktop/models`. Unlike the legacy
 * `/models` endpoint it authenticates with `Authorization: Bearer <session>`
 * (the legacy one uses a `token` header). See docs/Loomy2.0接入方案-v1.0-20261204.md.
 */

/**
 * Hard ceiling for one model-discovery call.
 *
 * Cold DNS+TLS to the gateway has been measured at 0.8-1.2s, but a hung or
 * black-holed gateway used to stall the startup refresh for the OS-level TCP
 * timeout. A timed-out discovery just falls through to the local config file
 * and the built-in snapshot, so the plugin starts usable either way.
 */
export const MODELS_TIMEOUT_MS = 10_000

export class LoomyUpstreamClient {
  /**
   * The account's model list, carrying Loomy's own rate labels.
   *
   * Preferred over Loomy's generated OpenCode config: it is the same list the
   * app renders, it exists on every platform, and it is the only source that
   * says what each model costs.
   */
  async models(credential: LoomyCredential, signal?: AbortSignal): Promise<string> {
    // The caller's signal wins (the shim aborts with the request); otherwise a
    // discovery call gets the hard ceiling above so a hung gateway cannot
    // stall the startup refresh indefinitely.
    const timeout = AbortSignal.timeout(MODELS_TIMEOUT_MS)
    const response = await fetch(`${LOOMY_API_BASE}/models`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${credential.session}`,
        token: credential.session,
        'X-User-Id': credential.userId,
      },
      signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    })
    if (!response.ok) throw new Error(`Loomy model list failed (HTTP ${response.status})`)
    return response.text()
  }

  /**
   * Loomy 2.0's structured catalog: the same models as `/models`, but each row
   * carries `display_multiplier`, `token_pricing` and `image_pricing`.
   * Bearer auth only — the legacy `token` header is ignored here.
   */
  async desktopModels(credential: LoomyCredential, signal?: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(MODELS_TIMEOUT_MS)
    const response = await fetch(`${LOOMY_API_BASE}/desktop/models`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${credential.session}`,
      },
      signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    })
    if (!response.ok) throw new Error(`Loomy 2.0 model catalog failed (HTTP ${response.status})`)
    return response.text()
  }

  async chatStream(credential: LoomyCredential, body: string, signal?: AbortSignal): Promise<Response> {
    const response = await this.openChatStream(credential, body, signal)
    if (!response.ok) throw new Error(`Loomy request failed (HTTP ${response.status}): ${(await response.text()).slice(0, 400)}`)
    return response
  }

  /**
   * Raw upstream response, leaving status, headers and error body intact for
   * the loopback shim to forward or retry. Unlike {@link chatStream}, a 429/5xx
   * does not collapse into a generic 502 here.
   */
  async openChatStream(credential: LoomyCredential, body: string, signal?: AbortSignal): Promise<Response> {
    return fetch(`${LOOMY_API_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${credential.session}`,
        token: credential.session,
        'X-User-Id': credential.userId,
        Origin: 'https://loomy.xunfei.cn',
      },
      body,
      ...(signal === undefined ? {} : { signal }),
    })
  }
}

export interface PrepareLoomyBodyOptions {
  /**
   * Default reasoning effort for requests that name none (`none` / `low` /
   * `medium` / `high` / `xhigh`). `auto` or an unknown value leaves Loomy's own
   * default untouched. Applied here because pi-ai omits the field when the
   * caller selects no effort, while Loomy's default reasoning can consume more
   * than half of the output budget on agent sessions.
   */
  reasoningEffort?: string
}

const REASONING_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh'])

/** Normalize pi-ai's Chat Completions body to the shape Loomy's own client sends. */
export function prepareLoomyBody(source: string, options: PrepareLoomyBodyOptions = {}): string {
  try {
    const value: unknown = JSON.parse(source)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return source
    const body = value as Record<string, unknown>
    body.stream = true
    // pi-ai's openai-completions defaults to max_completion_tokens + store +
    // stream_options; Loomy's gateway speaks the original OpenAI spelling.
    if (typeof body.max_completion_tokens === 'number' && body.max_tokens === undefined) {
      body.max_tokens = body.max_completion_tokens
      delete body.max_completion_tokens
    }
    delete body.store
    delete body.stream_options
    const effort = options.reasoningEffort
    if (typeof effort === 'string' && REASONING_EFFORTS.has(effort)
      && body.reasoning_effort === undefined && body.reasoningEffort === undefined) {
      body.reasoning_effort = effort
    }
    if (typeof body.reasoning_effort === 'string') body.reasoningEffort = body.reasoning_effort
    // Loomy's service accepts OpenAI messages but expects system rather than
    // the newer developer role used by some OpenAI-compatible clients.
    if (Array.isArray(body.messages)) {
      for (const item of body.messages) {
        if (typeof item === 'object' && item !== null && (item as Record<string, unknown>).role === 'developer') {
          (item as Record<string, unknown>).role = 'system'
        }
      }
    }
    return JSON.stringify(body)
  } catch { return source }
}
