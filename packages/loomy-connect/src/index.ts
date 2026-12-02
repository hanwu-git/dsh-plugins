/** DSH provider registration for the models included in the Loomy desktop app. */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-settings'
import { LoomyCatalog } from './catalog.ts'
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
})

/** Config as seen inside {@link apply}. */
export interface ConfigShape {
  authFile?: string
  configFile?: string
  activeUserId?: string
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
  const requestCredential = async (): Promise<LoomyCredential> => {
    const store = credentialStore()
    if (store !== undefined) {
      const snapshot = await readSnapshotFor(store, activeUserId()).catch(() => undefined)
      if (snapshot !== undefined) return snapshotToCredential(snapshot)
    }
    return readLoomyCredentialFor(activeUserId(), authFile())
  }

  const catalog = new LoomyCatalog()
  const shim = createLoomyShim({ catalog, authFile, credential: requestCredential, logger: ctx.logger })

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
    modelCount: () => catalog.current().length,
    models: () => catalog.all().map(model => ({
      id: model.id,
      name: model.name,
      ...model.rate === undefined ? {} : { rate: model.rate },
      ...model.promo === undefined ? {} : { promo: model.promo },
      ...model.image === true ? { image: true } : {},
      ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
    })),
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
      await reapply?.()
    },
  }))

  // Set once the provider is live, so an early `onChange` (installSection calls
  // it synchronously at attach, before the adapter exists) is a harmless no-op.
  let reapply: (() => Promise<void>) | undefined
  let lastRefresh = 0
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
    const loomy = createLoomyAdapter(catalog, shim, ctx)
    const releaseAdapter = ctx.llm.registerAdapter([LOOMY_PROVIDER], loomy.adapter)
    const releaseDirectory = ctx.llm.registerConfigurableProviders([{ provider: LOOMY_PROVIDER, displayName: 'Loomy', settingsNs: LOOMY_SETTINGS_NS, settingsPath: [], declared: false }])
    ctx.effect(() => () => { releaseAdapter(); releaseDirectory() })
    reapply = async () => {
      if (closed) return
      if (inFlight !== null) return inFlight
      inFlight = (async () => {
        // Loomy's own list is authoritative and carries the rates; the generated
        // OpenCode config is the fallback when the API cannot be reached.
        try {
          try { await catalog.refreshFromApi(await requestCredential()) }
          catch { await catalog.refreshFromFile(configFile()) }
          loomy.invalidate()
        } catch (error) {
          ctx.logger.warn('dsh-loomy-connect: using fallback catalog; unable to read Loomy model configuration', error)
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
export { createLoomyShim, resolveAuthFile, type LoomyAuthFile, type LoomyShim, type LoomyShimOptions } from './shim.ts'
export { LoomyCatalog, parseLoomyApiModels, parseLoomyModels, type LoomyModel } from './catalog.ts'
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
export { LOOMY_API_BASE, LoomyUpstreamClient, prepareLoomyBody } from './upstream.ts'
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
export { LOOMY_STATUS_PATH, type LoomyWebPoints, type LoomyWebStatus } from './status-paths.ts'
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
