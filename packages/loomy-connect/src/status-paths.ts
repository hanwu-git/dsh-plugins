/** Node-free constants and types shared by the Host and browser halves. */

/**
 * The provider id this plugin registers with the host LLM registry, and the
 * `provider` value the session projection / model-picker DOM attributes carry
 * for Loomy models. Shared so the composer pill matches against the same
 * literal the adapter registers — one source of truth on both sides.
 */
export const LOOMY_PROVIDER = 'loomy'

/** Plugin-owned status endpoint consumed by its browser half. */
export const LOOMY_STATUS_PATH = '/plugins/dsh-loomy-connect/status'

/** The daily check-in grant state, from Loomy 2.0's Workspace API. */
export interface LoomyWebCheckIn {
  status: 'available' | 'claimed' | 'inactive'
  amount: number
  businessDate: string
  resetsAt: string
}

/** The account's points split the way Loomy's own UI presents it. */
export interface LoomyWebPoints {
  /** Long-lived points — Loomy labels these 永久积分. */
  permanent: number
  /** Points refilled each sign-in day; 每日赠送积分. Resets to 5000 daily. */
  daily: number
  /** ISO timestamp of Loomy's last refresh, so the card can show staleness. */
  updatedAt?: string
  /** Where the numbers came from — live Workspace API or the local cache fallback. */
  source?: 'workspace' | 'cache'
  /** 2.0 daily check-in state, when the Workspace API provided it. */
  dailyCheckIn?: LoomyWebCheckIn
}

/** Result of the daily check-in POST action. */
export interface LoomyWebClaimResult {
  ok: boolean
  needsVerification?: boolean
  message?: string
}

/** Result of a minimal chat round-trip used as a connectivity test. */
export interface LoomyWebTestResult {
  ok: boolean
  /** Selected model id, for the result line. */
  modelId: string
  /** Total wall time in milliseconds. */
  elapsedMs: number
  /** Time to the first non-empty content token in milliseconds. */
  firstTokenMs?: number
  /** Short, sanitized reply fragment so the user sees a real response. */
  reply?: string
  /** Error message when `ok` is false. */
  error?: string
}

/** One model as Loomy lists it, including the rate it bills at. */
export interface LoomyWebModel {
  id: string
  /** Loomy's own display name, which carries the rate (e.g. `…（x3.0）`). */
  name: string
  /** Points multiplier — 3 for `x3.0`. */
  rate?: number
  /** Where `rate` came from — 2.0 structured field or the 1.0 name suffix. */
  rateSource?: 'structured' | 'legacy'
  /** Promotional label Loomy prints in the name, e.g. 限时免费. */
  promo?: string
  /** True for image generators: listed for reference, never served to DSH. */
  image?: boolean
  /**
   * Whether this chat model accepts image input as it will actually serve —
   * the user's override when one exists, Loomy's declaration otherwise.
   * Chat models only; image-generator rows never carry it.
   */
  supportsImages?: boolean
  /**
   * Context window in tokens, when Loomy's list carries one. Absent means
   * unknown — e.g. some image generators ship without `context_length` — and
   * the card renders that as `未提供` rather than guessing.
   */
  contextWindow?: number
  /** Exact per-million-token pricing (2.0) — a clearer basis than the multiplier. */
  tokenPricing?: { input: number; output: number; cachedInput: number; rounding: 'ceil_per_request' }
  /** Per-image price (2.0), for image generators. */
  imagePrice?: number
}

/** A signed-in account the settings card can pick from. */
export interface LoomyWebAccount {
  userId: string
  maskedPhone?: string
}

/**
 * One account's saved sign-in, as the settings card lists it.
 *
 * The session itself never crosses to the browser: only the masked phone and
 * the pull time are shown, which is all the card needs to say "this account is
 * saved and how stale that copy is".
 */
export interface LoomyWebSnapshot {
  userId: string
  maskedPhone?: string
  /** ISO timestamp of the pull that wrote this snapshot. */
  savedAt: string
}

/** The JSON document the plugin card renders. */
export type LoomyWebStatus =
  | { status: 'signed-out' }
  | {
    status: 'signed-in'
    /** Masked sign-in identity (Loomy stores a masked phone number). */
    account?: string
    /** userId of the account currently chosen to serve chat requests. */
    activeUserId?: string
    /** All accounts Loomy has signed in on this machine, newest login first. */
    accounts?: LoomyWebAccount[]
    /** Accounts whose sign-in the plugin itself saved, newest pull first. */
    snapshots?: LoomyWebSnapshot[]
    /** How many models the plugin is currently serving. */
    modelCount: number
    /** Every model the account can reach, including image generators. */
    models?: LoomyWebModel[]
    points?: LoomyWebPoints
    pointsError?: string
  }
  | { status: 'error'; message: string }

/** POST actions the status route accepts, in addition to account selection/pull. */
export type LoomyWebAction =
  | { action: 'claim-daily'; businessDate?: string }
  | { action: 'test-chat'; modelId?: string }
  | { action: 'pull' }
  | { action: 'set-account'; userId: string }
  | { action: 'set-image'; modelId: string; supportsImages: boolean }
