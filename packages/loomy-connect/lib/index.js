import Schema from "@deepseek-ai/schemastery";
import { readFile, readdir, stat } from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { resolveImageAttachmentAccess, resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
//#region src/leveldb.ts
/**
* Shared readers for Chromium's LevelDB-backed `localStorage`.
*
* Loomy is an Electron app, so its renderer state lives in a LevelDB log under
* `Local Storage/leveldb`. The log is append-only: a key's older values stay in
* the file behind newer ones, so callers must expect several records per key
* and pick the one they want rather than trusting the first hit.
*
* @module dsh-loomy-connect/leveldb
*/
/**
* Slice one balanced JSON object starting at `start`.
*
* Braces inside strings are skipped, and the scan stops at an unbalanced
* closing brace so a truncated tail never swallows the record after it.
*/
function readJsonObject(text, start) {
	if (text[start] !== "{") return void 0;
	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let i = start; i < text.length; i += 1) {
		const char = text[i];
		if (char === void 0) break;
		if (inString) {
			if (escaped) escaped = false;
			else if (char === "\\") escaped = true;
			else if (char === "\"") inString = false;
			continue;
		}
		if (char === "\"") inString = true;
		else if (char === "{") depth += 1;
		else if (char === "}") {
			depth -= 1;
			if (depth === 0) return text.slice(start, i + 1);
			if (depth < 0) return void 0;
		}
	}
}
/** Every JSON object stored under `key`, in the order it appears in the log. */
function extractLevelDbRecords(text, key) {
	const found = [];
	let index = text.indexOf(key);
	while (index !== -1) {
		const brace = text.indexOf("{", index + key.length);
		if (brace !== -1) {
			const raw = readJsonObject(text, brace);
			if (raw !== void 0) found.push(raw);
		}
		index = text.indexOf(key, index + key.length);
	}
	return found;
}
/** The log files Chromium keeps live records in. */
function levelDbFileNames(entries) {
	return entries.filter((name) => name.endsWith(".log") || name.endsWith(".ldb"));
}
/**
* Read every log file in `dir`, oldest-first by name. `latin1` keeps every byte
* so offsets stay honest; the JSON we want is pure ASCII either way.
*/
async function readLevelDbTexts(dir) {
	const names = levelDbFileNames(await readdir(dir)).sort();
	const texts = [];
	for (const name of names) texts.push(await readFile(join(dir, name), "latin1"));
	return texts;
}
/**
* A cheap fingerprint of the directory's contents. Callers memoize on it so a
* polling reader does not re-scan a multi-megabyte log on every tick.
*/
async function fingerprintLevelDbDir(dir) {
	let fingerprint = dir;
	try {
		const info = await stat(dir);
		fingerprint = `${dir}:${info.mtimeMs}:${info.size}`;
		for (const name of levelDbFileNames(await readdir(dir))) {
			const file = await stat(join(dir, name));
			fingerprint += `|${name}:${file.mtimeMs}:${file.size}`;
		}
	} catch {}
	return fingerprint;
}
//#endregion
//#region src/points.ts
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
const LOOMY_POINTS_KEY = "loomy-points-summary";
/**
* Candidate locations of Loomy's Electron `Local Storage/leveldb` cache,
* most-likely platform first. Loomy is an Electron app, so its data dir
* follows the platform convention: macOS `~/Library/Application Support/loomy`,
* Windows `%APPDATA%/loomy`. Searching every candidate keeps the points card
* working on whichever of the two Loomy was installed on.
*/
function defaultLoomyLocalStorageCandidates() {
	const appData = process.env.APPDATA;
	const candidates = [join(homedir(), "Library", "Application Support", "loomy", "Local Storage", "leveldb")];
	if (appData !== void 0) candidates.push(join(appData, "loomy", "Local Storage", "leveldb"));
	return candidates;
}
/** The first existing localStorage dir, or the primary platform default when none yet. */
function defaultLoomyLocalStorageDir() {
	for (const candidate of defaultLoomyLocalStorageCandidates()) if (existsSync(candidate)) return candidate;
	return defaultLoomyLocalStorageCandidates()[0];
}
/** Parse one cached record, keeping only the fields the card renders. */
function parseLoomyPointsRecord(raw) {
	try {
		const value = JSON.parse(raw);
		if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
		const record = value;
		const permanent = Number(record.balance);
		const daily = Number(record.dailyBalance);
		if (!Number.isFinite(permanent) && !Number.isFinite(daily)) return void 0;
		const updatedAt = typeof record.updatedAt === "string" ? record.updatedAt : void 0;
		return {
			permanent: Number.isFinite(permanent) ? permanent : 0,
			daily: Number.isFinite(daily) ? daily : 0,
			...updatedAt === void 0 ? {} : { updatedAt }
		};
	} catch {
		return;
	}
}
/** Every cached summary in one LevelDB log, oldest first. */
function extractLoomyPoints(text) {
	const found = [];
	for (const raw of extractLevelDbRecords(text, LOOMY_POINTS_KEY)) {
		const parsed = parseLoomyPointsRecord(raw);
		if (parsed !== void 0) found.push(parsed);
	}
	return found;
}
/** Newest record wins; `updatedAt` decides, file order breaks ties. */
function newestLoomyPoints(records) {
	let best;
	for (const record of records) {
		if (best === void 0) {
			best = record;
			continue;
		}
		const bestTime = best.updatedAt === void 0 ? -Infinity : Date.parse(best.updatedAt);
		if ((record.updatedAt === void 0 ? -Infinity : Date.parse(record.updatedAt)) >= bestTime) best = record;
	}
	return best;
}
/**
* Memoize on the directory's mtime/size so a polling card does not re-read a
* multi-megabyte log on every tick.
*/
let cache$1;
/**
* Read the account's points summary from Loomy's localStorage.
*
* Returns `undefined` when Loomy has never cached a summary (or is not
* installed) so the card can degrade instead of showing a bogus zero.
*/
async function readLoomyPoints(dir) {
	const path = dir ?? process.env.LOOMY_LOCAL_STORAGE_DIR ?? defaultLoomyLocalStorageDir();
	const fingerprint = await fingerprintLevelDbDir(path);
	if (cache$1 !== void 0 && cache$1.key === fingerprint) return cache$1.value;
	const records = [];
	try {
		for (const text of await readLevelDbTexts(path)) records.push(...extractLoomyPoints(text));
	} catch {
		cache$1 = {
			key: fingerprint,
			value: void 0
		};
		return;
	}
	const value = newestLoomyPoints(records);
	cache$1 = {
		key: fingerprint,
		value
	};
	return value;
}
/** Drop the memoized read; tests and the status route use this. */
function resetLoomyPointsCache() {
	cache$1 = void 0;
}
/**
* The `localStorage` key Loomy's renderer keeps the sign-in session under.
*
* Only the Windows build relies on it: there Loomy keeps the session in the
* renderer's own storage and never writes the `auth-session.json` sidecar the
* macOS build leaves in its Electron data dir.
*/
const LOOMY_AUTH_SESSION_KEY = "loomy-auth-session";
/** Loomy's OpenCode-style config home: `~/.config` on macOS. */
function configHome() {
	return join(homedir(), ".config");
}
/**
* Candidate locations of Loomy's desktop sign-in session, most-likely platform
* first. Loomy is an Electron app, so its data dir follows the platform
* convention: macOS `~/Library/Application Support/loomy`, Windows
* `%APPDATA%/loomy`. Searching every candidate keeps the plugin working
* whichever of the two it was installed on.
*/
function defaultLoomyAuthCandidates() {
	const appData = process.env.APPDATA;
	const candidates = [join(homedir(), "Library", "Application Support", "loomy", "auth-session.json")];
	if (appData !== void 0) candidates.push(join(appData, "loomy", "auth-session.json"));
	return candidates;
}
/** The first existing auth file, or the primary platform default when none yet. */
function defaultLoomyAuthPath() {
	for (const candidate of defaultLoomyAuthCandidates()) if (existsSync(candidate)) return candidate;
	return defaultLoomyAuthCandidates()[0];
}
/**
* Candidate locations of Loomy's generated OpenCode model config, most-likely
* platform first. macOS uses `~/.config/loomy-opencode`; on Windows the same
* layout lands under `%APPDATA%/loomy-opencode`.
*/
function defaultLoomyConfigCandidates() {
	const appData = process.env.APPDATA;
	const candidates = [join(configHome(), "loomy-opencode", "opencode.json")];
	if (appData !== void 0) candidates.push(join(appData, "loomy-opencode", "opencode.json"));
	return candidates;
}
/** The first existing config file, or the primary platform default when none yet. */
function defaultLoomyConfigPath() {
	for (const candidate of defaultLoomyConfigCandidates()) if (existsSync(candidate)) return candidate;
	return defaultLoomyConfigCandidates()[0];
}
/**
* Mask an 11-digit mainland-China phone for display: `132****2249`.
*
* The macOS build stores `phone` already masked; the Windows build keeps the
* raw number there and the masked form in a separate field. Masking here —
* rather than trusting either field — keeps one full number off the card.
*/
function maskPhone(value) {
	if (value.includes("*")) return value;
	if (/^\d{11}$/.test(value)) return `${value.slice(0, 3)}****${value.slice(7)}`;
	if (value.length <= 4) return value;
	return `${value.slice(0, Math.ceil(value.length / 3))}****${value.slice(-Math.ceil(value.length / 4))}`;
}
function parseLoomyAuth(text) {
	try {
		const value = JSON.parse(text);
		if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
		const record = value;
		const session = typeof record.session === "string" ? record.session.trim() : "";
		const userId = typeof record.userid === "string" ? record.userid.trim() : "";
		if (session === "" || userId === "") return void 0;
		const string = (field) => typeof field === "string" ? field.trim() : "";
		const phone = string(record.maskedPhone) || string(record.phone);
		return {
			session,
			userId,
			...phone === "" ? {} : { maskedPhone: maskPhone(phone) }
		};
	} catch {
		return;
	}
}
/** When Loomy last signed the session in, or -Infinity when it does not say. */
function loggedInAtOf(raw) {
	try {
		const value = JSON.parse(raw);
		if (typeof value !== "object" || value === null) return -Infinity;
		const at = value.loggedInAt;
		if (typeof at !== "string") return -Infinity;
		const parsed = Date.parse(at);
		return Number.isNaN(parsed) ? -Infinity : parsed;
	} catch {
		return -Infinity;
	}
}
/**
* Every session cached in one LevelDB log, oldest first.
*
* The log is append-only, so several records can share the key; `loggedInAt`
* decides which is current rather than file order.
*/
function extractLoomyAuthSessions(text) {
	const found = [];
	for (const raw of extractLevelDbRecords(text, LOOMY_AUTH_SESSION_KEY)) {
		const credential = parseLoomyAuth(raw);
		if (credential !== void 0) found.push({
			credential,
			time: loggedInAtOf(raw)
		});
	}
	found.sort((a, b) => a.time - b.time);
	return found.map((entry) => entry.credential);
}
/**
* Every distinct account Loomy has signed in on this machine, deduplicated by
* `userId` and ordered by the newest login first. The renderer's LevelDB log is
* append-only, so the same account can appear several times; only its latest
* session matters. This is the list the settings card uses to let the user pick
* which account a chat request should run as.
*/
async function readAllLoomyCredentials(dir) {
	const path = dir ?? process.env.LOOMY_LOCAL_STORAGE_DIR ?? defaultLoomyLocalStorageDir();
	try {
		const byUser = /* @__PURE__ */ new Map();
		for (const text of await readLevelDbTexts(path)) for (const credential of extractLoomyAuthSessions(text)) byUser.set(credential.userId, credential);
		return [...byUser.values()].reverse();
	} catch {
		return [];
	}
}
/** The newest session in Loomy's localStorage, or undefined when there is none. */
async function readLoomySessionFromStorage(dir) {
	return (await readAllLoomyCredentials(dir))[0];
}
/**
* Resolve the credential a chat request should use.
*
* `activeUserId` is the account chosen in the settings card. When it is set and
* that account is still cached, use it; otherwise fall back to the newest
* signed-in account so a stale preference can never leave the plugin without a
* credential. Points stay on Loomy's own current view (the card reads the
* renderer's cache) — this function only decides which session sends requests.
*/
async function readLoomyCredentialFor(activeUserId, authFile) {
	if (activeUserId !== void 0 && activeUserId.trim() !== "") {
		const picked = (await readAllLoomyCredentials()).find((account) => account.userId === activeUserId.trim());
		if (picked !== void 0) return picked;
	}
	return readLoomyCredential(authFile);
}
async function readLoomyCredential(authFile) {
	const override = authFile ?? process.env["LOOMY_AUTH_FILE"];
	const path = override ?? defaultLoomyAuthPath();
	const text = await readFile(path, "utf8").catch(() => void 0);
	if (text !== void 0) {
		const credential = parseLoomyAuth(text);
		if (credential !== void 0) return credential;
		if (override !== void 0) throw new Error(`Loomy sign-in file is not usable: ${path}`);
	}
	const stored = await readLoomySessionFromStorage();
	if (stored !== void 0) return stored;
	throw new Error("Loomy is not signed in. Sign in through the Loomy desktop app first.");
}
//#endregion
//#region src/upstream.ts
const LOOMY_API_BASE = "https://loomyad.xunfei.cn/api/v1";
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
const MODELS_TIMEOUT_MS = 1e4;
var LoomyUpstreamClient = class {
	/**
	* The account's model list, carrying Loomy's own rate labels.
	*
	* Preferred over Loomy's generated OpenCode config: it is the same list the
	* app renders, it exists on every platform, and it is the only source that
	* says what each model costs.
	*/
	async models(credential, signal) {
		const timeout = AbortSignal.timeout(MODELS_TIMEOUT_MS);
		const response = await fetch(`${LOOMY_API_BASE}/models`, {
			headers: {
				Accept: "application/json",
				Authorization: `Bearer ${credential.session}`,
				token: credential.session,
				"X-User-Id": credential.userId
			},
			signal: signal === void 0 ? timeout : AbortSignal.any([signal, timeout])
		});
		if (!response.ok) throw new Error(`Loomy model list failed (HTTP ${response.status})`);
		return response.text();
	}
	/**
	* Loomy 2.0's structured catalog: the same models as `/models`, but each row
	* carries `display_multiplier`, `token_pricing` and `image_pricing`.
	* Bearer auth only — the legacy `token` header is ignored here.
	*/
	async desktopModels(credential, signal) {
		const timeout = AbortSignal.timeout(MODELS_TIMEOUT_MS);
		const response = await fetch(`${LOOMY_API_BASE}/desktop/models`, {
			headers: {
				Accept: "application/json",
				Authorization: `Bearer ${credential.session}`
			},
			signal: signal === void 0 ? timeout : AbortSignal.any([signal, timeout])
		});
		if (!response.ok) throw new Error(`Loomy 2.0 model catalog failed (HTTP ${response.status})`);
		return response.text();
	}
	async chatStream(credential, body, signal) {
		const response = await this.openChatStream(credential, body, signal);
		if (!response.ok) throw new Error(`Loomy request failed (HTTP ${response.status}): ${(await response.text()).slice(0, 400)}`);
		return response;
	}
	/**
	* Raw upstream response, leaving status, headers and error body intact for
	* the loopback shim to forward or retry. Unlike {@link chatStream}, a 429/5xx
	* does not collapse into a generic 502 here.
	*/
	async openChatStream(credential, body, signal) {
		return fetch(`${LOOMY_API_BASE}/chat/completions`, {
			method: "POST",
			headers: {
				Accept: "text/event-stream",
				"Content-Type": "application/json",
				Authorization: `Bearer ${credential.session}`,
				token: credential.session,
				"X-User-Id": credential.userId,
				Origin: "https://loomy.xunfei.cn"
			},
			body,
			...signal === void 0 ? {} : { signal }
		});
	}
};
const REASONING_EFFORTS = /* @__PURE__ */ new Set([
	"none",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh"
]);
/** Normalize pi-ai's Chat Completions body to the shape Loomy's own client sends. */
function prepareLoomyBody(source, options = {}) {
	try {
		const value = JSON.parse(source);
		if (typeof value !== "object" || value === null || Array.isArray(value)) return source;
		const body = value;
		body.stream = true;
		if (typeof body.max_completion_tokens === "number" && body.max_tokens === void 0) {
			body.max_tokens = body.max_completion_tokens;
			delete body.max_completion_tokens;
		}
		delete body.store;
		delete body.stream_options;
		const effort = options.reasoningEffort;
		if (typeof effort === "string" && REASONING_EFFORTS.has(effort) && body.reasoning_effort === void 0 && body.reasoningEffort === void 0) body.reasoning_effort = effort;
		if (typeof body.reasoning_effort === "string") body.reasoningEffort = body.reasoning_effort;
		if (Array.isArray(body.messages)) {
			for (const item of body.messages) if (typeof item === "object" && item !== null && item.role === "developer") item.role = "system";
		}
		return JSON.stringify(body);
	} catch {
		return source;
	}
}
//#endregion
//#region src/catalog.ts
/** Discover the models Loomy currently offers, with the rates it bills them at. */
/**
* Last resort when neither the API nor Loomy's own config can be read.
*
* A snapshot of Loomy's text models, so an offline start still yields a usable
* provider instead of an empty one.
*/
const FALLBACK = [
	{
		id: "deepseek-v4-flash-0731",
		name: "DeepSeek V4 Flash 0731",
		contextWindow: 1048576,
		maxTokens: 384e3,
		supportsImages: false,
		reasoning: true
	},
	{
		id: "mimo-v2.5",
		name: "MiMo V2.5",
		contextWindow: 1048576,
		maxTokens: 131072,
		supportsImages: true,
		reasoning: true
	},
	{
		id: "MiniMax-M3",
		name: "MiniMax M3",
		contextWindow: 1048576,
		maxTokens: 512e3,
		supportsImages: true,
		reasoning: true
	},
	{
		id: "Kimi-k2.6",
		name: "Kimi k2.6",
		contextWindow: 262144,
		maxTokens: 65536,
		supportsImages: true,
		reasoning: true
	},
	{
		id: "qwen-3.8-max",
		name: "Qwen 3.8 Max",
		contextWindow: 1e6,
		maxTokens: 65536,
		supportsImages: false,
		reasoning: true
	},
	{
		id: "GLM-5.3-Flash",
		name: "GLM 5.3 Flash",
		contextWindow: 1048576,
		maxTokens: 131072,
		supportsImages: true,
		reasoning: true
	},
	{
		id: "qwen3.8-flash",
		name: "Qwen 3.8 Flash",
		contextWindow: 1e6,
		maxTokens: 131072,
		supportsImages: true,
		reasoning: true
	},
	{
		id: "DeepSeek-V4-Pro-0813",
		name: "DeepSeek V4 Pro 0813",
		contextWindow: 1e6,
		maxTokens: 393216,
		supportsImages: false,
		reasoning: true
	},
	{
		id: "spark-x",
		name: "Spark X2.5",
		contextWindow: 1048576,
		maxTokens: 65536,
		supportsImages: false,
		reasoning: true
	},
	{
		id: "doubao-seed-2.0-mini",
		name: "Doubao Seed 2.0 mini",
		contextWindow: 262144,
		maxTokens: 131072,
		supportsImages: true,
		reasoning: true
	},
	{
		id: "qwen3.5-flash",
		name: "Qwen3.5 Flash",
		contextWindow: 1e6,
		maxTokens: 65536,
		supportsImages: true,
		reasoning: true
	}
];
/** A positive number, or `undefined` when the source does not carry one. */
function positiveOrUndefined(value) {
	return typeof value === "number" && value > 0 ? value : void 0;
}
/**
* Loomy prints the billing rate inside the model name — `…（x3.0）`,
* `…(x12.0)` — and flags giveaways there too, as `…（限时免费）`.
*/
const RATE_TAG = /[（(]\s*x\s*([0-9]+(?:\.[0-9]+)?)\s*[）)]/iu;
const PROMO_TAG = /[（(]([^（）()]*免费[^（）()]*)[）)]/u;
function rateOf(name) {
	const match = RATE_TAG.exec(name);
	if (match?.[1] === void 0) return void 0;
	const value = Number(match[1]);
	return Number.isFinite(value) ? value : void 0;
}
function promoOf(name) {
	return PROMO_TAG.exec(name)?.[1]?.trim();
}
/** Read a model entry out of Loomy's `/v1/models` list. */
function fromApiEntry(entry) {
	const id = typeof entry.id === "string" ? entry.id.trim() : "";
	if (id === "") return void 0;
	const name = typeof entry.name === "string" && entry.name.trim() !== "" ? entry.name.trim() : id;
	const capabilities = typeof entry.capabilities === "object" && entry.capabilities !== null && !Array.isArray(entry.capabilities) ? entry.capabilities : {};
	const arrayOf = (value) => Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
	const input = arrayOf(capabilities.input_modalities);
	const output = arrayOf(capabilities.output_modalities);
	const image = entry.type === "image" || output.length > 0 && !output.includes("text");
	return {
		id,
		name,
		contextWindow: positiveOrUndefined(entry.context_length),
		maxTokens: positiveOrUndefined(entry.max_output_tokens),
		supportsImages: input.includes("image"),
		reasoning: capabilities.reasoning === true,
		...image ? { image: true } : {},
		...rateOf(name) === void 0 ? {} : { rate: rateOf(name) },
		...promoOf(name) === void 0 ? {} : { promo: promoOf(name) }
	};
}
/** Parse Loomy's `/v1/models` response; every entry that has an id survives. */
function parseLoomyApiModels(text) {
	try {
		const document = JSON.parse(text);
		if (typeof document !== "object" || document === null) return [];
		const data = document.data;
		if (!Array.isArray(data)) return [];
		const models = [];
		for (const entry of data) {
			if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
			const model = fromApiEntry(entry);
			if (model !== void 0) models.push(model);
		}
		return models;
	} catch {
		return [];
	}
}
/** Parse Loomy's generated OpenCode config, the source the macOS build writes. */
function parseLoomyModels(text) {
	try {
		const document = JSON.parse(text);
		if (typeof document !== "object" || document === null || Array.isArray(document)) return [];
		const provider = document.provider;
		if (typeof provider !== "object" || provider === null || Array.isArray(provider)) return [];
		const imodel = provider.imodel;
		if (typeof imodel !== "object" || imodel === null || Array.isArray(imodel)) return [];
		const models = imodel.models;
		if (typeof models !== "object" || models === null || Array.isArray(models)) return [];
		const result = [];
		for (const [id, value] of Object.entries(models)) {
			if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
			const model = value;
			const modalities = model.modalities;
			const input = Array.isArray(modalities?.input) ? modalities.input : [];
			const output = Array.isArray(modalities?.output) ? modalities.output : ["text"];
			const name = typeof model.name === "string" && model.name.trim() !== "" ? model.name : id;
			const limit = model.limit;
			result.push({
				id,
				name,
				contextWindow: positiveOrUndefined(limit?.context),
				maxTokens: positiveOrUndefined(limit?.output),
				supportsImages: input.includes("image"),
				reasoning: model.reasoning === true || typeof model.variants === "object",
				...!output.includes("text") ? { image: true } : {},
				...rateOf(name) === void 0 ? {} : { rate: rateOf(name) },
				...promoOf(name) === void 0 ? {} : { promo: promoOf(name) }
			});
		}
		return result;
	} catch {
		return [];
	}
}
/**
* Parse Loomy 2.0's structured catalog (`GET /api/v1/desktop/models`).
*
* 2.0 stopped encoding the rate in the model name and moved it, together with
* exact per-token pricing, into dedicated fields. Modalities also moved from
* `capabilities.{input,output}_modalities` to `inputTypes`/`outputTypes`.
*/
function parseLoomy2Catalog(text) {
	try {
		const document = JSON.parse(text);
		if (typeof document !== "object" || document === null) return [];
		const data = document.data;
		if (!Array.isArray(data)) return [];
		const arrayOf = (value) => Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
		const models = [];
		for (const entry of data) {
			if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
			const row = entry;
			const id = typeof row.id === "string" ? row.id.trim() : "";
			if (id === "") continue;
			const name = typeof row.name === "string" && row.name.trim() !== "" ? row.name.trim() : id;
			const capabilities = row.capabilities;
			const output = arrayOf(row.outputTypes ?? capabilities?.output_modalities);
			const input = arrayOf(row.inputTypes ?? capabilities?.input_modalities);
			const image = output.length > 0 && !output.includes("text");
			const multiplier = typeof row.display_multiplier === "number" && row.display_multiplier >= 0 ? row.display_multiplier : 1;
			const rawPricing = row.token_pricing;
			const pricing = rawPricing !== null && typeof rawPricing === "object" && !Array.isArray(rawPricing) ? rawPricing : void 0;
			const tokenPricing = pricing !== void 0 && pricing.rounding === "ceil_per_request" && [
				"input_points_per_million_tokens",
				"output_points_per_million_tokens",
				"cached_input_points_per_million_tokens"
			].every((field) => typeof pricing[field] === "number" && pricing[field] >= 0) ? {
				input: pricing.input_points_per_million_tokens,
				output: pricing.output_points_per_million_tokens,
				cachedInput: pricing.cached_input_points_per_million_tokens,
				rounding: "ceil_per_request"
			} : void 0;
			const rawImagePricing = row.image_pricing;
			const imagePricing = rawImagePricing !== null && typeof rawImagePricing === "object" && !Array.isArray(rawImagePricing) ? rawImagePricing : void 0;
			const imagePrice = typeof imagePricing?.points_per_image === "number" && imagePricing.points_per_image >= 0 ? imagePricing.points_per_image : void 0;
			models.push({
				id,
				name,
				contextWindow: positiveOrUndefined(row.context_length ?? row.contextWindow),
				maxTokens: positiveOrUndefined(row.max_output_tokens ?? row.outputTokenLimit),
				supportsImages: input.includes("image"),
				reasoning: capabilities?.reasoning === true,
				rate: multiplier,
				rateSource: "structured",
				...image ? { image: true } : {},
				...tokenPricing === void 0 ? {} : { tokenPricing },
				...imagePrice === void 0 ? {} : { imagePrice }
			});
		}
		return models;
	} catch {
		return [];
	}
}
/**
* The account's model list.
*
* Loomy's `/v1/models` is authoritative and carries the rates, so it is the
* preferred source; the generated OpenCode config is the fallback for builds
* or sessions where the API cannot be reached.
*/
var LoomyCatalog = class {
	served = FALLBACK;
	discovered = FALLBACK;
	/** Models DSH can actually call. */
	current() {
		return this.served;
	}
	/** Everything Loomy lists, image generators included, for the card to show. */
	all() {
		return this.discovered;
	}
	accept(models) {
		if (models.length === 0) return;
		this.discovered = models;
		const text = models.filter((model) => model.image !== true);
		if (text.length > 0) this.served = text;
	}
	/** Loomy 2.0: the structured catalog endpoint carries rates and pricing. */
	async refreshFromDesktopApi(credential, signal) {
		this.accept(parseLoomy2Catalog(await new LoomyUpstreamClient().desktopModels(credential, signal)));
	}
	/** Loomy 2.0: a pre-parsed local catalog (from `~/.loomy/.../models.json`). */
	refreshFromLocalCatalog(models) {
		this.accept(models);
	}
	/** Legacy 1.0 endpoint, kept as a compatibility fallback. */
	async refreshFromApi(credential, signal) {
		this.accept(parseLoomyApiModels(await new LoomyUpstreamClient().models(credential, signal)));
	}
	async refreshFromFile(configFile) {
		const path = configFile ?? process.env["LOOMY_CONFIG_FILE"] ?? defaultLoomyConfigPath();
		this.accept(parseLoomyModels(await readFile(path, "utf8")));
	}
};
//#endregion
//#region src/image-overrides.ts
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
const LOOMY_IMAGE_OVERRIDES_FILE_ENV = "LOOMY_IMAGE_OVERRIDES_FILE";
/** Default storage path: `~/.loomy/config/image-overrides.json`. */
function defaultImageOverridesPath() {
	const override = process.env[LOOMY_IMAGE_OVERRIDES_FILE_ENV];
	if (override !== void 0 && override.trim() !== "") return override;
	return join(homedir(), ".loomy", "config", "image-overrides.json");
}
/** Parse persisted JSON into a clean map; anything malformed becomes empty. */
function parseOverrides(text) {
	try {
		const document = JSON.parse(text);
		if (typeof document !== "object" || document === null || Array.isArray(document)) return {};
		const result = {};
		for (const [id, value] of Object.entries(document)) {
			const key = id.trim();
			if (key === "" || typeof value !== "boolean") continue;
			result[key] = value;
		}
		return result;
	} catch {
		return {};
	}
}
/** Read the override file; a missing or unreadable file behaves as empty. */
function readImageOverrides(path = defaultImageOverridesPath()) {
	try {
		if (!existsSync(path)) return {};
		return parseOverrides(readFileSync(path, "utf8"));
	} catch {
		return {};
	}
}
/** Apply overrides to one declared catalog value. */
function overrideSupportsImages(declared, modelId, overrides) {
	const value = overrides[modelId];
	return typeof value === "boolean" ? value : declared;
}
/** Persist the map atomically (tmp file + rename in the same directory). */
function writeImageOverrides(map, path = defaultImageOverridesPath()) {
	const directory = dirname(path);
	if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
	const tmp = `${path}.tmp-${process.pid}`;
	writeFileSync(tmp, `${JSON.stringify(map, null, 2)}\n`, "utf8");
	renameSync(tmp, path);
}
//#endregion
//#region src/local-catalog.ts
/**
* Read Loomy 2.0's on-disk model catalog as an offline rate source.
*
* Loomy 2.0 keeps the authoritative catalog — the very one its own UI reads —
* at `<userData>/cache/official-models/models.json` (a plain JSON file, NOT a
* SQLite database). It carries `display_multiplier`, `token_pricing` and
* `image_pricing` for every model, so reading it needs no network and no
* credentials. This module is strictly read-only.
*
* @module dsh-loomy-connect/local-catalog
*/
/** Override for non-standard installs. */
const LOOMY2_CATALOG_FILE_ENV = "LOOMY2_CATALOG_FILE";
/** Candidate `models.json` paths, most-likely first. */
function defaultLoomy2CatalogCandidates() {
	const relative = join("cache", "official-models", "models.json");
	return [join(homedir(), ".loomy", relative), join(homedir(), "Library", "Application Support", "loomy", relative)];
}
/** Explicit override → first existing candidate → primary default. */
function defaultLoomy2CatalogPath() {
	const override = process.env[LOOMY2_CATALOG_FILE_ENV];
	if (override !== void 0 && override.trim() !== "") return override;
	for (const candidate of defaultLoomy2CatalogCandidates()) if (existsSync(candidate)) return candidate;
	return defaultLoomy2CatalogCandidates()[0];
}
let cache;
function fingerprint(path) {
	try {
		const stat = statSync(path);
		return `${stat.mtimeMs}:${stat.size}`;
	} catch {
		return "missing";
	}
}
/**
* Read and normalize the 2.0 catalog. Rejects stale/incompatible versions and,
* when `userId` is given, a row belonging to a different account.
*
* Returns `undefined` on any problem so callers can fall through to the next
* source without special-casing errors.
*/
async function readLoomy2Catalog(userId) {
	const path = defaultLoomy2CatalogPath();
	const key = fingerprint(path);
	if (cache !== void 0 && cache.fingerprint === key) return cache.value;
	let value;
	try {
		const document = JSON.parse(await readFile(path, "utf8"));
		if (typeof document === "object" && document !== null) {
			const record = document;
			const account = record.account;
			const validVersion = record.version === 2 || record.version === "2";
			const accountMatches = userId === void 0 || account === void 0 || account.userId === void 0 || account.userId === userId;
			const checkedAt = typeof record.checkedAt === "number" ? record.checkedAt : NaN;
			if (validVersion && accountMatches && Number.isFinite(checkedAt) && Array.isArray(record.value)) {
				const parsed = parseLoomy2Catalog(JSON.stringify({ data: record.value }));
				if (parsed.length > 0) value = parsed;
			}
		}
	} catch {
		value = void 0;
	}
	cache = {
		fingerprint: key,
		value
	};
	return value;
}
/** Drop the memoized read (used by the status route's refresh). */
function resetLoomy2CatalogCache() {
	cache = void 0;
}
//#endregion
//#region src/points-service.ts
const LOOMY_WORKSPACE_BASE = "https://loomy.xunfei.cn";
function baseUrl() {
	const override = process.env.LOOMY_WORKSPACE_BASE;
	return (override !== void 0 && override.trim() !== "" ? override : LOOMY_WORKSPACE_BASE).replace(/\/$/, "");
}
function numberOrZero(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function parseCheckIn(value) {
	if (typeof value !== "object" || value === null) return void 0;
	const row = value;
	if (![
		"available",
		"claimed",
		"inactive"
	].includes(String(row.status))) return void 0;
	if (typeof row.businessDate !== "string" || typeof row.resetsAt !== "string") return void 0;
	return {
		status: row.status,
		amount: numberOrZero(row.amount),
		businessDate: row.businessDate,
		resetsAt: row.resetsAt
	};
}
/** Fetch the live balance + daily check-in state; throws on auth/network failure. */
async function fetchWorkspacePoints(credential, signal) {
	const base = baseUrl();
	const response = await fetch(`${base}/api/workspace/auth/points-summary`, {
		headers: {
			Accept: "application/json",
			token: credential.session,
			Origin: base
		},
		credentials: "omit",
		signal
	});
	if (!response.ok) throw new Error(`Loomy points summary failed (HTTP ${response.status})`);
	const document = await response.json();
	if (document.success !== true || document.data === void 0) throw new Error("Loomy points summary rejected");
	const data = document.data;
	const checkIn = parseCheckIn(data.dailyCheckIn);
	return {
		permanent: numberOrZero(data.permanent),
		daily: numberOrZero(data.daily),
		...checkIn === void 0 ? {} : { dailyCheckIn: checkIn }
	};
}
const VERIFICATION_CODE = "FREE_REWARD_VERIFICATION_REQUIRED";
/**
* Claim today's daily grant. `businessDate` must be `YYYY-MM-DD`.
*
* Verification challenges are consumed here and reduced to a boolean flag:
* neither verificationId nor captchaId ever leaves this module.
*/
async function claimDailyPoints(credential, businessDate, signal) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) throw new Error("签到日期无效");
	const base = baseUrl();
	const response = await fetch(`${base}/api/workspace/points/daily-check-in`, {
		method: "POST",
		headers: {
			Accept: "application/json",
			"Content-Type": "application/json",
			token: credential.session,
			Origin: base
		},
		credentials: "omit",
		body: JSON.stringify({ businessDate }),
		signal
	});
	let payload = {};
	try {
		payload = await response.json();
	} catch {}
	const code = typeof payload.code === "string" ? payload.code : "";
	if (!response.ok || payload.success !== true) {
		const error = typeof payload.error === "string" ? payload.error : "";
		if (response.status === 409 || code === VERIFICATION_CODE || /安全验证/.test(error)) return {
			ok: false,
			needsVerification: true,
			message: "请完成安全验证后领取奖励"
		};
		return {
			ok: false,
			message: /不满足领取条件/.test(error) ? "当前账号暂不满足领取条件" : error.length > 0 ? error : `领取失败（HTTP ${response.status}）`
		};
	}
	return {
		ok: true,
		message: "领取成功"
	};
}
//#endregion
//#region src/chat-test.ts
const TEST_PROMPT = "Reply with OK only.";
const TEST_TIMEOUT_MS = 3e4;
function safeError(error) {
	return (error instanceof Error ? error.message : String(error)).replace(/[A-Za-z0-9_-]{24,}/gu, "[redacted]").slice(0, 300);
}
/** Strip SSE framing and return the first non-empty content delta, if any. */
function firstContentDelta(chunk) {
	for (const line of chunk.split("\n")) {
		if (!line.startsWith("data:")) continue;
		const payload = line.slice(5).trim();
		if (payload === "" || payload === "[DONE]") continue;
		try {
			const content = JSON.parse(payload).choices?.[0]?.delta?.content;
			if (typeof content === "string" && content.trim() !== "") return content.trim();
		} catch {}
	}
}
/** Run a one-turn connectivity test. Never throws; failures come back as `ok:false`. */
async function runChatTest(gateway, modelId, fetchImpl = fetch) {
	const started = Date.now();
	const id = modelId === void 0 || modelId.trim() === "" ? "auto" : modelId.trim();
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
	let firstTokenMs;
	let reply = "";
	try {
		const response = await fetchImpl(`${gateway.baseUrl()}/v1/chat/completions`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "text/event-stream",
				Authorization: `Bearer ${gateway.token()}`,
				Host: new URL(gateway.baseUrl()).host
			},
			body: JSON.stringify({
				model: id,
				stream: true,
				max_tokens: 32,
				messages: [{
					role: "user",
					content: TEST_PROMPT
				}]
			}),
			signal: controller.signal
		});
		if (!response.ok) {
			const detail = (await response.text().catch(() => "")).slice(0, 200);
			return {
				ok: false,
				modelId: id,
				elapsedMs: Date.now() - started,
				error: `上游返回 HTTP ${response.status}${detail ? `: ${safeError(detail)}` : ""}`
			};
		}
		if (response.body === null) return {
			ok: false,
			modelId: id,
			elapsedMs: Date.now() - started,
			error: "上游未返回流"
		};
		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = "";
		outer: while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			const delta = firstContentDelta(buffer);
			if (delta !== void 0) {
				reply = delta;
				firstTokenMs = Date.now() - started;
				controller.abort();
				break outer;
			}
			if (buffer.length > 64e3) buffer = buffer.slice(-8e3);
			if (Date.now() - started > TEST_TIMEOUT_MS) break;
		}
		try {
			await reader.cancel().catch(() => {});
		} catch {}
		if (reply === "") return {
			ok: false,
			modelId: id,
			elapsedMs: Date.now() - started,
			error: "连接在首字前结束（可能超时或上游无输出）"
		};
		return {
			ok: true,
			modelId: id,
			elapsedMs: Date.now() - started,
			...firstTokenMs === void 0 ? {} : { firstTokenMs },
			reply: reply.slice(0, 120)
		};
	} catch (error) {
		if (controller.signal.aborted && reply !== "") return {
			ok: true,
			modelId: id,
			elapsedMs: Date.now() - started,
			...firstTokenMs === void 0 ? {} : { firstTokenMs },
			reply: reply.slice(0, 120)
		};
		return {
			ok: false,
			modelId: id,
			elapsedMs: Date.now() - started,
			error: safeError(error)
		};
	} finally {
		clearTimeout(timer);
	}
}
//#endregion
//#region src/status-paths.ts
/** Node-free constants and types shared by the Host and browser halves. */
/**
* The provider id this plugin registers with the host LLM registry, and the
* `provider` value the session projection / model-picker DOM attributes carry
* for Loomy models. Shared so the composer pill matches against the same
* literal the adapter registers — one source of truth on both sides.
*/
const LOOMY_PROVIDER = "loomy";
/** Plugin-owned status endpoint consumed by its browser half. */
const LOOMY_STATUS_PATH = "/plugins/dsh-loomy-connect/status";
//#endregion
//#region src/adapter.ts
const inertAuth = {
	credentials: {
		async read() {},
		async list() {
			return [];
		},
		async modify() {
			throw new Error("Loomy credentials are managed by the Loomy desktop app");
		},
		async delete() {}
	},
	authContext: {
		async env() {},
		async fileExists() {
			return false;
		}
	}
};
const noCost = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0
};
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
	maxRequestImageBytes: 20971520,
	requestImagePixelBudget: 4194304,
	requestImageMaxBytes: 1048576,
	maxImageBytes: 1048576,
	requestImageBudgetCount: 14,
	maxRequestImages: 50,
	imageOffloadCountQuantum: 10
};
function modelFields(model, baseUrl, overrides) {
	const thinking = {
		off: null,
		minimal: null,
		low: "low",
		medium: "medium",
		high: "high",
		xhigh: null,
		max: null
	};
	const supportsImages = overrideSupportsImages(model.supportsImages, model.id, overrides);
	return {
		id: model.id,
		name: model.name,
		provider: LOOMY_PROVIDER,
		api: "openai-completions",
		baseUrl,
		input: supportsImages ? ["text", "image"] : ["text"],
		reasoning: model.reasoning,
		...model.reasoning ? { thinkingLevelMap: thinking } : {},
		compat: {
			maxTokensField: "max_tokens",
			supportsStore: false,
			supportsDeveloperRole: false,
			supportsUsageInStreaming: false,
			supportsReasoningEffort: true,
			supportsStrictMode: false
		},
		contextWindow: model.contextWindow ?? 128e3,
		maxTokens: model.maxTokens ?? 16384,
		cost: noCost
	};
}
/**
* Build the Loomy pi-ai adapter.
* @param ctx - plugin lifetime; only lazily probed host services are read
*   through it (`attachments`, `fs`), so no extra `inject` entry is required.
*/
function createLoomyAdapter(catalog, shim, ctx, overrides = {}) {
	const processPathFromHostPath = (hostPath) => ctx.get("fs")?.processPathFromHostPath(hostPath);
	const models = () => catalog.current().map((model) => modelFields(model, `${shim.baseUrl()}/v1`, overrides));
	const provider = {
		...createProvider({
			id: LOOMY_PROVIDER,
			name: "Loomy",
			models: models(),
			api: openAICompletionsApi(),
			auth: { apiKey: {
				name: "Loomy desktop session (loopback gateway)",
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
					const apiKey = credential?.key ?? shim.token();
					return Promise.resolve({
						auth: { apiKey },
						source: "Loomy desktop session"
					});
				}
			} }
		}),
		getModels: models
	};
	const profile = {
		provider: LOOMY_PROVIDER,
		displayName: "Loomy",
		streamIdleTimeoutMs: 12e5,
		retryPolicy: resolveRetryPolicy(void 0, "dsh-loomy-connect retryPolicy"),
		configuredMaxTokens: /* @__PURE__ */ new Map(),
		modelErrors: /* @__PURE__ */ new Map(),
		...REQUEST_IMAGE_BUDGETS,
		piProvider: provider
	};
	let profiles = /* @__PURE__ */ new Map([[LOOMY_PROVIDER, profile]]);
	const adapter = new PiAiAdapter({
		profiles: () => profiles,
		auth: inertAuth,
		resolveApiKey: async () => shim.token(),
		resolveAttachments: () => ctx.get("attachments"),
		resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(attachments, processPathFromHostPath, ref)
	});
	const applyOverrides = (next) => {
		for (const key of Object.keys(overrides)) delete overrides[key];
		Object.assign(overrides, next);
		profiles = /* @__PURE__ */ new Map([[LOOMY_PROVIDER, profile]]);
	};
	return {
		adapter,
		invalidate() {
			profiles = /* @__PURE__ */ new Map([[LOOMY_PROVIDER, profile]]);
		},
		setOverrides: applyOverrides,
		overrides: () => ({ ...overrides })
	};
}
//#endregion
//#region src/credentials.ts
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
const LOOMY_CREDENTIAL_SCOPE = "loomy";
/** `account-<userId>`; a Loomy userId is a digit string, so this stays in-pattern. */
const LOOMY_CREDENTIAL_ID_PREFIX = "account-";
/** DSH's own credential-key segment rule, restated here to fail before a write. */
const KEY_SEGMENT_PATTERN = /^[a-z][a-z0-9-]*$/;
/** The record key one account's snapshot lives under. */
function loomyCredentialKey(userId) {
	const trimmed = userId.trim();
	if (trimmed === "") throw new TypeError("loomy credential key needs a non-empty userId");
	const id = `${LOOMY_CREDENTIAL_ID_PREFIX}${trimmed}`;
	for (const segment of [LOOMY_CREDENTIAL_SCOPE, id]) if (!KEY_SEGMENT_PATTERN.test(segment)) throw new TypeError(`loomy credential key segment "${segment}" must match ${String(KEY_SEGMENT_PATTERN)}`);
	return `${LOOMY_CREDENTIAL_SCOPE}/${id}`;
}
/** The account a record key belongs to, or `undefined` for a foreign record. */
function userIdFromCredentialKey(key) {
	const [scope, id] = key.split("/");
	if (scope !== "loomy" || id === void 0) return void 0;
	if (!id.startsWith("account-")) return void 0;
	const userId = id.slice(8).trim();
	return userId === "" ? void 0 : userId;
}
/**
* Read one stored payload back into a snapshot.
*
* A payload that lost its session or its userId is unusable and reported as
* absent, the same way `parseLoomyAuth` treats a half-written cache entry.
*/
function parseCredentialSnapshot(payload) {
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return void 0;
	const record = payload;
	const session = typeof record.session === "string" ? record.session.trim() : "";
	const userId = typeof record.userId === "string" ? record.userId.trim() : "";
	if (session === "" || userId === "") return void 0;
	const maskedPhone = typeof record.maskedPhone === "string" ? record.maskedPhone.trim() : "";
	const savedAt = typeof record.savedAt === "string" ? record.savedAt.trim() : "";
	return {
		session,
		userId,
		...maskedPhone === "" ? {} : { maskedPhone },
		savedAt
	};
}
/**
* Snapshot a live credential into a stored record.
*
* The payload keeps the session verbatim: it is a grant this plugin presents on
* every request, so it cannot be masked. Only the card's copy of the snapshot
* is masked, and that happens on the host side of the status route.
*/
function toCredentialRecord(snapshot) {
	return {
		kind: "grant",
		payload: {
			session: snapshot.session,
			userId: snapshot.userId,
			...snapshot.maskedPhone === void 0 ? {} : { maskedPhone: snapshot.maskedPhone },
			savedAt: snapshot.savedAt
		}
	};
}
/** Write or replace every given account's snapshot; returns what was written. */
async function saveCredentialSnapshots(store, credentials, savedAt) {
	const written = [];
	for (const credential of credentials) {
		const snapshot = {
			session: credential.session,
			userId: credential.userId,
			...credential.maskedPhone === void 0 ? {} : { maskedPhone: credential.maskedPhone },
			savedAt
		};
		await store.modifyRecord(loomyCredentialKey(snapshot.userId), async () => toCredentialRecord(snapshot));
		written.push(snapshot);
	}
	return written;
}
/** One account's snapshot, or `undefined` when nothing was pulled for it. */
async function readCredentialSnapshot(store, userId) {
	const record = await store.readRecord(loomyCredentialKey(userId));
	if (record === void 0) return void 0;
	return parseCredentialSnapshot(record.payload);
}
/** Every readable snapshot, newest pull first. */
async function listCredentialSnapshots(store) {
	const snapshots = [];
	for (const entry of await store.listRecords()) {
		if (userIdFromCredentialKey(entry.key) === void 0) continue;
		const record = await store.readRecord(entry.key).catch(() => void 0);
		if (record === void 0) continue;
		const snapshot = parseCredentialSnapshot(record.payload);
		if (snapshot !== void 0) snapshots.push(snapshot);
	}
	return snapshots.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
}
/**
* The snapshot a chat request should run as, chosen snapshot-first.
*
* `activeUserId` is the account picked in the card. When it has a snapshot that
* snapshot wins; otherwise the newest snapshot is used, which is what makes a
* pull meaningful for the account the user last signed in on. Returning
* `undefined` means nothing has been pulled yet and the caller must fall back to
* Loomy's live cache.
*/
async function readSnapshotFor(store, activeUserId) {
	const chosen = activeUserId?.trim();
	if (chosen !== void 0 && chosen !== "") {
		const snapshot = await readCredentialSnapshot(store, chosen);
		if (snapshot !== void 0) return snapshot;
	}
	return (await listCredentialSnapshots(store))[0];
}
/** Project a snapshot down to the credential shape the request path expects. */
function snapshotToCredential(snapshot) {
	return {
		session: snapshot.session,
		userId: snapshot.userId,
		...snapshot.maskedPhone === void 0 ? {} : { maskedPhone: snapshot.maskedPhone }
	};
}
//#endregion
//#region src/loopback.ts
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
function loopbackHost(value) {
	if (value === void 0) return false;
	const bare = value.trim().toLowerCase().replace(/^\[|\]$/gu, "").replace(/:\d+$/u, "");
	return bare === "127.0.0.1" || bare === "localhost" || bare === "::1";
}
/**
* A browser-sent `Origin` must be loopback. Non-browser clients (the OpenAI
* client pi-ai drives) send no `Origin` at all and pass.
*/
function loopbackOrigin(value) {
	if (value === void 0 || value.trim() === "") return true;
	try {
		const url = new URL(value);
		return loopbackHost(url.host) && (url.protocol === "http:" || url.protocol === "https:");
	} catch {
		return false;
	}
}
//#endregion
//#region src/shim.ts
/** A credential-protected loopback gateway; DSH never receives Loomy's session token. */
/** Resolve a possibly-dynamic auth-file location at call time. */
function resolveAuthFile(value) {
	return typeof value === "function" ? value() : value;
}
const REQUEST_BODY_LIMIT = 67108864;
const REQUEST_TIMEOUT_MS = 12e5;
/** Attempts per chat request when Loomy's shared pool returns 429 / rate_limit_error. */
const RATE_LIMIT_MAX_ATTEMPTS = 3;
const RATE_LIMIT_BASE_DELAY_MS = 800;
const RATE_LIMIT_MAX_DELAY_MS = 3e3;
function json$1(res, status, value) {
	const body = JSON.stringify(value);
	res.writeHead(status, {
		"Content-Type": "application/json",
		"Content-Length": Buffer.byteLength(body)
	});
	res.end(body);
}
function authorized(req, secret) {
	const bearer = /^Bearer\s+(.+)$/iu.exec(req.headers.authorization ?? "")?.[1];
	if (bearer === void 0) return false;
	const a = Buffer.from(bearer);
	const b = Buffer.from(secret);
	return a.length === b.length && timingSafeEqual(a, b);
}
function isJson(req) {
	const type = req.headers["content-type"];
	return typeof type === "string" && type.trim().toLowerCase().startsWith("application/json");
}
async function readBody(req) {
	const chunks = [];
	let length = 0;
	for await (const chunk of req) {
		const buffer = Buffer.from(chunk);
		length += buffer.length;
		if (length > REQUEST_BODY_LIMIT) throw new Error("request body too large");
		chunks.push(buffer);
	}
	return Buffer.concat(chunks).toString("utf8");
}
/** Loomy reports rate limiting both as HTTP 429 and as an in-body rate_limit_error. */
function isRateLimit(response, body) {
	if (response.status === 429) return true;
	try {
		const doc = JSON.parse(body);
		return doc.error?.code === 429 || doc.error?.type === "rate_limit_error";
	} catch {
		return false;
	}
}
/** Abort-aware exponential backoff with jitter. */
function backoff(ms, signal) {
	return new Promise((resolve) => {
		if (signal.aborted) {
			resolve();
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		function onAbort() {
			clearTimeout(timer);
			resolve();
		}
		signal.addEventListener("abort", onAbort, { once: true });
	});
}
/** Forward upstream status and retry hints so the host can classify the failure. */
function upstreamHeaders(response) {
	const headers = { "Content-Type": response.headers.get("content-type") ?? "application/json" };
	for (const name of [
		"retry-after",
		"retry-after-ms",
		"x-should-retry",
		"x-request-id"
	]) {
		const value = response.headers.get(name);
		if (value !== null) headers[name] = value;
	}
	return headers;
}
function createLoomyShim(options) {
	const secret = randomBytes(32).toString("base64url");
	const client = new LoomyUpstreamClient();
	const server = createServer((req, res) => {
		handle(req, res);
	});
	const ready = new Promise((resolve, reject) => {
		server.once("listening", resolve);
		server.once("error", reject);
	});
	server.listen(0, "127.0.0.1");
	const baseUrl = () => {
		const address = server.address();
		if (address === null || typeof address === "string") throw new Error("Loomy gateway is not listening");
		return `http://127.0.0.1:${address.port}`;
	};
	async function handle(req, res) {
		if (!loopbackHost(req.headers.host)) return json$1(res, 403, { error: { message: "loopback host required" } });
		if (!loopbackOrigin(req.headers.origin)) return json$1(res, 403, { error: { message: "loopback origin required" } });
		if (!authorized(req, secret)) return json$1(res, 401, { error: { message: "invalid gateway credential" } });
		const url = req.url ?? "/";
		if (req.method === "GET" && url.startsWith("/healthz")) return json$1(res, 200, { ok: true });
		if (req.method === "GET" && url.startsWith("/v1/models")) return json$1(res, 200, {
			object: "list",
			data: options.catalog.current().map((model) => ({
				id: model.id,
				object: "model",
				created: 0,
				owned_by: "loomy"
			}))
		});
		if (req.method !== "POST" || !url.startsWith("/v1/chat/completions")) return json$1(res, 404, { error: { message: "not found" } });
		if (!isJson(req)) return json$1(res, 415, { error: { message: "Content-Type must be application/json" } });
		const controller = new AbortController();
		res.on("close", () => {
			if (!res.writableEnded) controller.abort();
		});
		const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
		try {
			const body = prepareLoomyBody(await readBody(req), { reasoningEffort: options.reasoningEffort?.() });
			const primary = options.credential ? await options.credential() : await readLoomyCredential(resolveAuthFile(options.authFile));
			const fromPool = options.credentials === void 0 ? [] : await options.credentials().catch(() => []);
			const chain = fromPool.length > 0 ? fromPool : [primary];
			let last;
			for (let attempt = 0; attempt < RATE_LIMIT_MAX_ATTEMPTS; attempt++) {
				if (signal.aborted) return;
				const credential = chain[attempt % chain.length];
				const response = await client.openChatStream(credential, body, signal);
				if (response.ok) {
					res.writeHead(200, {
						"Content-Type": "text/event-stream",
						"Cache-Control": "no-cache",
						Connection: "keep-alive",
						"X-Accel-Buffering": "no"
					});
					if (response.body === null) {
						res.end("data: [DONE]\n\n");
						return;
					}
					const stream = Readable.fromWeb(response.body);
					stream.on("error", (error) => {
						options.logger?.warn("dsh-loomy-connect: upstream stream failed mid-flight", error);
						if (!res.writableEnded) res.destroy(error instanceof Error ? error : new Error(String(error)));
					});
					stream.pipe(res);
					return;
				}
				const text = await response.text().catch(() => "");
				last = {
					response,
					body: text
				};
				if (!isRateLimit(response, text) || attempt === 2) break;
				await backoff(Math.min(RATE_LIMIT_BASE_DELAY_MS * 2 ** attempt, RATE_LIMIT_MAX_DELAY_MS) * (.75 + Math.random() * .5), signal);
			}
			const status = last?.response.status ?? 502;
			res.writeHead(status, last === void 0 ? { "Content-Type": "application/json" } : upstreamHeaders(last.response));
			res.end(last?.body ?? "{\"error\":{\"message\":\"Loomy upstream request failed\"}}");
		} catch (error) {
			if (!res.headersSent) json$1(res, 502, { error: { message: String(error) } });
			else res.end();
		}
	}
	return {
		ready,
		baseUrl,
		token: () => secret,
		close: () => new Promise((resolve, reject) => {
			server.close((error) => error === void 0 ? resolve() : reject(error));
			server.closeAllConnections();
		})
	};
}
//#endregion
//#region src/web-status.ts
function json(res, status, body) {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		"Content-Type": "application/json",
		"Content-Length": Buffer.byteLength(payload)
	});
	res.end(payload);
}
/** Strip anything session-shaped before a message crosses to the browser. */
function safeMessage(error) {
	return (error instanceof Error ? error.message : String(error)).replace(/[A-Za-z0-9_-]{24,}/gu, "[redacted]").slice(0, 500);
}
/**
* The request must be addressed to the loopback interface, and a
* browser-attached Origin must be loopback too. The Host check drops
* DNS-rebinding pages (their Host is the attacker's domain, not loopback);
* the card's same-origin fetches carry no Origin and pass on Host alone.
*/
function loopbackRequest(req) {
	return loopbackHost(req.headers.host) && loopbackOrigin(req.headers.origin);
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
async function loomyWebStatus(deps, force = false) {
	if (force) await deps.refresh?.();
	let credential;
	try {
		credential = await deps.credential();
	} catch {
		return { status: "signed-out" };
	}
	if (credential === void 0) return { status: "signed-out" };
	const models = deps.models?.();
	const chosen = deps.activeAccount?.()?.trim();
	const accounts = deps.accounts === void 0 ? void 0 : await deps.accounts().catch(() => void 0);
	const snapshots = deps.snapshots === void 0 ? void 0 : await deps.snapshots().catch(() => void 0);
	const status = {
		status: "signed-in",
		modelCount: deps.modelCount(),
		...models === void 0 || models.length === 0 ? {} : { models },
		...credential.maskedPhone === void 0 ? {} : { account: credential.maskedPhone },
		...chosen === void 0 || chosen === "" ? {} : { activeUserId: chosen },
		...accounts === void 0 || accounts.length === 0 ? {} : { accounts },
		...snapshots === void 0 || snapshots.length === 0 ? {} : { snapshots }
	};
	try {
		let remote = await deps.pointsRemote?.().catch(() => void 0);
		if (remote !== void 0) return {
			...status,
			points: {
				permanent: remote.permanent,
				daily: remote.daily,
				source: "workspace",
				...remote.dailyCheckIn === void 0 ? {} : { dailyCheckIn: remote.dailyCheckIn }
			}
		};
		const points = await deps.points();
		if (points === void 0) return status;
		return {
			...status,
			points: {
				permanent: points.permanent,
				daily: points.daily,
				source: "cache",
				...points.updatedAt === void 0 ? {} : { updatedAt: points.updatedAt }
			}
		};
	} catch (error) {
		return {
			...status,
			pointsError: safeMessage(error)
		};
	}
}
/** The status route's request handler, extracted so tests can mount it on a bare server. */
function loomyStatusHandler(deps) {
	return async (req, res) => {
		if (!loopbackRequest(req)) {
			json(res, 403, { error: "request-not-trusted" });
			return;
		}
		const url = new URL(req.url ?? "/", "http://localhost");
		if (req.method === "POST") {
			let body;
			try {
				const chunks = [];
				for await (const chunk of req) chunks.push(Buffer.from(chunk));
				body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
			} catch {
				json(res, 400, { error: "invalid JSON body" });
				return;
			}
			const action = typeof body === "object" && body !== null && typeof body.action === "string" ? body.action.trim() : "";
			if (action === "claim-daily") {
				if (deps.claimDaily === void 0) {
					json(res, 501, { error: "daily check-in is not supported in this profile" });
					return;
				}
				const bodyDate = typeof body === "object" && body !== null && typeof body.businessDate === "string" ? body.businessDate.trim() : "";
				try {
					json(res, 200, await deps.claimDaily(bodyDate === "" ? void 0 : bodyDate));
				} catch (error) {
					json(res, 500, { error: safeMessage(error) });
				}
				return;
			}
			if (action === "test-chat") {
				if (deps.testChat === void 0) {
					json(res, 501, { error: "chat test is not supported in this profile" });
					return;
				}
				const modelId = typeof body === "object" && body !== null && typeof body.modelId === "string" ? body.modelId.trim() : "";
				try {
					json(res, 200, await deps.testChat(modelId === "" ? void 0 : modelId));
				} catch (error) {
					json(res, 500, { error: safeMessage(error) });
				}
				return;
			}
			if (action === "set-image") {
				if (deps.setImageOverride === void 0) {
					json(res, 501, { error: "image overrides are not supported in this profile" });
					return;
				}
				const body2 = body;
				const modelId = typeof body2.modelId === "string" ? body2.modelId.trim() : "";
				if (modelId === "") {
					json(res, 400, { error: "modelId is required" });
					return;
				}
				if (typeof body2.supportsImages !== "boolean") {
					json(res, 400, { error: "supportsImages must be a boolean" });
					return;
				}
				try {
					deps.setImageOverride(modelId, body2.supportsImages);
					json(res, 200, {
						ok: true,
						modelId,
						supportsImages: body2.supportsImages
					});
				} catch (error) {
					json(res, 500, { error: safeMessage(error) });
				}
				return;
			}
			if (action === "pull") {
				if (deps.pull === void 0) {
					json(res, 501, { error: "credential snapshots are not supported in this profile" });
					return;
				}
				try {
					json(res, 200, {
						ok: true,
						accounts: await deps.pull()
					});
				} catch (error) {
					json(res, 500, { error: safeMessage(error) });
				}
				return;
			}
			if (deps.setActiveAccount === void 0) {
				json(res, 501, { error: "account selection is not supported in this profile" });
				return;
			}
			const userId = typeof body === "object" && body !== null && typeof body.userId === "string" ? body.userId.trim() : "";
			if (userId === "") {
				json(res, 400, { error: "userId is required" });
				return;
			}
			try {
				await deps.setActiveAccount(userId);
				json(res, 200, {
					ok: true,
					activeUserId: userId
				});
			} catch (error) {
				json(res, 500, { error: safeMessage(error) });
			}
			return;
		}
		if (req.method !== "GET") {
			json(res, 405, { error: "method not allowed" });
			return;
		}
		try {
			json(res, 200, await loomyWebStatus(deps, url.searchParams.get("refresh") === "1"));
		} catch (error) {
			json(res, 500, { error: safeMessage(error) });
		}
	};
}
/** Mount the GET status route on an optional webServer context. */
function registerLoomyStatusRoute(ctx, deps) {
	ctx.effect(() => {
		const dispose = ctx.webServer.register({
			kind: "exact",
			path: LOOMY_STATUS_PATH,
			handler: loomyStatusHandler(deps)
		});
		return () => {
			dispose();
		};
	}, "dsh-loomy-connect: Web status route");
}
//#endregion
//#region src/index.ts
const name = "llm-loomy";
const inject = ["llm"];
/**
* Runtime config schema. cordis resolves a loader entry's config through this
* schema before calling `apply`. Without a schema it passes the raw value
* straight through — `undefined` for an entry whose patch has no `config:`
* block — and reading a field off that aborts the entire plugin tree at boot.
*/
const Config = Schema.object({
	authFile: Schema.string().description("Loomy desktop auth file (defaults to the app's own location)"),
	configFile: Schema.string().description("Loomy model configuration file (defaults to the app's own location)"),
	activeUserId: Schema.string().description("Which signed-in Loomy account chat requests run as (empty = newest account)"),
	reasoningEffort: Schema.string().description("Default reasoning effort for Loomy requests: none (default, fastest), low, medium, high, xhigh, or auto (Loomy default)")
});
/**
* Settings namespace owning this provider's configuration section.
*
* The Plugin configuration tab dispatches its cards by namespace, so this
* string is load-bearing twice: the host half registers the namespace here and
* the browser half registers its card under the same key. A namespace no host
* serves is never dispatched — the card would exist and simply never render.
*/
const LOOMY_SETTINGS_NS = "loomy";
/** Minimum gap between two forced refreshes; each one costs an upstream call. */
const REFRESH_THROTTLE_MS = 5e3;
function apply(ctx, config = {}) {
	let source = () => config;
	const authFile = () => source().authFile;
	const configFile = () => source().configFile;
	/**
	* The runtime account selection. The config field is the persisted value, but
	* a write only lands after the editor commits, so this local override makes
	* the very next request use the new account.
	*/
	let selectedUserId = config.activeUserId;
	const activeUserId = () => selectedUserId ?? source().activeUserId;
	/**
	* Persist the chosen account through the profile's config editor. Editing an
	* ordinary (non-volatile) field restarts the plugin so `apply` rebuilds state,
	* which is why the local override above exists.
	*/
	const setActiveAccount = async (userId) => {
		selectedUserId = userId;
		const entry = ctx.fiber?.entry;
		const editor = ctx.get("configEditor");
		if (entry === void 0 || editor === void 0) return;
		await editor.edit(entry, (current) => ({
			...current,
			activeUserId: userId
		}));
	};
	/**
	* DSH's credential service, when this profile exposes it.
	*
	* Read through `ctx.get` instead of a hard `inject` on purpose: a profile that
	* cannot store secrets keeps working off Loomy's live cache rather than failing
	* to load this whole plugin.
	*/
	const credentialStore = () => ctx.get("credentials");
	/**
	* The credential a chat request runs as, snapshot first.
	*
	* Snapshots are what the card's 「拉取登录信息」 saved, so they keep working after
	* Loomy's renderer cache is cleared or unreadable. Only when nothing was ever
	* pulled does the live cache answer, which leaves an existing profile running
	* exactly as before the feature existed.
	*/
	const CREDENTIAL_TTL_MS = 6e4;
	let cachedCredential;
	const requestCredential = async () => {
		const chosen = activeUserId();
		if (cachedCredential !== void 0 && cachedCredential.userId === chosen && Date.now() - cachedCredential.at < CREDENTIAL_TTL_MS) return cachedCredential.value;
		let value;
		const store = credentialStore();
		if (store !== void 0) {
			const snapshot = await readSnapshotFor(store, chosen).catch(() => void 0);
			if (snapshot !== void 0) value = snapshotToCredential(snapshot);
			else value = await readLoomyCredentialFor(chosen, authFile());
		} else value = await readLoomyCredentialFor(chosen, authFile());
		cachedCredential = {
			userId: chosen,
			at: Date.now(),
			value
		};
		return value;
	};
	/**
	* All signed-in accounts, preferred account first, for 429 rotation in the
	* loopback shim. Snapshots are read from DSH's store first so a cleared
	* Loomy renderer cache does not remove the backup accounts; live cache is
	* the fallback. Cached alongside the active credential for 60s.
	*/
	let cachedCredentials;
	const requestCredentials = async () => {
		const preferred = activeUserId();
		if (cachedCredentials !== void 0 && cachedCredentials.preferred === preferred && Date.now() - cachedCredentials.at < CREDENTIAL_TTL_MS) return cachedCredentials.value;
		const primary = await requestCredential();
		const seen = /* @__PURE__ */ new Set([primary.userId]);
		const others = [];
		const store = credentialStore();
		if (store !== void 0) {
			const snapshots = await listCredentialSnapshots(store).catch(() => []);
			for (const snapshot of snapshots) {
				const candidate = snapshotToCredential(snapshot);
				if (!seen.has(candidate.userId)) {
					seen.add(candidate.userId);
					others.push(candidate);
				}
			}
		}
		if (others.length === 0) {
			const live = await readAllLoomyCredentials().catch(() => []);
			for (const candidate of live) if (!seen.has(candidate.userId)) {
				seen.add(candidate.userId);
				others.push(candidate);
			}
		}
		const all = [primary, ...others];
		cachedCredentials = {
			at: Date.now(),
			preferred,
			value: all
		};
		return all;
	};
	/** Default reasoning effort; `none` keeps reasoning from eating the output budget. */
	const reasoningEffort = () => source().reasoningEffort ?? "none";
	const catalog = new LoomyCatalog();
	const shim = createLoomyShim({
		catalog,
		authFile,
		credential: requestCredential,
		credentials: requestCredentials,
		reasoningEffort,
		logger: ctx.logger
	});
	/**
	* The per-model image-input overrides, read once at startup and kept in
	* memory. Writes go through the adapter (`setOverrides`) and the file at
	* the same time, so the provider snapshot and the disk never disagree for
	* longer than one synchronous block.
	*/
	const imageOverrides = readImageOverrides();
	/**
	* The effective supportsImages for one model id, as the card should show it.
	* The catalog carries Loomy's declaration; the override map carries the
	* user's correction; no entry means the declaration stands.
	*/
	const effectiveSupportsImages = (modelId) => {
		const declared = catalog.current().find((model) => model.id === modelId)?.supportsImages;
		const value = imageOverrides[modelId];
		return typeof value === "boolean" ? value : declared === true;
	};
	const setImageOverride = (modelId, supportsImages) => {
		if (typeof modelId !== "string" || modelId.trim() === "") throw new Error("modelId is required");
		if (typeof supportsImages !== "boolean") throw new Error("supportsImages must be a boolean");
		imageOverrides[modelId.trim()] = supportsImages;
		writeImageOverrides(imageOverrides);
		loomy?.setOverrides({ ...imageOverrides });
		ctx.emit("llm/models-updated", LOOMY_PROVIDER);
	};
	ctx.inject(["webServer"], (webCtx) => registerLoomyStatusRoute(webCtx, {
		credential: async () => {
			try {
				return await requestCredential();
			} catch {
				return;
			}
		},
		activeAccount: () => activeUserId(),
		setActiveAccount,
		accounts: async () => (await readAllLoomyCredentials()).map((account) => ({
			userId: account.userId,
			maskedPhone: account.maskedPhone
		})),
		points: () => readLoomyPoints(),
		pointsRemote: async () => {
			const value = await fetchWorkspacePoints(await requestCredential());
			return {
				permanent: value.permanent,
				daily: value.daily,
				...value.dailyCheckIn === void 0 ? {} : { dailyCheckIn: value.dailyCheckIn }
			};
		},
		claimDaily: async (businessDate) => {
			const result = await claimDailyPoints(await requestCredential(), businessDate ?? new Intl.DateTimeFormat("en-CA", {
				timeZone: "Asia/Shanghai",
				year: "numeric",
				month: "2-digit",
				day: "2-digit"
			}).format(/* @__PURE__ */ new Date()));
			if (result.ok) resetLoomyPointsCache();
			return result;
		},
		testChat: async (modelId) => runChatTest(shim, modelId),
		modelCount: () => catalog.current().length,
		models: () => catalog.all().map((model) => ({
			id: model.id,
			name: model.name,
			...model.rate === void 0 ? {} : { rate: model.rate },
			...model.rateSource === void 0 ? {} : { rateSource: model.rateSource },
			...model.promo === void 0 ? {} : { promo: model.promo },
			...model.image === true ? { image: true } : {},
			...model.image === true ? {} : { supportsImages: effectiveSupportsImages(model.id) },
			...model.contextWindow === void 0 ? {} : { contextWindow: model.contextWindow },
			...model.tokenPricing === void 0 ? {} : { tokenPricing: model.tokenPricing },
			...model.imagePrice === void 0 ? {} : { imagePrice: model.imagePrice }
		})),
		setImageOverride,
		snapshots: async () => {
			const store = credentialStore();
			if (store === void 0) return [];
			return (await listCredentialSnapshots(store)).map((snapshot) => ({
				userId: snapshot.userId,
				...snapshot.maskedPhone === void 0 ? {} : { maskedPhone: snapshot.maskedPhone },
				savedAt: snapshot.savedAt
			}));
		},
		pull: async () => {
			const store = credentialStore();
			if (store === void 0) throw new Error("this profile cannot store credentials");
			const live = await readAllLoomyCredentials();
			if (live.length === 0) throw new Error("Loomy has no cached sign-in to pull; sign in through the Loomy desktop app first");
			return (await saveCredentialSnapshots(store, live, (/* @__PURE__ */ new Date()).toISOString())).map((snapshot) => ({
				userId: snapshot.userId,
				...snapshot.maskedPhone === void 0 ? {} : { maskedPhone: snapshot.maskedPhone },
				savedAt: snapshot.savedAt
			}));
		},
		refresh: async () => {
			const now = Date.now();
			if (now - lastRefresh < REFRESH_THROTTLE_MS) return;
			lastRefresh = now;
			resetLoomyPointsCache();
			resetLoomy2CatalogCache();
			cachedCredential = void 0;
			cachedCredentials = void 0;
			await reapply?.();
		}
	}));
	let reapply;
	let lastRefresh = 0;
	/** The live adapter handle, once the gateway loop has built it. */
	let loomy;
	/**
	* The in-flight discovery, shared by every trigger.
	*
	* Startup, a settings change, and the card's refresh button can all fire
	* within seconds of each other; each discovery costs an upstream HTTPS call,
	* so overlapping triggers must join the same promise instead of stacking
	* requests. `null` once the shared run settles.
	*/
	let inFlight = null;
	ctx.inject(["settings"], (settingsCtx) => {
		settingsCtx.settings.installSection(ctx, LOOMY_SETTINGS_NS, Config, config, {
			setSource(next) {
				source = next;
			},
			onChange() {
				reapply?.();
			}
		});
	});
	let closed = false;
	ctx.effect(() => () => {
		closed = true;
		shim.close();
	});
	shim.ready.then(async () => {
		if (closed) return;
		const loomyAdapter = createLoomyAdapter(catalog, shim, ctx, imageOverrides);
		loomy = loomyAdapter;
		const releaseAdapter = ctx.llm.registerAdapter([LOOMY_PROVIDER], loomyAdapter.adapter);
		const releaseDirectory = ctx.llm.registerConfigurableProviders([{
			provider: LOOMY_PROVIDER,
			displayName: "Loomy",
			settingsNs: LOOMY_SETTINGS_NS,
			settingsPath: [],
			declared: false
		}]);
		ctx.effect(() => () => {
			releaseAdapter();
			releaseDirectory();
		});
		reapply = async () => {
			if (closed) return;
			if (inFlight !== null) return inFlight;
			inFlight = (async () => {
				try {
					let loaded = false;
					const credential = await requestCredential().catch(() => void 0);
					if (credential !== void 0) try {
						await catalog.refreshFromDesktopApi(credential);
						loaded = true;
					} catch {}
					if (!loaded) {
						const local = await readLoomy2Catalog(activeUserId()).catch(() => void 0);
						if (local !== void 0 && local.length > 0) {
							catalog.refreshFromLocalCatalog(local);
							loaded = true;
						}
					}
					if (!loaded && credential !== void 0) try {
						await catalog.refreshFromApi(credential);
						loaded = true;
					} catch {}
					if (!loaded) try {
						await catalog.refreshFromFile(configFile());
						loaded = true;
					} catch {}
					if (!loaded) ctx.logger.warn("dsh-loomy-connect: using fallback catalog; unable to read any Loomy model source");
					loomyAdapter.invalidate();
				} finally {
					inFlight = null;
				}
			})();
			return inFlight;
		};
		reapply();
		import("@earendil-works/pi-ai/api/openai-completions").catch(() => void 0);
	}).catch((error) => ctx.logger.error("dsh-loomy-connect: failed to start loopback gateway", error));
}
//#endregion
export { Config, LOOMY2_CATALOG_FILE_ENV, LOOMY_API_BASE, LOOMY_AUTH_SESSION_KEY, LOOMY_CREDENTIAL_ID_PREFIX, LOOMY_CREDENTIAL_SCOPE, LOOMY_IMAGE_OVERRIDES_FILE_ENV, LOOMY_POINTS_KEY, LOOMY_PROVIDER, LOOMY_SETTINGS_NS, LOOMY_STATUS_PATH, LOOMY_WORKSPACE_BASE, LoomyCatalog, LoomyUpstreamClient, apply, claimDailyPoints, createLoomyAdapter, createLoomyShim, defaultImageOverridesPath, defaultLoomy2CatalogCandidates, defaultLoomy2CatalogPath, defaultLoomyAuthPath, defaultLoomyConfigPath, defaultLoomyLocalStorageDir, extractLoomyAuthSessions, extractLoomyPoints, fetchWorkspacePoints, firstContentDelta, inject, listCredentialSnapshots, loomyCredentialKey, loomyStatusHandler, loomyWebStatus, loopbackHost, loopbackOrigin, name, newestLoomyPoints, overrideSupportsImages, parseLoomy2Catalog, parseLoomyApiModels, parseLoomyAuth, parseLoomyModels, parseLoomyPointsRecord, prepareLoomyBody, readAllLoomyCredentials, readCredentialSnapshot, readImageOverrides, readLoomy2Catalog, readLoomyCredential, readLoomyCredentialFor, readLoomyPoints, readLoomySessionFromStorage, readSnapshotFor, registerLoomyStatusRoute, resetLoomy2CatalogCache, resetLoomyPointsCache, resolveAuthFile, runChatTest, saveCredentialSnapshots, snapshotToCredential, userIdFromCredentialKey, writeImageOverrides };
