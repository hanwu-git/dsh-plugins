import Schema from "@deepseek-ai/schemastery";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import { IncomingMessage, ServerResponse } from "node:http";
import { Context } from "@deepseek-ai/cordis";
//#region src/auth.d.ts
/**
 * The `localStorage` key Loomy's renderer keeps the sign-in session under.
 *
 * Only the Windows build relies on it: there Loomy keeps the session in the
 * renderer's own storage and never writes the `auth-session.json` sidecar the
 * macOS build leaves in its Electron data dir.
 */
declare const LOOMY_AUTH_SESSION_KEY = "loomy-auth-session";
interface LoomyCredential {
  session: string;
  userId: string;
  /** Already-masked phone number Loomy stores alongside the session, for display only. */
  maskedPhone?: string;
}
/** The first existing auth file, or the primary platform default when none yet. */
declare function defaultLoomyAuthPath(): string;
/** The first existing config file, or the primary platform default when none yet. */
declare function defaultLoomyConfigPath(): string;
declare function parseLoomyAuth(text: string): LoomyCredential | undefined;
/**
 * Every session cached in one LevelDB log, oldest first.
 *
 * The log is append-only, so several records can share the key; `loggedInAt`
 * decides which is current rather than file order.
 */
declare function extractLoomyAuthSessions(text: string): LoomyCredential[];
/**
 * Every distinct account Loomy has signed in on this machine, deduplicated by
 * `userId` and ordered by the newest login first. The renderer's LevelDB log is
 * append-only, so the same account can appear several times; only its latest
 * session matters. This is the list the settings card uses to let the user pick
 * which account a chat request should run as.
 */
declare function readAllLoomyCredentials(dir?: string): Promise<LoomyCredential[]>;
/** The newest session in Loomy's localStorage, or undefined when there is none. */
declare function readLoomySessionFromStorage(dir?: string): Promise<LoomyCredential | undefined>;
/**
 * Resolve the credential a chat request should use.
 *
 * `activeUserId` is the account chosen in the settings card. When it is set and
 * that account is still cached, use it; otherwise fall back to the newest
 * signed-in account so a stale preference can never leave the plugin without a
 * credential. Points stay on Loomy's own current view (the card reads the
 * renderer's cache) — this function only decides which session sends requests.
 */
declare function readLoomyCredentialFor(activeUserId: string | undefined, authFile?: string): Promise<LoomyCredential>;
declare function readLoomyCredential(authFile?: string): Promise<LoomyCredential>;
//#endregion
//#region src/catalog.d.ts
interface LoomyModel {
  id: string;
  name: string;
  /**
   * Context window in tokens, exactly when the source carries one.
   *
   * Loomy's `/v1/models` fills `context_length` for chat models but leaves it
   * off some image generators, and the offline snapshot should not invent
   * numbers either — `undefined` means unknown, which the card renders as
   * `未提供` instead of a plausible-looking guess.
   */
  contextWindow: number | undefined;
  maxTokens: number | undefined;
  supportsImages: boolean;
  reasoning: boolean;
  /** Points multiplier — 3 for `x3.0`. From the name suffix (1.0) or `display_multiplier` (2.0). */
  rate?: number;
  /** Where `rate` came from: the 2.0 structured field, or the 1.0 name suffix. */
  rateSource?: 'structured' | 'legacy';
  /** Promotional label Loomy prints in the model name, e.g. 限时免费. */
  promo?: string;
  /** True for image/video generators: listed for reference, never served to DSH. */
  image?: boolean;
  /** Exact per-million-token pricing (2.0); the multiplier is only an approximation. */
  tokenPricing?: {
    input: number;
    output: number;
    cachedInput: number;
    rounding: 'ceil_per_request';
  };
  /** Per-image price (2.0), for image generators. */
  imagePrice?: number;
}
/** Parse Loomy's `/v1/models` response; every entry that has an id survives. */
declare function parseLoomyApiModels(text: string): readonly LoomyModel[];
/** Parse Loomy's generated OpenCode config, the source the macOS build writes. */
declare function parseLoomyModels(text: string): readonly LoomyModel[];
/**
 * Parse Loomy 2.0's structured catalog (`GET /api/v1/desktop/models`).
 *
 * 2.0 stopped encoding the rate in the model name and moved it, together with
 * exact per-token pricing, into dedicated fields. Modalities also moved from
 * `capabilities.{input,output}_modalities` to `inputTypes`/`outputTypes`.
 */
declare function parseLoomy2Catalog(text: string): readonly LoomyModel[];
/**
 * The account's model list.
 *
 * Loomy's `/v1/models` is authoritative and carries the rates, so it is the
 * preferred source; the generated OpenCode config is the fallback for builds
 * or sessions where the API cannot be reached.
 */
declare class LoomyCatalog {
  private served;
  private discovered;
  /** Models DSH can actually call. */
  current(): readonly LoomyModel[];
  /** Everything Loomy lists, image generators included, for the card to show. */
  all(): readonly LoomyModel[];
  private accept;
  /** Loomy 2.0: the structured catalog endpoint carries rates and pricing. */
  refreshFromDesktopApi(credential: LoomyCredential, signal?: AbortSignal): Promise<void>;
  /** Loomy 2.0: a pre-parsed local catalog (from `~/.loomy/.../models.json`). */
  refreshFromLocalCatalog(models: readonly LoomyModel[]): void;
  /** Legacy 1.0 endpoint, kept as a compatibility fallback. */
  refreshFromApi(credential: LoomyCredential, signal?: AbortSignal): Promise<void>;
  refreshFromFile(configFile?: string): Promise<void>;
}
//#endregion
//#region src/image-overrides.d.ts
/**
 * Per-model image-input overrides, persisted by the plugin itself.
 *
 * Loomy's catalog decides whether a model declares image input, but the
 * declaration is not always right (e.g. a text-only row for a model that in
 * fact accepts images). This module stores the user's correction as
 * `{ "<modelId>": boolean }` in a plugin-owned JSON file under `~/.loomy/`,
 * read fresh per catalog rebuild and written atomically on change.
 *
 * The file is deliberately NOT plugin Config: settings writes validate every
 * mutation path against volatile nodes (the composer-buttons 0.2.8 lesson),
 * and a local file survives catalog refreshes by construction.
 *
 * @module dsh-loomy-connect/image-overrides
 */
/** Environment override for the storage file (tests and non-standard installs). */
declare const LOOMY_IMAGE_OVERRIDES_FILE_ENV = "LOOMY_IMAGE_OVERRIDES_FILE";
/** Default storage path: `~/.loomy/config/image-overrides.json`. */
declare function defaultImageOverridesPath(): string;
/** `modelId -> supportsImages`; an absent key means "follow the catalog". */
type ImageOverrideMap = Record<string, boolean>;
/** Read the override file; a missing or unreadable file behaves as empty. */
declare function readImageOverrides(path?: string): ImageOverrideMap;
/** Apply overrides to one declared catalog value. */
declare function overrideSupportsImages(declared: boolean, modelId: string, overrides: ImageOverrideMap): boolean;
/** Persist the map atomically (tmp file + rename in the same directory). */
declare function writeImageOverrides(map: ImageOverrideMap, path?: string): void;
//#endregion
//#region src/shim.d.ts
interface LoomyShim {
  ready: Promise<void>;
  baseUrl(): string;
  token(): string;
  close(): Promise<void>;
}
/**
 * Where the desktop app's auth file lives. A thunk is accepted so the value the
 * Plugin configuration card writes takes effect on the next request instead of
 * only after a Harness restart — the shim is built before settings attach.
 */
type LoomyAuthFile = string | (() => string | undefined);
interface LoomyShimOptions {
  catalog: LoomyCatalog;
  authFile?: LoomyAuthFile;
  /** Supplies the credential for each request; defaults to the newest Loomy account. */
  credential?: () => Promise<LoomyCredential>;
  /** All signed-in accounts, preferred account first; rotated on upstream 429. */
  credentials?: () => Promise<LoomyCredential[]>;
  /** Default reasoning effort applied when the request names none. */
  reasoningEffort?: () => string | undefined;
  logger?: {
    warn(...args: unknown[]): void;
  };
}
/** Resolve a possibly-dynamic auth-file location at call time. */
declare function resolveAuthFile(value: LoomyAuthFile | undefined): string | undefined;
declare function createLoomyShim(options: LoomyShimOptions): LoomyShim;
//#endregion
//#region src/status-paths.d.ts
/** Node-free constants and types shared by the Host and browser halves. */
/**
 * The provider id this plugin registers with the host LLM registry, and the
 * `provider` value the session projection / model-picker DOM attributes carry
 * for Loomy models. Shared so the composer pill matches against the same
 * literal the adapter registers — one source of truth on both sides.
 */
declare const LOOMY_PROVIDER = "loomy";
/** Plugin-owned status endpoint consumed by its browser half. */
declare const LOOMY_STATUS_PATH = "/plugins/dsh-loomy-connect/status";
/** The daily check-in grant state, from Loomy 2.0's Workspace API. */
interface LoomyWebCheckIn {
  status: 'available' | 'claimed' | 'inactive';
  amount: number;
  businessDate: string;
  resetsAt: string;
}
/** The account's points split the way Loomy's own UI presents it. */
interface LoomyWebPoints {
  /** Long-lived points — Loomy labels these 永久积分. */
  permanent: number;
  /** Points refilled each sign-in day; 每日赠送积分. Resets to 5000 daily. */
  daily: number;
  /** ISO timestamp of Loomy's last refresh, so the card can show staleness. */
  updatedAt?: string;
  /** Where the numbers came from — live Workspace API or the local cache fallback. */
  source?: 'workspace' | 'cache';
  /** 2.0 daily check-in state, when the Workspace API provided it. */
  dailyCheckIn?: LoomyWebCheckIn;
}
/** Result of the daily check-in POST action. */
interface LoomyWebClaimResult {
  ok: boolean;
  needsVerification?: boolean;
  message?: string;
}
/** Result of a minimal chat round-trip used as a connectivity test. */
interface LoomyWebTestResult {
  ok: boolean;
  /** Selected model id, for the result line. */
  modelId: string;
  /** Total wall time in milliseconds. */
  elapsedMs: number;
  /** Time to the first non-empty content token in milliseconds. */
  firstTokenMs?: number;
  /** Short, sanitized reply fragment so the user sees a real response. */
  reply?: string;
  /** Error message when `ok` is false. */
  error?: string;
}
/** One model as Loomy lists it, including the rate it bills at. */
interface LoomyWebModel {
  id: string;
  /** Loomy's own display name, which carries the rate (e.g. `…（x3.0）`). */
  name: string;
  /** Points multiplier — 3 for `x3.0`. */
  rate?: number;
  /** Where `rate` came from — 2.0 structured field or the 1.0 name suffix. */
  rateSource?: 'structured' | 'legacy';
  /** Promotional label Loomy prints in the name, e.g. 限时免费. */
  promo?: string;
  /** True for image generators: listed for reference, never served to DSH. */
  image?: boolean;
  /**
   * Whether this chat model accepts image input as it will actually serve —
   * the user's override when one exists, Loomy's declaration otherwise.
   * Chat models only; image-generator rows never carry it.
   */
  supportsImages?: boolean;
  /**
   * Context window in tokens, when Loomy's list carries one. Absent means
   * unknown — e.g. some image generators ship without `context_length` — and
   * the card renders that as `未提供` rather than guessing.
   */
  contextWindow?: number;
  /** Exact per-million-token pricing (2.0) — a clearer basis than the multiplier. */
  tokenPricing?: {
    input: number;
    output: number;
    cachedInput: number;
    rounding: 'ceil_per_request';
  };
  /** Per-image price (2.0), for image generators. */
  imagePrice?: number;
}
/** A signed-in account the settings card can pick from. */
interface LoomyWebAccount {
  userId: string;
  maskedPhone?: string;
}
/**
 * One account's saved sign-in, as the settings card lists it.
 *
 * The session itself never crosses to the browser: only the masked phone and
 * the pull time are shown, which is all the card needs to say "this account is
 * saved and how stale that copy is".
 */
interface LoomyWebSnapshot {
  userId: string;
  maskedPhone?: string;
  /** ISO timestamp of the pull that wrote this snapshot. */
  savedAt: string;
}
/** The JSON document the plugin card renders. */
type LoomyWebStatus = {
  status: 'signed-out';
} | {
  status: 'signed-in';
  /** Masked sign-in identity (Loomy stores a masked phone number). */
  account?: string;
  /** userId of the account currently chosen to serve chat requests. */
  activeUserId?: string;
  /** All accounts Loomy has signed in on this machine, newest login first. */
  accounts?: LoomyWebAccount[];
  /** Accounts whose sign-in the plugin itself saved, newest pull first. */
  snapshots?: LoomyWebSnapshot[];
  /** How many models the plugin is currently serving. */
  modelCount: number;
  /** Every model the account can reach, including image generators. */
  models?: LoomyWebModel[];
  points?: LoomyWebPoints;
  pointsError?: string;
} | {
  status: 'error';
  message: string;
};
/** POST actions the status route accepts, in addition to account selection/pull. */
type LoomyWebAction = {
  action: 'claim-daily';
  businessDate?: string;
} | {
  action: 'test-chat';
  modelId?: string;
} | {
  action: 'pull';
} | {
  action: 'set-account';
  userId: string;
} | {
  action: 'set-image';
  modelId: string;
  supportsImages: boolean;
};
//#endregion
//#region src/adapter.d.ts
/** What {@link createLoomyAdapter} hands back. */
interface LoomyAdapter {
  adapter: PiAiAdapter;
  /** Rebuild the adapter's provider snapshot; call after a catalog update. */
  invalidate(): void;
  /**
   * Swap the image-input override map and rebuild the snapshot, so a checkbox
   * toggle changes the declared modalities on the very next model read.
   */
  setOverrides(overrides: ImageOverrideMap): void;
  /** The override map currently applied to the provider snapshot. */
  overrides(): ImageOverrideMap;
}
/**
 * Build the Loomy pi-ai adapter.
 * @param ctx - plugin lifetime; only lazily probed host services are read
 *   through it (`attachments`, `fs`), so no extra `inject` entry is required.
 */
declare function createLoomyAdapter(catalog: LoomyCatalog, shim: LoomyShim, ctx: Context, overrides?: ImageOverrideMap): LoomyAdapter;
//#endregion
//#region src/local-catalog.d.ts
/** Override for non-standard installs. */
declare const LOOMY2_CATALOG_FILE_ENV = "LOOMY2_CATALOG_FILE";
/** Candidate `models.json` paths, most-likely first. */
declare function defaultLoomy2CatalogCandidates(): string[];
/** Explicit override → first existing candidate → primary default. */
declare function defaultLoomy2CatalogPath(): string;
/**
 * Read and normalize the 2.0 catalog. Rejects stale/incompatible versions and,
 * when `userId` is given, a row belonging to a different account.
 *
 * Returns `undefined` on any problem so callers can fall through to the next
 * source without special-casing errors.
 */
declare function readLoomy2Catalog(userId?: string): Promise<readonly LoomyModel[] | undefined>;
/** Drop the memoized read (used by the status route's refresh). */
declare function resetLoomy2CatalogCache(): void;
//#endregion
//#region src/points-service.d.ts
declare const LOOMY_WORKSPACE_BASE = "https://loomy.xunfei.cn";
interface LoomyCheckInState {
  status: 'available' | 'claimed' | 'inactive';
  amount: number;
  businessDate: string;
  resetsAt: string;
}
interface LoomyWorkspacePoints {
  permanent: number;
  daily: number;
  dailyCheckIn?: LoomyCheckInState;
}
/** Fetch the live balance + daily check-in state; throws on auth/network failure. */
declare function fetchWorkspacePoints(credential: LoomyCredential, signal?: AbortSignal): Promise<LoomyWorkspacePoints>;
interface ClaimResult {
  ok: boolean;
  /** True when the server demands a GT4 challenge in Loomy's main window. */
  needsVerification?: boolean;
  message?: string;
}
/**
 * Claim today's daily grant. `businessDate` must be `YYYY-MM-DD`.
 *
 * Verification challenges are consumed here and reduced to a boolean flag:
 * neither verificationId nor captchaId ever leaves this module.
 */
declare function claimDailyPoints(credential: LoomyCredential, businessDate: string, signal?: AbortSignal): Promise<ClaimResult>;
//#endregion
//#region src/upstream.d.ts
declare const LOOMY_API_BASE = "https://loomyad.xunfei.cn/api/v1";
declare class LoomyUpstreamClient {
  /**
   * The account's model list, carrying Loomy's own rate labels.
   *
   * Preferred over Loomy's generated OpenCode config: it is the same list the
   * app renders, it exists on every platform, and it is the only source that
   * says what each model costs.
   */
  models(credential: LoomyCredential, signal?: AbortSignal): Promise<string>;
  /**
   * Loomy 2.0's structured catalog: the same models as `/models`, but each row
   * carries `display_multiplier`, `token_pricing` and `image_pricing`.
   * Bearer auth only — the legacy `token` header is ignored here.
   */
  desktopModels(credential: LoomyCredential, signal?: AbortSignal): Promise<string>;
  chatStream(credential: LoomyCredential, body: string, signal?: AbortSignal): Promise<Response>;
  /**
   * Raw upstream response, leaving status, headers and error body intact for
   * the loopback shim to forward or retry. Unlike {@link chatStream}, a 429/5xx
   * does not collapse into a generic 502 here.
   */
  openChatStream(credential: LoomyCredential, body: string, signal?: AbortSignal): Promise<Response>;
}
interface PrepareLoomyBodyOptions {
  /**
   * Default reasoning effort for requests that name none (`none` / `low` /
   * `medium` / `high` / `xhigh`). `auto` or an unknown value leaves Loomy's own
   * default untouched. Applied here because pi-ai omits the field when the
   * caller selects no effort, while Loomy's default reasoning can consume more
   * than half of the output budget on agent sessions.
   */
  reasoningEffort?: string;
}
/** Normalize pi-ai's Chat Completions body to the shape Loomy's own client sends. */
declare function prepareLoomyBody(source: string, options?: PrepareLoomyBodyOptions): string;
//#endregion
//#region src/loopback.d.ts
/**
 * Shared loopback gates for the plugin's local HTTP surfaces: the credential
 * shim and the same-origin web-status route. Both are only ever meant to be
 * addressed through the machine's loopback interface.
 *
 * @module dsh-loomy-connect/loopback
 */
/**
 * A `Host` header value names loopback. A DNS-rebinding page (an attacker
 * domain re-resolved to 127.0.0.1) still sends its own domain in `Host`, so
 * this check drops those before any routing happens.
 */
declare function loopbackHost(value: string | undefined): boolean;
/**
 * A browser-sent `Origin` must be loopback. Non-browser clients (the OpenAI
 * client pi-ai drives) send no `Origin` at all and pass.
 */
declare function loopbackOrigin(value: string | undefined): boolean;
//#endregion
//#region src/points.d.ts
/**
 * Read Loomy's own points summary straight off disk.
 *
 * Loomy is an Electron app whose renderer keeps the account's points summary in
 * `localStorage` under the key `loomy-points-summary`, shaped
 * `{ balance, dailyBalance, updatedAt, … }`. Loomy's own sidebar reads that
 * cache to render 永久积分 / 每日赠送积分, so the numbers the card shows are
 * the same numbers the user sees in the app.
 *
 * There is no documented HTTP endpoint for this: the model gateway at
 * `loomyad.xunfei.cn` answers 404 for `/v1/credits`, and the points calls the
 * renderer makes go through `window.electronAPI.points.*` IPC, which only the
 * running app can serve. Reading the cache is therefore the only external way
 * to get these numbers, and it is read-only.
 *
 * Chromium's `localStorage` lives in a LevelDB log, which is append-only: a
 * key's old values stay in the file behind newer ones. We parse every candidate
 * record and keep the newest by `updatedAt` rather than trusting file order.
 *
 * @module dsh-loomy-connect/points
 */
/** The localStorage key Loomy's renderer writes the points summary to. */
declare const LOOMY_POINTS_KEY = "loomy-points-summary";
/** The first existing localStorage dir, or the primary platform default when none yet. */
declare function defaultLoomyLocalStorageDir(): string;
/** One account's points split the way Loomy's own UI presents it. */
interface LoomyPointsSummary {
  /** Long-lived points — Loomy labels these 永久积分. */
  permanent: number;
  /** Points refilled each sign-in day — Loomy labels these 每日赠送积分. */
  daily: number;
  /** ISO timestamp of the last time Loomy refreshed the summary. */
  updatedAt?: string;
}
/** Parse one cached record, keeping only the fields the card renders. */
declare function parseLoomyPointsRecord(raw: string): LoomyPointsSummary | undefined;
/** Every cached summary in one LevelDB log, oldest first. */
declare function extractLoomyPoints(text: string): LoomyPointsSummary[];
/** Newest record wins; `updatedAt` decides, file order breaks ties. */
declare function newestLoomyPoints(records: readonly LoomyPointsSummary[]): LoomyPointsSummary | undefined;
/**
 * Read the account's points summary from Loomy's localStorage.
 *
 * Returns `undefined` when Loomy has never cached a summary (or is not
 * installed) so the card can degrade instead of showing a bogus zero.
 */
declare function readLoomyPoints(dir?: string): Promise<LoomyPointsSummary | undefined>;
/** Drop the memoized read; tests and the status route use this. */
declare function resetLoomyPointsCache(): void;
//#endregion
//#region src/chat-test.d.ts
/** Gateway shape needed to run the test (the shim already exposes all three). */
interface TestGateway {
  baseUrl(): string;
  token(): string;
}
/** Strip SSE framing and return the first non-empty content delta, if any. */
declare function firstContentDelta(chunk: string): string | undefined;
/** Run a one-turn connectivity test. Never throws; failures come back as `ok:false`. */
declare function runChatTest(gateway: TestGateway, modelId?: string, fetchImpl?: typeof fetch): Promise<LoomyWebTestResult>;
//#endregion
//#region src/web-status.d.ts
/** Constructor dependencies. */
interface LoomyStatusRouteOptions {
  /** Credential for the currently selected account; `undefined` means signed out. */
  credential: () => Promise<LoomyCredential | undefined>;
  /** userId the user chose in the settings card, if any. */
  activeAccount?: () => string | undefined;
  /** Persist the chosen account; absent when this profile cannot store config. */
  setActiveAccount?: (userId: string) => Promise<void>;
  /** All signed-in accounts, for the settings card's account picker. */
  accounts?: () => Promise<LoomyWebAccount[]>;
  /** Points summary from the local cache (fallback), or `undefined`. */
  points: () => Promise<LoomyPointsSummary | undefined>;
  /** Points from Loomy 2.0's live Workspace API; failures fall back to `points()`. */
  pointsRemote?: () => Promise<{
    permanent: number;
    daily: number;
    dailyCheckIn?: LoomyWebCheckIn;
  } | undefined>;
  /** Claim today's daily points; returns a normalized result for the browser. */
  claimDaily?: (businessDate?: string) => Promise<LoomyWebClaimResult>;
  /** Minimal chat round-trip through the Loomy gateway, as a connectivity test. */
  testChat?: (modelId?: string) => Promise<LoomyWebTestResult>;
  /** How many models the plugin currently serves. */
  modelCount: () => number;
  /** Every model the account can reach, for the card to list with its rate. */
  models?: () => LoomyWebModel[];
  /**
   * Persist one model's image-input override and rebuild the provider
   * snapshot. Absent when this profile cannot write plugin data.
   */
  setImageOverride?: (modelId: string, supportsImages: boolean) => void;
  /**
   * Re-pull the catalog and drop the memoized points read. Called for an
   * explicit refresh only — the card's polling pass must stay cheap.
   */
  refresh?: () => Promise<void>;
  /** Accounts whose sign-in the plugin saved itself, newest pull first. */
  snapshots?: () => Promise<LoomyWebSnapshot[]>;
  /**
   * Copy every account in Loomy's live cache into this plugin's own snapshots.
   * Returns what landed, so the card can say how many accounts were saved.
   */
  pull?: () => Promise<LoomyWebSnapshot[]>;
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
declare function loomyWebStatus(deps: LoomyStatusRouteOptions, force?: boolean): Promise<LoomyWebStatus>;
/** The status route's request handler, extracted so tests can mount it on a bare server. */
declare function loomyStatusHandler(deps: LoomyStatusRouteOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
/** Mount the GET status route on an optional webServer context. */
declare function registerLoomyStatusRoute(ctx: Context, deps: LoomyStatusRouteOptions): void;
//#endregion
//#region src/credentials.d.ts
/**
 * Record-key segments, matching DSH's own credential-key contract
 * (`<scope>/<id>`, each segment `/^[a-z][a-z0-9-]*$/`).
 *
 * v0.4.0 wrote keys like `loomy:account:<userId>` — no slash, a colon, a
 * digit-leading id — which the write path accepted but the startup loader
 * rejects. One such record in `.credentials.yaml` made the whole credentials
 * service fail to activate, which cascaded into a host startup crash loop.
 * The scope/id split below is the fixed layout, and {@link loomyCredentialKey}
 * asserts both segments before any write reaches the store.
 */
declare const LOOMY_CREDENTIAL_SCOPE = "loomy";
/** `account-<userId>`; a Loomy userId is a digit string, so this stays in-pattern. */
declare const LOOMY_CREDENTIAL_ID_PREFIX = "account-";
/** One account's saved sign-in, as it is stored and as the card displays it. */
interface LoomyCredentialSnapshot {
  session: string;
  userId: string;
  /** Already-masked phone number, for display only. */
  maskedPhone?: string;
  /** ISO timestamp of the pull that wrote this snapshot. */
  savedAt: string;
}
/**
 * The slice of `ctx.credentials` this module needs.
 *
 * Only the record half is used: a Loomy session is an authorization grant this
 * plugin holds, not something layered from the environment. Structural typing
 * keeps the real service assignable while the tests supply a plain map.
 */
interface LoomyCredentialStore {
  readRecord(key: string): Promise<{
    kind: string;
    payload: unknown;
  } | undefined>;
  modifyRecord(key: string, mutate: (current: {
    kind: string;
    payload: unknown;
  } | undefined) => Promise<{
    kind: string;
    payload: unknown;
  } | undefined>): Promise<{
    kind: string;
    payload: unknown;
  } | undefined>;
  deleteRecord(key: string): Promise<void>;
  listRecords(): Promise<readonly {
    key: string;
  }[]>;
}
/** The record key one account's snapshot lives under. */
declare function loomyCredentialKey(userId: string): string;
/** The account a record key belongs to, or `undefined` for a foreign record. */
declare function userIdFromCredentialKey(key: string): string | undefined;
/** Write or replace every given account's snapshot; returns what was written. */
declare function saveCredentialSnapshots(store: LoomyCredentialStore, credentials: readonly LoomyCredential[], savedAt: string): Promise<LoomyCredentialSnapshot[]>;
/** One account's snapshot, or `undefined` when nothing was pulled for it. */
declare function readCredentialSnapshot(store: LoomyCredentialStore, userId: string): Promise<LoomyCredentialSnapshot | undefined>;
/** Every readable snapshot, newest pull first. */
declare function listCredentialSnapshots(store: LoomyCredentialStore): Promise<LoomyCredentialSnapshot[]>;
/**
 * The snapshot a chat request should run as, chosen snapshot-first.
 *
 * `activeUserId` is the account picked in the card. When it has a snapshot that
 * snapshot wins; otherwise the newest snapshot is used, which is what makes a
 * pull meaningful for the account the user last signed in on. Returning
 * `undefined` means nothing has been pulled yet and the caller must fall back to
 * Loomy's live cache.
 */
declare function readSnapshotFor(store: LoomyCredentialStore, activeUserId: string | undefined): Promise<LoomyCredentialSnapshot | undefined>;
/** Project a snapshot down to the credential shape the request path expects. */
declare function snapshotToCredential(snapshot: LoomyCredentialSnapshot): LoomyCredential;
//#endregion
//#region src/index.d.ts
declare const name = "llm-loomy";
declare const inject: string[];
/**
 * Runtime config schema. cordis resolves a loader entry's config through this
 * schema before calling `apply`. Without a schema it passes the raw value
 * straight through — `undefined` for an entry whose patch has no `config:`
 * block — and reading a field off that aborts the entire plugin tree at boot.
 */
declare const Config: Schema<Schemastery.ObjectS<{
  authFile: Schema<string, string>;
  configFile: Schema<string, string>;
  activeUserId: Schema<string, string>;
  reasoningEffort: Schema<string, string>;
}>, Schemastery.ObjectT<{
  authFile: Schema<string, string>;
  configFile: Schema<string, string>;
  activeUserId: Schema<string, string>;
  reasoningEffort: Schema<string, string>;
}>>;
/** Config as seen inside {@link apply}. */
interface ConfigShape {
  authFile?: string;
  configFile?: string;
  activeUserId?: string;
  reasoningEffort?: string;
}
/**
 * Settings namespace owning this provider's configuration section.
 *
 * The Plugin configuration tab dispatches its cards by namespace, so this
 * string is load-bearing twice: the host half registers the namespace here and
 * the browser half registers its card under the same key. A namespace no host
 * serves is never dispatched — the card would exist and simply never render.
 */
declare const LOOMY_SETTINGS_NS = "loomy";
declare function apply(ctx: Context, config?: ConfigShape): void;
//#endregion
export { type ClaimResult, Config, ConfigShape, type ImageOverrideMap, LOOMY2_CATALOG_FILE_ENV, LOOMY_API_BASE, LOOMY_AUTH_SESSION_KEY, LOOMY_CREDENTIAL_ID_PREFIX, LOOMY_CREDENTIAL_SCOPE, LOOMY_IMAGE_OVERRIDES_FILE_ENV, LOOMY_POINTS_KEY, LOOMY_PROVIDER, LOOMY_SETTINGS_NS, LOOMY_STATUS_PATH, LOOMY_WORKSPACE_BASE, type LoomyAdapter, type LoomyAuthFile, LoomyCatalog, type LoomyCheckInState, type LoomyCredential, type LoomyModel, type LoomyPointsSummary, type LoomyShim, type LoomyShimOptions, type LoomyStatusRouteOptions, LoomyUpstreamClient, type LoomyWebAction, type LoomyWebCheckIn, type LoomyWebClaimResult, type LoomyWebPoints, type LoomyWebStatus, type LoomyWebTestResult, type LoomyWorkspacePoints, type PrepareLoomyBodyOptions, type TestGateway, apply, claimDailyPoints, createLoomyAdapter, createLoomyShim, defaultImageOverridesPath, defaultLoomy2CatalogCandidates, defaultLoomy2CatalogPath, defaultLoomyAuthPath, defaultLoomyConfigPath, defaultLoomyLocalStorageDir, extractLoomyAuthSessions, extractLoomyPoints, fetchWorkspacePoints, firstContentDelta, inject, listCredentialSnapshots, loomyCredentialKey, loomyStatusHandler, loomyWebStatus, loopbackHost, loopbackOrigin, name, newestLoomyPoints, overrideSupportsImages, parseLoomy2Catalog, parseLoomyApiModels, parseLoomyAuth, parseLoomyModels, parseLoomyPointsRecord, prepareLoomyBody, readAllLoomyCredentials, readCredentialSnapshot, readImageOverrides, readLoomy2Catalog, readLoomyCredential, readLoomyCredentialFor, readLoomyPoints, readLoomySessionFromStorage, readSnapshotFor, registerLoomyStatusRoute, resetLoomy2CatalogCache, resetLoomyPointsCache, resolveAuthFile, runChatTest, saveCredentialSnapshots, snapshotToCredential, userIdFromCredentialKey, writeImageOverrides };