/**
 * End-to-end simulation of the settings round-trip for the `order` field,
 * following DSH's real code paths in `dsh-settings/src/schema.ts` and
 * `src/index.ts` step by step.
 *
 * This is a faithful re-implementation of those functions (they are not
 * exported), used to prove the fix rather than to replace a GUI test:
 *   1. volatileForm(schema)      — which fields the settings form carries
 *   2. projectForm(form, value)  — the value the card receives
 *   3. applyPathOp set ['order'] — whether a ↑/↓ write lands
 *   4. validatePaths             — the write gate
 *   5. isVolatilePath            — the per-path permission check
 *
 * Before the fix, step 1 dropped `order`, so step 2 gave the card
 * `undefined` and it fell back to the default order — the reported bug.
 */
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ENTRY = process.env.COMPOSER_BUTTONS_ENTRY
  ?? 'C:\\Users\\hhwxx\\.dsh\\profiles\\desktop\\node_modules\\dsh-composer-buttons\\index.js'
const DEFAULT_ORDER = ['polish', 'goOn', 'retry', 'refresh', 'restart']

function resolve(refs, node) {
  return typeof node === 'number' ? refs[String(node)] : node
}

/* --- dsh-settings/src/schema.ts: isVolatilePath --- */
function isVolatilePath(node, path_) {
  if (node.meta && node.meta.volatile) return true
  const [key, ...rest] = path_
  if (key === undefined) return false
  const child = node.dict && node.dict[key]
  if (child === undefined) return false
  return isVolatilePath(resolve(node.$refs, child), rest)
}

/* --- dsh-settings/src/schema.ts: volatileForm --- */
function volatileForm(node) {
  if (node.meta && node.meta.volatile) return true
  if (node.type !== 'object') return false
  return Object.entries(node.dict || {})
    .some(([, child]) => volatileForm(resolve(node.$refs, child)))
}

/* --- dsh-settings/src/index.ts: isPlainObject --- */
function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/* --- dsh-settings/src/index.ts: applyPathOp (set branch) --- */
function applyPathOp(section, op, schema) {
  const edit = (input, path_, node) => {
    const [head, ...rest] = path_
    if (head === undefined) return op.op === 'set' ? op.value : undefined
    const value = input === undefined ? (node && node.meta && node.meta.default) : input
    if (Array.isArray(value)) {
      if (!/^(0|[1-9][0-9]*)$/.test(head)) throw new TypeError(`Config array index "${head}" is out of range`)
      const result = [...value]
      const index = Number(head)
      if (rest.length === 0 && op.op === 'unset') result.splice(index, 1)
      else result[index] = edit(value[index], rest, node && node.inner)
      return result
    }
    const result = isPlainObject(value) ? { ...value } : {}
    const child = edit(Object.hasOwn(result, head) ? result[head] : undefined, rest,
      (node && node.dict && node.dict[head]) || (node && node.inner))
    if (child === undefined) Reflect.deleteProperty(result, head)
    else Object.defineProperty(result, head, { value: child, enumerable: true, writable: true, configurable: true })
    return result
  }
  const result = edit(section, op.path, schema)
  if (!isPlainObject(result)) throw new TypeError('Config root must be a plain object')
  return result
}

/* --- dsh-settings/src/schema.ts: projectForm --- */
function projectForm(node, value) {
  if (node.type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(node.dict || {}).flatMap(([key, child]) => {
      const field = value[key]
      return field === undefined ? [] : [[key, projectForm(resolve(node.$refs, child), field)]]
    }))
  }
  return value
}

async function main() {
  const mod = await import(pathToFileURL(ENTRY).href)
  const doc = mod.Config.toJSON()
  const refs = doc.refs ?? {}
  const root = refs[String(doc.uid)] ?? doc
  root.$refs = refs

  // Attach the ref table so the reimplemented helpers can resolve dict refs.
  const attach = (node) => {
    if (node === null || typeof node !== 'object') return
    node.$refs = refs
    for (const child of Object.values(node.dict || {})) attach(resolve(refs, child))
    if (node.inner) attach(resolve(refs, node.inner))
  }
  attach(root)

  const results = []
  const check = (name, ok, detail) => {
    results.push({ name, ok: ok === true })
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : '  — ' + detail))
  }

  // 1. The form DSH would build for this plugin.
  check('volatileForm includes order (form carries the field)', volatileForm(root) === true)
  const orderNode = resolve(refs, root.dict.order)
  check('order node is itself volatile', orderNode.meta && orderNode.meta.volatile === true,
    JSON.stringify(orderNode.meta))

  // 2. The value the card receives from form.getSnapshot().value.
  const persisted = { order: ['retry', 'polish', 'goOn', 'refresh', 'restart'] }
  const projected = projectForm(root, persisted)
  check('projectForm keeps order (card sees the saved order)',
    Array.isArray(projected.order) && projected.order[0] === 'retry',
    JSON.stringify(projected.order))

  // 3. A ↑/↓ write must be accepted, not rejected.
  let written
  let threw
  try {
    written = applyPathOp(persisted, { op: 'set', path: ['order'], value: ['polish', 'goOn', 'retry', 'refresh', 'restart'] }, root)
  } catch (error) {
    threw = error.message
  }
  check('applyPathOp accepts set ["order"]', threw === undefined,
    threw ?? JSON.stringify(written && written.order))
  check('write produces the intended order',
    written && written.order && written.order.join(',') === 'polish,goOn,retry,refresh,restart',
    JSON.stringify(written && written.order))

  // 4. The write gate used by SettingsForms.write.
  let gate
  try {
    gate = isVolatilePath(root, ['order'])
  } catch (error) {
    gate = 'threw: ' + error.message
  }
  check('write gate allows the order path', gate === true, String(gate))

  // 5. A reordered value must survive a second read (the actual complaint:
  //    it snapped back). Project the written value again and compare.
  const reread = projectForm(root, written)
  check('reordered value survives a re-read', Array.isArray(reread.order) && reread.order[0] === 'polish',
    JSON.stringify(reread.order))

  const failed = results.filter(r => !r.ok)
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' PASS')
  if (failed.length > 0) {
    console.log('FAILED: ' + failed.map(f => f.name).join(', '))
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error('ERROR ' + (error && error.stack ? error.stack : error))
  process.exitCode = 1
})
