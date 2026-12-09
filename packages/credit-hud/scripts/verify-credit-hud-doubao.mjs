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

  // d) no quota at all but accounts present → notConnected (not signedOut)
  const r4 = adapt({ activeAccountId: 'x', quota: {}, accounts: [{ id: 'x' }] })
  check('logged-in but no quota → notConnected off', r4.state === 'off' && r4.value === null, JSON.stringify(r4))

  // e) no accounts at all → signedOut
  const r4b = adapt({ activeAccountId: 'x', quotas: {} })
  check('no accounts → signedOut warn', r4b.state === 'warn' && r4b.value === null, JSON.stringify(r4b))

  // f) quotas (plural) shape works — the actual dock /state field name
  const r6 = adapt({
    activeAccountId: 'a1',
    quotas: { a1: { planName: '免费体验', available: 8451, expiringSoon: 8451, windows: [
      { name: '活动赠送额度', remaining: 8451, used: 0, total: 8451, resetAt: new Date(now + 2 * 24 * 3600 * 1000).toISOString() },
    ] } },
    accounts: [{ id: 'a1' }],
  })
  check('plural quotas shape resolves', r6.value === 8451, String(r6.value))
  check('plural quotas expiring', r6.expiring === 8451, String(r6.expiring))

  // g) stale/old expiry windows do not leak into expiry
  const r5 = adapt({
    quota: { a: { planName: 'S', available: 10, expiringSoon: 0, windows: [
      { name: 'old', remaining: 10, used: 0, total: 10, resetAt: new Date(now - 1000).toISOString() },
    ] } },
  })
  check('stale window excluded from expiry', r5.expiryAtMs === undefined, String(r5.expiryAtMs))
}

// ---- 3. tabbit region matching (was matching only bare 'cn'/'global') ----
const tabbitEntry = src.match(/id: 'tabbit' \+ \(region === 'cn'[\s\S]*?\n        \},/)
check('tabbit SOURCE extracted', !!tabbitEntry)
if (tabbitEntry) {
  const tAd = (tabbitEntry[0].match(/adapt: \(json, t\) => \{[\s\S]*?\n        \},/) || [])[0]
  check('tabbit adapt extracted', !!tAd)
  const tAdapt = (0, eval)(`(function(){ const asNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null); const region = 'cn'; return ${tAd.replace('adapt: ', '').replace(/,\s*$/, '')}; })()`)
  const usage = {
    regions: [
      { region: 'tabbit-cn', available: true, pool: [{ id: 'a' }], credits: [{ status: 'ok', remaining: 100, unit: 'percent', kind: 'quota' }] },
      { region: 'tabbit-global', available: true, pool: [], credits: [] },
    ],
  }
  const tr = tAdapt(usage, (k) => k)
  check('prefixed region tabbit-cn matches cn', tr.state === 'ok' && tr.value === 100, JSON.stringify(tr))
  const tAdaptG = (0, eval)(`(function(){ const asNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null); const region = 'global'; return ${tAd.replace('adapt: ', '').replace(/,\s*$/, '')}; })()`)
  const tr2 = tAdaptG(usage, (k) => k)
  check('prefixed region tabbit-global matches global', tr2.state === 'warn' && tr2.detailKey === 'signedOut', JSON.stringify(tr2))
  const bareUsage = { regions: [{ region: 'cn', available: true, pool: [], credits: [{ status: 'ok', remaining: 50, unit: 'percent' }] }] }
  const tr3 = tAdapt(bareUsage, (k) => k)
  check('bare region cn still matches', tr3.state === 'ok' && tr3.value === 50, JSON.stringify(tr3))
}

// ---- 4. wiring checks ----
check('old endpoint gone', !src.includes('/plugins/dsh-connect-doubao'))
check('label srcDoubao still wired', src.includes("labelKey: 'srcDoubao'"))
check('settings entry registered', src.includes("id: 'credit-hud-settings', order: 3"))
const creditsOrder = Number(((src.match(/id: 'credit-hud', order: (\d+)/) || [])[1] ?? NaN))
const settingsOrder = Number(((src.match(/id: 'credit-hud-settings', order: (\d+)/) || [])[1] ?? NaN))
check('settings entry sits above credits', settingsOrder < creditsOrder, settingsOrder + ' vs ' + creditsOrder)
check('settings opens via shortcut command', src.includes("registry.invoke('settings.open'"))
check('settings menu fallback present', src.includes('aria-haspopup=menu'))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
