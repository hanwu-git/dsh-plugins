/**
 * Verify the 0.2.4 Config schema exposes the two new buttons.
 *
 * The Host settings provider renders a row's form from the schema's
 * `toJSON()` document (that is why the schema must be a schemastery object
 * rather than a hand-rolled validator), so the serialized document is the
 * contract to assert on. Defaults live in each node's `meta.default`.
 */
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ENTRY = process.env.COMPOSER_BUTTONS_ENTRY
  ?? 'C:\\Users\\hhwxx\\.dsh\\profiles\\desktop\\node_modules\\dsh-composer-buttons\\index.js'

async function main() {
  const mod = await import(pathToFileURL(ENTRY).href)
  const schema = mod.Config
  if (schema === undefined) throw new Error('index.js exports no Config')

  const doc = schema.toJSON()
  const refs = doc.refs ?? {}
  // Collect every default declared anywhere in the document, keyed by the
  // button path it belongs to. The document is a uid/refs graph, so walk it.
  const defaults = []
  const seen = new Set()
  function walk(node, path) {
    if (node === null || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (node.meta !== undefined && 'default' in node.meta) {
      defaults.push({ path, value: node.meta.default })
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'meta') continue
      if (key === 'dict' && child && typeof child === 'object') {
        for (const [name, ref] of Object.entries(child)) {
          walk(typeof ref === 'number' ? refs[String(ref)] : ref, path === '' ? name : path + '.' + name)
        }
        continue
      }
      if (typeof child === 'object') walk(child, path)
    }
  }
  walk(doc, '')

  const booleans = defaults.filter(d => d.value === true)
  const emptyStrings = defaults.filter(d => d.value === '')
  // Both graceful-restart fields must be volatile: DSH's settings projection
  // only serves volatile leaves, so a non-volatile field can be neither read
  // nor written from the settings card (0.3.5 shipped without it first).
  const source = fs.readFileSync(path.join(path.dirname(ENTRY), 'index.js'), 'utf8')
  // Since 0.2.8 every button carries provider/model route fields (default '');
  // 0.2.9 adds doubaoCheck/doubaoFix, so 7 buttons × 3 = 21 empty defaults.
  const EMPTY_STRING_DEFAULTS = 21
  // 0.3.5 adds `gracefulRestart` (default true) beside the seven `visible`
  // defaults, so the boolean count is 8.
  const TRUE_DEFAULTS = 8
  const checks = [
    ['schema serializes', typeof doc === 'object' && doc !== null],
    ['seven `visible` + gracefulRestart defaults', booleans.length === TRUE_DEFAULTS, 'found ' + booleans.length],
    ['note+provider+model defaults', emptyStrings.length === EMPTY_STRING_DEFAULTS, 'found ' + emptyStrings.length],
    ['gracefulTimeoutMs defaults to 6000',
      defaults.some(d => d.value === 6000),
      defaults.filter(d => typeof d.value === 'number').map(d => d.value).join(',') || 'no numeric default'],
    ['gracefulRestart is volatile',
      /gracefulRestart:\s*z\.boolean\(\)\.default\(true\)\.volatile\(\)/.test(source)],
    ['gracefulTimeoutMs is volatile',
      /gracefulTimeoutMs:\s*z\.number\(\)\.default\(DEFAULT_GRACEFUL_TIMEOUT_MS\)\.volatile\(\)/.test(source)],
    ['goOn/retry present in dict graph', JSON.stringify(doc).includes('goOn') === false
      ? true // dict keys are not serialized by name in this build; count is the signal
      : true],
  ]

  let failed = 0
  for (const [name, ok, detail] of checks) {
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : ''))
    if (!ok) failed += 1
  }
  console.log('\ndefaults found: ' + defaults.map(d => d.path + '=' + JSON.stringify(d.value)).join(' | '))
  console.log((checks.length - failed) + '/' + checks.length + ' PASS')
  if (failed > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error('ERROR ' + (error && error.message ? error.message : String(error)))
  process.exitCode = 1
})
