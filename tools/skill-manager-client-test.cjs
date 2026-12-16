/**
 * Offline tests for the skill-manager browser half.
 *
 * `client.js` is a `__ModuleLoader__` artifact, so it is loaded in a vm with a
 * fake window and a minimal `react`. Only the pure view helpers are exercised:
 * filtering, sorting and the derived UI state the page renders.
 *
 * Run: node tools/skill-manager-client-test.cjs
 */
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')

const SRC = join(__dirname, '..', 'packages', 'skill-manager', 'client.js')

let pass = 0
let fail = 0
const failures = []

function test(name, fn) {
  try {
    fn()
    pass += 1
  } catch (error) {
    fail += 1
    failures.push([name, error])
  }
}

function ok(condition, message) {
  assert.ok(condition, message)
}

function equal(actual, expected, message) {
  assert.deepEqual(actual, expected, message)
}

/* ------------------------------------------------------------------ *
 * Load the module
 * ------------------------------------------------------------------ */

/**
 * A minimal React stand-in: enough for the module body to define components and
 * for a render pass to run.
 *
 * `useMemo` must CALL its factory (returning the function itself would make the
 * page blow up on `categoryOptions.map`), and `useState` returns a setter so a
 * handler that fires during render does not throw.
 */
function fakeReact() {
  const identity = value => value
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useCallback: identity,
    useEffect: () => {},
    useMemo: factory => factory(),
    useRef: initial => ({ current: initial === undefined ? null : initial }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
}

const code = readFileSync(SRC, 'utf8')
const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  Promise,
  JSON,
  Math,
  Date,
  Set,
  Map,
  Object,
  Array,
  String,
  Number,
  Boolean,
  RegExp,
  Error,
  fetch: () => Promise.reject(new Error('no network in test')),
  window: {},
  document: { createElement: () => ({ style: {} }) },
}
sandbox.window.window = sandbox.window
sandbox.window.document = sandbox.document
sandbox.globalThis = sandbox
vm.createContext(sandbox)

// The artifact calls window.__ModuleLoader__.load({ id, factory }).
let registered = null
sandbox.window.__ModuleLoader__ = {
  load(entry) { registered = entry },
}
vm.runInContext(code, sandbox)

ok(registered !== null, 'client registered a module')
equal(registered.id, '@local/skill-manager')

const moduleValue = registered.factory(name => {
  if (name === 'react') return fakeReact()
  throw new Error(`unexpected require: ${name}`)
})

const { selectRows, presentCategories, isFiltering, compareRows, matchesQuery, CATEGORY_RANK } = moduleValue
ok(typeof selectRows === 'function', 'selectRows is exported')
ok(typeof presentCategories === 'function', 'presentCategories is exported')
ok(typeof isFiltering === 'function', 'isFiltering is exported')
ok(typeof compareRows === 'function', 'compareRows is exported')
ok(typeof matchesQuery === 'function', 'matchesQuery is exported')

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

function row(name, category, deletable, description) {
  return { name, category, deletable, description: description || '', whenToUse: '' }
}

const ROWS = [
  row('zulu-skill', 'user', true, 'Zulu handles exports.'),
  row('alpha-skill', 'user', true, 'Alpha handles imports.'),
  row('delta-skill', 'project', false, 'Delta is a repo skill.'),
  row('office', 'bundled', false, 'Built-in office helpers.'),
  row('virtual-skill', 'plugin', false, 'Registered by a plugin.'),
  row('beta-skill', 'user', false, 'Beta is manual only.'),
]

/* ------------------------------------------------------------------ *
 * matchesQuery
 * ------------------------------------------------------------------ */

test('blank query matches everything', () => {
  ok(matchesQuery(ROWS[0], ''), 'empty')
  ok(matchesQuery(ROWS[0], '   '), 'whitespace')
  ok(matchesQuery(ROWS[0], undefined), 'undefined')
})

test('query matches the name case-insensitively', () => {
  ok(matchesQuery(ROWS[0], 'ZULU'), 'upper')
  ok(matchesQuery(ROWS[0], 'zulu'), 'lower')
  ok(!matchesQuery(ROWS[0], 'alpha'), 'other name')
})

test('query matches the description', () => {
  ok(matchesQuery(ROWS[0], 'exports'), 'description hit')
  ok(!matchesQuery(ROWS[0], 'imports'), 'other description')
})

test('query matches whenToUse', () => {
  const withHint = { name: 'x', description: '', whenToUse: 'Use when drawing charts' }
  ok(matchesQuery(withHint, 'charts'), 'whenToUse hit')
})

test('a partial substring matches', () => {
  ok(matchesQuery(ROWS[1], 'alph'), 'prefix')
  ok(matchesQuery(ROWS[1], 'pha'), 'infix')
})

/* ------------------------------------------------------------------ *
 * selectRows: filtering
 * ------------------------------------------------------------------ */

test('no filters returns every row', () => {
  equal(selectRows(ROWS, {}).length, 6)
})

test('category filter keeps only that category', () => {
  const got = selectRows(ROWS, { category: 'user' })
  equal(got.map(r => r.name).sort(), ['alpha-skill', 'beta-skill', 'zulu-skill'])
})

test('the all category is the same as no category filter', () => {
  equal(selectRows(ROWS, { category: 'all' }).length, 6)
})

test('onlyDeletable keeps the deletable rows', () => {
  const got = selectRows(ROWS, { onlyDeletable: true })
  equal(got.map(r => r.name).sort(), ['alpha-skill', 'zulu-skill'])
})

test('filters combine', () => {
  const got = selectRows(ROWS, { category: 'user', onlyDeletable: true, query: 'alpha' })
  equal(got.map(r => r.name), ['alpha-skill'])
})

test('an unmatched filter yields an empty list', () => {
  equal(selectRows(ROWS, { query: 'nothing-matches-this' }).length, 0)
})

test('selectRows does not mutate its input', () => {
  const before = ROWS.map(r => r.name)
  selectRows(ROWS, { sortKey: 'name', sortDir: 'desc' })
  equal(ROWS.map(r => r.name), before)
})

test('an empty catalog is handled', () => {
  equal(selectRows([], {}).length, 0)
  equal(selectRows(undefined, {}).length, 0)
})

/* ------------------------------------------------------------------ *
 * selectRows: sorting
 * ------------------------------------------------------------------ */

test('name ascending', () => {
  const got = selectRows(ROWS, { sortKey: 'name', sortDir: 'asc' })
  equal(got.map(r => r.name), ['alpha-skill', 'beta-skill', 'delta-skill', 'office', 'virtual-skill', 'zulu-skill'])
})

test('name descending', () => {
  const got = selectRows(ROWS, { sortKey: 'name', sortDir: 'desc' })
  equal(got.map(r => r.name), ['zulu-skill', 'virtual-skill', 'office', 'delta-skill', 'beta-skill', 'alpha-skill'])
})

test('category ascending follows the fixed group order', () => {
  const got = selectRows(ROWS, { sortKey: 'category', sortDir: 'asc' })
  equal(got.map(r => r.category), ['user', 'user', 'user', 'project', 'plugin', 'bundled'])
})

test('category descending reverses the groups', () => {
  const got = selectRows(ROWS, { sortKey: 'category', sortDir: 'desc' })
  equal(got.map(r => r.category), ['bundled', 'plugin', 'project', 'user', 'user', 'user'])
})

test('names stay ordered inside a category group in both directions', () => {
  const asc = selectRows(ROWS, { sortKey: 'category', sortDir: 'asc', category: 'user' })
  equal(asc.map(r => r.name), ['alpha-skill', 'beta-skill', 'zulu-skill'])
  // Descending reverses the groups, not the names inside one group.
  const desc = selectRows(ROWS, { sortKey: 'category', sortDir: 'desc', category: 'user' })
  equal(desc.map(r => r.name), ['alpha-skill', 'beta-skill', 'zulu-skill'])
})

test('deletable descending puts the removable rows first', () => {
  const got = selectRows(ROWS, { sortKey: 'deletable', sortDir: 'desc' })
  equal(got.slice(0, 2).map(r => r.name).sort(), ['alpha-skill', 'zulu-skill'])
  ok(got.slice(2).every(r => r.deletable === false), 'rest are read-only')
})

test('deletable ascending puts the read-only rows first', () => {
  const got = selectRows(ROWS, { sortKey: 'deletable', sortDir: 'asc' })
  equal(got.slice(0, 4).map(r => r.name).sort(), ['beta-skill', 'delta-skill', 'office', 'virtual-skill'])
})

test('the default view groups by category ascending', () => {
  const got = selectRows(ROWS)
  equal(got.map(r => r.category), ['user', 'user', 'user', 'project', 'plugin', 'bundled'])
})

test('filtering and sorting compose', () => {
  const got = selectRows(ROWS, { category: 'user', sortKey: 'name', sortDir: 'desc' })
  equal(got.map(r => r.name), ['zulu-skill', 'beta-skill', 'alpha-skill'])
})

/* ------------------------------------------------------------------ *
 * compareRows
 * ------------------------------------------------------------------ */

test('compareRows is stable on equal keys', () => {
  const a = row('same', 'user', true)
  const b = row('same', 'user', true)
  equal(compareRows(a, b, 'name', 1), 0)
})

test('compareRows orders by category rank', () => {
  ok(compareRows(row('a', 'user', false), row('b', 'bundled', false), 'category', 1) < 0, 'user before bundled')
  ok(compareRows(row('a', 'bundled', false), row('b', 'user', false), 'category', 1) > 0, 'bundled after user')
})

test('compareRows keeps group-internal names ascending when reversed', () => {
  const a = row('alpha', 'user', false)
  const b = row('zulu', 'user', false)
  ok(compareRows(a, b, 'category', -1) < 0, 'alpha still before zulu')
})

test('an unknown category sorts last', () => {
  ok(compareRows(row('a', 'mystery', false), row('b', 'bundled', false), 'category', 1) > 0, 'unknown last')
})

/* ------------------------------------------------------------------ *
 * presentCategories
 * ------------------------------------------------------------------ */

test('presentCategories lists only categories in the data, in display order', () => {
  equal(presentCategories(ROWS), ['user', 'project', 'plugin', 'bundled'])
})

test('presentCategories skips an absent category', () => {
  equal(presentCategories([row('a', 'user', true)]), ['user'])
})

test('presentCategories is empty for an empty catalog', () => {
  equal(presentCategories([]), [])
})

test('presentCategories reports an unrecognised category as unknown', () => {
  equal(presentCategories([row('a', 'mystery', false)]), ['unknown'])
})

/* ------------------------------------------------------------------ *
 * isFiltering
 * ------------------------------------------------------------------ */

test('no filter is not filtering', () => {
  ok(!isFiltering({}), 'defaults')
  ok(!isFiltering({ query: '  ', category: 'all', onlyDeletable: false }), 'blank query')
})

test('a query counts as filtering', () => {
  ok(isFiltering({ query: 'ppt' }), 'query')
})

test('a category counts as filtering', () => {
  ok(isFiltering({ category: 'user' }), 'category')
})

test('the deletable toggle counts as filtering', () => {
  ok(isFiltering({ onlyDeletable: true }), 'toggle')
})

test('sorting alone is not filtering', () => {
  ok(!isFiltering({ sortKey: 'name', sortDir: 'desc' }), 'sort only')
})

/* ------------------------------------------------------------------ *
 * Category rank contract
 * ------------------------------------------------------------------ */

test('category rank puts the actionable groups first', () => {
  equal(CATEGORY_RANK.user, 0)
  ok(CATEGORY_RANK.user < CATEGORY_RANK.project, 'user before project')
  ok(CATEGORY_RANK.project < CATEGORY_RANK.plugin, 'project before plugin')
  ok(CATEGORY_RANK.plugin < CATEGORY_RANK.bundled, 'plugin before bundled')
  ok(CATEGORY_RANK.bundled < CATEGORY_RANK.unknown, 'bundled before unknown')
})

/**
 * Every React hook the file calls must be destructured from `React`.
 *
 * The loader above never renders the component, so a hook that is used but not
 * destructured would only fail in the real browser — with a blank panel and no
 * clue in the console. This static check closes that gap: it reads the source
 * and compares the hooks called against the names pulled off `React`.
 */
function auditHooks(source) {
  const destructure = /const\s*\{([^}]+)\}\s*=\s*React/.exec(source)
  const declared = new Set(
    destructure
      ? destructure[1].split(',').map(part => part.trim()).filter(Boolean)
      : [],
  )
  // Hook names start with `use` followed by a capital letter.
  const called = new Set()
  const callPattern = /\b(use[A-Z][A-Za-z0-9]*)\s*\(/g
  let match
  while ((match = callPattern.exec(source)) !== null) called.add(match[1])
  // `React.useX(...)` is fine without destructuring.
  const qualified = new Set()
  const qualifiedPattern = /\bReact\.(use[A-Z][A-Za-z0-9]*)\s*\(/g
  while ((match = qualifiedPattern.exec(source)) !== null) qualified.add(match[1])
  const missing = [...called].filter(name => !declared.has(name) && !qualified.has(name))
  return { declared: [...declared], called: [...called], missing }
}

test('every hook the page calls is destructured from React', () => {
  const audit = auditHooks(readFileSync(SRC, 'utf8'))
  ok(audit.called.length > 0, 'the source calls at least one hook')
  equal(audit.missing, [])
})

test('the hook audit catches a missing destructure', () => {
  // Guard the guard: prove the check fails when a hook is used but not pulled
  // off React, which is exactly the bug that blanked the panel.
  const broken = "const React = require('react')\nconst { useState } = React\nuseRef(false)\n"
  equal(auditHooks(broken).missing, ['useRef'])
})

test('the page renders without throwing', () => {
  // A static load proves nothing about the component body: the missing `useRef`
  // only failed when the function actually ran, and the panel went blank with no
  // console clue. Rendering it here turns that class of bug into a test failure.
  ok(typeof moduleValue.SkillManagerPage === 'function', 'the component is exported')
  const tree = moduleValue.SkillManagerPage()
  ok(tree !== null && tree !== undefined, 'render returned a tree')
})

/* ------------------------------------------------------------------ *
 * Markdown rendering (the README panel)
 * ------------------------------------------------------------------ */

const { renderMarkdown } = moduleValue
const h = (type, props, ...children) => ({ type, props, children })

/** Flatten a rendered tree to its text, for assertions. */
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}

test('markdown renders a heading as a heading element', () => {
  const tree = renderMarkdown('## 功能', h)
  equal(tree.length, 1)
  equal(tree[0].type, 'h3')
  equal(textOf(tree[0]), '功能')
})

test('markdown renders a table with header and body rows', () => {
  const md = ['| 功能 | 说明 |', '|---|---|', '| 列表 | 看技能 |', '| 删除 | 删技能 |'].join('\n')
  const tree = renderMarkdown(md, h)
  const table = tree[0].children[0]
  equal(table.type, 'table')
  equal(table.children[0].children[0].type, 'tr', 'header row')
  equal(table.children[1].children.length, 2, 'two body rows')
})

test('markdown renders a fenced code block', () => {
  const md = ['```', 'pnpm add x', '```'].join('\n')
  const tree = renderMarkdown(md, h)
  equal(tree[0].type, 'pre')
  ok(textOf(tree[0]).includes('pnpm add x'), 'code text preserved')
})

test('markdown renders bullet lists', () => {
  const md = ['- 第一', '- 第二'].join('\n')
  const tree = renderMarkdown(md, h)
  equal(tree[0].type, 'ul')
  equal(tree[0].children.length, 2)
})

test('markdown renders inline code and bold', () => {
  const tree = renderMarkdown('用 `pnpm` 安装 **技能**', h)
  const paragraph = tree[0]
  const kinds = paragraph.children.filter(child => typeof child === 'object').map(child => child.type)
  ok(kinds.includes('code'), 'inline code rendered')
  ok(kinds.includes('strong'), 'bold rendered')
})

test('markdown renders a plain paragraph', () => {
  const tree = renderMarkdown('就是一段话。', h)
  equal(tree[0].type, 'p')
  equal(textOf(tree[0]), '就是一段话。')
})

test('markdown handles empty input', () => {
  equal(renderMarkdown('', h).length, 0)
  equal(renderMarkdown(undefined, h).length, 0)
})

test('markdown renders the real README without throwing', () => {
  // The shipped README is the actual input; a parser that chokes on it would
  // leave the help panel empty.
  const real = readFileSync(join(__dirname, '..', 'packages', 'skill-manager', 'README.md'), 'utf8')
  const tree = renderMarkdown(real, h)
  ok(tree.length > 10, 'produced many blocks')
  const text = textOf(tree)
  ok(text.includes('技能管理'), 'content survives rendering')
})

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

console.log('')
if (fail > 0) {
  for (const [name, error] of failures) {
    console.log(`FAIL ${name}`)
    console.log(`     ${error && error.message ? error.message : error}`)
  }
}
console.log(`==== skill-manager client: ${pass} passed, ${fail} failed ====`)
process.exitCode = fail === 0 ? 0 : 1
