/**
 * Loomy account + points card contributed to Harness Plugin configuration.
 *
 * The chrome mirrors the official card shell byte for byte — see
 * `./card-css.ts` for why it is copied rather than imported — and every
 * interactive part is an official primitive: `IconChevronDownOutline14` for the
 * header chevron, `StateDot` for sign-in state, `Button` for the refresh
 * action, `Tag` for the model count. Those come from
 * `@deepseek-ai/dsh-client-ui-primitives`, which the web shell publishes in its
 * static module table, so they cost this bundle nothing.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { LOOMY_STATUS_PATH } from '../status-paths.ts'
import type { LoomyWebModel, LoomyWebStatus } from '../status-paths.ts'
import type { LoomySettingsKey } from './locales.ts'
import { CSS } from './card-css.ts'
import { billingDetail, dailyExpiryText, dailyPointsExpiry, formatNumber, formatRate, formatTime, modelName, promoLabel } from './format.ts'

/** Localized copy injected by the browser-plugin registration. */
export interface LoomyPluginCardInjected {
  t: (key: LoomySettingsKey, params?: Record<string, unknown>) => string
  /** userId of the account currently chosen to serve chat requests. */
  activeAccount?: () => string | undefined
  /** Persist the chosen account into this plugin's config section. */
  setActiveAccount?: (userId: string) => void
  /**
   * Where this component is mounted. `card` is the foldable Plugin-configuration
   * card; `settings` is the standalone Settings page the shell owns, which
   * supplies its own chrome, so the collapsible header is dropped there.
   */
  surface?: 'card' | 'settings'
}

/** Props delivered by the Plugin configuration item slot. */
export type LoomyPluginCardProps =
  PropsRuntime<'settings.plugin.item'>
  & Partial<LoomyPluginCardInjected>

const POLL_INTERVAL_MS = 60_000

/** Shortest time the refresh button stays visibly busy. */
const MIN_BUSY_MS = 600

/** Join the base class with its modifier, the way the official shell does. */
function withModifier(base: string, modifier: string, on: boolean): string {
  return on ? `${base} ${modifier}` : base
}

/**
 * Local replacements for the official UI primitives.
 *
 * `@deepseek-ai/dsh-client-ui-primitives` must not be required from a plugin:
 * its exports change without notice, and a throwing component blanks the whole
 * slot entry ("slot entry crashed in '<slot>'"). These stand-ins copy only the
 * markup, tokens and behavior this card needs, so the page keeps rendering.
 */
type DotState = 'done' | 'error' | 'idle'

function StateDot({ state }: { state: DotState }): ReactElement {
  const color = state === 'done'
    ? 'var(--dsw-alias-state-success-primary, #22a06b)'
    : state === 'error'
      ? 'var(--dsw-alias-state-error-primary, #d9534f)'
      : 'var(--dsw-alias-label-tertiary, #8a8a99)'
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
        background: color, flex: 'none',
      }}
    />
  )
}

function Tag({ children }: { children: ReactNode }): ReactElement {
  return <span className={CSS.tag}>{children}</span>
}

function Chevron({ open }: { open: boolean }): ReactElement {
  return (
    <svg
      width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true"
      className={withModifier(CSS.chevron, CSS.chevronOpen, open)}
    >
      <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function RefreshIcon({ spinning }: { spinning: boolean }): ReactElement {
  return (
    <svg
      width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true"
      className={spinning ? CSS.refreshSpin : undefined}
    >
      <path
        d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5"
        stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  )
}

/** Map our transport outcome onto the dot vocabulary. */
function dotState(status: LoomyWebStatus['status']): DotState {
  switch (status) {
    case 'signed-in': return 'done'
    case 'error': return 'error'
    default: return 'idle'
  }
}

/** Compact token count: 262144 → `262K`, 1_048_576 → `1M`. */
function formatContext(value: number): string {
  if (value >= 1_000_000) {
    const millions = value / 1_000_000
    return `${Math.round(millions * 10) / 10}M`
  }
  if (value >= 1000) return `${Math.round(value / 1000)}K`
  return String(value)
}

/**
 * One model-table row: name / context / billing / image toggle. Image
 * generators sort last and render a dash — they are display-only and never
 * served to DSH, so there is nothing to toggle.
 */
function renderModelRow(
  model: LoomyWebModel,
  t: LoomyPluginCardInjected['t'],
  pending: ReadonlySet<string>,
  onToggle: (model: LoomyWebModel, supportsImages: boolean) => void,
): ReactElement {
  const generative = model.image === true
  const effective = model.supportsImages === true
  const busy = pending.has(model.id)
  return (
    <div key={model.id} className={CSS.tableRow} role="row">
      <span className={CSS.tableCell} role="gridcell">
        <span className={CSS.listName}>{modelName(model.name)}</span>
      </span>
      <span className={CSS.tableCell} role="gridcell">
        {model.contextWindow === undefined
          ? <span className={CSS.ctx}>{t('modelsContextNone')}</span>
          : <span className={CSS.ctx}>{formatContext(model.contextWindow)}</span>}
      </span>
      <span className={CSS.tableCell} role="gridcell">
        {model.rate === undefined && model.promo === undefined && billingDetail(model, t) === undefined
          ? <span className={CSS.dash}>—</span>
          : <span className={CSS.listMeta}>
              {model.rate === undefined
                ? null
                : <span className={CSS.pill}>{formatRate(model.rate)}</span>}
              {model.promo === undefined
                ? null
                : <span className={CSS.pill}>{promoLabel(model.promo, t)}</span>}
              {billingDetail(model, t) === undefined
                ? null
                : <span className={CSS.ctx} title={billingDetail(model, t)}>{billingDetail(model, t)}</span>}
            </span>}
      </span>
      <span className={CSS.tableCell} role="gridcell">
        {generative
          ? <span className={CSS.dash}>—</span>
          : (
            <label className={CSS.imageFlag} title={t('modelsImageHint')}>
              <input
                type="checkbox"
                checked={effective}
                disabled={busy}
                aria-label={`${t('modelsColImage')} — ${modelName(model.name)}`}
                onChange={(event) => onToggle(model, event.target.checked)}
              />
              <span className={CSS.imageWord}>{t('modelsColImage')}</span>
            </label>
          )}
      </span>
    </div>
  )
}

/** One labelled number: the permanent or the daily-gift balance. */
function PointsTile({ label, value, hint, accent }: { label: string; value: number; hint: string; accent?: boolean }): ReactElement {
  return (
    <div className={CSS.tile}>
      <div className={CSS.tileLabel}>{label}</div>
      <div className={CSS.tileValue}>{formatNumber(value)}</div>
      <div className={accent === true ? `${CSS.tileHint} ${CSS.tileHintAccent}` : CSS.tileHint}>{hint}</div>
    </div>
  )
}

/**
 * The headline balance: permanent + daily, the exact figure the composer pill
 * shows. Reporting one number in two surfaces under two rules is what made the
 * card and the pill look like they disagreed, so the card leads with the same
 * sum and keeps the split tiles underneath as its detail.
 */
function PointsTotal({ label, value, hint }: { label: string; value: number; hint: string }): ReactElement {
  return (
    <div className={CSS.total}>
      <div className={CSS.totalLabel}>{label}</div>
      <div className={CSS.totalValue}>{formatNumber(value)}</div>
      <div className={CSS.totalHint}>{hint}</div>
    </div>
  )
}

/** Render Loomy sign-in state and points as one expandable card. */
export function LoomyPluginCard({ t, activeAccount, setActiveAccount, surface }: LoomyPluginCardProps): ReactElement {
  if (t === undefined) throw new Error('Loomy plugin card requires its translation function')
  const isPage = surface === 'settings'
  // On the standalone Settings page the shell owns the panel chrome, so the
  // body is always shown and the collapsible header is omitted entirely.
  const [openState, setOpenState] = useState(false)
  const open = isPage || openState
  const [status, setStatus] = useState<LoomyWebStatus>({ status: 'signed-out' })
  const [busy, setBusy] = useState(false)
  const [claiming, setClaiming] = useState(false)
  const [claimMessage, setClaimMessage] = useState<string | undefined>(undefined)
  const [testModel, setTestModel] = useState<string>('')
  const [testing, setTesting] = useState(false)
  const [testMessage, setTestMessage] = useState<string | undefined>(undefined)
  /** Which of the two tabs (积分 / 模型) is showing. */
  const [tab, setTab] = useState<'account' | 'models'>('account')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const refresh = useCallback(
    async (signal?: AbortSignal, force = false) => {
      try {
        // `force` is the manual button: it makes the host re-pull the catalog
        // and re-read Loomy's points cache instead of answering from memory.
        const response = await fetch(force ? `${LOOMY_STATUS_PATH}?refresh=1` : LOOMY_STATUS_PATH, {
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
          ...signal === undefined ? {} : { signal },
        })
        const value = (await response.json().catch(() => undefined)) as LoomyWebStatus | undefined
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        if (mounted.current && signal?.aborted !== true && value !== undefined) setStatus(value)
      } catch (error) {
        if (mounted.current && signal?.aborted !== true) {
          setStatus({ status: 'error', message: error instanceof Error ? error.message : t('requestFailed') })
        }
      }
    },
    [t],
  )
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => {
      controller.abort()
    }
  }, [open, refresh])
  useEffect(() => {
    if (!open || status.status !== 'signed-in') return
    const controller = new AbortController()
    const timer = window.setInterval(() => {
      void refresh(controller.signal)
    }, POLL_INTERVAL_MS)
    return () => {
      window.clearInterval(timer)
      controller.abort()
    }
  }, [open, refresh, status.status])
  const manualRefresh = async (): Promise<void> => {
    setBusy(true)
    const started = Date.now()
    try {
      await refresh(undefined, true)
    } finally {
      // A reply fast enough to skip the animation reads as a dead button, so
      // hold the busy state long enough to be seen.
      const elapsed = Date.now() - started
      if (elapsed < MIN_BUSY_MS) await new Promise(resolve => window.setTimeout(resolve, MIN_BUSY_MS - elapsed))
      if (mounted.current) setBusy(false)
    }
  }
  const manualClaim = async (): Promise<void> => {
    setClaiming(true)
    setClaimMessage(undefined)
    try {
      const response = await fetch(LOOMY_STATUS_PATH, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'claim-daily' }),
      })
      const value = (await response.json().catch(() => undefined)) as
        | { ok?: boolean; needsVerification?: boolean; message?: string; error?: string }
        | undefined
      if (!response.ok) throw new Error(value?.error ?? t('requestFailed'))
      if (value?.ok === true) {
        setClaimMessage(t('claimOk'))
        await refresh()
      } else if (value?.needsVerification === true) {
        setClaimMessage(t('claimNeedsVerification'))
      } else {
        setClaimMessage(t('claimFailed', { message: value?.message ?? t('requestFailed') }))
      }
    } catch (error) {
      if (mounted.current) {
        setClaimMessage(t('claimFailed', { message: error instanceof Error ? error.message : t('requestFailed') }))
      }
    } finally {
      if (mounted.current) setClaiming(false)
    }
  }
  const manualTest = async (): Promise<void> => {
    setTesting(true)
    setTestMessage(undefined)
    try {
      const response = await fetch(LOOMY_STATUS_PATH, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'test-chat', modelId: testModel }),
      })
      const value = (await response.json().catch(() => undefined)) as
        | { ok?: boolean; modelId?: string; elapsedMs?: number; firstTokenMs?: number; reply?: string; error?: string }
        | undefined
      if (!response.ok) throw new Error(value?.error ?? t('requestFailed'))
      if (value?.ok === true) {
        const params = {
          model: value.modelId ?? testModel,
          ms: String(value.elapsedMs ?? 0),
          first: String(value.firstTokenMs ?? 0),
          reply: value.reply ?? '',
        }
        setTestMessage(value.firstTokenMs === undefined ? t('testOkNoFirst', params) : t('testOk', params))
      } else {
        setTestMessage(t('testFail', {
          model: value?.modelId ?? testModel,
          message: value?.error ?? t('requestFailed'),
          ms: String(value?.elapsedMs ?? 0),
        }))
      }
    } catch (error) {
      if (mounted.current) {
        setTestMessage(t('testFail', { model: testModel, message: error instanceof Error ? error.message : t('requestFailed'), ms: '0' }))
      }
    } finally {
      if (mounted.current) setTesting(false)
    }
  }
  const [pullBusy, setPullBusy] = useState(false)
  const [pullNote, setPullNote] = useState<string | undefined>(undefined)
  const manualPull = async (): Promise<void> => {
    setPullBusy(true)
    setPullNote(undefined)
    try {
      // The status route is registered as one exact path, so the action travels
      // in the body rather than in a `/pull` sub-path that nothing serves.
      const response = await fetch(LOOMY_STATUS_PATH, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'pull' }),
      })
      const value = (await response.json().catch(() => undefined)) as
        | { ok?: boolean; accounts?: { userId: string }[]; error?: string }
        | undefined
      if (!response.ok) throw new Error(value?.error ?? `HTTP ${response.status}`)
      const count = value?.accounts?.length ?? 0
      if (mounted.current) setPullNote(t('pulledCount', { count }))
      // A pull can change which credential later requests run as, so re-read
      // the card state right away instead of waiting for the next poll.
      await refresh(undefined, true)
    } catch (error) {
      if (mounted.current) {
        setPullNote(t('pullFailed', { message: error instanceof Error ? error.message : t('requestFailed') }))
      }
    } finally {
      if (mounted.current) setPullBusy(false)
    }
  }
  const title = t('title')
  /**
   * Image-toggle in-flight bookkeeping: one set of model ids whose POST is
   * still running, plus the last outcome line. The checkbox is optimistic —
   * it flips immediately and rolls back if the host rejects the write — and
   * the status document itself is NOT re-fetched per toggle (the next poll
   * reconciles anyway, and the host echoes the effective value back).
   */
  const [imagePending, setImagePending] = useState<ReadonlySet<string>>(new Set())
  const [imageNote, setImageNote] = useState<string | undefined>(undefined)
  const toggleImage = async (model: LoomyWebModel, supportsImages: boolean): Promise<void> => {
    const previous = model.supportsImages === true
    if (previous === supportsImages) return
    setImageNote(undefined)
    setImagePending(current => {
      const next = new Set(current)
      next.add(model.id)
      return next
    })
    // Optimistic flip so the checkbox answers the click at once.
    setStatus(current => {
      if (current.status !== 'signed-in' || current.models === undefined) return current
      return {
        ...current,
        models: current.models.map(entry => entry.id === model.id ? { ...entry, supportsImages } : entry),
      }
    })
    try {
      const response = await fetch(LOOMY_STATUS_PATH, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'set-image', modelId: model.id, supportsImages }),
      })
      const value = (await response.json().catch(() => undefined)) as
        | { ok?: boolean; error?: string }
        | undefined
      if (!response.ok || value?.ok !== true) throw new Error(value?.error ?? `HTTP ${response.status}`)
      if (mounted.current) setImageNote(t('modelsImageSaved', { model: modelName(model.name) }))
    } catch (error) {
      // Roll the optimistic flip back; the next poll would reconcile it, but
      // an explicit rollback keeps the checkbox honest even with polling off.
      if (mounted.current) {
        setStatus(current => {
          if (current.status !== 'signed-in' || current.models === undefined) return current
          return {
            ...current,
            models: current.models.map(entry => entry.id === model.id ? { ...entry, supportsImages: previous } : entry),
          }
        })
        setImageNote(t('modelsImageFailed', { message: error instanceof Error ? error.message : t('requestFailed') }))
      }
    } finally {
      if (mounted.current) {
        setImagePending(current => {
          const next = new Set(current)
          next.delete(model.id)
          return next
        })
      }
    }
  }
  const onToggleImage = (model: LoomyWebModel, supportsImages: boolean): void => {
    void toggleImage(model, supportsImages)
  }
  const toggleImageRef = useRef(onToggleImage)
  toggleImageRef.current = onToggleImage
  const label =
    status.status === 'signed-in'
      ? status.account === undefined
        ? t('signedIn')
        : t('signedInAs', { account: status.account })
      : status.status === 'error'
        ? t('requestFailed')
        : t('signedOut')
  const rawUpdatedAt = status.status === 'signed-in' ? status.points?.updatedAt : undefined
  const updatedMs = rawUpdatedAt === undefined ? undefined : Date.parse(rawUpdatedAt)
  const dailyExpiryHint = dailyExpiryText(dailyPointsExpiry(rawUpdatedAt), t)
  const models = status.status === 'signed-in' ? status.models : undefined
  // The list also carries image generators the provider never serves, so the
  // count in the tag and the row count differ unless both are explained.
  const body = (
    <div className={isPage ? CSS.pageBody : CSS.body}>
            <div className={CSS.section}>
              <div className={CSS.row}>
                <div className={CSS.status} role="status">
                  <StateDot state={dotState(status.status)} />
                  <span>{label}</span>
                </div>
                <span className={CSS.refreshRow}>
                  <button
                    type="button"
                    className={CSS.refreshButton}
                    disabled={pullBusy}
                    title={t('pullHint')}
                    onClick={() => void manualPull()}
                  >
                    <span className={CSS.refreshInner}>
                      <span>{pullBusy ? t('pulling') : t('pullCredentials')}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={CSS.refreshButton}
                    disabled={busy}
                    onClick={() => void manualRefresh()}
                  >
                    <span className={CSS.refreshInner}>
                      <RefreshIcon spinning={busy} />
                      <span>{busy ? t('refreshing') : t('refresh')}</span>
                    </span>
                  </button>
                </span>
              </div>
              {pullNote === undefined
                ? null
                : <p className={CSS.pullNote} role="status">{pullNote}</p>}
            </div>
            {status.status === 'signed-in' && (status.accounts?.length ?? 0) > 0
              ? (
                <div className={CSS.section}>
                  <div className={CSS.accountRow}>
                    <label className={CSS.accountLabel} htmlFor="dlc-active-account">{t('activeAccountLabel')}</label>
                    <select
                      id="dlc-active-account"
                      className={CSS.accountSelect}
                      value={activeAccount?.() ?? status.activeUserId ?? status.accounts?.[0]?.userId ?? ''}
                      onChange={(event) => {
                        const userId = event.target.value
                        setActiveAccount?.(userId)
                        // Re-read status so the header/account label follows the pick.
                        window.setTimeout(() => { void refresh(undefined, true) }, 50)
                      }}
                    >
                      {status.accounts?.map(account => (
                        <option key={account.userId} value={account.userId}>
                          {account.maskedPhone ?? account.userId}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className={CSS.hint}>{t('activeAccountHint')}</p>
                </div>
              )
              : null}
            {status.status === 'signed-in'
              ? (
                <div className={CSS.section}>
                  <h3 className={CSS.heading}>{t('testHeading')}</h3>
                  <p className={CSS.hint}>{t('testHint')}</p>
                  <div className={CSS.accountRow}>
                    <label className={CSS.accountLabel} htmlFor="dlc-test-model">{t('testPickModel')}</label>
                    <select
                      id="dlc-test-model"
                      className={CSS.accountSelect}
                      value={testModel}
                      onChange={(event) => setTestModel(event.target.value)}
                    >
                      <option value="">{t('modelsTag').replace('{count}', 'auto')}</option>
                      {(status.models ?? []).filter(model => model.image !== true).map(model => (
                        <option key={model.id} value={model.id}>{modelName(model.name)}</option>
                      ))}
                    </select>
                    <button type="button" className={CSS.refreshButton} disabled={testing} onClick={() => void manualTest()}>
                      <span className={CSS.refreshInner}><span>{testing ? t('testRunning') : t('testRun')}</span></span>
                    </button>
                  </div>
                  {testMessage === undefined ? null : <p className={CSS.hint} role="status">{testMessage}</p>}
                  <p className={CSS.hint}>{t('testConsumedNote')}</p>
                </div>
              )
              : null}
            {status.status === 'signed-in'
              ? (
                <>
                  <div className={CSS.tabs} role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'account'}
                      className={withModifier(CSS.tab, CSS.tabActive, tab === 'account')}
                      onClick={() => setTab('account')}
                    >
                      {t('tabPoints')}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'models'}
                      className={withModifier(CSS.tab, CSS.tabActive, tab === 'models')}
                      onClick={() => setTab('models')}
                    >
                      {t('tabModels')}
                    </button>
                  </div>
                  {tab === 'account'
                    ? (
                      <>
                        {/* 登录态与账号在卡片顶部的状态行里已展示（StateDot + label），
                            这里不再重复渲染账号小节，「积分」标签页只承载积分余额。 */}
                        <div className={CSS.section}>
                          <h3 className={CSS.heading}>{t('pointsHeading')}</h3>
                          {status.points === undefined
                            ? <p className={CSS.text}>{t('pointsUnavailable')}</p>
                            : (
                              <>
                                <PointsTotal
                                  label={t('pointsTotal')}
                                  value={status.points.permanent + status.points.daily}
                                  hint={t('pointsTotalHint')}
                                />
                                <div className={CSS.tiles}>
                                  <PointsTile
                                    label={t('permanentPoints')}
                                    value={status.points.permanent}
                                    hint={t('permanentPointsHint')}
                                  />
                                  <PointsTile
                                    label={t('dailyPoints')}
                                    value={status.points.daily}
                                    hint={dailyExpiryHint ?? t('dailyPointsHint')}
                                    accent={dailyExpiryHint !== undefined}
                                  />
                                </div>
                                {updatedMs === undefined || Number.isNaN(updatedMs)
                                  ? null
                                  : <p className={CSS.hint}>{t('updatedAt', { time: formatTime(updatedMs) })}</p>}
                                <p className={CSS.hint}>
                                  {status.points.source === 'workspace' ? t('pointsSourceWorkspace') : t('pointsSourceCache')}
                                </p>
                                {status.points.dailyCheckIn === undefined
                                  ? null
                                  : (
                                    <div className={CSS.row}>
                                      <span className={CSS.hint}>
                                        {status.points.dailyCheckIn.status === 'claimed'
                                          ? t('checkInClaimed', { amount: formatNumber(status.points.dailyCheckIn.amount) })
                                          : status.points.dailyCheckIn.status === 'available'
                                            ? t('checkInAvailable', { amount: formatNumber(status.points.dailyCheckIn.amount) })
                                            : t('checkInInactive')}
                                      </span>
                                      {status.points.dailyCheckIn.status === 'available'
                                        ? (
                                          <button type="button" className={CSS.refreshButton} disabled={claiming} onClick={() => void manualClaim()}>
                                            <span className={CSS.refreshInner}><span>{claiming ? t('claiming') : t('claimDaily')}</span></span>
                                          </button>
                                        )
                                        : null}
                                    </div>
                                  )}
                                {claimMessage === undefined ? null : <p className={CSS.hint}>{claimMessage}</p>}
                              </>
                            )}
                          {status.pointsError === undefined
                            ? null
                            : <p className={CSS.error}>{t('pointsError', { message: status.pointsError })}</p>}
                        </div>
                      </>
                    )
                    : (
                      <div className={CSS.section}>
                        <div className={CSS.row}>
                          <h3 className={CSS.heading}>{t('modelsHeading')}</h3>
                          <Tag>{t('modelsTag', { count: status.modelCount })}</Tag>
                        </div>
                        {models === undefined
                          ? null
                          : (
                            <>
                              <div className={CSS.table} role="grid">
                                <div className={CSS.tableHeader} role="row">
                                  <span role="columnheader">{t('modelsColModel')}</span>
                                  <span role="columnheader">{t('modelsColContext')}</span>
                                  <span role="columnheader">{t('modelsColBill')}</span>
                                  <span role="columnheader">{t('modelsColImage')}</span>
                                </div>
                                {models.filter(model => model.image !== true).map(model => renderModelRow(model, t, imagePending, (m, v) => toggleImageRef.current(m, v)))}
                                {models.filter(model => model.image === true).map(model => renderModelRow(model, t, imagePending, (m, v) => toggleImageRef.current(m, v)))}
                              </div>
                              <p className={CSS.modelsHint}>{t('modelsImageHint')}</p>
                              {imageNote === undefined ? null : <p className={CSS.modelsHint} role="status">{imageNote}</p>}
                            </>
                          )}
                      </div>
                    )}
                </>
              )
              : null}
            {status.status === 'signed-out' ? <p className={CSS.text}>{t('signedOutHint')}</p> : null}
            {status.status === 'error' ? <p className={CSS.error}>{status.message}</p> : null}
    </div>
  )

  // The standalone Settings page supplies its own title and close affordances,
  // so it renders the body alone inside a plain container.
  if (isPage) return <div className={CSS.page}>{body}</div>

  return (
    <li className={withModifier(CSS.card, CSS.cardOpen, open)}>
      <button
        type="button"
        className={CSS.header}
        aria-expanded={open}
        aria-label={`${t(open ? 'collapse' : 'expand')}: ${title}`}
        onClick={() => {
          setOpenState(!openState)
        }}
      >
        <span className={CSS.headText}>
          <span className={CSS.name}>{title}</span>
          <span className={CSS.description}>{t('intro')}</span>
        </span>
        <Chevron open={open} />
      </button>
      {open ? body : null}
    </li>
  )
}
