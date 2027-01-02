/**
 * Verify the credit-hud doubao-work quota adapter against the
 * dsh-connect-doubao-plus /quota contract. Extracts the SOURCE entry from
 * client.js and drives its adapt() with payloads shaped like the real route.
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
  const url = (entryMatch[0].match(/url: '([^']+)'/) || [])[1]
  const authUrl = (entryMatch[0].match(/authUrl: '([^']+)'/) || [])[1]
  check('url points at plus /quota', url === '/plugins/dsh-connect-doubao-plus/quota', url)
  check('authUrl points at plus /auth', authUrl === '/plugins/dsh-connect-doubao-plus/auth', authUrl)
  const adaptMatch = entryMatch[0].match(/adapt: \(json\) => \{[\s\S]*?\n        \},/)
  check('adapt extracted', !!adaptMatch)

  const adapt = (0, eval)(`(function(){ const asNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null); const THREE_DAYS_MS = 3 * 24 * 3600 * 1000; return ${adaptMatch[0].replace('adapt: ', '').replace(/,\s*$/, '')}; })()`)
  const now = Date.now()

  // a) real shape from the live route: free account, incentive grant only
  const r1 = adapt({
    ok: true, plan: '免费体验', exhausted: false, available: 6600, fetchedAt: now, error: null,
    windows: {
      monthly: null,
      incentive: [{
        usedPercent: 0, remainingPercent: 100, resetsAt: now + 20 * 3600 * 1000, resetsInMs: 20 * 3600 * 1000,
        label: '活动赠送额度', startsOnUse: true, usedAmount: 0, totalAmount: 6600,
      }],
    },
  })
  check('value is available', r1.value === 6600, String(r1.value))
  check('detail carries plan + used/total from the incentive window', r1.detail === '免费体验 0/6600', r1.detail)
  check('expiring sums a window resetting within 3 days', r1.expiring === 6600, String(r1.expiring))
  check('expiryAtMs is the soonest reset', r1.expiryAtMs === now + 20 * 3600 * 1000, String(r1.expiryAtMs))
  check('state ok', r1.state === 'ok')

  // b) monthly + incentive: monthly is primary, only soon windows count as expiring
  const monthlyReset = now + 2 * 24 * 3600 * 1000
  const r2 = adapt({
    ok: true, plan: 'Pro', exhausted: false, available: 2200, error: null,
    windows: {
      monthly: { usedPercent: 20, remainingPercent: 80, resetsAt: monthlyReset, resetsInMs: 2 * 24 * 3600 * 1000, label: '周期额度', usedAmount: 300, totalAmount: 1500 },
      incentive: [{ usedPercent: 0, remainingPercent: 100, resetsAt: now + 10 * 24 * 3600 * 1000, resetsInMs: 10 * 24 * 3600 * 1000, label: '赠送', usedAmount: 0, totalAmount: 1000 }],
    },
  })
  check('value is available (all windows)', r2.value === 2200, String(r2.value))
  check('detail prefers the monthly window', r2.detail === 'Pro 300/1500', r2.detail)
  check('expiring counts only windows resetting within 3 days', r2.expiring === 1200, String(r2.expiring))
  check('nearest expiry is the monthly reset', r2.expiryAtMs === monthlyReset, String(r2.expiryAtMs))

  // c) no window resets within 3 days → expiring 0, no expiry timestamp
  const r3 = adapt({
    ok: true, plan: 'P', exhausted: false, available: 500,
    windows: { monthly: null, incentive: [{ resetsAt: now + 20 * 24 * 3600 * 1000, usedAmount: 0, totalAmount: 500 }] },
  })
  check('far-future reset → expiring 0', r3.expiring === 0, String(r3.expiring))
  check('far-future reset → no expiryAtMs', r3.expiryAtMs === undefined, String(r3.expiryAtMs))

  // d) stale reset timestamps are ignored
  const r4 = adapt({
    ok: true, plan: 'S', exhausted: false, available: 10,
    windows: { monthly: { resetsAt: now - 1000, usedAmount: 0, totalAmount: 10 }, incentive: [] },
  })
  check('stale window excluded from expiry', r4.expiring === 0 && r4.expiryAtMs === undefined, JSON.stringify({ expiring: r4.expiring, at: r4.expiryAtMs }))

  // e) percentage-only windows → available null → notConnected off
  const r5 = adapt({ ok: true, plan: 'F', exhausted: false, available: null, windows: { monthly: { remainingPercent: 50, usedPercent: 50, resetsAt: now + 3600 * 1000 } } })
  check('percent-only payload → notConnected off', r5.state === 'off' && r5.detailKey === 'notConnected' && r5.value === null, JSON.stringify(r5))

  // f) ok:false carries the plugin's error message
  const r6 = adapt({ ok: false, error: '豆包额度接口 8 秒未响应' })
  check('ok:false → warn with error detail', r6.state === 'warn' && r6.value === null && r6.detail === '豆包额度接口 8 秒未响应', JSON.stringify(r6))
  const r7 = adapt({ ok: false, error: null })
  check('ok:false without error → notConnected off', r7.state === 'off' && r7.detailKey === 'notConnected', JSON.stringify(r7))

  // g) exhausted → warn dot, value still shown
  const r8 = adapt({ ok: true, plan: 'P', exhausted: true, available: 0, windows: { monthly: null, incentive: [] } })
  check('exhausted maps to warn state with value 0', r8.state === 'warn' && r8.value === 0, JSON.stringify(r8))

  // h) no windows at all → no expiry data (undefined), value still available
  const r9 = adapt({ ok: true, plan: '', exhausted: false, available: 42 })
  check('no windows → expiring undefined, empty detail', r9.expiring === undefined && r9.detail === '' && r9.value === 42, JSON.stringify(r9))

  // i) ISO string resetsAt tolerated alongside epoch-ms numbers
  const isoReset = new Date(now + 30 * 3600 * 1000).toISOString()
  const r10 = adapt({ ok: true, exhausted: false, available: 100, windows: { monthly: null, incentive: [{ resetsAt: isoReset, usedAmount: 0, totalAmount: 100 }] } })
  check('ISO resetsAt accepted', r10.expiring === 100 && r10.expiryAtMs === Date.parse(isoReset), JSON.stringify({ e: r10.expiring, at: r10.expiryAtMs }))
}

// ---- 2. tabbit region matching (was matching only bare 'cn'/'global') ----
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

// ---- 3. wiring checks ----
check('old dock endpoint gone', !src.includes('dsh-doubao-dock'))
check('auth fallback only runs when the quota row has no value', /source\.authUrl && adapted\.value === null/.test(src))
check('auth fallback maps signedIn:false to signedOut warn', /auth\.signedIn === false\) adapted = \{ value: null, detailKey: 'signedOut', state: 'warn' \}/.test(src))
check('label srcDoubao still wired', src.includes("labelKey: 'srcDoubao'"))
check('settings entry registered', src.includes("id: 'credit-hud-settings', order: 3"))
const creditsOrder = Number(((src.match(/id: 'credit-hud', order: (\d+)/) || [])[1] ?? NaN))
const settingsOrder = Number(((src.match(/id: 'credit-hud-settings', order: (\d+)/) || [])[1] ?? NaN))
check('settings entry sits above credits', settingsOrder < creditsOrder, settingsOrder + ' vs ' + creditsOrder)
check('settings opens via shortcut command', src.includes("registry.invoke('settings.open'"))
check('settings menu fallback present', src.includes('aria-haspopup=menu'))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
