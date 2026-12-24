/** DSH provider registration for the models included in the Loomy desktop app. */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-settings'
import { LoomyCatalog } from './catalog.ts'
import { readImageOverrides, writeImageOverrides, type ImageOverrideMap } from './image-overrides.ts'
import { readLoomy2Catalog, resetLoomy2CatalogCache } from './local-catalog.ts'
import { claimDailyPoints, fetchWorkspacePoints } from './points-service.ts'
import { runChatTest } from './chat-test.ts'
import { createLoomyAdapter, LOOMY_PROVIDER } from './adapter.ts'
import { readAllLoomyCredentials, readLoomyCredential, readLoomyCredentialFor, type LoomyCredential } from './auth.ts'
import {
  listCredentialSnapshots,
  LOOMY_CREDENTIAL_ID_PREFIX,
  LOOMY_CREDENTIAL_SCOPE,
  readSnapshotFor,
  saveCredentialSnapshots,
  snapshotToCredential,
  type LoomyCredentialSnapshot,
  type LoomyCredentialStore,
} from './credentials.ts'
import { createLoomyShim } from './shim.ts'
import { readLoomyPoints, resetLoomyPointsCache } from './points.ts'
import { registerLoomyStatusRoute } from './web-status.ts'

export const name = 'llm-loomy'
export const inject = ['llm']

/**
 * Runtime config schema. cordis resolves a loader entry's config through this
 * schema before calling `apply`. Without a schema it passes the raw value
 * straight through — `undefined` for an entry whose patch has no `config:`
 * block — and reading a field off that aborts the entire plugin tree at boot.
 */
export const Config = Schema.object({
  authFile: Schema.string().description("Loomy desktop auth file (defaults to the app's own location)"),
  configFile: Schema.string().description("Loomy model configuration file (defaults to the app's own location)"),
  activeUserId: Schema.string().description('Which signed-in Loomy account chat requests run as (empty = newest account)'),
  reasoningEffort: Schema.string().description('Default reasoning effort for Loomy requests: none (default, fastest), low, medium, high, xhigh, or auto (Loomy default)'),
})

/** Config as seen inside {@link apply}. */
export interface ConfigShape {
  authFile?: string
  configFile?: string
  activeUserId?: string
  reasoningEffort?: string
}

/**
 * Settings namespace owning this provider's configuration section.
 *
 * The Plugin configuration tab dispatches its cards by namespace, so this
 * string is load-bearing twice: the host half registers the namespace here and
 * the browser half registers its card under the same key. A namespace no host
 * serves is never dispatched — the card would exist and simply never render.
 */
export const LOOMY_SETTINGS_NS = 'loomy'

/** Minimum gap between two forced refreshes; each one costs an upstream call. */
const REFRESH_THROTTLE_MS = 5_000

export function apply(ctx: Context, config: ConfigShape = {}): void {
  // The authoritative section: the composition entry until the settings
  // provider attaches, then the resolved section (user layer over entry). The
  // shim and the status route both read through this thunk, so a path the card
  // writes takes effect on the next request instead of the next restart.
  let source: () => ConfigShape = () => config
  const authFile = (): string | undefined => source().authFile
  const configFile = (): string | undefined => source().configFile
  /**
   * The runtime account selection. The config field is the persisted value, but
   * a write only lands after the editor commits, so this local override makes
   * the very next request use the new account.
   */
  let selectedUserId: string | undefined = config.activeUserId
  const activeUserId = (): string | undefined => selectedUserId ?? source().activeUserId
  /**
   * Persist the chosen account through the profile's config editor. Editing an
   * ordinary (non-volatile) field restarts the plugin so `apply` rebuilds state,
   * which is why the local override above exists.
   */
  const setActiveAccount = async (userId: string): Promise<void> => {
    selectedUserId = userId
    // dsh-doc documents this exact shape (fiber.entry + configEditor.edit); the
    // published Context typings do not carry either, so read them structurally.
    const entry = (ctx as unknown as { fiber?: { entry?: unknown } }).fiber?.entry
    const editor = (ctx as unknown as { get(name: string): unknown }).get('configEditor') as
      | { edit(entry: unknown, change: (current: ConfigShape) => ConfigShape): Promise<unknown> }
      | undefined
    if (entry === undefined || editor === undefined) return
    await editor.edit(entry, current => ({ ...current, activeUserId: userId }))
  }
  /**
   * DSH's credential service, when this profile exposes it.
   *
   * Read through `ctx.get` instead of a hard `inject` on purpose: a profile that
   * cannot store secrets keeps working off Loomy's live cache rather than failing
   * to load this whole plugin.
   */
  const credentialStore = (): LoomyCredentialStore | undefined =>
    (ctx as unknown as { get(name: string): unknown }).get('credentials') as LoomyCredentialStore | undefined

  /**
   * The credential a chat request runs as, snapshot first.
   *
   * Snapshots are what the card's 「拉取登录信息」 saved, so they keep working after
   * Loomy's renderer cache is cleared or unreadable. Only when nothing was ever
   * pulled does the live cache answer, which leaves an existing profile running
   * exactly as before the feature existed.
   */
  // Short-lived in-process cache: the shim resolves a credential on every chat
  // request, and re-reading Loomy's LevelDB each time adds needless local
  // latency. Snapshots live in DSH's own store; a 60s TTL keeps account switches
  // responsive without touching disk on every request. Never written to disk.
  const CREDENTIAL_TTL_MS = 60_000
  let cachedCredential: { userId: string | undefined; at: number; value: LoomyCredential } | undefined
  const requestCredential = async (): Promise<LoomyCredential> => {
    const chosen = activeUserId()
    if (cachedCredential !== undefined && cachedCredential.userId === chosen && Date.now() - cachedCredential.at < CREDENTIAL_TTL_MS) {
      return cachedCredential.value
    }
    let value: LoomyCredential
    const store = credentialStore()
    if (store !== undefined) {
      const snapshot = await readSnapshotFor(store, chosen).catch(() => undefined)
      if (snapshot !== undefined) value = snapshotToCredential(snapshot)
      else value = await readLoomyCredentialFor(chosen, authFile())
    } else {
      value = await readLoomyCredentialFor(chosen, authFile())
    }
    cachedCredential = { userId: chosen, at: Date.now(), value }
    return value
  }
  /**
   * All signed-in accounts, preferred account first, for 429 rotation in the
   * loopback shim. Snapshots are read from DSH's store first so a cleared
   * Loomy renderer cache does not remove the backup accounts; live cache is
   * the fallback. Cached alongside the active credential for 60s.
   */
  let cachedCredentials: { at: number; preferred: string | undefined; value: LoomyCredential[] } | undefined
  const requestCredentials = async (): Promise<LoomyCredential[]> => {
    const preferred = activeUserId()
    if (cachedCredentials !== undefined && cachedCredentials.preferred === preferred
      && Date.now() - cachedCredentials.at < CREDENTIAL_TTL_MS) return cachedCredentials.value
    const primary = await requestCredential()
    const seen = new Set([primary.userId])
    const others: LoomyCredential[] = []
    const store = credentialStore()
    if (store !== undefined) {
      const snapshots = await listCredentialSnapshots(store).catch(() => [])
      for (const snapshot of snapshots) {
        const candidate = snapshotToCredential(snapshot)
        if (!seen.has(candidate.userId)) { seen.add(candidate.userId); others.push(candidate) }
      }
    }
    if (others.length === 0) {
      const live = await readAllLoomyCredentials().catch(() => [])
      for (const candidate of live) {
        if (!seen.has(candidate.userId)) { seen.add(candidate.userId); others.push(candidate) }
      }
    }
    const all = [primary, ...others]
    cachedCredentials = { at: Date.now(), preferred, value: all }
    return all
  }
  /** Default reasoning effort; `none` keeps reasoning from eating the output budget. */
  const reasoningEffort = (): string => source().reasoningEffort ?? 'none'

  const catalog = new LoomyCatalog()
  const shim = createLoomyShim({
    catalog,
    authFile,
    credential: requestCredential,
    credentials: requestCredentials,
    reasoningEffort,
    logger: ctx.logger,
  })

  /**
   * The per-model image-input overrides, read once at startup and kept in
   * memory. Writes go through the adapter (`setOverrides`) and the file at
   * the same time, so the provider snapshot and the disk never disagree for
   * longer than one synchronous block.
   */
  const imageOverrides: ImageOverrideMap = readImageOverrides()
  /**
   * The effective supportsImages for one model id, as the card should show it.
   * The catalog carries Loomy's declaration; the override map carries the
   * user's correction; no entry means the declaration stands.
   */
  const effectiveSupportsImages = (modelId: string): boolean => {
    const declared = catalog.current().find(model => model.id === modelId)?.supportsImages
    const value = imageOverrides[modelId]
    return typeof value === 'boolean' ? value : declared === true
  }
  const setImageOverride = (modelId: string, supportsImages: boolean): void => {
    if (typeof modelId !== 'string' || modelId.trim() === '') throw new Error('modelId is required')
    if (typeof supportsImages !== 'boolean') throw new Error('supportsImages must be a boolean')
    imageOverrides[modelId.trim()] = supportsImages
    writeImageOverrides(imageOverrides)
    loomy?.setOverrides({ ...imageOverrides })
    // The picker's resident catalog refreshes on `llm/models-updated` (host
    // forward table includes it; dsh-doubao-dock emits the same event the same
    // way). The published Context typings only declare `llm/adapters-updated`,
    // so this goes through a structural cast like every other unpublished face.
    const emitter = ctx as unknown as { emit(name: string, ...args: unknown[]): void }
    emitter.emit('llm/models-updated', LOOMY_PROVIDER)
  }

  // The settings card lives in the browser, so it needs a host route to ask.
  // webServer is optional (a headless profile serves no browser).
  ctx.inject(['webServer'], webCtx => registerLoomyStatusRoute(webCtx, {
    credential: async () => {
      try { return await requestCredential() } catch { return undefined }
    },
    activeAccount: () => activeUserId(),
    setActiveAccount,
    accounts: async () => (await readAllLoomyCredentials()).map(account => ({
      userId: account.userId,
      maskedPhone: account.maskedPhone,
    })),
    points: () => readLoomyPoints(),
    pointsRemote: async () => {
      const credential = await requestCredential()
      const value = await fetchWorkspacePoints(credential)
      return {
        permanent: value.permanent,
        daily: value.daily,
        ...value.dailyCheckIn === undefined ? {} : { dailyCheckIn: value.dailyCheckIn },
      }
    },
    claimDaily: async businessDate => {
      const credential = await requestCredential()
      // Loomy's business date is in Asia/Shanghai (UTC+8). Default to today
      // there rather than the host's local date.
      const date = businessDate ?? new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date())
      const result = await claimDailyPoints(credential, date)
      if (result.ok) resetLoomyPointsCache()
      return result
    },
    testChat: async modelId => runChatTest(shim, modelId),
    modelCount: () => catalog.current().length,
    models: () => catalog.all().map(model => ({
      id: model.id,
      name: model.name,
      ...model.rate === undefined ? {} : { rate: model.rate },
      ...model.rateSource === undefined ? {} : { rateSource: model.rateSource },
      ...model.promo === undefined ? {} : { promo: model.promo },
      ...model.image === true ? { image: true } : {},
      // The card's 图片 checkbox shows the effective value (override first,
      // declaration otherwise) rather than the raw catalog row.
      ...model.image === true ? {} : { supportsImages: effectiveSupportsImages(model.id) },
      ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
      ...model.tokenPricing === undefined ? {} : { tokenPricing: model.tokenPricing },
      ...model.imagePrice === undefined ? {} : { imagePrice: model.imagePrice },
    })),
    setImageOverride,
    snapshots: async () => {
      const store = credentialStore()
      if (store === undefined) return []
      return (await listCredentialSnapshots(store)).map(snapshot => ({
        userId: snapshot.userId,
        ...snapshot.maskedPhone === undefined ? {} : { maskedPhone: snapshot.maskedPhone },
        savedAt: snapshot.savedAt,
      }))
    },
    pull: async () => {
      const store = credentialStore()
      if (store === undefined) throw new Error('this profile cannot store credentials')
      const live = await readAllLoomyCredentials()
      if (live.length === 0) throw new Error('Loomy has no cached sign-in to pull; sign in through the Loomy desktop app first')
      const saved = await saveCredentialSnapshots(store, live, new Date().toISOString())
      return saved.map(snapshot => ({
        userId: snapshot.userId,
        ...snapshot.maskedPhone === undefined ? {} : { maskedPhone: snapshot.maskedPhone },
        savedAt: snapshot.savedAt,
      }))
    },
    refresh: async () => {
      // The card's button is the only caller, but it can be clicked repeatedly:
      // one refresh per window is plenty, and each one hits Loomy's API.
      const now = Date.now()
      if (now - lastRefresh < REFRESH_THROTTLE_MS) return
      lastRefresh = now
      resetLoomyPointsCache()
      resetLoomy2CatalogCache()
      cachedCredential = undefined
      cachedCredentials = undefined
      await reapply?.()
    },
  }))

  // Set once the provider is live, so an early `onChange` (installSection calls
  // it synchronously at attach, before the adapter exists) is a harmless no-op.
  let reapply: (() => Promise<void>) | undefined
  let lastRefresh = 0
  /** The live adapter handle, once the gateway loop has built it. */
  let loomy: import('./adapter.ts').LoomyAdapter | undefined
  /**
   * The in-flight discovery, shared by every trigger.
   *
   * Startup, a settings change, and the card's refresh button can all fire
   * within seconds of each other; each discovery costs an upstream HTTPS call,
   * so overlapping triggers must join the same promise instead of stacking
   * requests. `null` once the shared run settles.
   */
  let inFlight: Promise<void> | null = null

  // Registering the namespace is what makes the browser card reachable: the
  // Plugin configuration tab renders the intersection of the namespaces the
  // host serves and the cards claiming them. Without this the host provider
  // works but the plugin is invisible outside the read-only plugin inventory.
  ctx.inject(['settings'], settingsCtx => {
    settingsCtx.settings.installSection(ctx, LOOMY_SETTINGS_NS, Config, config, {
      setSource(next) { source = next },
      onChange() { void reapply?.() },
    })
  })

  let closed = false
  ctx.effect(() => () => { closed = true; void shim.close() })
  void shim.ready.then(async () => {
    if (closed) return
    const loomyAdapter = createLoomyAdapter(catalog, shim, ctx, imageOverrides)
    loomy = loomyAdapter
    const releaseAdapter = ctx.llm.registerAdapter([LOOMY_PROVIDER], loomyAdapter.adapter)
    const releaseDirectory = ctx.llm.registerConfigurableProviders([{ provider: LOOMY_PROVIDER, displayName: 'Loomy', settingsNs: LOOMY_SETTINGS_NS, settingsPath: [], declared: false }])
    ctx.effect(() => () => { releaseAdapter(); releaseDirectory() })
    reapply = async () => {
      if (closed) return
      if (inFlight !== null) return inFlight
      inFlight = (async () => {
        try {
          // 2.0 structured catalog first (carries rates + pricing), then the local
          // cache, then legacy sources. Any success keeps the provider usable.
          let loaded = false
          const credential = await requestCredential().catch(() => undefined)
          if (credential !== undefined) {
            try { await catalog.refreshFromDesktopApi(credential); loaded = true }
            catch { /* fall through to local cache */ }
          }
          if (!loaded) {
            const local = await readLoomy2Catalog(activeUserId()).catch(() => undefined)
            if (local !== undefined && local.length > 0) { catalog.refreshFromLocalCatalog(local); loaded = true }
          }
          if (!loaded && credential !== undefined) {
            try { await catalog.refreshFromApi(credential); loaded = true }
            catch { /* fall through to config file */ }
          }
          if (!loaded) {
            try { await catalog.refreshFromFile(configFile()); loaded = true }
            catch { /* keep built-in snapshot */ }
          }
          if (!loaded) {
            ctx.logger.warn('dsh-loomy-connect: using fallback catalog; unable to read any Loomy model source')
          }
          loomyAdapter.invalidate()
        } finally {
          inFlight = null
        }
      })()
      return inFlight
    }
    // Background refresh: registering the provider must not wait on a cold
    // upstream HTTPS call, so the user can pick a model and send immediately
    // (the built-in snapshot answers until the live list lands) while the
    // discovery runs on its own. A side effect of this call is the undici
    // connection pool warming up for chat requests that follow.
    void reapply()
    // Preload pi-ai's OpenAI-completions implementation now rather than during
    // the first chat stream: the lazy wrapper imports it on first use, and
    // pulling that in at startup removes a process-lifetime one-off from the
    // very first reply. Same module URL, so the lazy loader later resolves to
    // the already-cached module — this is pure warm-up with no second copy.
    void import('@earendil-works/pi-ai/api/openai-completions').catch(() => undefined)
  }).catch(error => ctx.logger.error('dsh-loomy-connect: failed to start loopback gateway', error))
}

export { createLoomyAdapter, LOOMY_PROVIDER, type LoomyAdapter } from './adapter.ts'
export {
  defaultImageOverridesPath,
  LOOMY_IMAGE_OVERRIDES_FILE_ENV,
  overrideSupportsImages,
  readImageOverrides,
  writeImageOverrides,
  type ImageOverrideMap,
} from './image-overrides.ts'
export { createLoomyShim, resolveAuthFile, type LoomyAuthFile, type LoomyShim, type LoomyShimOptions } from './shim.ts'
export { LoomyCatalog, parseLoomy2Catalog, parseLoomyApiModels, parseLoomyModels, type LoomyModel } from './catalog.ts'
export {
  defaultLoomy2CatalogCandidates,
  defaultLoomy2CatalogPath,
  readLoomy2Catalog,
  resetLoomy2CatalogCache,
  LOOMY2_CATALOG_FILE_ENV,
} from './local-catalog.ts'
export {
  claimDailyPoints,
  fetchWorkspacePoints,
  LOOMY_WORKSPACE_BASE,
  type ClaimResult,
  type LoomyCheckInState,
  type LoomyWorkspacePoints,
} from './points-service.ts'
export {
  defaultLoomyAuthPath,
  defaultLoomyConfigPath,
  extractLoomyAuthSessions,
  LOOMY_AUTH_SESSION_KEY,
  parseLoomyAuth,
  readAllLoomyCredentials,
  readLoomyCredential,
  readLoomyCredentialFor,
  readLoomySessionFromStorage,
  type LoomyCredential,
} from './auth.ts'
export { LOOMY_API_BASE, LoomyUpstreamClient, prepareLoomyBody, type PrepareLoomyBodyOptions } from './upstream.ts'
export { loopbackHost, loopbackOrigin } from './loopback.ts'
export {
  LOOMY_POINTS_KEY,
  defaultLoomyLocalStorageDir,
  extractLoomyPoints,
  newestLoomyPoints,
  parseLoomyPointsRecord,
  readLoomyPoints,
  resetLoomyPointsCache,
  type LoomyPointsSummary,
} from './points.ts'
export {
  LOOMY_STATUS_PATH,
  type LoomyWebAction,
  type LoomyWebCheckIn,
  type LoomyWebClaimResult,
  type LoomyWebPoints,
  type LoomyWebStatus,
  type LoomyWebTestResult,
} from './status-paths.ts'
export { firstContentDelta, runChatTest, type TestGateway } from './chat-test.ts'
export { loomyStatusHandler, loomyWebStatus, registerLoomyStatusRoute, type LoomyStatusRouteOptions } from './web-status.ts'
export {
  LOOMY_CREDENTIAL_ID_PREFIX,
  LOOMY_CREDENTIAL_SCOPE,
  listCredentialSnapshots,
  loomyCredentialKey,
  readCredentialSnapshot,
  readSnapshotFor,
  saveCredentialSnapshots,
  snapshotToCredential,
  userIdFromCredentialKey,
} from './credentials.ts'
