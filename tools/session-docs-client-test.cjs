/**
 * Offline tests for the session-docs browser half.
 * Loads client.js in a vm with a fake window/ModuleLoader and a minimal React,
 * then exercises the exported pure helpers: slot registration, default-open
 * URL construction, latest-turn gating, and time formatting.
 *
 * Run: node tools/session-docs-client-test.cjs
 */
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')

const SRC = join(__dirname, '..', 'packages', 'session-docs', 'client.js')

let pass = 0, fail = 0
const failures = []
function test(name, fn) {
  try { fn(); pass++; console.log('PASS ' + name) }
  catch (e) { fail++; failures.push([name, e]); console.log('FAIL ' + name + ' : ' + e.message) }
}
const eq = (a, b, m) => assert.deepEqual(a, b, m)
const ok = (c, m) => assert.ok(c, m)

function fakeReact() {
  const identity = (v) => v
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useCallback: identity,
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
}

const code = readFileSync(SRC, 'utf8')
const sandbox = {
  console, setTimeout, clearTimeout, Promise, JSON, Math, Date,
  Set, Map, Object, Array, String, Number, Boolean, RegExp, Error,
  encodeURIComponent,
  fetch: () => Promise.reject(new Error('no network in test')),
  window: {},
}
sandbox.window.window = sandbox.window
sandbox.globalThis = sandbox
vm.createContext(sandbox)

let registered = null
sandbox.window.__ModuleLoader__ = { load(entry) { registered = entry } }
vm.runInContext(code, sandbox)

test('client registered a module', () => ok(registered !== null))
test('module id correct', () => eq(registered.id, 'dsh-session-docs'))

const mod = registered.factory((name) => {
  if (name === 'react') return fakeReact()
  throw new Error('unexpected require: ' + name)
})

test('exports pure helpers', () => {
  for (const k of ['formatTime', 'formatSize', 'buildOpenUrl', 'isLastTurn', 'useLocale', 'LIST_PATH', 'HOST_ROUTE', 'OPEN_ROUTE']) {
    ok(mod[k] !== undefined, 'missing ' + k)
  }
})

test('list/host/open routes are relative without leading slash', () => {
  eq(mod.LIST_PATH, '/session-docs/list')
  eq(mod.HOST_ROUTE, 'api/present.host')
  eq(mod.OPEN_ROUTE, 'api/present.open')
  ok(mod.HOST_ROUTE[0] !== '/', 'host route must not start with slash')
  ok(mod.OPEN_ROUTE[0] !== '/', 'open route must not start with slash')
})

test('buildOpenUrl has no action or leading slash', () => {
  const url = mod.buildOpenUrl('sess-1', 42, 3)
  ok(url.indexOf('/') !== 0, 'no leading slash')
  ok(url.indexOf('action=') === -1, 'no action param')
  ok(url.indexOf('application=') === -1, 'no application param')
  ok(url.indexOf('sessionId=sess-1') !== -1, 'has sessionId')
  ok(url.indexOf('seq=42') !== -1, 'has seq')
  ok(url.indexOf('index=3') !== -1, 'has index')
})

test('buildOpenUrl encodes special session ids', () => {
  const url = mod.buildOpenUrl('a b/c', 1, 0)
  ok(url.indexOf('sessionId=a%20b%2Fc') !== -1, 'encoded sessionId')
})

test('isLastTurn true when no navigation', () => {
  eq(mod.isLastTurn(null, 3), true)
  eq(mod.isLastTurn({}, 3), true)
})

test('isLastTurn gating on last nav item', () => {
  const snap = { navigation: { items: () => [{ turn: 1 }, { turn: 2 }, { turn: 3 }] } }
  eq(mod.isLastTurn(snap, 3), true)
  eq(mod.isLastTurn(snap, 2), false)
  eq(mod.isLastTurn(snap, 1), false)
})

test('isLastTurn tolerant to throwing items()', () => {
  const snap = { navigation: { items: () => { throw new Error('x') } } }
  eq(mod.isLastTurn(snap, 3), true)
})

test('formatTime formats local time', () => {
  const s = mod.formatTime(new Date(2026, 11, 18, 14, 5).getTime())
  ok(/^2026-12-18 14:05$/.test(s), 'formatted ' + s)
})

test('formatTime empty for null/invalid', () => {
  eq(mod.formatTime(null), '')
  eq(mod.formatTime(NaN), '')
})

test('formatSize shows MB like the reference card', () => {
  eq(mod.formatSize(8491000), '8.1 MB')
  eq(mod.formatSize(2048), '2.0 KB')
  eq(mod.formatSize(512), '512 B')
  eq(mod.formatSize(null), '')
})

test('locale defaults to Chinese with no locale prop', () => {
  eq(mod.useLocale({}).title, '本次会话累计文档')
  eq(mod.useLocale({}).viewAll, '查看所有产物（{n}）')
})

test('slot registration id/order via apply', () => {
  let registration = null
  const ctx = {
    slots: {
      inject: (key, cb) => { registration = { key, component: cb() }; return () => {} },
      register: (opts, component) => ({ opts, component }),
    },
  }
  const result = mod.apply(ctx)
  ok(result !== undefined, 'apply returns disposer')
  eq(registration.key, 'conversation.chat.turnTail')
  eq(registration.component.opts.id, 'session-docs')
  eq(registration.component.opts.order, 10)
})

console.log('\nRESULT pass=' + pass + ' fail=' + fail)
if (fail) process.exitCode = 1
