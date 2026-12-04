/**
 * Minimal chat round-trip through the plugin's own loopback gateway.
 *
 * This exercises the exact production chain — gateway auth, per-request
 * credential resolution, Loomy upstream, and SSE streaming — so a green result
 * means the user can actually talk to the selected model. It sends the smallest
 * possible request and reads only until the first content token, then aborts.
 *
 * @module dsh-loomy-connect/chat-test
 */

import type { LoomyWebTestResult } from './status-paths.ts'

const TEST_PROMPT = 'Reply with OK only.'
const TEST_TIMEOUT_MS = 30_000

/** Gateway shape needed to run the test (the shim already exposes all three). */
export interface TestGateway {
  baseUrl(): string
  token(): string
}

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/[A-Za-z0-9_-]{24,}/gu, '[redacted]')
    .slice(0, 300)
}

/** Strip SSE framing and return the first non-empty content delta, if any. */
export function firstContentDelta(chunk: string): string | undefined {
  for (const line of chunk.split('\n')) {
    if (!line.startsWith('data:')) continue
    const payload = line.slice(5).trim()
    if (payload === '' || payload === '[DONE]') continue
    try {
      const doc = JSON.parse(payload) as { choices?: { delta?: { content?: unknown } }[] }
      const content = doc.choices?.[0]?.delta?.content
      if (typeof content === 'string' && content.trim() !== '') return content.trim()
    } catch { /* partial JSON frame — ignore */ }
  }
  return undefined
}

/** Run a one-turn connectivity test. Never throws; failures come back as `ok:false`. */
export async function runChatTest(gateway: TestGateway, modelId?: string, fetchImpl: typeof fetch = fetch): Promise<LoomyWebTestResult> {
  const started = Date.now()
  const id = modelId === undefined || modelId.trim() === '' ? 'auto' : modelId.trim()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS)
  let firstTokenMs: number | undefined
  let reply = ''
  try {
    const response = await fetchImpl(`${gateway.baseUrl()}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${gateway.token()}`,
        Host: new URL(gateway.baseUrl()).host,
      },
      body: JSON.stringify({
        model: id,
        stream: true,
        max_tokens: 32,
        messages: [{ role: 'user', content: TEST_PROMPT }],
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200)
      return { ok: false, modelId: id, elapsedMs: Date.now() - started, error: `上游返回 HTTP ${response.status}${detail ? `: ${safeError(detail)}` : ''}` }
    }
    if (response.body === null) {
      return { ok: false, modelId: id, elapsedMs: Date.now() - started, error: '上游未返回流' }
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    outer: while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const delta = firstContentDelta(buffer)
      if (delta !== undefined) {
        reply = delta
        firstTokenMs = Date.now() - started
        // The test is satisfied by one real token; stop reading and release the upstream.
        controller.abort()
        break outer
      }
      // Keep the buffer bounded to the tail so a long reasoning-only preamble
      // cannot grow it without limit.
      if (buffer.length > 64_000) buffer = buffer.slice(-8_000)
      if (Date.now() - started > TEST_TIMEOUT_MS) break
    }
    try { await reader.cancel().catch(() => {}) } catch { /* already aborted */ }
    if (reply === '') {
      return { ok: false, modelId: id, elapsedMs: Date.now() - started, error: '连接在首字前结束（可能超时或上游无输出）' }
    }
    return {
      ok: true,
      modelId: id,
      elapsedMs: Date.now() - started,
      ...firstTokenMs === undefined ? {} : { firstTokenMs },
      reply: reply.slice(0, 120),
    }
  } catch (error: unknown) {
    if (controller.signal.aborted && reply !== '') {
      return { ok: true, modelId: id, elapsedMs: Date.now() - started, ...firstTokenMs === undefined ? {} : { firstTokenMs }, reply: reply.slice(0, 120) }
    }
    return { ok: false, modelId: id, elapsedMs: Date.now() - started, error: safeError(error) }
  } finally {
    clearTimeout(timer)
  }
}
