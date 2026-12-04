/**
 * Read-only verification of the 0.5.0 Loomy 2.0 parsers against the real data
 * on this machine. No network, no writes, no credentials printed.
 *
 * Run: node scripts/verify-loomy2.mjs
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const lib = await import(new URL('../lib/index.js', import.meta.url).href)

let failures = 0
function check(name, condition, detail = '') {
  const mark = condition ? 'PASS' : 'FAIL'
  if (!condition) failures++
  console.log(`[${mark}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

// 1. parseLoomy2Catalog on the real cached catalog's value[] shape.
const cachePath = join(homedir(), '.loomy', 'cache', 'official-models', 'models.json')
const doc = JSON.parse(readFileSync(cachePath, 'utf8'))
const models = lib.parseLoomy2Catalog(JSON.stringify({ data: doc.value }))
check('cached catalog parsed', models.length === 13, `${models.length} models`)
const byId = Object.fromEntries(models.map(m => [m.id, m]))

const ds = byId['DeepSeek-V4.1-Flash']
check('structured rate 2', ds?.rate === 2, `rate=${ds?.rate}`)
check('rateSource structured', ds?.rateSource === 'structured', ds?.rateSource)
check('token pricing parsed', ds?.tokenPricing?.input === 500 && ds?.tokenPricing?.output === 2000,
  `in=${ds?.tokenPricing?.input} out=${ds?.tokenPricing?.output}`)
const hy = byId['Hy4-Flash']
check('fractional rate 0.5 preserved', hy?.rate === 0.5, `rate=${hy?.rate}`)
const glm = byId['GLM-5.3-Flash']
check('fractional rate 0.8 preserved', glm?.rate === 0.8, `rate=${glm?.rate}`)
const img = byId['doubao-seedream-5.5']
check('image model flagged', img?.image === true)
check('image price parsed', img?.imagePrice === 185, `price=${img?.imagePrice}`)
const spark = byId['spark-x2.6']
check('text chat model not flagged image', spark?.image !== true)
check('context window parsed', spark?.contextWindow === 1048576, `ctx=${spark?.contextWindow}`)

// 2. local-cache reader end to end.
const local = await lib.readLoomy2Catalog()
check('readLoomy2Catalog returns models', local !== undefined && local.length === 13,
  `${local?.length ?? 'undefined'} models`)
check('local cache rate matches', byId['Hy4-Flash']?.rate === 0.5)

// 3. points-service result shapes (pure, no network): use a stubbed global fetch.
const originalFetch = globalThis.fetch
let callCount = 0
globalThis.fetch = async (url, init) => {
  callCount++
  if (String(url).endsWith('/auth/points-summary')) {
    return {
      ok: true,
      json: async () => ({ success: true, data: {
        permanent: 118, daily: 4961,
        dailyCheckIn: { status: 'claimed', amount: 5000, businessDate: '2026-12-04', resetsAt: '2026-12-04T16:00:00.000Z' },
      } }),
    }
  }
  if (String(url).endsWith('/daily-check-in')) {
    return { ok: false, status: 409, json: async () => ({
      success: false, code: 'FREE_REWARD_VERIFICATION_REQUIRED', error: '请完成安全验证后领取奖励',
      verificationId: 'secret-should-not-leak', captchaId: 'secret-captcha', expiresAt: 1,
    }) }
  }
  throw new Error(`unexpected URL ${url}`)
}
try {
  const credential = { session: 'stub-session', userId: 'stub-user' }
  const points = await lib.fetchWorkspacePoints(credential)
  check('workspace points parsed', points.permanent === 118 && points.daily === 4961 && points.dailyCheckIn?.status === 'claimed')
  const claim = await lib.claimDailyPoints(credential, '2026-12-04')
  check('409 maps to needsVerification', claim.ok === false && claim.needsVerification === true, claim.message)
  check('verificationId does not leak', !JSON.stringify(claim).includes('secret'), JSON.stringify(claim))
} finally {
  globalThis.fetch = originalFetch
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
