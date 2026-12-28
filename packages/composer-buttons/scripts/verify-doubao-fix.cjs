/**
 * Offline verification for composer-buttons Doubao check/fix buttons.
 *
 * Run with the schemastery resolution hook (needed when importing the package
 * straight from the source repo):
 *   node --require C:\temp\node-path-hook.cjs scripts\verify-doubao-fix.cjs
 *
 * Deliberately does NOT POST to doubao-fix (that would kill DSH) and does NOT
 * run `-AutoRestart`. Only safe, deterministic checks are performed.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const HERE = __dirname
const PKG = path.resolve(HERE, '..')
const ENTRY = path.join(PKG, 'index.js')
const SCRIPT = path.join(PKG, 'scripts', 'doubao-dock-unstuck.ps1')

let passed = 0
let failed = 0
function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log('PASS ' + name)
  } catch (error) {
    failed += 1
    console.log('FAIL ' + name + ' :: ' + (error?.message ?? error))
  }
}
async function checkAsync(name, fn) {
  try {
    await fn()
    passed += 1
    console.log('PASS ' + name)
  } catch (error) {
    failed += 1
    console.log('FAIL ' + name + ' :: ' + (error?.message ?? error))
  }
}

async function main() {
  const mod = await import(pathToFileURL(ENTRY).href)
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'))
  const scriptText = fs.readFileSync(SCRIPT, 'utf8')
  const clientText = fs.readFileSync(path.join(PKG, 'client.js'), 'utf8')
  const patchText = fs.readFileSync(path.join(PKG, 'cordis.patch.yml'), 'utf8')
  const indexText = fs.readFileSync(ENTRY, 'utf8')

  check('package version 0.3.5', () => assert.equal(pkg.version, '0.3.5'))
  check('files includes scripts/*.ps1', () => assert.ok(pkg.files.includes('scripts/*.ps1')))
  check('bundled script exists', () => assert.ok(fs.statSync(SCRIPT).size > 4000))
  check('script log path uses $PSScriptRoot', () => {
    assert.ok(scriptText.includes("$PSScriptRoot 'doubao-dock-unstuck.log'"))
    assert.ok(!scriptText.includes('D:\\obj\\DHSws\\doubao-dock-unstuck.log'))
  })
  check('script keeps both modes', () => {
    assert.ok(scriptText.includes('$AutoRestart'))
    assert.ok(scriptText.includes('$CheckOnly'))
  })
  check('script runs under powershell.exe (no pwsh)', () => {
    assert.ok(!scriptText.includes('pwsh'))
    assert.ok(scriptText.includes('powershell.exe -File doubao-dock-unstuck.ps1 -CheckOnly'))
  })
  check('script hardening: CDP helpers + port-aware restart + PS5.1 compat', () => {
    assert.ok(scriptText.includes('function Test-CdpPort'))
    assert.ok(scriptText.includes('function Get-BridgeState'))
    assert.ok(scriptText.includes('function Restart-DoubaoWithPort'))
    assert.ok(scriptText.includes('[string]$DoubaoExe'))
    assert.ok(scriptText.includes("'--remote-debugging-port=' + $CdpPort"))
    assert.ok(scriptText.includes("import net from 'node:net'"))
    assert.ok(scriptText.includes("out.check = 'port-closed'"))
    assert.ok(scriptText.includes('@($aj.barriers).Count'))
    assert.ok(!scriptText.includes('2>$null'))
  })
  check('script relaunches DSH detached via WMI (no console inheritance)', () => {
    assert.ok(scriptText.includes('Invoke-CimMethod -ClassName Win32_Process -MethodName Create'))
    assert.ok(scriptText.includes('Relaunched DSH pid'))
    assert.ok(!scriptText.includes('Start-Process -FilePath $DshExe'))
  })
  check('index spawns powershell.exe, never pwsh', () => {
    assert.ok(indexText.includes("spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'"))
    assert.ok(indexText.includes("'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File '"))
    assert.ok(!indexText.includes('pwsh'))
  })

  const doc = mod.Config.toJSON()
  const orderDefault = JSON.stringify(doc)
  check('Config declares doubaoCheck/doubaoFix', () => {
    assert.ok(orderDefault.includes('doubaoCheck'))
    assert.ok(orderDefault.includes('doubaoFix'))
    assert.ok(orderDefault.includes('["polish","goOn","retry","refresh","restart","doubaoCheck","doubaoFix"]'))
  })
  check('client declares both routes + icons + default order', () => {
    assert.ok(clientText.includes("const DOUBAO_CHECK_PATH = '/composer-buttons/doubao-check'"))
    assert.ok(clientText.includes("const DOUBAO_FIX_PATH = '/composer-buttons/doubao-fix'"))
    assert.ok(clientText.includes('doubaoCheck: ['))
    assert.ok(clientText.includes('doubaoFix: ['))
    assert.ok(clientText.includes("'restart', 'doubaoCheck', 'doubaoFix'"))
  })
  check('cordis.patch.yml lists both buttons', () => {
    assert.ok(patchText.includes('          - doubaoCheck'))
    assert.ok(patchText.includes('          - doubaoFix'))
    assert.ok(patchText.includes('          doubaoCheck:'))
    assert.ok(patchText.includes('          doubaoFix:'))
  })
  check('client hints mention port-aware Doubao restart', () => {
    assert.ok(clientText.includes('豆包未开调试端口时自动带端口重启豆包'))
    assert.ok(clientText.includes('auto-restarts Doubao with the CDP port when it runs without one'))
    assert.ok(clientText.includes('auto-restart Doubao with the CDP port when it runs without one'))
  })

  // ---- summarizeDoubaoCheck: every verdict branch ----
  const sample = (state, gencheck, dbridge) => [
    '[2026-12-22 20:01:58] === doubao-dock-unstuck start ===',
    '[2026-12-22 20:01:58] state: ' + JSON.stringify(state),
    dbridge === undefined ? null : '[2026-12-22 20:01:58] dbridge: ' + JSON.stringify(dbridge),
    '[2026-12-22 20:01:58] gencheck: ' + JSON.stringify(gencheck),
    '[2026-12-22 20:01:58] === CheckOnly done, no changes made. ===',
  ].filter(Boolean).join('\n')

  check('summary: clean state', () => {
    const r = mod.summarizeDoubaoCheck(sample({ ok: true, barriers: [], intents: [], codes: [] }, { check: 'ok', generating: false }))
    assert.equal(r.ok, true)
    assert.match(r.summary, /检查通过：无待清锁/)
  })
  check('summary: barriers present', () => {
    const r = mod.summarizeDoubaoCheck(sample({ ok: true, barriers: ['a', 'b'], intents: ['c'], codes: ['GENERATION_UNCONFIRMED'] }, { check: 'ok', generating: false }))
    assert.equal(r.ok, true)
    assert.match(r.summary, /2 个 barrier \/ 1 个 intent/)
    assert.match(r.summary, /修复/)
  })
  check('summary: doubao still generating', () => {
    const r = mod.summarizeDoubaoCheck(sample({ ok: true, barriers: ['a'], intents: [] }, { check: 'ok', generating: true }))
    assert.equal(r.ok, true)
    assert.match(r.summary, /仍在生成中/)
  })
  check('summary: CDP unavailable note', () => {
    const r = mod.summarizeDoubaoCheck(sample({ ok: true, barriers: [], intents: [] }, { check: 'unavailable', generating: null }))
    assert.match(r.summary, /CDP 生成状态不可用/)
  })
  check('summary: doubao running but CDP port closed', () => {
    const r = mod.summarizeDoubaoCheck(sample({ ok: true, barriers: [], intents: [] }, { check: 'unavailable', generating: null }, { port: 'closed', process: true }))
    assert.equal(r.ok, true)
    assert.match(r.summary, /豆包在运行但调试端口 9222 未开放/)
    assert.match(r.summary, /可点「修复」/)
    assert.ok(r.detail.includes('dbridge:'))
  })
  check('summary: doubao client not running', () => {
    const r = mod.summarizeDoubaoCheck(sample({ ok: true, barriers: [], intents: [] }, { check: 'unavailable', generating: null }, { port: 'closed', process: false }))
    assert.equal(r.ok, true)
    assert.match(r.summary, /豆包官方客户端未运行/)
  })
  check('summary: port closed with pending locks counted', () => {
    const r = mod.summarizeDoubaoCheck(sample({ ok: true, barriers: ['a', 'b'], intents: ['c'] }, { check: 'unavailable', generating: null }, { port: 'closed', process: true }))
    assert.match(r.summary, /另有 2 个 barrier \/ 1 个 intent 待清/)
  })
  check('summary: port open keeps normal verdict', () => {
    const r = mod.summarizeDoubaoCheck(sample({ ok: true, barriers: [], intents: [] }, { check: 'ok', generating: false }, { port: 'open', process: true }))
    assert.match(r.summary, /检查通过/)
  })
  check('summary: ERROR line', () => {
    const r = mod.summarizeDoubaoCheck('[2026-12-22 20:01:58] ERROR: state.json not found: X')
    assert.equal(r.ok, false)
    assert.match(r.summary, /state\.json not found/)
  })
  check('summary: missing state line', () => {
    const r = mod.summarizeDoubaoCheck('[2026-12-22 20:01:58] gencheck: {"check":"ok"}')
    assert.equal(r.ok, false)
    assert.match(r.summary, /未读到 state\.json/)
  })
  check('summary: malformed JSON line ignored', () => {
    const r = mod.summarizeDoubaoCheck('state: {bad json\n' + sample({ ok: true, barriers: [], intents: [] }, { check: 'ok', generating: false }))
    assert.equal(r.ok, true)
    assert.match(r.summary, /检查通过/)
  })

  await checkAsync('runDoubaoCheck with missing script fails safely', async () => {
    const r = await mod.runDoubaoCheck(path.join(PKG, 'scripts', 'no-such-script.ps1'), 8000)
    assert.equal(r.ok, false)
    assert.equal(typeof r.summary, 'string')
    assert.ok(r.summary.length > 0)
  })

  // ---- routes: trust fence + POST only (never invoke -AutoRestart) ----
  const handlers = {}
  const ctx = {
    connection: { requestRejection: req => req.headers['x-reject'] === '1' ? 403 : undefined },
    webServer: { register: ({ path: p, handler }) => { handlers[p] = handler; return () => {} } },
    effect: fn => fn(),
  }
  mod.apply(ctx, {})
  function fakeReq(method, headers = {}) { return { method, headers, url: '/' } }
  function fakeRes() {
    return {
      statusCode: 0,
      body: '',
      setHeader() {},
      writeHead(status) { this.statusCode = status },
      end(body) { this.body = typeof body === 'string' ? body : '' },
      destroy() { this.statusCode = -1 },
    }
  }
  await checkAsync('both routes registered', async () => {
    assert.equal(typeof handlers[mod.DOUBAO_CHECK_PATH], 'function')
    assert.equal(typeof handlers[mod.DOUBAO_FIX_PATH], 'function')
  })
  for (const [label, route] of [['doubao-check', mod.DOUBAO_CHECK_PATH], ['doubao-fix', mod.DOUBAO_FIX_PATH]]) {
    await checkAsync(label + ': rejects non-POST with 405', async () => {
      const res = fakeRes()
      await handlers[route](fakeReq('GET'), res)
      assert.equal(res.statusCode, 405)
    })
    await checkAsync(label + ': honours connection trust fence', async () => {
      const res = fakeRes()
      await handlers[route](fakeReq('POST', { 'x-reject': '1' }), res)
      assert.equal(res.statusCode, 403)
    })
  }

  // ---- WMI two-stage escape shared with the working restart button ----
  check('fix reuses the restart button WMI escape helper', () => {
    assert.ok(indexText.includes('async function launchDoubaoFix'))
    const fixBody = indexText.slice(indexText.indexOf('async function launchDoubaoFix'))
    assert.ok(fixBody.includes('writeWmiEscape('))
    assert.ok(!fixBody.includes('launchHelper(wrapper)'))
    // No nested powershell.exe: that would allocate a visible console window and
    // DSH relaunched from it would inherit the console's process group.
    assert.ok(!fixBody.includes('powershell.exe'))
    // 0.3.5: the shared escape now also carries the graceful-restart params.
    assert.ok(indexText.includes('return writeWmiEscape(stage2Body, {'))
    assert.ok(indexText.includes('params: ['))
  })
  await checkAsync('WMI stage1 hands off to WmiPrvSE and stage2 runs -AutoRestart', async () => {
    const f1 = await mod.writeWmiEscape([
      "& '" + SCRIPT + "' -AutoRestart",
    ], { label: 'fix-' })
    const stage1 = fs.readFileSync(f1, 'utf8')
    const stage2 = fs.readFileSync(path.join(path.dirname(f1), 'restart-kill.ps1'), 'utf8')
    assert.ok(stage1.includes('Invoke-CimMethod -ClassName Win32_Process -MethodName Create'))
    assert.ok(stage1.includes("'fix-s1-wmi-ok'"))
    assert.ok(stage2.includes("'fix-s2-start'"))
    assert.ok(stage2.includes('-AutoRestart'))
    assert.ok(!stage2.includes('powershell.exe'))
    assert.ok(stage2.includes('GetConsoleWindow'))
    assert.ok(stage2.includes('ShowWindow'))
    fs.rmSync(path.dirname(f1), { recursive: true, force: true })
  })

  console.log(`--- SUMMARY ${passed}/${passed + failed} passed`)
  console.log(failed === 0 ? 'ALL-CHECKS-PASSED' : 'CHECKS-FAILED')
  process.exitCode = failed === 0 ? 0 : 1
}

main().catch(error => { console.error(error); process.exitCode = 1 })
