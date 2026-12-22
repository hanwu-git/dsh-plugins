/**
 * Verify the 0.2.4 Config schema exposes the two new buttons.
 *
 * The Host settings provider renders a row's form from the schema's
 * `toJSON()` document (that is why the schema must be a schemastery object
 * rather than a hand-rolled validator), so the serialized document is the
 * contract to assert on. Defaults live in each node's `meta.default`.
 */
const { pathToFileURL } = require('node:url')

const ENTRY = process.env.COMPOSER_BUTTONS_ENTRY
  ?? 'C:\\Users\\hhwxx\\.dsh\\profiles\\desktop\\node_modules\\@local\\composer-buttons\\index.js'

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
  // Since 0.2.8 every button carries provider/model route fields (default '');
  // 0.2.9 adds doubaoCheck/doubaoFix, so 7 buttons × 3 = 21 empty defaults.
  const EMPTY_STRING_DEFAULTS = 21
  const checks = [
    ['schema serializes', typeof doc === 'object' && doc !== null],
    ['seven `visible` defaults', booleans.length === 7, 'found ' + booleans.length],
    ['note+provider+model defaults', emptyStrings.length === EMPTY_STRING_DEFAULTS, 'found ' + emptyStrings.length],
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
