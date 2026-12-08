/**
 * Verify the credit-hud doubao-work quota adapter by extracting it from
 * client.js and driving it with stubs.
 *
 * Run: node scripts/verify-credit-hud-doubao.mjs
 */
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let failures = 0
const check = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

// ---- 1. extract the doubao SOURCE entry and eval its adapt ----
const entryMatch = src.match(/id: 'doubao'[\s\S]*?\n      \},\n    \]/)
check('doubao SOURCE extracted', !!entryMatch)
if (entryMatch) {
  const ad = (entryMatch[0].match(/url: '([^']+)'/) || [])[1]
  check('url points at dock /state', ad === '/plugins/dsh-doubao-dock/state', ad)
  const adaptMatch = entryMatch[0].match(/adapt: \(json\) => \{[\s\S]*?\n        \},/)
  check('adapt extracted', !!adaptMatch)

  const adapt = (0, eval)(`(function(){ const asNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null); const THREE_DAYS_MS = 3 * 24 * 3600 * 1000; return ${adaptMatch[0].replace('adapt: ', '').replace(/,\s*$/, '')}; })()`)
  const asNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const THREE_DAYS_MS = 3 * 24 * 3600 * 1000
  const now = Date.now()

  // a) happy path: active account, summary fields present
  const r1 = adapt({
    activeAccountId: 'acct-1',
    quota: {
      'acct-1': {
        planName: '免费体验',
        available: 7851,
        expiringSoon: 1200,
        windows: [
          { name: '活动赠送额度', remaining: 6651, used: 1650, total: 8301, resetAt: new Date(now + 2 * 24 * 3600 * 1000).toISOString() },
          { name: '周期额度', remaining: 1200, used: 0, total: 1200, resetAt: new Date(now + 10 * 24 * 3600 * 1000).toISOString() },
        ],
        updatedAt: new Date(now).toISOString(),
      },
    },
  })
  check('value is available', r1.value === 7851, String(r1.value))
  check('expiring from expiringSoon', r1.expiring === 1200, String(r1.expiring))
  check('expiryAtMs from soonest window', typeof r1.expiryAtMs === 'number' && r1.expiryAtMs > now, String(r1.expiryAtMs))
  check('detail carries plan + used/total', /免费体验 1650\/8301/.test(r1.detail), r1.detail)
  check('state ok', r1.state === 'ok')

  // b) fallback: no available, no expiringSoon → sum windows
  const r2 = adapt({
    quota: { acct: { planName: 'P', windows: [
      { name: 'a', remaining: 100, used: 20, total: 120, resetAt: new Date(now + 1000).toISOString() },
      { name: 'b', remaining: 50, used: 0, total: 50, resetAt: new Date(now + 50 * 60 * 1000).toISOString() },
    ] } },
  })
  check('value falls back to window sum', r2.value === 150, String(r2.value))
  check('expiring sums soon windows', r2.expiring === 150, String(r2.expiring))
  check('nearest expiry picked (soonest window)', r2.expiryAtMs === now + 1000, String(r2.expiryAtMs))

  // c) no activeAccountId → first quota entry
  const r3 = adapt({ quota: { only: { planName: 'X', available: 42, windows: [] } } })
  check('falls back to first account', r3.value === 42, String(r3.value))

  // d) no quota at all → signedOut warn
  const r4 = adapt({ activeAccountId: 'x', quota: {} })
  check('empty quota → signedOut warn', r4.state === 'warn' && r4.value === null, JSON.stringify(r4))

  // e) stale/old expiry windows do not leak into expiry
  const r5 = adapt({
    quota: { a: { planName: 'S', available: 10, expiringSoon: 0, windows: [
      { name: 'old', remaining: 10, used: 0, total: 10, resetAt: new Date(now - 1000).toISOString() },
    ] } },
  })
  check('stale window excluded from expiry', r5.expiryAtMs === undefined, String(r5.expiryAtMs))
}

// ---- 2. wiring checks ----
check('old endpoint gone', !src.includes('/plugins/dsh-connect-doubao'))
check('label srcDoubao still wired', src.includes("labelKey: 'srcDoubao'"))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
