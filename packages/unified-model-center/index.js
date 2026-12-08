/**
 * Host half of the unified model center.
 *
 * The picker and its settings page live in client.js. This half declares the
 * Config schema (DSH only creates a settings namespace when a Host row exports
 * one) and serves the update-check route the browser half polls 30 s after
 * startup. Keeping the GitHub fetches on the Host avoids browser CORS and lets
 * us read the installed versions straight from the profile's node_modules.
 */
import z from '@deepseek-ai/schemastery'
import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const Config = z.object({
  /** Models hidden from the model center. Keys are `connector::modelId`. */
  hidden: z.array(z.string()).default([]).volatile(),
  /** Ordered `connector::modelId` keys; unlisted ones keep catalog order. */
  modelOrder: z.array(z.string()).default([]).volatile(),
  /** Ordered connector ids; unlisted ones keep registration order. */
  providerOrder: z.array(z.string()).default([]).volatile(),
  /**
   * Connector ids switched off entirely: they disappear from the model center
   * popup AND from the credit panel. `hidden` only drops single models; this
   * drops the whole channel, which is what a user means by "don't show the
   * global edition at all".
   */
  disabledProviders: z.array(z.string()).default([]).volatile(),
})

/** The five self-built bundles this plugin watches for updates. */
export const WATCHED_PLUGINS = [
  { name: 'dsh-loomy-connect', dir: 'dsh-loomy-connect', dirAlt: null },
  { name: '@local/unified-model-center', dir: '@local/unified-model-center', dirAlt: null },
  { name: 'dsh-memory-nodes', dir: 'dsh-memory-nodes', dirAlt: null },
  { name: '@local/composer-buttons', dir: '@local/composer-buttons', dirAlt: 'composer-buttons' },
  { name: '@local/credit-hud', dir: '@local/credit-hud', dirAlt: null },
]

export const UPDATE_CHECK_PATH = '/plugins/unified-model-center/check-updates'
export const DOUBAO_RATES_PATH = '/plugins/unified-model-center/doubao-rates'
const INDEX_URL = 'https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/index.json'
const CHANGELOG_BASE = 'https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/packages/'

function json(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

function isLoopback(req) {
  const host = String(req.headers.host || '')
  const origin = req.headers.origin
  if (!/(^|\.)localhost(:\d+)?$|^127\.0\.0\.1(:\d+)?$/i.test(host)) return false
  if (origin !== undefined && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(String(origin))) return false
  return true
}

function cmpSemver(a, b) {
  const pa = String(a || '').replace(/^v/, '').split(/[-+]/)[0].split('.').map(n => parseInt(n, 10) || 0)
  const pb = String(b || '').replace(/^v/, '').split(/[-+]/)[0].split('.').map(n => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0)
  }
  return 0
}

async function installedVersion(profileDir, spec) {
  const candidates = [spec.dir, spec.dirAlt].filter(Boolean)
  for (const dir of candidates) {
    const file = join(profileDir, 'node_modules', dir, 'package.json')
    try {
      const text = await readFile(file, 'utf8').catch(() => undefined)
      if (text === undefined) continue
      const pkg = JSON.parse(text.replace(/^\uFEFF/, ''))
      if (pkg && pkg.name === spec.name && typeof pkg.version === 'string') return pkg.version
    } catch { /* try next candidate */ }
  }
  return undefined
}

async function fetchText(url, ms = 8000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { accept: '*/*' } })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.text()
}

/* ---------------- doubao-work model rates (from the local client cache) ----------------
 *
 * dsh-doubao-dock strips billing multipliers from its model catalog
 * (validateModels keeps a whitelist without a rate field), but the DoubaoWork
 * desktop client persists the full menu — multiplier tags included — in its own
 * Preferences file, rewritten every time the menu refreshes. We read that file
 * read-only; a client that is not installed or a changed structure simply
 * yields the bundled snapshot, and nothing here can throw.
 *
 * Shape, verbatim:
 *   Preferences JSON → saman.local_storage_for_web['frontend-request-cache']
 *     (a JSON string) → <BriefListRequestCache>.data.modeSelectData
 *       .menuConfV2.model_list.item_list[] { model_item_key, name, tag_list[] }
 */
const DOUBAO_RATES_TTL_MS = 10 * 60 * 1000
const DOUBAO_PREFERENCES_CANDIDATES = [
  () => join(process.env.LOCALAPPDATA ?? '', 'DoubaoWork', 'User Data', 'Default', 'Preferences'),
  () => join(process.env.APPDATA ?? '', 'DoubaoWork', 'User Data', 'Default', 'Preferences'),
]

/** Menu tag as a rate: a plain multiplier is `ratio`, anything else is a promo. */
function rateKindOf(text) {
  return /^[\d.]+x$/i.test(text) ? 'ratio' : 'promo'
}

/**
 * Bundled fallback (verified against the live Preferences on 2026-12-08).
 * Only served when the local client cache cannot be read, and always labelled
 * `source:'snapshot'` so the UI can say the numbers are dated.
 */
const DOUBAO_RATES_SNAPSHOT_AS_OF = '2026-12-08'
const DOUBAO_RATES_SNAPSHOT = [
  { key: '9', name: '自动', text: '小额免费', kind: 'promo' },
  { key: 'seed-lite-7b', name: '豆包 2.1 Lite', text: '限时优惠 0.01x', kind: 'promo' },
  { key: '5', name: '豆包 2.1 Pro', text: '0.65x', kind: 'ratio' },
  { key: 'person-deepseek-v4-1-flash-261017', name: 'DeepSeek V4.1 Flash', text: '限时优惠 0.01x', kind: 'promo' },
  { key: 'person-glm-5-4', name: 'GLM 5.4', text: '新上线 0.80x', kind: 'promo' },
  { key: 'person-qwen4-max', name: 'Qwen 4 Max', text: '新上线 0.47x', kind: 'promo' },
  { key: 'person-kimi-k3-1-pro-261111', name: 'Kimi K3.1 Pro', text: '0.95x', kind: 'ratio' },
  { key: 'person-kimi-k3-1-pro-highspeed-261111', name: 'Kimi K3.1 Pro 高速', text: '1.44x', kind: 'ratio' },
  { key: 'person-kimi-k3-261111', name: 'Kimi K3', text: '1.48x', kind: 'ratio' },
  { key: 'person-glm-5-3-261111', name: 'GLM 5.3', text: '0.80x', kind: 'ratio' },
  { key: 'person-glm-5-3-flash-261111', name: 'GLM 5.3 Flash', text: '0.08x', kind: 'ratio' },
  { key: 'person-deepseek-v4-pro-ga-260813', name: 'DeepSeek V4 Pro', text: '0.46x', kind: 'ratio' },
  { key: 'person-qwen3-8-max', name: 'Qwen 3.8 Max', text: '0.74x', kind: 'ratio' },
  { key: 'person-qwen3-8-flash', name: 'Qwen 3.8 Flash', text: '0.05x', kind: 'ratio' },
  { key: 'person-minimax-m4', name: 'MiniMax M4', text: '0.38x', kind: 'ratio' },
  { key: 'person-step-5', name: 'Step 5', text: '0.38x', kind: 'ratio' },
  { key: 'person-mimo-v2-6-pro', name: 'MiMo V2.6 Pro', text: '0.07x', kind: 'ratio' },
  { key: 'person-mimo-v2-6-flash', name: 'MiMo V2.6 Flash', text: '0.03x', kind: 'ratio' },
]

/** Parse the menu items shared by the Preferences cache shape. Never throws. */
export function parseDoubaoMenuItems(items) {
  if (!Array.isArray(items)) return []
  const out = []
  const seen = new Set()
  for (const item of items) {
    const key = typeof item?.model_item_key === 'string' || typeof item?.model_item_key === 'number'
      ? String(item.model_item_key)
      : undefined
    const name = typeof item?.name === 'string' ? item.name : undefined
    if (key === undefined || key === '' || name === undefined || name === '') continue
    if (!/^[\w.-]{1,64}$/.test(key) || seen.has(key)) continue
    seen.add(key)
    const tag = Array.isArray(item.tag_list)
      ? item.tag_list.find(t => t && typeof t.text === 'string' && t.text.trim() !== '')
      : undefined
    if (tag === undefined) continue
    const text = tag.text.trim()
    out.push({ key, name, text, kind: rateKindOf(text) })
  }
  return out
}

function readDoubaoPreferencesRates() {
  for (const candidate of DOUBAO_PREFERENCES_CANDIDATES) {
    const file = candidate()
    if (!file || file.length === 0) continue
    let raw
    try {
      raw = readFileSync(file, 'utf8')
    } catch { /* next candidate */ continue }
    try {
      const outer = JSON.parse(raw)
      const bucket = outer?.saman?.local_storage_for_web?.['frontend-request-cache']
      if (typeof bucket !== 'string' || bucket === '') continue
      const cache = JSON.parse(bucket)
      if (cache === null || typeof cache !== 'object') continue
      const out = []
      const seen = new Set()
      for (const cacheKey of Object.keys(cache).filter(key => key.includes('BriefListRequestCache'))) {
        const entry = cache[cacheKey]
        const items = entry?.data?.modeSelectData?.menuConfV2?.model_list?.item_list
          ?? entry?.data?.modeSelectData?.menuConf?.model_list?.item_list
          ?? entry?.data?.modeSelectData?.menuConfV2?.item_list
          ?? entry?.data?.modeSelectData?.menuConf?.item_list
        for (const parsed of parseDoubaoMenuItems(items)) {
          if (!seen.has(parsed.key)) { seen.add(parsed.key); out.push(parsed) }
        }
      }
      if (out.length > 0) return out
    } catch { /* malformed cache → next candidate / snapshot */ }
  }
  return []
}

let doubaoRatesCache = { at: 0, payload: null }

function doubaoRatesPayload() {
  if (doubaoRatesCache.payload !== null && Date.now() - doubaoRatesCache.at < DOUBAO_RATES_TTL_MS) {
    return doubaoRatesCache.payload
  }
  const live = readDoubaoPreferencesRates()
  const payload = live.length > 0
    ? { ok: true, source: 'live', rates: live, fetchedAt: Date.now() }
    : { ok: true, source: 'snapshot', asOf: DOUBAO_RATES_SNAPSHOT_AS_OF, rates: DOUBAO_RATES_SNAPSHOT, fetchedAt: Date.now() }
  doubaoRatesCache = { at: Date.now(), payload }
  return payload
}

async function checkUpdates(profileDir) {
  if (!profileDir) return { ok: false, error: 'profile directory unavailable' }
  let index
  try {
    index = JSON.parse(await fetchText(INDEX_URL))
  } catch (error) {
    return { ok: false, error: 'index fetch failed: ' + (error && error.message || error) }
  }
  const byName = new Map((index.plugins || []).map(p => [p.name, p]))
  const updates = []
  for (const spec of WATCHED_PLUGINS) {
    const installed = await installedVersion(profileDir, spec)
    const entry = byName.get(spec.name)
    const tags = entry && entry['dist-tags'] ? entry['dist-tags'] : undefined
    const latest = tags ? tags.latest : undefined
    if (!installed || !latest || cmpSemver(latest, installed) <= 0) continue
    const dir = (entry.repository && entry.repository.directory) || spec.dir
    let changelog = ''
    try {
      changelog = (await fetchText(CHANGELOG_BASE + dir + '/CHANGELOG.md')).slice(0, 8000)
    } catch { /* changelog is optional */ }
    updates.push({
      name: spec.name,
      title: (entry.title && (entry.title.zh || entry.title.en)) || spec.name,
      installed,
      latest,
      changelog,
    })
  }
  return { ok: true, checkedAt: Date.now(), updates }
}

function handler(ctx) {
  return (req, res) => {
    void (async () => {
      if (!isLoopback(req)) return json(res, 403, { error: 'request-not-trusted' })
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
      try {
        // DSH_PROFILE_DIR is injected into shell-call environments only, not
        // into the Host process itself; the profile context service carries
        // the same directory at runtime.
        const profile = ctx.get('profileContext')
        const profileDir = profile ? profile.dir : process.env.DSH_PROFILE_DIR
        json(res, 200, await checkUpdates(profileDir))
      } catch (error) {
        json(res, 500, { error: String(error && error.message || error) })
      }
    })()
  }
}

function doubaoRatesHandler(ctx) {
  return (req, res) => {
    void (async () => {
      if (!isLoopback(req)) return json(res, 403, { error: 'request-not-trusted' })
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
      // Never throws: any failure inside the reader already falls back to the
      // bundled snapshot, and this catch is the last line of defense.
      try {
        json(res, 200, doubaoRatesPayload())
      } catch (error) {
        json(res, 200, { ok: false, rates: [], error: String(error && error.message || error) })
      }
    })()
  }
}

export function apply(ctx) {
  ctx.inject(['webServer'], webCtx => {
    ctx.effect(() => {
      const dispose = webCtx.webServer.register({
        kind: 'exact',
        path: UPDATE_CHECK_PATH,
        handler: handler(ctx),
      })
      const disposeRates = webCtx.webServer.register({
        kind: 'exact',
        path: DOUBAO_RATES_PATH,
        handler: doubaoRatesHandler(ctx),
      })
      return () => { dispose(); disposeRates() }
    }, 'unified-model-center: update check route')
  })
}
