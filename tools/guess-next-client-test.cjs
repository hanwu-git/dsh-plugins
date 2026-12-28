/**
 * Offline tests for the guess-next browser half.
 * Loads client.js in a vm with a fake window/ModuleLoader and a tiny hook
 * runtime, then exercises registration, latest-turn gating, render order and
 * text, single-click fill (delayed) and double-click send timing.
 *
 * Run: node tools/guess-next-client-test.cjs
 */
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')

const SRC = join(__dirname, '..', 'packages', 'guess-next', 'client.js')

let pass = 0
let fail = 0
const failures = []
function test(name, fn) {
  try { fn(); pass++; console.log('PASS ' + name) }
  catch (error) { fail++; failures.push([name, error]); console.log('FAIL ' + name + ' : ' + (error && error.message)) }
}
const eq = (a, b, message) => assert.deepEqual(a, b, message)
const ok = (value, message) => assert.ok(value, message)

/* ---- fake timers (shared by every component instance in the sandbox) ---- */
const timers = new Map()
let nextTimerId = 1
function fakeSetTimeout(fn, ms) {
  const id = nextTimerId++
  timers.set(id, { fn, ms })
  return id
}
function fakeClearTimeout(id) { timers.delete(id) }
function flushTimers() {
  const pending = [...timers.values()]
  timers.clear()
  for (const entry of pending) entry.fn()
}

const code = readFileSync(SRC, 'utf8')
const sandbox = {
  console, JSON, Math, Date, Set, Map, Object, Array, String, Number, Boolean, RegExp, Error,
  Promise, encodeURIComponent,
  setTimeout: fakeSetTimeout,
  clearTimeout: fakeClearTimeout,
  queueMicrotask: (fn) => { fn() },
  fetch: () => Promise.reject(new Error('no network in test')),
  window: { setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout },
}
sandbox.window.window = sandbox.window
sandbox.globalThis = sandbox
vm.createContext(sandbox)
let registered = null
sandbox.window.__ModuleLoader__ = { load(entry) { registered = entry } }
vm.runInContext(code, sandbox)

/* ---- tiny React hook runtime + factory loader ---- */
function createInstance() {
  const cell = { states: [], refs: [], effects: [], cbs: [] }
  let hookIndex = 0
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) {
      const i = hookIndex++
      if (!(i in cell.states)) cell.states[i] = typeof initial === 'function' ? initial() : initial
      const set = (value) => {
        cell.states[i] = typeof value === 'function' ? value(cell.states[i]) : value
      }
      return [cell.states[i], set]
    },
    useRef(initial) {
      const i = hookIndex++
      if (!(i in cell.refs)) cell.refs[i] = { current: initial }
      return cell.refs[i]
    },
    useEffect(fn, deps) {
      const i = hookIndex++
      const prev = cell.effects[i]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length
        || deps.some((d, k) => !Object.is(d, prev.deps[k]))
      if (!changed) return
      if (prev && typeof prev.cleanup === 'function') prev.cleanup()
      const cleanup = fn()
      cell.effects[i] = { deps: deps ? [...deps] : undefined, cleanup }
    },
    useCallback(fn, deps) {
      const i = hookIndex++
      const prev = cell.cbs[i]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length
        || deps.some((d, k) => !Object.is(d, prev.deps[k]))
      if (changed) cell.cbs[i] = { fn, deps: deps ? [...deps] : undefined }
      return cell.cbs[i].fn
    },
  }
  const mod = registered.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  })
  return {
    mod,
    render(props) { hookIndex = 0; return mod.GuessNext(props) },
    unmount() { for (const entry of cell.effects) if (entry && typeof entry.cleanup === 'function') entry.cleanup() },
  }
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (!node.children) return ''
  return node.children.map(textOf).join('')
}
function findAll(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findAll(child, predicate, out); return out }
  if (predicate(node)) out.push(node)
  if (node.children) for (const child of node.children) findAll(child, predicate, out)
  return out
}
const optionButtons = (tree) => findAll(tree, (node) => node.type === 'button')
const hasClass = (node, name) => typeof (node && node.props && node.props.className) === 'string'
  && node.props.className.split(' ').includes(name)

const OPTIONS = [
  { text: '按已确认的 v1.0 结构生成 Word（DOCX）交付版：正文宋体小四、1.5 倍行距，表图编号续接原文体系，完成后做一次编号体检。' },
  { text: '先补充「风险与应对」章节：把待确认事项整理成新章节，生成 v1.1 Markdown 后再转为 DOCX 交付版。' },
  { text: '暂不生成文档：保留 Markdown 草稿即可，我先自行审阅，稍后再决定是否转 DOCX。' },
]

function makeProps({
  turn = 2,
  proposal = { turn: 2, seq: 21, options: OPTIONS },
  snapshot = { timeline: { turnOrder: [1, 2] } },
  phase = 'plain',
  t,
} = {}) {
  const actions = { drafts: [], submits: 0 }
  return {
    actions,
    props: {
      turn,
      useChat: (selector) => selector(snapshot),
      useProjection: (key) => { eq(key, 'guessNextOptions'); return proposal },
      useInput: (selector) => selector({ phase }),
      inputActions: {
        setDraft: (text) => { actions.drafts.push(text) },
        submit: () => { actions.submits++ },
      },
      ...(t ? { t } : {}),
    },
  }
}

/* ---- module shape ---- */
test('client module id is dsh-guess-next', () => {
  ok(registered !== null)
  eq(registered.id, 'dsh-guess-next')
})

test('factory exposes helpers and presents t via injected props', () => {
  const inst = createInstance()
  for (const key of ['turnNumberOf', 'latestTurnOf', 'isLatestTurn', 'selectVisibleOptions', 'GuessNext', 'apply', 'dictionaries', 'PROPOSAL_KEY']) {
    ok(inst.mod[key] !== undefined, 'missing ' + key)
  }
  eq(inst.mod.PROPOSAL_KEY, 'guessNextOptions')
  eq(inst.mod.DOUBLE_CLICK_MS, 250)
  eq(inst.mod.dictionaries.zh.title, '下一步操作')
  eq(inst.mod.dictionaries.zh.top, '最优先')
  eq(inst.mod.dictionaries.en.title, 'Next steps')
})

test('apply registers turnTail entry after session-docs (order 30)', () => {
  const inst = createInstance()
  const registrations = []
  let localeReg = null
  const disposers = []
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    locale: {
      register(ns, dicts) { localeReg = { ns, dicts }; return () => {} },
      bind(ns) { return (key) => 'T(' + key + ')' },
    },
    slots: {
      inject(key, cb) { this.key = key; cb(); return () => {} },
      register(opts, component) { const reg = { opts, component }; registrations.push(reg); return () => {} },
    },
  }
  inst.mod.apply(ctx)
  eq(registrations.length, 1)
  const opts = registrations[0].opts
  eq(opts.name, 'conversation.chat.turnTail')
  eq(opts.id, 'guess-next')
  eq(opts.order, 30)
  ok(opts.order > 10, 'must come after session-docs (order 10)')
  ok(opts.locale !== undefined, 'locale namespace declared')
  const injected = opts.inject()
  eq(typeof injected.t, 'function')
  eq(injected.t('title'), 'T(title)')
  eq(ctx.slots.key, 'conversation.chat.turnTail')
  ok(localeReg && localeReg.dicts.zh && localeReg.dicts.en)
})

test('apply injects style and removes it on dispose', () => {
  const inst = createInstance()
  const created = []
  const head = {
    children: [],
    appendChild(el) { el.parentNode = this; this.children.push(el) },
    removeChild(el) { const i = this.children.indexOf(el); if (i >= 0) this.children.splice(i, 1); el.parentNode = null },
  }
  const fakeDocument = {
    head,
    createElement() { const el = { id: '', textContent: '', parentNode: null }; created.push(el); return el },
    getElementById(id) { let found = null; for (const el of head.children) if (el.id === id) found = el; return found },
  }
  sandbox.document = fakeDocument
  const disposers = []
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    locale: { register: () => () => {}, bind: () => (k) => k },
    slots: { inject: (key, cb) => cb(), register: () => () => {} },
  }
  try {
    inst.mod.apply(ctx)
    ok(created.length === 1, 'one style element created')
    ok(created[0].textContent.includes('.dsh-guess-next-option'), 'CSS applied')
    const css = created[0].textContent
    ok(css.includes('text-overflow:ellipsis') && css.includes('white-space:nowrap'), 'idle option text is single-line with ellipsis')
    ok(css.includes('.dsh-guess-next-item:hover .dsh-guess-next-text'), 'hover reveals the full text in place')
    ok(css.includes('white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere'), 'hover rule expands the text instead of truncating it')
    ok(css.includes(':focus-visible .dsh-guess-next-text'), 'keyboard focus reveals the full text too')
    ok(!css.includes('.dsh-guess-next-tip'), 'no overlay tooltip that could cover neighboring rows')
    ok(css.includes('padding:4px 10px'), 'option rows are compact')
    ok(css.includes('.dsh-guess-next-option.is-primary .dsh-guess-next-rank{background:#2563eb;border-color:#2563eb;color:#ffffff}'), 'rank 1 keeps contrast on the near-white host brand token')
    ok(css.includes('--dsw-alias-brand-primary'), 'uses host theme tokens')
    // release every effect registered by apply
    for (const d of disposers) d()
    ok(created[0].parentNode === null, 'style removed on dispose')
  } finally {
    delete sandbox.document
  }
})

/* ---- pure helpers ---- */
test('latestTurnOf reads timeline.turnOrder (0.4) and falls back to navigation (0.3)', () => {
  const inst = createInstance()
  const { latestTurnOf } = inst.mod
  eq(latestTurnOf({ timeline: { turnOrder: [3, 7, 9] } }), 9)
  eq(latestTurnOf({ navigation: { items: () => [{ turn: 1 }, { turn: 4 }] } }), 4)
  eq(latestTurnOf({}), undefined)
  eq(latestTurnOf(null), undefined)
  eq(latestTurnOf({ navigation: { items: () => { throw new Error('x') } } }), undefined)
})

test('isLatestTurn is strict and false without a snapshot', () => {
  const inst = createInstance()
  const { isLatestTurn } = inst.mod
  eq(isLatestTurn({ timeline: { turnOrder: [1, 2] } }, 2), true)
  eq(isLatestTurn({ timeline: { turnOrder: [1, 2] } }, 1), false)
  eq(isLatestTurn(null, 2), false)
  eq(isLatestTurn({}, 2), false)
})

test('selectVisibleOptions returns options only for the same turn', () => {
  const inst = createInstance()
  const { selectVisibleOptions } = inst.mod
  const proposal = { turn: 2, seq: 5, options: OPTIONS }
  eq(selectVisibleOptions(proposal, 2).map((o) => o.text), OPTIONS.map((o) => o.text))
  eq(selectVisibleOptions(proposal, 1), null)
  eq(selectVisibleOptions(null, 2), null)
  eq(selectVisibleOptions(undefined, 2), null)
  eq(selectVisibleOptions({ turn: 2, options: [] }, 2), null)
  eq(selectVisibleOptions({ turn: 2, options: [{ text: '  ' }, null, { text: OPTIONS[0].text }] }, 2).map((o) => o.text), [OPTIONS[0].text])
  eq(selectVisibleOptions({ turn: 2, options: [...OPTIONS, { text: 'x' }] }, 2).length, 3)
})

/* ---- component rendering + interactions ---- */
test('renders nothing without a proposal for this turn', () => {
  for (const proposal of [undefined, null, { turn: 1, seq: 9, options: OPTIONS }, { turn: 2, seq: 9, options: [] }]) {
    const inst = createInstance()
    const { props } = makeProps()
    props.useProjection = () => proposal
    eq(inst.render(props), null)
  }
})

test('renders nothing on a non-latest turn or without chat snapshot', () => {
  let inst = createInstance()
  eq(inst.render(makeProps({ turn: 1, snapshot: { timeline: { turnOrder: [1, 2] } }, proposal: { turn: 1, seq: 9, options: OPTIONS } }).props), null)
  inst = createInstance()
  const { props } = makeProps()
  delete props.useChat
  eq(inst.render(props), null)
})

test('renders compact single-line options that reveal full text on hover, in priority order', () => {
  const inst = createInstance()
  const { props } = makeProps()
  const tree = inst.render(props)
  ok(tree, 'tree rendered')
  eq(tree.props['data-guess-next'], '2')
  eq(findAll(tree, (n) => hasClass(n, 'dsh-guess-next-title')).map(textOf).join(''), '下一步操作')
  eq(findAll(tree, (n) => hasClass(n, 'dsh-guess-next-hint')).map(textOf).join(''), '单击填入输入框可修改 · 双击直接发送')
  const buttons = optionButtons(tree)
  eq(buttons.length, 3)
  eq(buttons.map(textOf).map((t) => t.includes(OPTIONS[0].text)), [true, false, false])
  eq(buttons.map(textOf).map((t) => t.includes(OPTIONS[1].text)), [false, true, false])
  eq(buttons.map(textOf).map((t) => t.includes(OPTIONS[2].text)), [false, false, true])
  ok(hasClass(buttons[0], 'is-primary'), 'first option highlighted')
  ok(!hasClass(buttons[1], 'is-primary'))
  ok(textOf(buttons[0]).includes('最优先'))
  ok(!textOf(buttons[1]).includes('最优先'))
  ok(textOf(buttons[0]).includes('1') && textOf(buttons[1]).includes('2') && textOf(buttons[2]).includes('3'))
  const itemWrappers = findAll(tree, (n) => hasClass(n, 'dsh-guess-next-item'))
  eq(itemWrappers.length, 3, 'each option lives in its own hover item wrapper')
  eq(findAll(tree, (n) => hasClass(n, 'dsh-guess-next-text')).map(textOf), OPTIONS.map((option) => option.text),
    'the full text stays in the DOM, so the hover rule can reveal all of it')
  eq(findAll(tree, (n) => hasClass(n, 'dsh-guess-next-tip')).length, 0, 'no overlay tooltip element is rendered')
  for (const [index, button] of buttons.entries()) {
    eq(button.props.type, 'button')
    eq(button.props.title, undefined, 'no native title tooltip: hover expands the row text instead')
    eq(button.props.disabled, false)
    ok(button.props['aria-label'].includes(OPTIONS[index].text), 'aria-label carries the full text')
  }
})

test('accepts the TurnLocation owner object as the turn prop', () => {
  const inst = createInstance()
  const { turnNumberOf } = inst.mod
  eq(turnNumberOf(2), 2)
  eq(turnNumberOf({ turn: 6, status: 'closed', steps: [] }), 6)
  eq(turnNumberOf({ turn: '6' }), undefined)
  eq(turnNumberOf(null), undefined)
  eq(turnNumberOf(undefined), undefined)
  const { props, actions } = makeProps({ turn: { turn: 2, status: 'closed', steps: [], start: undefined, end: undefined, data: {} } })
  const tree = inst.render(props)
  ok(tree, 'rendered for the TurnLocation object')
  eq(tree.props['data-guess-next'], '2')
  const buttons = optionButtons(tree)
  eq(buttons.length, 3)
  buttons[0].props.onDoubleClick()
  eq(actions.drafts, [OPTIONS[0].text])
  eq(actions.submits, 1)
})

test('single click fills the composer after the disambiguation delay, never submits', () => {
  const inst = createInstance()
  const { props, actions } = makeProps()
  const tree = inst.render(props)
  const buttons = optionButtons(tree)
  buttons[1].props.onClick()
  eq(timers.size, 1, 'fill is scheduled, not immediate')
  eq(actions.drafts, [], 'nothing filled before the delay')
  flushTimers()
  eq(actions.drafts, [OPTIONS[1].text])
  eq(actions.submits, 0)
})

test('single click shows the filled notice and keeps buttons enabled', () => {
  const inst = createInstance()
  const { props, actions } = makeProps()
  let tree = inst.render(props)
  optionButtons(tree)[1].props.onClick()
  flushTimers()
  eq(actions.drafts, [OPTIONS[1].text])
  // re-render with the same hook cell: useState('filled') is now reflected
  const { props: props2 } = makeProps()
  tree = inst.render(props2)
  const status = findAll(tree, (n) => hasClass(n, 'dsh-guess-next-status'))
  eq(status.map(textOf).join(''), '已填入输入框 · 可修改后发送')
  for (const button of optionButtons(tree)) eq(button.props.disabled, false)
})

test('two quick single clicks coalesce: only the last option is filled', () => {
  const inst = createInstance()
  const { props, actions } = makeProps()
  const buttons = optionButtons(inst.render(props))
  buttons[0].props.onClick()
  buttons[2].props.onClick()
  eq(timers.size, 1)
  flushTimers()
  eq(actions.drafts, [OPTIONS[2].text])
  eq(actions.submits, 0)
})

test('double click cancels the pending single click, fills once and submits once', () => {
  const inst = createInstance()
  const { props, actions } = makeProps()
  const buttons = optionButtons(inst.render(props))
  buttons[0].props.onClick()
  buttons[0].props.onClick()
  eq(timers.size, 1, 'only one pending single-click timer')
  buttons[0].props.onDoubleClick()
  eq(timers.size, 0, 'pending single click cancelled')
  eq(actions.drafts, [OPTIONS[0].text])
  eq(actions.submits, 1)
  flushTimers()
  eq(actions.drafts, [OPTIONS[0].text], 'no duplicate fill after double click')
  eq(actions.submits, 1)
})

test('after a double click, buttons lock and further clicks do not resend', () => {
  const inst = createInstance()
  const { props, actions } = makeProps()
  const buttons = optionButtons(inst.render(props))
  buttons[0].props.onDoubleClick()
  eq(actions.submits, 1)
  const { props: props2 } = makeProps()
  const tree = inst.render(props2)
  const after = optionButtons(tree)
  for (const button of after) eq(button.props.disabled, true)
  after[1].props.onDoubleClick()
  after[1].props.onClick()
  flushTimers()
  eq(actions.submits, 1)
  eq(actions.drafts.length, 1)
  const status = findAll(tree, (n) => hasClass(n, 'dsh-guess-next-status'))
  eq(status.map(textOf).join(''), '已发送 · 等待回复…')
})

test('busy phase disables buttons and ignores interactions', () => {
  const inst = createInstance()
  const { props, actions } = makeProps({ phase: 'sending' })
  const tree = inst.render(props)
  const buttons = optionButtons(tree)
  for (const button of buttons) eq(button.props.disabled, true)
  buttons[0].props.onClick()
  buttons[0].props.onDoubleClick()
  flushTimers()
  eq(actions.drafts, [])
  eq(actions.submits, 0)
  eq(findAll(tree, (n) => hasClass(n, 'dsh-guess-next-status')).map(textOf).join(''), '正在发送或处理中，稍后再试')
})

test('submit throwing restores the buttons and shows a failure notice', () => {
  const inst = createInstance()
  const { props } = makeProps()
  props.inputActions.submit = () => { throw new Error('boom') }
  const buttons = optionButtons(inst.render(props))
  buttons[0].props.onDoubleClick()
  const { props: props2 } = makeProps()
  const tree = inst.render(props2)
  const status = findAll(tree, (n) => hasClass(n, 'dsh-guess-next-status')).map(textOf).join('')
  eq(status, '发送失败，请重试或手动发送')
})

test('0.3 navigation fallback renders on the latest turn', () => {
  const inst = createInstance()
  const { props } = makeProps({ snapshot: { navigation: { items: () => [{ turn: 1 }, { turn: 2 }] } } })
  const tree = inst.render(props)
  eq(optionButtons(tree).length, 3)
})

test('English copy is used when the injected t returns English', () => {
  const inst = createInstance()
  const en = inst.mod.dictionaries.en
  const { props } = makeProps({ t: (key) => en[key] })
  const tree = inst.render(props)
  eq(findAll(tree, (n) => hasClass(n, 'dsh-guess-next-title')).map(textOf).join(''), 'Next steps')
  ok(textOf(optionButtons(tree)[0]).includes('Recommended'))
})

console.log(`\n==== guess-next client: ${pass} passed, ${fail} failed ====`)
if (fail > 0) process.exit(1)
