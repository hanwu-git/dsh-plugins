/**
 * Same-origin status route for the Loomy plugin card: sign-in state, the
 * account's points split (permanent vs. daily gift), and the model count.
 *
 * The route answers loopback browser requests only and never carries token
 * material — the session token stays on the host side of the gateway.
 *
 * @module dsh-loomy-connect/web-status
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { LoomyCredential } from './auth.ts'
import { loopbackHost, loopbackOrigin } from './loopback.ts'
import type { LoomyPointsSummary } from './points.ts'
import { LOOMY_STATUS_PATH } from './status-paths.ts'
import type { LoomyWebAccount, LoomyWebModel, LoomyWebSnapshot, LoomyWebStatus } from './status-paths.ts'

export { LOOMY_STATUS_PATH } from './status-paths.ts'
export type { LoomyWebStatus } from './status-paths.ts'

/** Constructor dependencies. */
export interface LoomyStatusRouteOptions {
  /** Credential for the currently selected account; `undefined` means signed out. */
  credential: () => Promise<LoomyCredential | undefined>
  /** userId the user chose in the settings card, if any. */
  activeAccount?: () => string | undefined
  /** Persist the chosen account; absent when this profile cannot store config. */
  setActiveAccount?: (userId: string) => Promise<void>
  /** All signed-in accounts, for the settings card's account picker. */
  accounts?: () => Promise<LoomyWebAccount[]>
  /** Points summary from the local cache (fallback), or `undefined`. */
  points: () => Promise<LoomyPointsSummary | undefined>
  /** Points from Loomy 2.0's live Workspace API; failures fall back to `points()`. */
  pointsRemote?: () => Promise<{ permanent: number; daily: number; dailyCheckIn?: import('./status-paths.ts').LoomyWebCheckIn } | undefined>
  /** Claim today's daily points; returns a normalized result for the browser. */
  claimDaily?: (businessDate?: string) => Promise<import('./status-paths.ts').LoomyWebClaimResult>
  /** Minimal chat round-trip through the Loomy gateway, as a connectivity test. */
  testChat?: (modelId?: string) => Promise<import('./status-paths.ts').LoomyWebTestResult>
  /** How many models the plugin currently serves. */
  modelCount: () => number
  /** Every model the account can reach, for the card to list with its rate. */
  models?: () => LoomyWebModel[]
  /**
   * Persist one model's image-input override and rebuild the provider
   * snapshot. Absent when this profile cannot write plugin data.
   */
  setImageOverride?: (modelId: string, supportsImages: boolean) => void
  /**
   * Re-pull the catalog and drop the memoized points read. Called for an
   * explicit refresh only — the card's polling pass must stay cheap.
   */
  refresh?: () => Promise<void>
  /** Accounts whose sign-in the plugin saved itself, newest pull first. */
  snapshots?: () => Promise<LoomyWebSnapshot[]>
  /**
   * Copy every account in Loomy's live cache into this plugin's own snapshots.
   * Returns what landed, so the card can say how many accounts were saved.
   */
  pull?: () => Promise<LoomyWebSnapshot[]>
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
  res.end(payload)
}

/** Strip anything session-shaped before a message crosses to the browser. */
function safeMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/[A-Za-z0-9_-]{24,}/gu, '[redacted]')
    .slice(0, 500)
}

/**
 * The request must be addressed to the loopback interface, and a
 * browser-attached Origin must be loopback too. The Host check drops
 * DNS-rebinding pages (their Host is the attacker's domain, not loopback);
 * the card's same-origin fetches carry no Origin and pass on Host alone.
 */
function loopbackRequest(req: IncomingMessage): boolean {
  return loopbackHost(req.headers.host) && loopbackOrigin(req.headers.origin)
}

/**
 * Assemble the card's status document.
 *
 * `force` re-reads everything before answering: the model list is re-pulled and
 * the memoized points read is dropped. Without it the answer is assembled from
 * whatever the host already holds, which is what the card's polling wants.
 *
 * Points come from Loomy's own cache, so a missing or unreadable cache
 * degrades to `pointsError` rather than failing the whole document.
 */
export async function loomyWebStatus(deps: LoomyStatusRouteOptions, force = false): Promise<LoomyWebStatus> {
  if (force) await deps.refresh?.()
  let credential: LoomyCredential | undefined
  try {
    credential = await deps.credential()
  } catch {
    return { status: 'signed-out' }
  }
  if (credential === undefined) return { status: 'signed-out' }
  const models = deps.models?.()
  const chosen = deps.activeAccount?.()?.trim()
  const accounts = deps.accounts === undefined ? undefined : await deps.accounts().catch(() => undefined)
  const snapshots = deps.snapshots === undefined ? undefined : await deps.snapshots().catch(() => undefined)
  const status: LoomyWebStatus = {
    status: 'signed-in',
    modelCount: deps.modelCount(),
    ...models === undefined || models.length === 0 ? {} : { models },
    ...credential.maskedPhone === undefined ? {} : { account: credential.maskedPhone },
    ...chosen === undefined || chosen === '' ? {} : { activeUserId: chosen },
    ...accounts === undefined || accounts.length === 0 ? {} : { accounts },
    ...snapshots === undefined || snapshots.length === 0 ? {} : { snapshots },
  }
  try {
    // Prefer the live 2.0 Workspace API; fall back to the local cache if it is
    // unavailable (signed out, network down, or an older Loomy).
    let remote = await deps.pointsRemote?.().catch(() => undefined)
    if (remote !== undefined) {
      return {
        ...status,
        points: {
          permanent: remote.permanent,
          daily: remote.daily,
          source: 'workspace',
          ...remote.dailyCheckIn === undefined ? {} : { dailyCheckIn: remote.dailyCheckIn },
        },
      }
    }
    const points = await deps.points()
    if (points === undefined) return status
    return {
      ...status,
      points: {
        permanent: points.permanent,
        daily: points.daily,
        source: 'cache',
        ...points.updatedAt === undefined ? {} : { updatedAt: points.updatedAt },
      },
    }
  } catch (error: unknown) {
    return { ...status, pointsError: safeMessage(error) }
  }
}

/** The status route's request handler, extracted so tests can mount it on a bare server. */
export function loomyStatusHandler(
  deps: LoomyStatusRouteOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    if (!loopbackRequest(req)) {
      json(res, 403, { error: 'request-not-trusted' })
      return
    }
    const url = new URL(req.url ?? '/', 'http://localhost')

    // POST is the write half of this route: it either selects the account future
    // chat requests run as, or pulls Loomy's live sign-ins into this plugin's own
    // snapshots. Sharing one route keeps the browser from needing a second
    // endpoint or a Client service the host may not expose.
    if (req.method === 'POST') {
      let body: unknown
      try {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      } catch {
        json(res, 400, { error: 'invalid JSON body' })
        return
      }
      const action = typeof body === 'object' && body !== null && typeof (body as { action?: unknown }).action === 'string'
        ? (body as { action: string }).action.trim()
        : ''

      // Claim today's daily points. The server may demand a GT4 challenge; the
      // host reduces that to `needsVerification` without ever exposing the
      // verificationId/captchaId to the browser.
      if (action === 'claim-daily') {
        if (deps.claimDaily === undefined) {
          json(res, 501, { error: 'daily check-in is not supported in this profile' })
          return
        }
        const bodyDate = typeof body === 'object' && body !== null && typeof (body as { businessDate?: unknown }).businessDate === 'string'
          ? (body as { businessDate: string }).businessDate.trim()
          : ''
        try {
          json(res, 200, await deps.claimDaily(bodyDate === '' ? undefined : bodyDate))
        } catch (error: unknown) {
          json(res, 500, { error: safeMessage(error) })
        }
        return
      }

      // Minimal chat round-trip to prove the whole chain works: credential →
      // gateway → Loomy upstream → streamed reply. Consumes a few points.
      if (action === 'test-chat') {
        if (deps.testChat === undefined) {
          json(res, 501, { error: 'chat test is not supported in this profile' })
          return
        }
        const modelId = typeof body === 'object' && body !== null && typeof (body as { modelId?: unknown }).modelId === 'string'
          ? (body as { modelId: string }).modelId.trim()
          : ''
        try {
          json(res, 200, await deps.testChat(modelId === '' ? undefined : modelId))
        } catch (error: unknown) {
          json(res, 500, { error: safeMessage(error) })
        }
        return
      }

      // Persist one model's 图片 checkbox. The host writes its own override
      // file and rebuilds the provider snapshot, so the next model read (and
      // the picker, via `llm/models-updated`) sees the new modality at once.
      if (action === 'set-image') {
        if (deps.setImageOverride === undefined) {
          json(res, 501, { error: 'image overrides are not supported in this profile' })
          return
        }
        const body2 = body as { modelId?: unknown; supportsImages?: unknown }
        const modelId = typeof body2.modelId === 'string' ? body2.modelId.trim() : ''
        if (modelId === '') {
          json(res, 400, { error: 'modelId is required' })
          return
        }
        if (typeof body2.supportsImages !== 'boolean') {
          json(res, 400, { error: 'supportsImages must be a boolean' })
          return
        }
        try {
          deps.setImageOverride(modelId, body2.supportsImages)
          json(res, 200, { ok: true, modelId, supportsImages: body2.supportsImages })
        } catch (error: unknown) {
          json(res, 500, { error: safeMessage(error) })
        }
        return
      }

      // Pull copies every account Loomy has signed in into this plugin's own
      // store, which is what lets the plugin keep serving after the client's
      // cache is cleared. The response repeats only masked phones and pull
      // times — the sessions themselves stay on the host side.
      if (action === 'pull') {
        if (deps.pull === undefined) {
          json(res, 501, { error: 'credential snapshots are not supported in this profile' })
          return
        }
        try {
          json(res, 200, { ok: true, accounts: await deps.pull() })
        } catch (error: unknown) {
          json(res, 500, { error: safeMessage(error) })
        }
        return
      }

      if (deps.setActiveAccount === undefined) {
        json(res, 501, { error: 'account selection is not supported in this profile' })
        return
      }
      const userId = typeof body === 'object' && body !== null && typeof (body as { userId?: unknown }).userId === 'string'
        ? (body as { userId: string }).userId.trim()
        : ''
      if (userId === '') {
        json(res, 400, { error: 'userId is required' })
        return
      }
      try {
        await deps.setActiveAccount(userId)
        json(res, 200, { ok: true, activeUserId: userId })
      } catch (error: unknown) {
        json(res, 500, { error: safeMessage(error) })
      }
      return
    }

    if (req.method !== 'GET') {
      json(res, 405, { error: 'method not allowed' })
      return
    }
    // `?refresh=1` is the card's manual refresh: re-pull before answering.
    try {
      json(res, 200, await loomyWebStatus(deps, url.searchParams.get('refresh') === '1'))
    } catch (error: unknown) {
      json(res, 500, { error: safeMessage(error) })
    }
  }
}

/** Mount the GET status route on an optional webServer context. */
export function registerLoomyStatusRoute(ctx: Context, deps: LoomyStatusRouteOptions): void {
  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'exact',
      path: LOOMY_STATUS_PATH,
      handler: loomyStatusHandler(deps),
    })
    return () => {
      dispose()
    }
  }, 'dsh-loomy-connect: Web status route')
}
