/**
 * Offline verification for composer-buttons 0.2.9 Doubao check/fix buttons.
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

  check('package version 0.2.9', () => assert.equal(pkg.version, '0.2.9'))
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

  // ---- summarizeDoubaoCheck: every verdict branch ----
  const sample = (state, gencheck) => [
    '[2026-12-22 20:01:58] === doubao-dock-unstuck start ===',
    '[2026-12-22 20:01:58] state: ' + JSON.stringify(state),
    '[2026-12-22 20:01:58] gencheck: ' + JSON.stringify(gencheck),
    '[2026-12-22 20:01:58] === CheckOnly done, no changes made. ===',
  ].join('\n')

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

  console.log(`--- SUMMARY ${passed}/${passed + failed} passed`)
  console.log(failed === 0 ? 'ALL-CHECKS-PASSED' : 'CHECKS-FAILED')
  process.exitCode = failed === 0 ? 0 : 1
}

main().catch(error => { console.error(error); process.exitCode = 1 })
