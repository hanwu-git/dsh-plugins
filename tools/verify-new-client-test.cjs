// Behaviour test for the verify-new panel, executed against a minimal React
// stand-in. It renders the real component from client.js so the three fixed
// behaviours are asserted rather than eyeballed:
//   1. auto-analysis is checked by default (and a saved "off" is honoured),
//   2. the previous run is restored instead of showing an empty panel,
//   3. the update button appears only for plugins the Host can replace.
const fs = require('node:fs')
const vm = require('node:vm')

const SRC = 'D:\\obj\\dsh-mod-sel\\packages\\verify-new\\client.js'
const code = fs.readFileSync(SRC, 'utf8')

/* ---------------- minimal React stand-in ---------------- */
function createReact() {
  const hooks = { list: [], index: 0, dirty: false }
  let renderFn = null

  const React = {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false),
    }),
    Fragment: Symbol('Fragment'),
    useState(initial) {
      const i = hooks.index++
      if (hooks.list.length <= i) hooks.list[i] = typeof initial === 'function' ? initial() : initial
      const set = (v) => {
        const next = typeof v === 'function' ? v(hooks.list[i]) : v
        if (next !== hooks.list[i]) { hooks.list[i] = next; hooks.dirty = true }
      }
      return [hooks.list[i], set]
    },
    useRef(initial) {
      const i = hooks.index++
      if (hooks.list.length <= i) hooks.list[i] = { current: initial }
      return hooks.list[i]
    },
    useEffect(fn, _deps) {
      const i = hooks.index++
      // Run every effect once per render pass; record that it ran.
      if (hooks.list.length <= i) hooks.list[i] = { ran: false }
      hooks.list[i].ran = true
      const cleanup = fn()
      if (typeof cleanup === 'function') hooks.list[i].cleanup = cleanup
    },
    useMemo(fn) { return fn() },
    useCallback(fn) { return fn },
  }

  function render(component) {
    renderFn = component
    for (let pass = 0; pass < 12; pass += 1) {
      hooks.index = 0
      hooks.dirty = false
      const tree = component({})
      if (!hooks.dirty) return tree
    }
    hooks.index = 0
    return component({})
  }
  /** Let pending fetches settle, then render again with the resulting state. */
  async function renderSettled(component, ticks = 8) {
    let tree = render(component)
    for (let i = 0; i < ticks; i += 1) {
      await new Promise(r => setTimeout(r, 0))
      tree = render(component)
    }
    return tree
  }
  return { React, render, renderSettled }
}

/* ---------------- environment ---------------- */
function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
    _map: map,
  }
}

const ROWS = [
  {
    name: 'dsh-better-sidebar', current: '0.32.1', latest: '0.33.0', source: 'npm',
    verdict: 'sug', reason: '次版本', engine: { ok: true }, changelog: '## 0.33.0', description: '侧边栏',
    modified: { modified: false, note: '与官方一致' },
  },
  {
    name: 'dsh-loomy-connect', current: '0.5.1', latest: '0.6.0', source: 'own',
    verdict: 'opt', reason: '次版本', engine: { ok: true }, changelog: '## 0.6.0', description: 'Loomy',
    modified: { modified: true, note: '本地开发' },
  },
]

/** Load client.js and return the registered section component. */
function loadClient({ storage, fetchImpl }) {
  const registry = {}
  // `ensureStyles` injects a <style> element; a stub keeps that a no-op.
  const stubElement = () => ({
    setAttribute() {}, appendChild() {}, remove() {},
    style: {}, dataset: {}, classList: { add() {}, remove() {} }, textContent: '',
  })
  const sandbox = {
    console, setTimeout, clearTimeout, Date, Math, JSON, Map, Set, Object, Array,
    String, Number, RegExp, Promise, Error, TextDecoder,
    localStorage: storage,
    fetch: fetchImpl,
    document: {
      head: stubElement(),
      body: stubElement(),
      createElement: stubElement,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    window: {
      confirm: () => true,
      __ModuleLoader__: { load: (def) => { registry.def = def } },
    },
  }
  sandbox.window.window = sandbox.window
  sandbox.window.document = sandbox.document
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox)
  const { React, render, renderSettled } = createReact()
  const ctx = {
    // Mirror the real locale binder: look the key up in the zh dictionary and
    // substitute {placeholders}, so assertions see the same text users do.
    locale: {
      register(_ns, dictionaries) { registry.zh = (dictionaries && dictionaries.zh) || {} },
      bind: () => (key, vars) => {
        const dict = registry.zh || {}
        let text = dict[key] !== undefined ? dict[key] : key
        if (vars) for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(String(v))
        return text
      },
    },
    slots: {
      inject: (_name, fn) => fn(),
      register: (_spec, component) => { registry.component = component; return () => {} },
    },
    effect: (fn) => fn(),
  }
  const mod = registry.def.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  })
  mod.apply(ctx)
  return { component: registry.component, render, renderSettled, registry }
}

let pass = 0, fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' :: ' + detail : '')) }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
}

/** Walk the rendered tree. */
function walk(node, visit) {
  if (node === null || node === undefined) return
  if (Array.isArray(node)) { node.forEach(n => walk(n, visit)); return }
  if (typeof node !== 'object') return
  visit(node)
  for (const c of node.children || []) walk(c, visit)
}
function findAll(tree, pred) {
  const out = []
  walk(tree, n => { if (pred(n)) out.push(n) })
  return out
}
function textOf(node) {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join('')
}

;(async () => {
  // ---------- 1. auto-analysis defaults to ON ----------
  {
    const storage = makeStorage()
    const { component, render } = loadClient({
      storage,
      fetchImpl: async () => ({ ok: true, json: async () => ({ rows: [], groups: [] }), body: null, status: 200 }),
    })
    const tree = render(component)
    const boxes = findAll(tree, n => n.type === 'input' && n.props.type === 'checkbox')
    check('a checkbox is rendered', boxes.length >= 1, 'count=' + boxes.length)
    check('auto-analysis defaults to checked', boxes.some(b => b.props.checked === true), JSON.stringify(boxes.map(b => b.props.checked)))
  }

  // ---------- 2. an explicit "off" is remembered ----------
  {
    const storage = makeStorage({ 'verify-new:auto-analyze:v1': '0' })
    const { component, render } = loadClient({
      storage,
      fetchImpl: async () => ({ ok: true, json: async () => ({ rows: [], groups: [] }), body: null, status: 200 }),
    })
    const tree = render(component)
    const boxes = findAll(tree, n => n.type === 'input' && n.props.type === 'checkbox')
    check('saved "off" is honoured', boxes.length > 0 && boxes.every(b => b.props.checked === false), JSON.stringify(boxes.map(b => b.props.checked)))
  }

  // ---------- 3. the previous run is restored ----------
  {
    const saved = {
      rows: ROWS,
      summary: { total: 2, hostVersion: '0.2.2-rc.5', elapsedMs: 1234 },
      aiMap: { 'dsh-better-sidebar': { parsed: { verdict: '建议升级', summary: '值得升级' } } },
      reportPath: 'D:/obj/dsh-mod-sel/reports/x.md',
      generatedAt: '2026-12-12T04:00:00.000Z',
      checkedAt: Date.now(),
      progText: '检查完成 · 12:00:00',
    }
    const storage = makeStorage({ 'verify-new:last-run:v1': JSON.stringify(saved) })
    const { component, render } = loadClient({
      storage,
      fetchImpl: async (url) => {
        if (String(url).includes('/plugins')) {
          return { ok: true, status: 200, json: async () => ({ rows: [{ name: 'dsh-better-sidebar', installed: '0.32.1', source: 'npm' }] }) }
        }
        if (String(url).includes('/updatable')) {
          return { ok: true, status: 200, json: async () => ({ available: true, plugins: { 'dsh-better-sidebar': { ok: true, kind: 'registry' } } }) }
        }
        return { ok: true, status: 200, json: async () => ({ groups: [] }) }
      },
    })
    const tree = render(component)
    const allText = textOf(tree)
    check('restored plugin rows are rendered', allText.includes('dsh-better-sidebar'), '')
    check('restored report path is rendered', allText.includes('x.md'), '')
    check('restored rows survived the empty inventory fetch', allText.includes('dsh-loomy-connect'), '')
  }

  // ---------- 4. update button: offered for updatable, disabled otherwise ----------
  {
    const saved = {
      rows: ROWS, summary: { total: 2 }, aiMap: {},
      reportPath: '', generatedAt: '2026-12-12T04:00:00.000Z', checkedAt: Date.now(), progText: '',
    }
    const storage = makeStorage({
      'verify-new:last-run:v1': JSON.stringify(saved),
      'verify-new:selected-plugins:v1': JSON.stringify({}),
    })
    const { component, renderSettled } = loadClient({
      storage,
      fetchImpl: async (url) => {
        if (String(url).includes('/plugins')) {
          return { ok: true, status: 200, json: async () => ({ rows: [{ name: 'dsh-better-sidebar', installed: '0.32.1', source: 'npm' }] }) }
        }
        if (String(url).includes('/updatable')) {
          return {
            ok: true, status: 200, json: async () => ({
              available: true,
              plugins: {
                'dsh-better-sidebar': { ok: true, kind: 'registry' },
                'dsh-loomy-connect': { ok: false, code: 'local-link', reason: '本地 link 安装的插件没有可升级的发布源' },
              },
            }),
          }
        }
        return { ok: true, status: 200, json: async () => ({ groups: [] }) }
      },
    })
    const tree = await renderSettled(component)
    // Detail rows are collapsed via display:none but still in the tree.
    const buttons = findAll(tree, n => n.type === 'button')
    const labels = buttons.map(b => textOf(b))
    check('an update button is rendered', labels.filter(l => l === 'update' || l === '更新').length >= 2, JSON.stringify(labels))
    const disabledCount = buttons.filter(b => (textOf(b) === 'update' || textOf(b) === '更新') && b.props.disabled === true).length
    check('the link plugin\'s update button is disabled', disabledCount >= 1, 'disabled=' + disabledCount)
    check('refusal reason is shown', textOf(tree).includes('本地 link 安装的插件没有可升级的发布源'), '')
  }

  console.log(`\n==== client panel: ${pass} passed, ${fail} failed ====`)
  process.exit(fail > 0 ? 1 : 0)
})().catch(e => { console.error('THREW:', e); process.exit(2) })
