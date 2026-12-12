// Offline unit test for verify-new pure logic (semver / rule engine / report).
// Loads index.js in a vm with the schemastery import stubbed and export
// keywords stripped, then exercises the pure functions.
const fs = require('node:fs')
const vm = require('node:vm')
const { resolve: realResolve, sep: realSep } = require('node:path')

const SRC = 'D:\\obj\\dsh-mod-sel\\packages\\verify-new\\index.js'
let code = fs.readFileSync(SRC, 'utf8')
code = code.replace(/import z from '@deepseek-ai\/schemastery'/, 'const z = new Proxy({}, { get: () => (...a) => z })')
code = code.replace(/import \{ readFile, writeFile, mkdir \} from 'node:fs\/promises'/, 'const readFile = () => Promise.reject(new Error("no fs")); const writeFile = () => Promise.reject(new Error("no fs")); const mkdir = () => Promise.reject(new Error("no fs"))')
code = code.replace(/import \{ readFileSync \} from 'node:fs'/, 'const readFileSync = () => { throw new Error("no fs") }')
code = code.replace(/import \{ join, dirname, resolve, sep \} from 'node:path'/, 'const join = (...a) => a.join("/"); const dirname = (p) => p.replace(/[\\/][^\\/]+$/, ""); const resolve = __resolve; const sep = __sep')
code = code.replace(/import \{ spawn \} from 'node:child_process'/, 'const spawn = () => { throw new Error("no spawn in test") }')
code = code.replace(/import \{ createHash \} from 'node:crypto'/, 'const createHash = () => ({ update: () => ({ digest: () => "hash" }) })')
code = code.replace(/import \{ fileURLToPath \} from 'node:url'/, 'const fileURLToPath = (u) => u')
code = code.replace(/export const /g, 'const ')
code = code.replace(/export function /g, 'function ')
code = code.replace(/fileURLToPath\(import\.meta\.url\)/g, '"D:\\\\x"')

const sandbox = {
  console, setTimeout, clearTimeout, Date, Math, JSON, Map, Set, Object, Array,
  String, Number, RegExp, Buffer, process, AbortController,
  fetch: () => Promise.reject(new Error('no network in test')),
  __resolve: realResolve,
  __sep: realSep,
}
vm.createContext(sandbox)
vm.runInContext(code, sandbox)

const { parseSemver, cmpSemver, satisfiesRange, classifyVerdict, renderReport, parseJsonBlock, isInsideReportsDir } = sandbox

let pass = 0, fail = 0
function eq(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) { pass++; console.log('PASS ' + name) }
  else { fail++; console.log('FAIL ' + name + ' got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)) }
}

// ---- semver ----
eq('parseSemver basic', parseSemver('1.2.3'), { major: 1, minor: 2, patch: 3, pre: null })
eq('parseSemver pre', parseSemver('1.2.3-rc.1'), { major: 1, minor: 2, patch: 3, pre: 'rc.1' })
eq('parseSemver invalid', parseSemver('abc'), null)
eq('cmpSemver patch', cmpSemver('1.2.3', '1.2.4'), -1)
eq('cmpSemver minor', cmpSemver('1.2.3', '1.3.0'), -1)
eq('cmpSemver major', cmpSemver('1.2.3', '2.0.0'), -1)
eq('cmpSemver pre', cmpSemver('1.2.3-rc.1', '1.2.3'), -1)
eq('cmpSemver equal', cmpSemver('1.2.3', '1.2.3'), 0)

// ---- satisfiesRange ----
eq('range ge-lt', satisfiesRange('0.2.2-rc.5', '>=0.2.2-0 <0.3.0'), true)
eq('range too-old', satisfiesRange('0.1.0', '>=0.2.2-0 <0.3.0'), false)
eq('range too-new', satisfiesRange('0.3.0', '>=0.2.2-0 <0.3.0'), false)
eq('range empty', satisfiesRange('1.0.0', ''), true)
eq('range caret', satisfiesRange('0.2.9', '^0.2.0'), true)
eq('range caret-major', satisfiesRange('1.0.0', '^0.2.0'), false)

// ---- classifyVerdict ----
eq('verdict none', classifyVerdict('1.0.0', '1.0.0', null).verdict, 'none')
eq('verdict major', classifyVerdict('1.0.0', '2.0.0', { ok: true }).verdict, 'sug')
eq('verdict minor', classifyVerdict('1.0.0', '1.1.0', { ok: true }).verdict, 'sug')
eq('verdict patch', classifyVerdict('1.0.0', '1.0.1', { ok: true }).verdict, 'opt')
eq('verdict prerelease', classifyVerdict('1.0.0', '1.1.0-beta.1', { ok: true }).verdict, 'hold')
eq('verdict engine-block', classifyVerdict('1.0.0', '1.1.0', { ok: false, note: 'x' }).verdict, 'hold')
eq('verdict fail', classifyVerdict('1.0.0', null, null).verdict, 'fail')
eq('verdict latest-older-is-none', classifyVerdict('0.2.2-rc.3', '0.1.6-alpha.1', null).verdict, 'none')
eq('verdict engine-unknown-not-block', classifyVerdict('1.0.0', '1.1.0', { ok: null }).verdict, 'sug')

// ---- parseJsonBlock ----
eq('json plain', parseJsonBlock('{"a":1}'), { a: 1 })
eq('json fenced', parseJsonBlock('```json\n{"a":2}\n```'), { a: 2 })
eq('json embedded', parseJsonBlock('pre {"a":3} post'), { a: 3 })
eq('json invalid', parseJsonBlock('no json here'), null)

// ---- isInsideReportsDir (open-route path confinement) ----
const ROOT = 'D:\\obj\\dsh-mod-sel\\reports'
eq('inside root file', isInsideReportsDir('D:\\obj\\dsh-mod-sel\\reports\\r.md', ROOT), true)
eq('inside root dir', isInsideReportsDir('D:\\obj\\dsh-mod-sel\\reports\\sub', ROOT), true)
eq('root itself', isInsideReportsDir(ROOT, ROOT), true)
eq('outside root', isInsideReportsDir('D:\\obj\\dsh-mod-sel\\secret.md', ROOT), false)
eq('traversal escapes', isInsideReportsDir('D:\\obj\\dsh-mod-sel\\reports\\..\\secret.md', ROOT), false)
eq('different drive', isInsideReportsDir('C:\\other\\file.md', ROOT), false)

// ---- renderReport ----
const rows = [
  { name: 'p1', current: '1.0.0', latest: '1.0.1', source: 'npm', verdict: 'opt', reason: '补丁', engine: { dsh: '>=0.2.2-0 <0.3.0', ok: true }, changelog: '## 1.0.1\nfix', description: 'p1 的主要功能描述', modified: { modified: false, note: '与官方版本一致' } },
  { name: 'p2', current: '1.0.0', latest: '2.0.0', source: 'npm', verdict: 'sug', reason: '主版本', engine: { dsh: '>=0.3.0', ok: false, note: '要求 0.3' }, changelog: '## 2.0.0\nbreaking', error: null, description: 'p2 原始描述', modified: { modified: true, note: '本机打过补丁' }, ai: { parsed: { feature: 'p2 AI 中文功能说明', verdict: '暂缓', changelogSummary: 'p2 AI 中文升级日志总结', reasons: ['需先升级宿主'], risks: ['升级后需重新应用本地补丁'], summary: '暂时不要升级' } } },
  // no newer version: must appear only in the summary, never in the detail section
  { name: 'p3', current: '1.0.0', latest: '1.0.0', source: 'npm', verdict: 'none', reason: '已是最新版本', engine: null, changelog: null, description: 'p3 描述', modified: null },
]
const md = renderReport(rows, '2026-12-10T00:00:00.000Z', '0.2.2-rc.5')
const detailPart = md.slice(md.indexOf('## 逐插件说明'))
eq('report has title', md.includes('# 插件验新报告'), true)
eq('report summary row with modified', md.includes('| p1 | 1.0.0 → 1.0.1 | 可选升级 | 未分析 | 补丁 | 未修改 |'), true)
eq('report summary marks modified', md.includes('| p2 | 1.0.0 → 2.0.0 | 建议升级 | 暂缓 | 暂时不要升级 | 已修改 |'), true)
eq('report has engine block', md.includes('engines.dsh'), true)
eq('report has changelog', md.includes('## 1.0.1'), true)
eq('report headline conclusion', md.includes('本次扫描 3 个插件，2 个有新版本'), true)
eq('report says only updated expanded', md.includes('1 个建议升级'), true)
eq('report per-plugin heading p1', detailPart.includes('### p1'), true)
eq('report per-plugin heading p2', detailPart.includes('### p2'), true)
eq('no-update plugin absent from detail', detailPart.includes('p3'), false)
eq('has 主要功能 section', detailPart.includes('**主要功能**'), true)
eq('has 升级建议 section', detailPart.includes('**升级建议**'), true)
eq('has 日志升级总结 section', detailPart.includes('**插件日志升级总结**'), true)
eq('AI Chinese feature wins', detailPart.includes('p2 AI 中文功能说明'), true)
eq('AI Chinese changelog summary wins', detailPart.includes('p2 AI 中文升级日志总结'), true)
eq('raw description not used when AI feature present', detailPart.includes('p2 原始描述'), false)
eq('AI verdict used', detailPart.includes('暂缓'), true)
eq('AI risks used', detailPart.includes('升级后需重新应用本地补丁'), true)
eq('fallback rule verdict when no AI', detailPart.includes('规则引擎初判'), true)
// AI failure must be visible in the report with the concrete reason
const failRows = [{
  name: 'failP', current: '1.0.0', latest: '2.0.0', source: 'npm', verdict: 'sug', reason: '主版本',
  changelog: null, description: 'desc', modified: null,
  ai: { error: 'timeout: 模型调用超过 120000 ms' },
}]
const failMd = renderReport(failRows, 'x', '0.2.2')
eq('AI failure shown in report', failMd.includes('AI 深度分析失败'), true)
eq('AI failure reason shown', failMd.includes('timeout: 模型调用超过 120000 ms'), true)
eq('report marks modified note', detailPart.includes('本机打过补丁'), true)
eq('changelog raw collapsible', detailPart.includes('<details>'), true)
// A parsed AI result without a recognized verdict must never print `undefined`
// in either the summary table or the detail block; the rule engine wins.
const noVerdictRows = [{
  name: 'driftP', current: '1.0.0', latest: '1.1.0', source: 'npm', verdict: 'sug', reason: '次版本升级',
  changelog: '## 1.1.0', description: 'desc', modified: null,
  ai: { parsed: { feature: '功能', changelogSummary: '总结', summary: '结论' } },
}]
const driftMd = renderReport(noVerdictRows, 'x', '0.2.2')
eq('no undefined in report', driftMd.includes('undefined'), false)
eq('AI verdict falls back to rule label', driftMd.includes('建议升级（规则初判）'), true)

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====')
process.exit(fail > 0 ? 1 : 0)
