/**
 * Verify the credit-hud LongCat row end to end:
 *   1. the Host route logic (`handler` from index.js) with a stub registry,
 *   2. the browser `adapt` extracted from client.js.
 *
 * Run: node scripts/verify-credit-hud-longcat.mjs
 */
import { readFileSync } from 'node:fs'
import { handler } from '../index.js'

let failures = 0
const check = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

/** Minimal req/res stand-in that records what the handler wrote. */
function callHandler(ctx, req = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 0,
      headers: {},
      body: '',
      writeHead(status, headers) { this.statusCode = status; this.headers = headers ?? {}; return this },
      end(body) { this.body = body ?? ''; resolve(this) },
    }
    handler(ctx)({ method: 'GET', headers: { host: '127.0.0.1:49650' }, ...req }, res)
  })
}

const registry = (providers, modelsByProvider) => ({
  get: (key) => (key === 'llm' ? {
    listProviders: () => providers,
    listModels: async (id) => modelsByProvider[id] ?? [],
  } : undefined),
})

// ---- 1. Host route -------------------------------------------------------
const ok = await callHandler(registry(
  [{ id: 'longcat', name: 'LongCat' }, { id: 'trae', name: 'Trae' }],
  { longcat: [{ id: 'LongCat-2.5', name: 'LongCat-2.5' }, { id: 'LongCat-2.6-Flash-Preview', name: 'LongCat-2.6-Flash-Preview' }] },
))
check('200 on success', ok.statusCode === 200, String(ok.statusCode))
const okJson = JSON.parse(ok.body)
check('configured when models resolve', okJson.configured === true, JSON.stringify(okJson))
check('both models reported', okJson.models.length === 2 && okJson.models[0].id === 'LongCat-2.5', JSON.stringify(okJson.models))
check('provider name carried', okJson.name === 'LongCat', okJson.name)

const noKey = await callHandler(registry([{ id: 'longcat', name: 'LongCat' }], { longcat: [] }))
const noKeyJson = JSON.parse(noKey.body)
check('empty list ⇒ not configured', noKeyJson.configured === false && noKeyJson.models.length === 0, noKey.body)

const missing = await callHandler(registry([{ id: 'trae', name: 'Trae' }], {}))
const missingJson = JSON.parse(missing.body)
check('provider absent ⇒ provider-missing', missingJson.ok === false && missingJson.reason === 'provider-missing', missing.body)

const noLlm = await callHandler({ get: () => undefined })
const noLlmJson = JSON.parse(noLlm.body)
check('no llm service ⇒ no-llm-service', noLlmJson.ok === false && noLlmJson.reason === 'no-llm-service', noLlm.body)

const forbidden = await callHandler(registry([], {}), { headers: { host: 'example.com' } })
check('non-loopback host ⇒ 403', forbidden.statusCode === 403, String(forbidden.statusCode))

const badMethod = await callHandler(registry([], {}), { method: 'POST' })
check('non-GET ⇒ 405', badMethod.statusCode === 405, String(badMethod.statusCode))

// ---- 2. browser adapt ----------------------------------------------------
const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const entry = src.match(/id: 'longcat'[\s\S]*?\n      \},\n    \]/)
check('longcat SOURCE extracted', !!entry)
if (entry) {
  check('channel id matches the model center provider', /channel: 'longcat'/.test(entry[0]))
  check('route points at this bundle', /url: '\/plugins\/credit-hud\/longcat'/.test(entry[0]))
  const adaptSrc = (entry[0].match(/adapt: \(json, t\) => \{[\s\S]*?\n        \},/) || [])[0]
  check('adapt extracted', !!adaptSrc)
  const adapt = (0, eval)(`(function(){ const t = (k, v) => k + (v ? ':' + JSON.stringify(v) : ''); return ${adaptSrc.replace('adapt: ', '').replace(/,\s*$/, '')}; })()`)

  const good = adapt({ ok: true, configured: true, models: [{ id: 'a' }, { id: 'b' }] }, (k, v) => k + (v ? ':' + JSON.stringify(v) : ''))
  check('configured ⇒ ok state, no number', good.state === 'ok' && good.value === null, JSON.stringify(good))
  check('detail names the model count', /longcatConnected/.test(good.detail) && /2/.test(good.detail), good.detail)

  const unkeyed = adapt({ ok: true, configured: false, models: [] }, (k) => k)
  check('unconfigured ⇒ warn + longcatNoKey', unkeyed.state === 'warn' && unkeyed.detailKey === 'longcatNoKey', JSON.stringify(unkeyed))

  const unrouted = adapt({ ok: false, reason: 'provider-missing' }, (k) => k)
  check('missing route ⇒ warn + longcatNoRoute', unrouted.state === 'warn' && unrouted.detailKey === 'longcatNoRoute', JSON.stringify(unrouted))

  const broken = adapt({ ok: false, reason: 'no-llm-service' }, (k) => k)
  check('other failure ⇒ off + longcatUnknown', broken.state === 'off' && broken.detailKey === 'longcatUnknown', JSON.stringify(broken))
}

// ---- 3. wiring -----------------------------------------------------------
check('locale keys present (zh)', /longcatConnected: '\{count\} 个模型可用 · 无额度接口'/.test(src))
check('locale keys present (en)', /longcatConnected: '\{count\} models available · no balance API'/.test(src))
check('label wired', src.includes("labelKey: 'srcLongcat'"))
check('disabled-channel filter still generic', src.includes('source.channel === undefined || !off.has(source.channel)'))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)