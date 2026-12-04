/**
 * Loomy 2.0 points + daily check-in over the Workspace HTTP API.
 *
 * 1.0 exposed no points HTTP endpoint; the plugin read a localStorage cache.
 * 2.0 has a real Workspace API. `GET /api/workspace/auth/points-summary` returns
 * the balance and the daily check-in state; `POST /api/workspace/points/daily-check-in`
 * claims the daily grant. Both authenticate with a `token` header (the session)
 * and a loopback-safe `Origin`.
 *
 * Daily check-in is a risk-controlled "free points" action. When the server
 * answers `FREE_REWARD_VERIFICATION_REQUIRED` the caller must complete a GT4
 * challenge in Loomy's own window — this module never stores or forwards the
 * verification challenge, and never attempts to solve it.
 *
 * @module dsh-loomy-connect/points-service
 */

import type { LoomyCredential } from './auth.ts'

export const LOOMY_WORKSPACE_BASE = 'https://loomy.xunfei.cn'

function baseUrl(): string {
  const override = process.env.LOOMY_WORKSPACE_BASE
  return (override !== undefined && override.trim() !== '' ? override : LOOMY_WORKSPACE_BASE).replace(/\/$/, '')
}

export interface LoomyCheckInState {
  status: 'available' | 'claimed' | 'inactive'
  amount: number
  businessDate: string
  resetsAt: string
}

export interface LoomyWorkspacePoints {
  permanent: number
  daily: number
  dailyCheckIn?: LoomyCheckInState
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function parseCheckIn(value: unknown): LoomyCheckInState | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const row = value as Record<string, unknown>
  if (!['available', 'claimed', 'inactive'].includes(String(row.status))) return undefined
  if (typeof row.businessDate !== 'string' || typeof row.resetsAt !== 'string') return undefined
  return {
    status: row.status as LoomyCheckInState['status'],
    amount: numberOrZero(row.amount),
    businessDate: row.businessDate,
    resetsAt: row.resetsAt,
  }
}

/** Fetch the live balance + daily check-in state; throws on auth/network failure. */
export async function fetchWorkspacePoints(credential: LoomyCredential, signal?: AbortSignal): Promise<LoomyWorkspacePoints> {
  const base = baseUrl()
  const response = await fetch(`${base}/api/workspace/auth/points-summary`, {
    headers: {
      Accept: 'application/json',
      token: credential.session,
      Origin: base,
    },
    credentials: 'omit',
    signal,
  })
  if (!response.ok) throw new Error(`Loomy points summary failed (HTTP ${response.status})`)
  const document = await response.json() as { success?: boolean; data?: Record<string, unknown> }
  if (document.success !== true || document.data === undefined) throw new Error('Loomy points summary rejected')
  const data = document.data
  const checkIn = parseCheckIn(data.dailyCheckIn)
  return {
    permanent: numberOrZero(data.permanent),
    daily: numberOrZero(data.daily),
    ...checkIn === undefined ? {} : { dailyCheckIn: checkIn },
  }
}

export interface ClaimResult {
  ok: boolean
  /** True when the server demands a GT4 challenge in Loomy's main window. */
  needsVerification?: boolean
  message?: string
}

const VERIFICATION_CODE = 'FREE_REWARD_VERIFICATION_REQUIRED'

/**
 * Claim today's daily grant. `businessDate` must be `YYYY-MM-DD`.
 *
 * Verification challenges are consumed here and reduced to a boolean flag:
 * neither verificationId nor captchaId ever leaves this module.
 */
export async function claimDailyPoints(
  credential: LoomyCredential,
  businessDate: string,
  signal?: AbortSignal,
): Promise<ClaimResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) throw new Error('签到日期无效')
  const base = baseUrl()
  const response = await fetch(`${base}/api/workspace/points/daily-check-in`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      token: credential.session,
      Origin: base,
    },
    credentials: 'omit',
    body: JSON.stringify({ businessDate }),
    signal,
  })
  let payload: Record<string, unknown> = {}
  try { payload = await response.json() as Record<string, unknown> } catch { /* non-JSON error */ }
  const code = typeof payload.code === 'string' ? payload.code : ''
  if (!response.ok || payload.success !== true) {
    const error = typeof payload.error === 'string' ? payload.error : ''
    if (response.status === 409 || code === VERIFICATION_CODE || /安全验证/.test(error)) {
      return { ok: false, needsVerification: true, message: '请完成安全验证后领取奖励' }
    }
    const rejected = /不满足领取条件/.test(error)
      ? '当前账号暂不满足领取条件'
      : error.length > 0 ? error : `领取失败（HTTP ${response.status}）`
    return { ok: false, message: rejected }
  }
  return { ok: true, message: '领取成功' }
}
