import { createProvider } from '@earendil-works/pi-ai'
import type { Api, AuthContext, CredentialStore, Model, ModelThinkingLevel, Provider, ThinkingLevelMap } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { resolveImageAttachmentAccess, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter, type ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import type { Context } from '@deepseek-ai/cordis'
import type { LoomyCatalog, LoomyModel } from './catalog.ts'
import { overrideSupportsImages, type ImageOverrideMap } from './image-overrides.ts'
import type { LoomyShim } from './shim.ts'
import { LOOMY_PROVIDER } from './status-paths.ts'

export { LOOMY_PROVIDER }

const inertAuth: { credentials: CredentialStore; authContext: AuthContext } = {
  credentials: { async read() { return undefined }, async list() { return [] }, async modify() { throw new Error('Loomy credentials are managed by the Loomy desktop app') }, async delete() {} },
  authContext: { async env() { return undefined }, async fileExists() { return false } },
}
const noCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } as const

/**
 * Per-request image budgets.
 *
 * THE PER-IMAGE CAP HAS TWO SPELLINGS, AND BOTH MUST BE STATED. Up to DSH
 * 0.2.2 the resolved profile carried `requestImageMaxBytes`; from 0.2.3 the
 * host renamed that field to `maxImageBytes` (the config spelling is mapped
 * onto it by `resolveProfiles()`, which hand-built profiles like this one
 * never pass through). Each host version reads one spelling and ignores the
 * other, so stating both keeps the 1 MiB cap effective on every release.
 *
 * `requestImageBudgetCount` is REQUIRED from host 0.2.3:
 * `resolveImageRequestBudget()` divides the aggregate byte budget by it
 * (`allocated = floor(maxRequestImageBytes / count / 4) * 3`). Omitting it
 * divides by `undefined` -> `NaN`, and `NaN < 1` is false, so the host's own
 * INVALID_CONFIG guard does not fire; the NaN travels into the attachment
 * layer and surfaces as `INVALID_ATTACHMENT_REF` ("Image request maxImageBytes
 * must be a positive integer"), failing EVERY request that carries an image
 * (pasted screenshots, tool screenshots, cua captures).
 *
 * 14 is the largest divisor whose equal share still clears the 1 MiB cap
 * (20 MiB / 14 / 4 * 3 = 1_123_473; 15 would give 1_048_575, one byte short),
 * so the explicit cap — not the share — decides the per-image limit, exactly
 * the pre-0.2.3 behaviour. Mirrors dsh-connect-trae / dsh-connect-workbuddy.
 */
const REQUEST_IMAGE_BUDGETS = {
  maxRequestImageBytes: 20_971_520,
  requestImagePixelBudget: 4_194_304,
  requestImageMaxBytes: 1_048_576,
  maxImageBytes: 1_048_576,
  requestImageBudgetCount: 14,
  maxRequestImages: 50,
  imageOffloadCountQuantum: 10,
} as const

function modelFields(model: LoomyModel, baseUrl: string, overrides: ImageOverrideMap): Model<Api> {
  const thinking: Record<ModelThinkingLevel, string | null> = { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: null, max: null }
  // The user's override wins over Loomy's declaration; no entry means "follow
  // the catalog". This decides both the picker's declared input modalities and
  // what the gateway actually forwards.
  const supportsImages = overrideSupportsImages(model.supportsImages, model.id, overrides)
  return {
    id: model.id, name: model.name, provider: LOOMY_PROVIDER, api: 'openai-completions', baseUrl,
    input: supportsImages ? ['text', 'image'] : ['text'],
    reasoning: model.reasoning,
    ...(model.reasoning ? { thinkingLevelMap: thinking as ThinkingLevelMap } : {}),
    // pi-ai detects compat from the provider name and base URL. Loomy runs on
    // localhost in DSH and speaks original OpenAI Chat Completions, so declare
    // the wire shape explicitly instead of inheriting OpenAI defaults
    // (max_completion_tokens, store, developer role, stream_options).
    compat: {
      maxTokensField: 'max_tokens',
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsUsageInStreaming: false,
      supportsReasoningEffort: true,
      supportsStrictMode: false,
    },
    // pi-ai needs real numbers here for its truncation math, so unknown values
    // fall back to Loomy's observed floor; the card, by contrast, shows the
    // honest `未提供` when the catalog could not learn the real size.
    contextWindow: model.contextWindow ?? 128_000, maxTokens: model.maxTokens ?? 16_384, cost: noCost,
  } as unknown as Model<Api>
}

/** What {@link createLoomyAdapter} hands back. */
export interface LoomyAdapter {
  adapter: PiAiAdapter
  /** Rebuild the adapter's provider snapshot; call after a catalog update. */
  invalidate(): void
  /**
   * Swap the image-input override map and rebuild the snapshot, so a checkbox
   * toggle changes the declared modalities on the very next model read.
   */
  setOverrides(overrides: ImageOverrideMap): void
  /** The override map currently applied to the provider snapshot. */
  overrides(): ImageOverrideMap
}

/**
 * Build the Loomy pi-ai adapter.
 * @param ctx - plugin lifetime; only lazily probed host services are read
 *   through it (`attachments`, `fs`), so no extra `inject` entry is required.
 */
export function createLoomyAdapter(catalog: LoomyCatalog, shim: LoomyShim, ctx: Context, overrides: ImageOverrideMap = {}): LoomyAdapter {
  // Mirrors the official host wiring (`dsh-llm-deepseek` `registerDeepSeekProvider`):
  // image input needs the durable attachment store, and offloaded-image history
  // needs the current tool filesystem to re-expose stored host paths. Both stay
  // lazy so this adapter still works in profiles that serve no browser or fs.
  const processPathFromHostPath = (hostPath: string): string | undefined => ctx.get('fs')?.processPathFromHostPath(hostPath)
  const models = (): Model<Api>[] => catalog.current().map(model => modelFields(model, `${shim.baseUrl()}/v1`, overrides))
  const base = createProvider({
    id: LOOMY_PROVIDER, name: 'Loomy', models: models(), api: openAICompletionsApi(),
    auth: {
      apiKey: {
        name: 'Loomy desktop session (loopback gateway)',
        /**
         * pi-ai hands the request-level override the adapter supplies through
         * `resolveApiKey` back here as `credential.key`, and treats an
         * `undefined` return as "this provider is not configured" — the stream
         * then ends in a PI_AI_ERROR without ever reaching the gateway.
         *
         * The value consumed here is the gateway's per-process secret, never
         * the Loomy session token: the gateway resolves that from disk itself,
         * once per request.
         */
        resolve({ credential }) {
          const apiKey = credential?.key ?? shim.token()
          return Promise.resolve({ auth: { apiKey }, source: 'Loomy desktop session' })
        },
      },
    },
  })
  const provider: Provider = { ...base, getModels: models }
  const profile: ResolvedPiAiProviderProfile = {
    provider: LOOMY_PROVIDER, displayName: 'Loomy', streamIdleTimeoutMs: 1_200_000,
    retryPolicy: resolveRetryPolicy(undefined, 'dsh-loomy-connect retryPolicy'), configuredMaxTokens: new Map(), modelErrors: new Map(),
    ...REQUEST_IMAGE_BUDGETS,
    piProvider: provider,
  }
  let profiles = new Map([[LOOMY_PROVIDER, profile]])
  const adapter = new PiAiAdapter({
    profiles: () => profiles, auth: inertAuth, resolveApiKey: async () => shim.token(),
    resolveAttachments: () => ctx.get('attachments'),
    resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(attachments, processPathFromHostPath, ref),
  })
  const applyOverrides = (next: ImageOverrideMap): void => {
    // Mutate in place: `models` closes over this object, so a rebuild below
    // sees the new entries without re-binding anything.
    for (const key of Object.keys(overrides)) delete overrides[key]
    Object.assign(overrides, next)
    profiles = new Map([[LOOMY_PROVIDER, profile]])
  }
  return {
    adapter,
    invalidate() { profiles = new Map([[LOOMY_PROVIDER, profile]]) },
    setOverrides: applyOverrides,
    overrides: () => ({ ...overrides }),
  }
}
