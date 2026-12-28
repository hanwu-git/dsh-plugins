/**
 * Verify the graceful-first restart (0.3.5).
 *
 * Three layers, cheapest first:
 *   1. the version gate — which shells may try the graceful path at all;
 *   2. the generated stage-2 PowerShell — the graceful attempt, the captured
 *      command line and the force-kill fallback must all be present, and the
 *      kill-only mode must NOT contain the graceful block;
 *   3. the PowerShell 5.1 parser over both generated files, because the helper
 *      always runs under `powershell.exe` and a syntax error there would only
 *      show up at the user's click.
 *
 * No Host, no browser: the helper is a pure function of its options.
 */
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const ENTRY = process.env.COMPOSER_BUTTONS_ENTRY
  ?? 'C:\\Users\\hhwxx\\.dsh\\profiles\\desktop\\node_modules\\dsh-composer-buttons\\index.js'
const EXE = 'D:\\Program Files\\DHS\\DeepSeek Harness.exe'

const results = []
function check(name, ok, detail) {
  results.push({ name, ok })
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : '  — ' + detail))
}

/** Parse a generated .ps1 with the Windows PowerShell 5.1 parser. */
function parseErrors(file) {
  const script = [
    '$tokens = $null; $errs = $null',
    '[void][System.Management.Automation.Language.Parser]::ParseFile(' +
      "'" + file.split("'").join("''") + "'" + ', [ref]$tokens, [ref]$errs)',
    'Write-Output ("ERRORS=" + @($errs).Count)',
    'foreach ($e in @($errs)) { Write-Output ("  " + $e.Message + " @line " + $e.Extent.StartLineNumber) }',
  ].join('\n')
  const run = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    encoding: 'utf8',
    timeout: 60000,
  })
  if (run.error !== undefined || run.status === null) return { skipped: true, reason: String(run.error ?? 'no exit code') }
  const lines = String(run.stdout ?? '').split(/\r?\n/)
  const count = Number((/^ERRORS=(\d+)$/.exec(lines.find(l => /^ERRORS=/.test(l)) ?? '') ?? [])[1])
  return { skipped: false, count, detail: lines.filter(l => /^\s+/.test(l)).join(' | ') }
}

async function main() {
  const mod = await import(pathToFileURL(ENTRY).href)

  /* 1. the version gate */
  const plans = [
    ['0.4.0-rc.1 is eligible', { clientVersion: '0.4.0-rc.1', platform: 'win32' }, true],
    ['0.4.0 is eligible', { clientVersion: '0.4.0', platform: 'win32' }, true],
    ['a later 0.5.x is eligible', { clientVersion: '0.5.2', platform: 'win32' }, true],
    ['a later 1.x is eligible', { clientVersion: '1.0.0', platform: 'win32' }, true],
    ['0.3.9 is not eligible', { clientVersion: '0.3.9', platform: 'win32' }, false],
    ['a 0.3 prerelease is not eligible', { clientVersion: '0.3.0-rc.4', platform: 'win32' }, false],
    ['no desktop shell is not eligible', { clientVersion: undefined, platform: 'win32' }, false],
    ['macOS is not eligible', { clientVersion: '0.4.0', platform: 'darwin' }, false],
    ['the switch disables it', { gracefulRestart: false, clientVersion: '0.4.0', platform: 'win32' }, false],
    ['an unparsable version is not eligible', { clientVersion: 'not-a-version', platform: 'win32' }, false],
  ]
  for (const [label, input, want] of plans) {
    const plan = mod.resolveRestartPlan(input)
    check('gate: ' + label, plan.graceful === want, plan.reason)
  }

  /* 2. the generated stage-2 script */
  const cases = [
    {
      label: 'graceful',
      options: { graceful: true, gracefulTimeoutMs: 6000 },
      want: [
        ['switch defaults to on', '[int]$Graceful = 1'],
        ['wait window baked in', '[int]$GracefulTimeoutMs = 6000'],
        ['shell located from its window', 'VisibleWindowOwners()'],
        ['WM_ENDSESSION posted', '0x0016'],
        ['WM_CLOSE posted', '0x0010'],
        ['launch arguments captured', '$capturedArgs'],
        ['no-window case stamped', 'g1-skip-no-shell-window'],
        ['timeout case stamped', 'g1-timeout-fallback-kill'],
        ['force-kill fallback kept', '$p.Kill()'],
        ['graceful path stops after relaunch', 'exit 0'],
      ],
      notWant: [
        ['no stale MainPid parameter', '$MainPid'],
      ],
    },
    {
      label: 'kill-only',
      options: { graceful: false },
      want: [
        ['switch defaults to off', '[int]$Graceful = 0'],
        ['shell still located', 'VisibleWindowOwners()'],
        ['force-kill kept', '$p.Kill()'],
      ],
      notWant: [
        ['no graceful attempt', 'WM_ENDSESSION'],
        ['no early exit', 'exit 0'],
      ],
    },
  ]

  const generated = []
  for (const item of cases) {
    const stage1 = await mod.writeHelper(EXE, 3000, item.options)
    const dir = path.dirname(stage1)
    generated.push(path.join(dir, 'restart-kill.ps1'), stage1)
    const stage2 = fs.readFileSync(path.join(dir, 'restart-kill.ps1'), 'utf8')
    for (const [name, needle] of item.want) check(item.label + ': ' + name, stage2.includes(needle), needle)
    for (const [name, needle] of item.notWant) check(item.label + ': ' + name, !stage2.includes(needle), needle)
  }

  /* 3. the PowerShell 5.1 parser over everything generated */
  const probe = parseErrors(generated[0])
  if (probe.skipped) {
    check('PowerShell parser available', false, 'skipped: ' + probe.reason)
  } else {
    let total = 0
    const details = []
    for (const file of generated) {
      const parsed = parseErrors(file)
      total += parsed.count
      if (parsed.count > 0) details.push(path.basename(file) + ': ' + parsed.detail)
    }
    check('every generated script parses under PowerShell 5.1', total === 0, details.join(' | ') || 'errors=0')
  }
  for (const file of generated) {
    try { fs.rmSync(path.dirname(file), { recursive: true, force: true }) } catch { /* best effort */ }
  }

  const failed = results.filter(r => !r.ok)
  console.log(`\n--- SUMMARY ${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) console.log('FAILED: ' + failed.map(f => f.name).join(', '))
  console.log(failed.length === 0 ? 'ALL-CHECKS-PASSED' : 'CHECKS-FAILED')
  process.exitCode = failed.length === 0 ? 0 : 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
