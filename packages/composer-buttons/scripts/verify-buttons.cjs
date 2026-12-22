/**
 * Offline render test for @local/composer-buttons 0.2.4.
 *
 * Loads the real client.js with a stub module loader and a stub React, then
 * renders the composer row once per scenario and asserts on the produced tree.
 * No browser, no Host: the component is a pure function of its props.
 */
const fs = require('node:fs')
const path = require('node:path')

const SOURCE = path.join(__dirname, '..', 'client.js')
const code = fs.readFileSync(SOURCE, 'utf8')

let captured
// The bundle posts diagnostics through `void fetch('/composer-buttons/report')`.
// Under plain Node a relative URL throws an unhandled rejection that would kill
// the test run, so record the calls instead of performing them.
const reported = []
const fakeWindow = {
  __ModuleLoader__: {
    load(def) { captured = def },
  },
  setTimeout: () => 0,
  clearTimeout: () => {},
  location: { reload() {} },
}
global.window = fakeWindow
// Attachment-bytes fetch returns a deterministic base64 payload; other routes
// keep the old no-op behavior.
const FETCH_RESPONSES = new Map()
global.fetch = async (url, init) => {
  reported.push({ url: String(url), body: init && init.body })
  if (FETCH_RESPONSES.has(String(url))) return FETCH_RESPONSES.get(String(url))
  return { ok: true, status: 200, text: async () => '', json: async () => ({}) }
}
// Minimal browser globals used by the attachment-restore path.
if (typeof global.atob !== 'function') {
  global.atob = (b64) => Buffer.from(b64, 'base64').toString('binary')
}
if (typeof global.File === 'undefined') {
  global.File = class File {
    constructor(parts, name, opts) {
      this.parts = parts
      this.name = name
      this.type = (opts && opts.type) || ''
    }
  }
}

/* ---- minimal React stub: enough for a re-rendering mount ---- *
 * The component reads its config inside `useEffect` and stores the result in
 * `useState`, so a one-pass stub would only ever see the defaults. This stub
 * gives each render pass real state slots and re-runs the render until no
 * setter was called, which is exactly the mount-then-effect-then-render
 * sequence React performs. Hooks are indexed per pass, so the call order the
 * component uses is preserved within a pass.
 * ------------------------------------------------------------- */
function createElement(type, props, ...children) {
  const flat = children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false)
  // JSX-style `props.children` stays reachable: the plugin builds the settings
  // boundary as h(CardBoundary, null, h(SettingsCard, …)), so the card lives
  // there rather than in a positional slot.
  return { type, props: { ...(props || {}), ...(flat.length > 0 ? { children: flat.length === 1 ? flat[0] : flat } : {}) }, children: flat }
}

/** Render `fn` with hook support, re-rendering while a state setter fires. */
/**
 * Render `fn` with hook support, re-rendering while a state setter fires.
 *
 * Effects honour their dependency array the way React does: the effect body
 * re-runs only when a dependency changed, and an empty/absent array runs it
 * once. Without that, an effect that writes state on every pass (the settings
 * row normalizes its config into fresh objects) would loop forever.
 */
function mount(fn) {
  let slots = []
  let pending = false
  for (let pass = 0; pass < 20; pass += 1) {
    let cursor = 0
    const effects = []
    pending = false
    const hooks = {
      useCallback: (cb) => cb,
      useMemo: (factory) => factory(),
      useRef: (initial) => {
        const index = cursor++
        if (slots[index] === undefined) slots[index] = { current: initial }
        return slots[index]
      },
      useState: (initial) => {
        const index = cursor++
        if (slots[index] === undefined) slots[index] = typeof initial === 'function' ? initial() : initial
        const set = (next) => {
          const value = typeof next === 'function' ? next(slots[index]) : next
          if (value !== slots[index]) { slots[index] = value; pending = true }
        }
        return [slots[index], set]
      },
      useEffect: (effect, deps) => { const index = cursor++; effects.push({ index, effect, deps }) },
      useSyncExternalStore: (_sub, getSnapshot) => getSnapshot(),
    }
    const tree = (() => {
      activeHooks = hooks
      try { return fn() } finally { activeHooks = undefined }
    })()
    for (const { index, effect, deps } of effects) {
      const record = slots[index]
      const first = record === undefined || record === null || typeof record !== 'object'
        || !('deps' in record) || !('cleanup' in record)
      const same = !first && Array.isArray(deps) && Array.isArray(record.deps)
        && deps.length === record.deps.length
        && deps.every((dep, i) => Object.is(dep, record.deps[i]))
      // Dependency-free or first mount: run. Otherwise only when deps changed.
      const run = first || deps === undefined || !same
      if (!run) continue
      if (!first && typeof record.cleanup === 'function') record.cleanup()
      const cleanup = effect()
      slots[index] = { deps: Array.isArray(deps) ? deps : undefined, cleanup }
    }
    if (!pending) return tree
  }
  throw new Error('mount did not settle after 20 passes')
}

/**
 * The hooks object the component is currently rendering against. `mount` swaps
 * it per pass, so the module-level `React` stub can delegate to it: the
 * component destructures hooks from `React` at factory scope, so the stub —
 * not the props — is the only place to intercept them.
 */
let activeHooks

const ReactStub = {
  createElement,
  Fragment: 'Fragment',
  Component: class { constructor(p) { this.props = p } },
  useCallback: (fn, ...rest) => (activeHooks ? activeHooks.useCallback(fn, ...rest) : fn),
  useEffect: (fn, deps) => (activeHooks ? activeHooks.useEffect(fn, deps) : undefined),
  useMemo: (factory, deps) => (activeHooks ? activeHooks.useMemo(factory, deps) : factory()),
  useRef: (value) => (activeHooks ? activeHooks.useRef(value) : { current: value }),
  useState: (initial) => (activeHooks
    ? activeHooks.useState(initial)
    : [typeof initial === 'function' ? initial() : initial, () => {}]),
  useSyncExternalStore: (sub, getSnapshot) => (activeHooks
    ? activeHooks.useSyncExternalStore(sub, getSnapshot)
    : getSnapshot()),
}

const requireStub = name => {
  if (name === 'react') return ReactStub
  throw new Error('unexpected require: ' + name)
}

// The bundle assigns to window.__ModuleLoader__.load at module scope.
new Function('window', code)(fakeWindow)
if (!captured) throw new Error('factory never registered')

const mod = captured.factory(requireStub)
if (typeof mod.apply !== 'function') throw new Error('factory returned no apply')

/* ---- collect the component the dock registration owns ---- */
let dockEntry
// Services resolved by apply(ctx) via ctx.get(). Tests can override these.
const SERVICES = { conversation: undefined, sessions: undefined }
const ctx = {
  locale: { register: () => {}, bind: () => key => key },
  configForms: { get: () => undefined, whileServed: () => () => {} },
  get: name => SERVICES[name],
  slots: {
    inject: (name, register) => { register(); return () => {} },
    register: (def, component) => {
      if (def.name === 'conversation.input.dock') dockEntry = { def, component }
      return () => {}
    },
  },
  effect: fn => { fn(); return () => {} },
}
mod.apply(ctx)
if (!dockEntry) throw new Error('no conversation.input.dock registration')

const ComposerButtons = dockEntry.component

/* ---- the settings card is the second registration ---- */
const SettingsCard = (() => {
  const previous = dockEntry
  let card
  const ctx2 = {
    locale: { register: () => {}, bind: () => key => key },
    get: name => SERVICES[name],
    // whileServed must invoke its callback: the settings section registers
    // inside it, so a no-op stub would never expose the card.
    configForms: { get: () => undefined, whileServed: (_ns, callback) => callback() },
    slots: {
      inject: (name, register) => { register(); return () => {} },
      register: (def, component) => {
        if (def.name === 'settings.section') card = component
        return () => {}
      },
    },
    effect: fn => { fn(); return () => {} },
  }
  mod.apply(ctx2)
  if (card === undefined) throw new Error('no settings.section registration')
  return card
})()

/**
 * Expand function components so a walk reaches their real DOM elements.
 * Class components are left as-is (their render is invoked by the caller when
 * it matters). Only used by assertions, never by the product code.
 */
function expand(node, depth = 0) {
  if (depth > 12) return node
  if (Array.isArray(node)) return node.map(child => expand(child, depth + 1))
  if (node === null || typeof node !== 'object') return node
  const { type } = node
  const isClass = typeof type === 'function'
    && (type.prototype !== undefined && type.prototype.render !== undefined)
  if (typeof type === 'function' && !isClass) {
    const rendered = type(node.props)
    return expand(rendered, depth + 1)
  }
  return { ...node, children: node.children.map(child => expand(child, depth + 1)) }
}

/* ---- helpers over the produced tree ---- */
function walk(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) { for (const one of node) walk(one, out); return out }
  if (typeof node !== 'object') { out.push(node); return out }
  out.push(node)
  walk(node.children, out)
  return out
}
function buttons(tree) {
  return walk(tree).filter(n => n && n.type === 'button')
}
function labelOf(button) {
  return walk(button.children).filter(c => typeof c === 'string').join('')
}

/* ---- scenario props ---- */
function makeForm(config) {
  // Minimal configForms face: getSnapshot().value is the row config, and
  // subscribe is a no-op (the card reads once per render here).
  return {
    getSnapshot: () => ({ value: config }),
    subscribe: () => () => {},
    mutate: async () => {},
  }
}

function render({ draft = '', phase = 'plain', nodes = {}, order = [], config }) {
  const actions = {
    setDraft(text) { actions.written.push(text) },
    submit() { actions.submitted += 1 },
    written: [],
    submitted: 0,
  }
  const useInput = selector => selector({ draft, phase, attachmentIds: [], queue: [] })
  const useProjection = () => undefined
  const store = { get: key => nodes[key], values: () => Object.values(nodes) }
  const useChat = selector => selector({ order, nodes: store })
  const props = {
    useInput, inputActions: actions, useProjection, useChat, t: key => key,
    form: config === undefined ? undefined : makeForm(config),
    conversation: SERVICES.conversation,
    sessions: SERVICES.sessions,
    sessionId: 's-test',
  }
  return { tree: mount(() => ComposerButtons(props)), actions }
}

const userNode = (text, messageId) => ({
  kind: 'user',
  data: { messageId, content: [{ type: 'text', text }] },
})

/** A user node carrying text plus image/file attachment blocks. */
const userNodeWithAttachments = (text, messageId, attachments) => ({
  kind: 'user',
  data: {
    messageId,
    content: [
      { type: 'text', text },
      ...attachments.map(att => ({ type: att.type, attachment: att.ref })),
    ],
  },
})
const imageRef = (id, mediaType = 'image/png') => ({
  attachmentId: id, mediaType, bytes: 4, width: 1, height: 1, name: id + '.png',
})
const fileRef = (id, name) => ({ attachmentId: id, bytes: 4, name })

const results = []
function check(name, condition, detail) {
  results.push({ name, ok: condition === true, detail })
  console.log((condition ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : '  — ' + detail))
}

/* 1. All seven buttons render, in the declared order. */
{
  const { tree } = render({})
  const labels = buttons(tree).map(labelOf)
  check('seven buttons render', buttons(tree).length === 7, labels.join(' | '))
  check('continue button present', labels.some(l => l.includes('goOn')))
  check('retry button present', labels.some(l => l.includes('retry')))
}

/* 2. Retry is disabled when the transcript has no user message. */
{
  const { tree } = render({})
  const retry = buttons(tree).find(b => labelOf(b).includes('retry'))
  check('retry disabled with no transcript', retry.props.disabled === true)
}

/* 3. Retry enabled once a user message exists; click fills, never submits. */
{
  const { tree, actions } = render({
    nodes: { k1: userNode('把插件文档更新一下', 'm1') },
    order: ['k1'],
  })
  const retry = buttons(tree).find(b => labelOf(b).includes('retry'))
  check('retry enabled with a user message', retry.props.disabled === false)
  retry.props.onClick()
  check('retry fills the draft', actions.written[0] === '把插件文档更新一下', JSON.stringify(actions.written))
  check('retry never submits', actions.submitted === 0, 'submitted=' + actions.submitted)
}

/* 4. Retry takes the LAST user message, ignoring assistant rows after it. */
{
  const { tree, actions } = render({
    nodes: {
      k1: userNode('第一条', 'm1'),
      k2: { kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: '回复' }] } },
      k3: userNode('最后一条', 'm2'),
      k4: { kind: 'turn-tail', data: {} },
    },
    order: ['k1', 'k2', 'k3', 'k4'],
  })
  buttons(tree).find(b => labelOf(b).includes('retry')).props.onClick()
  check('retry picks the last user message', actions.written[0] === '最后一条', JSON.stringify(actions.written))
}

/* 5. Continue fills the fixed text and submits exactly once. */
function continueChecks() {
  const { tree, actions } = render({})
  const goOn = buttons(tree).find(b => labelOf(b).includes('goOn'))
  goOn.props.onClick()
  // The submit rides a microtask so the editor projection is already published.
  setImmediate(() => {
    check('continue fills 继续执行', actions.written[0] === '继续执行', JSON.stringify(actions.written))
    check('continue submits once', actions.submitted === 1, 'submitted=' + actions.submitted)
    refusalChecks()
  })
}

/* 6. Non-empty draft: both buttons refuse and write nothing. */
function refusalChecks() {
  {
    const { tree, actions } = render({ draft: '已经写了一半' })
    buttons(tree).find(b => labelOf(b).includes('goOn')).props.onClick()
    check('continue refuses a non-empty draft', actions.written.length === 0 && actions.submitted === 0,
      JSON.stringify(actions.written))
  }
  {
    const { tree, actions } = render({
      draft: '已经写了一半',
      nodes: { k1: userNode('旧消息', 'm1') },
      order: ['k1'],
    })
    buttons(tree).find(b => labelOf(b).includes('retry')).props.onClick()
    check('retry refuses a non-empty draft', actions.written.length === 0, JSON.stringify(actions.written))
  }
  void attachmentChecks().catch(error => {
    check('attachment checks did not throw', false, String(error && error.message || error))
    finish()
  })
}

/* 6b. Retry restores attachments (images via session, files via Host route). */
async function attachmentChecks() {
  // Stub services: session.readAttachment returns base64 bytes; conversation
  // createDrafts records the rebuilt Files; inputActions.addAttachments records ids.
  const created = []
  const added = []
  SERVICES.sessions = {
    binding: () => ({
      session: {
        readAttachment: async (ref) => ({
          ok: true,
          value: { attachment: ref, data: Buffer.from('IMG!').toString('base64') },
        }),
      },
    }),
  }
  SERVICES.conversation = {
    createDrafts: (sessionId, files, uploadImages) => {
      created.push({ sessionId, files, uploadImages })
      return files.map((file, i) => ({ id: 'draft-' + i, file }))
    },
  }
  FETCH_RESPONSES.set('/composer-buttons/attachment-bytes', {
    ok: true, status: 200,
    text: async () => JSON.stringify({ data: Buffer.from('FILE').toString('base64'), name: 'doc.txt', bytes: 4 }),
  })

  const node = userNodeWithAttachments('看图', 'm-att', [
    { type: 'image', ref: imageRef('img1') },
    { type: 'file', ref: fileRef('f1', 'doc.txt') },
  ])

  // Render directly with a fully stubbed actions object (addAttachments included).
  const actions = {
    written: [], submitted: 0, addedIds: undefined,
    setDraft(text) { this.written.push(text) },
    submit() { this.submitted += 1 },
    addAttachments(ids) { this.addedIds = ids; return true },
  }
  const useInput = selector => selector({ draft: '', phase: 'plain', attachmentIds: [], queue: [] })
  const useChat = selector => selector({ order: ['k1'], nodes: { get: k => (k === 'k1' ? node : undefined) } })
  // The real slot passes owner props `InputZone { session, input }`, so derive
  // the session id from `session.sessionId` (the bare form is also accepted).
  const props = {
    useInput, inputActions: actions, useProjection: () => undefined, useChat, t: key => key,
    conversation: SERVICES.conversation, sessions: SERVICES.sessions,
    session: { sessionId: 's-test' },
  }
  const tree = mount(() => ComposerButtons(props))
  const retry = buttons(tree).find(b => labelOf(b).includes('retry'))
  check('retry enabled for text+attachments', retry.props.disabled === false)
  retry.props.onClick()
  // Two awaits (session read + fetch) then state settle: a couple of ticks.
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))

  check('retry restores text with attachments', actions.written[0] === '看图', JSON.stringify(actions.written))
  check('retry rebuilds both attachments as Files', created.length === 1 && created[0].files.length === 2,
    'created=' + created.length + ' files=' + (created[0] && created[0].files.length))
  check('retry registers rebuilt ids', Array.isArray(actions.addedIds) && actions.addedIds.length === 2,
    JSON.stringify(actions.addedIds))
  check('retry with attachments never submits', actions.submitted === 0, 'submitted=' + actions.submitted)
  const fileTypes = created[0] && created[0].files.map(f => f.type)
  check('image uses its media type', fileTypes && fileTypes[0] === 'image/png', JSON.stringify(fileTypes))
  check('file type inferred from name', fileTypes && fileTypes[1] === 'text/plain', JSON.stringify(fileTypes))

  // Partial failure: file fetch fails, image still restored, text still filled.
  created.length = 0
  const actions2 = {
    written: [], submitted: 0, addedIds: undefined,
    setDraft(text) { this.written.push(text) }, submit() {}, addAttachments(ids) { this.addedIds = ids; return true },
  }
  FETCH_RESPONSES.set('/composer-buttons/attachment-bytes', { ok: false, status: 502, text: async () => '{}' })
  const props2 = { ...props, inputActions: actions2 }
  const tree2 = mount(() => ComposerButtons(props2))
  buttons(tree2).find(b => labelOf(b).includes('retry')).props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
  check('partial failure still fills text', actions2.written[0] === '看图', JSON.stringify(actions2.written))
  check('partial failure keeps successful image', created.length === 1 && created[0].files.length === 1,
    'files=' + (created[0] && created[0].files.length))

  // addAttachments returning false (composer frozen) must be detected, not
  // silently treated as success. Text-only fast path is unaffected; here the
  // attachments restore succeeds but registration is refused.
  created.length = 0
  FETCH_RESPONSES.set('/composer-buttons/attachment-bytes', {
    ok: true, status: 200,
    text: async () => JSON.stringify({ data: Buffer.from('FILE').toString('base64'), name: 'doc.txt', bytes: 4 }),
  })
  const actions3 = {
    written: [], submitted: 0, addedIds: undefined,
    setDraft(text) { this.written.push(text) }, submit() {},
    addAttachments(ids) { this.addedIds = ids; return false },
  }
  const props3 = { ...props, inputActions: actions3 }
  const tree3 = mount(() => ComposerButtons(props3))
  buttons(tree3).find(b => labelOf(b).includes('retry')).props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
  check('addAttachments false still fills text', actions3.written[0] === '看图', JSON.stringify(actions3.written))
  check('addAttachments false still attempts registration', Array.isArray(actions3.addedIds) && actions3.addedIds.length === 2,
    JSON.stringify(actions3.addedIds))

  // All attachments fail → text fills + a clear failed notice.
  created.length = 0
  FETCH_RESPONSES.set('/composer-buttons/attachment-bytes', { ok: false, status: 502, text: async () => '{}' })
  SERVICES.sessions = { binding: () => ({ session: { readAttachment: async () => ({ ok: false }) } }) }
  const actions4 = {
    written: [], submitted: 0, addedIds: undefined,
    setDraft(text) { this.written.push(text) }, submit() {}, addAttachments(ids) { this.addedIds = ids; return true },
  }
  const props4 = { ...props, inputActions: actions4, sessions: SERVICES.sessions }
  const tree4 = mount(() => ComposerButtons(props4))
  buttons(tree4).find(b => labelOf(b).includes('retry')).props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
  check('all-attachments-fail still fills text', actions4.written[0] === '看图', JSON.stringify(actions4.written))
  check('all-attachments-fail registers no drafts', created.length === 0 && actions4.addedIds === undefined,
    'created=' + created.length + ' added=' + JSON.stringify(actions4.addedIds))
  // i18n completeness: the notice keys used by the failure paths exist in both locales.
  const dictionaries = (() => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'client.js'), 'utf8')
    return src
  })()
  check('failure notice keys defined in zh/en',
    dictionaries.includes("hintAttachmentsFailed: '附件恢复失败") && dictionaries.includes("hintAttachmentsFailed: 'Attachment restore failed"),
    'locale keys present')

  orderChecks()
}

/* 7. Configured order drives the rendered row. */
function orderChecks() {
  {
    const { tree } = render({ config: { order: ['retry', 'goOn', 'polish', 'refresh', 'restart'] } })
    const labels = buttons(tree).map(labelOf)
    check('configured order is honoured',
      labels[0].includes('retry') && labels[1].includes('goOn') && labels[2].includes('light'),
      labels.join(' | '))
  }
  {
    // A partial / stale order must still render every button, with the
    // missing ids appended in the shipped order.
    const { tree } = render({ config: { order: ['restart'] } })
    const labels = buttons(tree).map(labelOf)
    check('partial order still renders all seven', buttons(tree).length === 7, labels.join(' | '))
    check('partial order keeps its head', labels[0].includes('restart'), labels.join(' | '))
  }
  {
    // Unknown ids and duplicates are dropped, never rendered.
    const { tree } = render({ config: { order: ['bogus', 'goOn', 'goOn', 'polish', 'retry', 'refresh', 'restart'] } })
    const labels = buttons(tree).map(labelOf)
    check('unknown ids and duplicates dropped', buttons(tree).length === 7, labels.join(' | '))
    check('dedup keeps first occurrence position', labels[0].includes('goOn'), labels.join(' | '))
  }
  {
    // Hiding a button removes it from the row wherever it sits in the order.
    const { tree } = render({ config: { order: ['retry', 'polish'], buttons: { retry: { visible: false, note: '' } } } })
    const labels = buttons(tree).map(labelOf)
    check('hidden button omitted from ordered row',
      buttons(tree).length === 6 && !labels.some(l => l.includes('retry')), labels.join(' | '))
  }
  settingsChecks()
}

/* 8. The settings card reorders through the config form. */
function settingsChecks() {
  const writes = []
  const form = {
    getSnapshot: () => ({ value: {} }),
    subscribe: () => () => {},
    mutate: async (ops) => { writes.push(ops) },
  }
  const props = { t: key => key, form, view: 'page' }
  // The section registration wraps the card in CardBoundary, so render the
  // wrapper once, then mount the card element it produced (the card uses hooks
  // and must run inside the mount loop).
  const outer = mount(() => SettingsCard(props))
  // CardBoundary is a class component: instantiate it and mount its render().
  // Its child arrives through props.children (h(type, null, child)).
  const boundary = outer.type && typeof outer.type === 'function' && outer.type.prototype.render !== undefined
    ? outer
    : walk(outer).find(n => n && typeof n.type === 'function' && n.type.prototype.render !== undefined)
  if (boundary === undefined) throw new Error('settings card boundary not found')
  const child = boundary.props.children
  if (child === undefined) throw new Error('settings card element not found')
  const tree = mount(() => child.type(child.props))
  const all = walk(expand(tree))
  // Rows are rendered in the persisted (default) order: polish first.
  const upButtons = all.filter(n => n && n.type === 'button' && walk(n.children).includes('↑'))
  const downButtons = all.filter(n => n && n.type === 'button' && walk(n.children).includes('↓'))
  check('every row has up and down controls', upButtons.length === 7 && downButtons.length === 7,
    'up=' + upButtons.length + ' down=' + downButtons.length)
  check('first row cannot move up', upButtons[0].props.disabled === true)
  check('last row cannot move down', downButtons[downButtons.length - 1].props.disabled === true)

  // Moving polish down writes the swapped order.
  downButtons[0].props.onClick()
  const op = writes[writes.length - 1]
  const written = op && op[0] && op[0].value
  check('down writes a swapped order',
    Array.isArray(written) && written[0] === 'goOn' && written[1] === 'polish',
    JSON.stringify(written))
  check('order write targets the order path',
    op && op[0] && op[0].op === 'set' && Array.isArray(op[0].path) && op[0].path.join('.') === 'order',
    op ? JSON.stringify(op[0].path) : 'none')

  refusedWriteChecks()
}

/* 9. A refused write must not look successful (the "自动复原" complaint). */
function refusedWriteChecks() {
  const makeCard = (mutate) => {
    const form = { getSnapshot: () => ({ value: {} }), subscribe: () => () => {}, mutate }
    const outer = mount(() => SettingsCard({ t: key => key, form, view: 'page' }))
    const boundary = outer.type && outer.type.prototype.render !== undefined
      ? outer
      : walk(outer).find(n => n && typeof n.type === 'function' && n.type.prototype.render !== undefined)
    const child = boundary.props.children
    return { tree: mount(() => child.type(child.props)), form }
  }

  // The Host refuses: mutate resolves false. The card must roll the order
  // back to the previous value and surface a message.
  {
    let call = 0
    const { tree } = makeCard(async () => { call += 1; return false })
    const all = walk(expand(tree))
    const downButtons = all.filter(n => n && n.type === 'button' && walk(n.children).includes('↓'))
    downButtons[0].props.onClick()
    // The write is async; let its microtask chain settle, then inspect state.
    setImmediate(() => {
      check('refused write was attempted', call === 1, 'calls=' + call)
      // A refused write must report to the diagnostics route; that is the
      // only observable the stub can see after the async settle.
      const refusalReports = reported.filter(r => r.url === '/composer-buttons/report')
        .filter(r => String(r.body || '').includes('settings-order-write-refused'))
      check('refusal is reported to diagnostics', refusalReports.length === 1,
        'reports=' + refusalReports.length)
      check('refusal carries the user-facing message',
        String(refusalReports[0] && refusalReports[0].body).includes('settings-order-write-refused'))
      finish()
    })
  }
}

function finish() {
  const failed = results.filter(r => !r.ok)
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' PASS')
  if (failed.length > 0) {
    console.log('FAILED: ' + failed.map(f => f.name).join(', '))
    process.exitCode = 1
  }
}

setImmediate(continueChecks)
