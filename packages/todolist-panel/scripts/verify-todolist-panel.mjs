#!/usr/bin/env node
/** Pure Host logic verification for dsh-todolist-panel (uses a temp fixture). */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  applyWrite, beijingNow, isoWeekKey, nextTaskId, parseDay, parseTodolist,
  sortTasks, validateText, applyWrites,
  parseOnlineDocs, applyOnlineDocWrite, applyOnlineDocAdd, applyOnlineDocDelete,
  renderTemplate, DEFAULT_FILE_NAME,
} from '../src/host/store.js'
import { weeklyDueAt } from '../src/host/backup.js'
import { ensureWeeklyBackup, tempBackup, weeklyName } from '../src/host/backup.js'
import { fastInterpret, interpretChat, reanalyzeChat, resolveChineseDate } from '../src/host/chat.js'
import { appendAnalysisError, ERROR_LOG_NAME } from '../src/host/error-log.js'
import { computeStats, renderReport, reportFileName, resolveRange } from '../src/host/report.js'

const FIXTURE = `# 待办事项清单 (Todolist)

## 任务记录

| 任务ID | 任务描述 | 生成时间 | 计划完成时间 | 截止时间 | 项目归属客户 | 状态 | 完成时间 | 完成方法 | 备注 |
| ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- |
| T001 | 已完成的任务 | 2026-12-01 09:00 | 2026-12-02 18:00 | 2026-12-02 23:59 | 甲项目 | 已完成 | 2026-12-02 15:00 | 邮件 | 备注一 |
| T002 | 逾期的任务 | 2026-11-18 09:44 | 2026-12-04 18:00 | 2026-12-04 23:59 | 乙项目 | 待处理 | | | 备注二 |
| T003 | 无截止的任务 | 2026-12-10 11:00 | - | - | 丙项目 | 待处理 | | | 备注三 |

## 使用指南

> 最后更新: 2026-12-10 11:00（北京时间）
`

let passed = 0
const pending = []
function test(name, fn) {
  try {
    const result = fn()
    if (result && typeof result.then === 'function') {
      pending.push(result.then(() => { passed++ }, (error) => {
        console.error(`FAIL ${name}: ${error.message}`)
        process.exitCode = 1
      }))
    } else passed++
  } catch (error) {
    console.error(`FAIL ${name}: ${error.message}`)
    process.exitCode = 1
  }
}

const now = { date: '2026-12-26', time: '2026-12-26 14:30', stamp: '20261226_143000', weekday: 6, hour: 14, isoWeek: '2026-W52' }

test('isoWeekKey', () => {
  assert.equal(isoWeekKey('2026-12-26'), '2026-W52')
  assert.equal(isoWeekKey('2026-01-01'), '2026-W01')
  assert.equal(isoWeekKey('2027-01-01'), '2026-W53')
})

test('parseTodolist 10 fields', () => {
  const p = parseTodolist(FIXTURE)
  assert.equal(p.tasks.length, 3)
  assert.equal(p.tasks[0].description, '已完成的任务')
  assert.equal(p.tasks[1].project, '乙项目')
  assert.equal(p.tasks[2].deadline, '-')
  assert.equal(validateText(FIXTURE).ok, true)
  assert.equal(nextTaskId(p.tasks), 'T004')
})

test('urgency sort', () => {
  const active = parseTodolist(FIXTURE).tasks.filter(t => !['已完成', '已关闭'].includes(t.status))
  const sorted = sortTasks(active, now)
  assert.deepEqual(sorted.map(t => t.id), ['T002', 'T003'])
  assert.equal(sorted[0].group, 'overdue')
  assert.equal(sorted[0].overdueDays, 22)
})

test('create update closes and keeps 12 cells', () => {
  const p = parseTodolist(FIXTURE)
  const created = applyWrite(p, 'create', {
    description: '湖北新华投标资料准备', deadline: '2026-12-30 23:59', project: '湖北新华',
  }, now)
  assert.equal(created.affectedId, 'T004')
  assert.equal(validateText(created.text).ok, true)
  const after = parseTodolist(created.text)
  assert.equal(after.tasks.length, 4)
  assert.equal(after.tasks[3].description, '湖北新华投标资料准备')
  assert.ok(created.text.includes(`> 最后更新: ${now.time}（北京时间）`))
  // update status to 已完成 fills completedAt
  const done = applyWrite(after, 'update', { id: 'T004', status: '已完成' }, now)
  assert.equal(parseTodolist(done.text).tasks[3].completedAt, now.time)
  // close
  const closed = applyWrite(parseTodolist(done.text), 'close', { id: 'T004' }, now)
  assert.equal(parseTodolist(closed.text).tasks[3].status, '已关闭')
})

test('create requires deadline', () => {
  assert.throws(() => applyWrite(parseTodolist(FIXTURE), 'create', { description: 'x' }, now), /截止时间/)
})

test('resolveChineseDate Beijing', () => {
  assert.equal(resolveChineseDate('今天', now), '2026-12-26 23:59')
  assert.equal(resolveChineseDate('下周三', now), '2026-12-30 23:59')
  assert.equal(resolveChineseDate('本周日', now), '2026-12-27 23:59')
  assert.equal(resolveChineseDate('2027-01-05', now), '2027-01-05 23:59')
  assert.equal(resolveChineseDate('12-31', now), '2026-12-31 23:59')
  assert.equal(parseDay(resolveChineseDate('下周五', now)), '2027-01-01')
})

test('chat deterministic fallback (no model)', async () => {
  const tasks = parseTodolist(FIXTURE).tasks
  const ctx = { get: () => undefined }
  const ask = await interpretChat({ text: '新增：湖北新华投标资料准备', tasks, ctx, now })
  assert.equal(ask.intent, 'ask')
  assert.equal(ask.draft.action, 'create')
  assert.equal(ask.draft.missing[0], '截止时间')
  const filled = await interpretChat({ text: '下周三', tasks, draft: ask.draft, ctx, now })
  assert.equal(filled.intent, 'confirm')
  assert.equal(filled.draft.fields.deadline, '2026-12-30 23:59')
  const write = await interpretChat({ text: '确认写入', tasks, draft: filled.draft, ctx })
  assert.equal(write.intent, 'write')
  assert.equal(write.draft.fields.description, '湖北新华投标资料准备')
  const status = await interpretChat({ text: 'T002 已完成', tasks, ctx })
  assert.equal(status.intent, 'confirm')
  assert.equal(status.draft.fields.status, '已完成')
  const append = await interpretChat({ text: '给 T002 备注加：已电话确认', tasks, ctx })
  assert.equal(append.intent, 'confirm')
  assert.equal(append.draft.fields.noteAppend, '已电话确认')
  const appended = applyWrite(parseTodolist(FIXTURE), append.draft.action, append.draft.fields, now)
  assert.match(parseTodolist(appended.text).tasks[1].note, /备注二；已电话确认/)
})

test('fast path: replace note + next Friday date (no model call)', async () => {
  const ctx = { get: () => { throw new Error('model must not be called') } }
  const tasks = parseTodolist(FIXTURE).tasks
  const r = await interpretChat({
    text: '把 T002 的备注改成 我填写的内容，截止改到下周五 1月1日', tasks, ctx, now,
  })
  assert.equal(r.intent, 'confirm')
  assert.equal(r.draft.action, 'update')
  assert.equal(r.draft.fields.note, '我填写的内容')
  assert.equal(r.draft.fields.noteAppend, undefined)
  assert.equal(r.draft.fields.deadline, '2027-01-01 23:59')
  const written = applyWrite(parseTodolist(FIXTURE), r.draft.action, r.draft.fields, now)
  assert.equal(parseTodolist(written.text).tasks[1].note, '我填写的内容')
  assert.equal(parseTodolist(written.text).tasks[1].deadline, '2027-01-01 23:59')
  assert.equal(resolveChineseDate('下周五 1月1日', now), '2027-01-01 23:59')
})

test('fast path: append vs replace note', () => {
  const tasks = parseTodolist(FIXTURE).tasks
  const append = fastInterpret('给 T002 备注加：补充说明', tasks, now)
  assert.equal(append.draft.fields.noteAppend, '补充说明')
  assert.equal(append.draft.fields.note, undefined)
  const replace = fastInterpret('T002 备注改为：新的备注', tasks, now)
  assert.equal(replace.draft.fields.note, '新的备注')
  assert.equal(replace.draft.fields.noteAppend, undefined)
})

test('exact user case: T073 free-text note + 下周末 -> next Friday', () => {
  const ctx = { get: () => { throw new Error('model must not be called') } }
  const tasks = parseTodolist(FIXTURE).tasks
  assert.equal(resolveChineseDate('下周末', now), '2027-01-01 23:59')
  const r = fastInterpret('T002 目前已经提高整体方案等甲方验收，截止时间改成下周末', tasks, now)
  assert.equal(r.intent, 'confirm')
  assert.equal(r.draft.fields.note, '目前已经提高整体方案等甲方验收')
  assert.equal(r.draft.fields.deadline, '2027-01-01 23:59')
  assert.equal(r.draft.fields.noteAppend, undefined)
})

test('exact user case: a multi-clause note is kept whole', () => {
  const tasks = parseTodolist(FIXTURE).tasks
  // A note value runs until the next field keyword, so every comma inside it
  // survives. This is the case that used to lose「需要提供中启、耀欣的报价单据」
  // and stop at the first 「，」.
  const note = 'PPT已精简完毕，需要提供中启、耀欣的报价单据'
  const r = fastInterpret(`T002 修改备注：${note}，截止时间调整到12月31日`, tasks, now)
  assert.equal(r.intent, 'confirm')
  assert.equal(r.draft.fields.note, note)
  assert.equal(r.draft.fields.noteAppend, undefined)
  assert.equal(r.draft.fields.deadline, '2026-12-31 23:59')
  const written = applyWrite(parseTodolist(FIXTURE), r.draft.action, r.draft.fields, now)
  assert.equal(parseTodolist(written.text).tasks[1].note, note)

  // The same note without a comma before the deadline clause.
  const spaced = fastInterpret(`T002 修改备注：${note} 截止时间调整到12月31日`, tasks, now)
  assert.equal(spaced.draft.fields.note, note)
  assert.equal(spaced.draft.fields.deadline, '2026-12-31 23:59')

  // 「备注加：」appends the whole multi-clause text, never just the first clause.
  const appended = fastInterpret(`给 T002 备注加：${note}，明天再催一次`, tasks, now)
  assert.equal(appended.draft.fields.noteAppend, `${note}，明天再催一次`)
  assert.equal(appended.draft.fields.note, undefined)

  // Words that merely contain a field keyword must not split the note.
  const keyword = fastInterpret('T002 备注改成 状态机设计文档与项目里程碑', tasks, now)
  assert.equal(keyword.draft.fields.note, '状态机设计文档与项目里程碑')
  assert.equal(keyword.draft.fields.status, undefined)
  assert.equal(keyword.draft.fields.project, undefined)

  // A deadline written before the note still splits off cleanly.
  const reordered = fastInterpret('T002 截止时间改到12月31日，备注改成 报价单还没齐', tasks, now)
  assert.equal(reordered.draft.fields.deadline, '2026-12-31 23:59')
  assert.equal(reordered.draft.fields.note, '报价单还没齐')
})

test('multi-task batch: one utterance updates 4 tasks atomically', () => {
  const ctx = { get: () => { throw new Error('model must not be called') } }
  const text = [
    '| T073 | 任务73 | 2026-07-31 | 2026-08-14 18:00 | 2026-08-14 23:59 | 湖南新华 | 待处理 | | | 旧备注 |',
    '| T105 | 任务105 | 2026-11-18 | 2026-12-04 18:00 | 2026-12-04 23:59 | 河北 | 待处理 | | | 备注 |',
    '| T106 | 任务106 | 2026-11-30 | 2026-12-04 18:00 | 2026-12-04 23:59 | 江西 | 待处理 | | | 备注 |',
    '| T107 | 任务107 | 2026-11-30 | 2026-12-04 18:00 | 2026-12-04 23:59 | 湖南 | 待处理 | | | 备注 |',
  ].join('\n')
  const tasks = parseTodolist(text).tasks
  const r = fastInterpret('t073 已经提交报告等甲方确认，截止时间改在下周末 t105 上周五已经完成 t106 截止日期改在下周末 t107 截止时间改在下周末', tasks, now)
  assert.equal(r.intent, 'confirm')
  assert.equal(r.drafts.length, 4)
  assert.deepEqual(r.drafts.map(d => d.taskId), ['T073', 'T105', 'T106', 'T107'])
  assert.equal(r.drafts[0].fields.note, '已经提交报告等甲方确认')
  assert.equal(r.drafts[0].fields.deadline, '2027-01-01 23:59')
  assert.equal(r.drafts[1].fields.status, '已完成')
  assert.equal(r.drafts[2].fields.deadline, '2027-01-01 23:59')
  assert.equal(r.drafts[3].fields.deadline, '2027-01-01 23:59')
  const written = applyWrites(parseTodolist(text), r.drafts.map(d => ({ action: d.action, fields: d.fields })), now)
  assert.deepEqual(written.affectedIds, ['T073', 'T105', 'T106', 'T107'])
  const after = parseTodolist(written.text).tasks
  assert.equal(after[0].note, '已经提交报告等甲方确认')
  assert.equal(after[0].deadline, '2027-01-01 23:59')
  assert.equal(after[1].status, '已完成')
  assert.equal(after[1].completedAt, now.time)
  assert.equal(after[2].deadline, '2027-01-01 23:59')
  assert.equal(after[3].deadline, '2027-01-01 23:59')
})

test('glued IDs (no separator before Txxx) still split into 4 tasks', () => {
  const ctx = { get: () => { throw new Error('model must not be called') } }
  const text = [
    '| T073 | 任务73 | 2026-07-31 | 2026-08-14 18:00 | 2026-08-14 23:59 | 湖南新华 | 待处理 | | | 旧备注 |',
    '| T105 | 任务105 | 2026-11-18 | 2026-12-04 18:00 | 2026-12-04 23:59 | 河北 | 待处理 | | | 备注 |',
    '| T106 | 任务106 | 2026-11-30 | 2026-12-04 18:00 | 2026-12-04 23:59 | 江西 | 待处理 | | | 备注 |',
    '| T107 | 任务107 | 2026-11-30 | 2026-12-04 18:00 | 2026-12-04 23:59 | 湖南 | 待处理 | | | 备注 |',
  ].join('\n')
  const tasks = parseTodolist(text).tasks
  const r = fastInterpret('t073 已经提交报告等甲方确认，截止时间改在下周末t105 上周五已经完成t106 截止日期改在下周末t107 截止时间改在下周末', tasks, now)
  assert.equal(r.intent, 'confirm')
  assert.equal(r.drafts.length, 4)
  assert.deepEqual(r.drafts.map(d => d.taskId), ['T073', 'T105', 'T106', 'T107'])
  assert.equal(r.drafts[0].fields.note, '已经提交报告等甲方确认')
  assert.equal(r.drafts[0].fields.deadline, '2027-01-01 23:59')
  assert.equal(r.drafts[0].fields.status, undefined)
  assert.equal(r.drafts[1].fields.status, '已完成')
  assert.equal(r.drafts[2].fields.deadline, '2027-01-01 23:59')
  assert.equal(r.drafts[3].fields.deadline, '2027-01-01 23:59')
})

test('mixed 4 edits + 1 new task in one utterance', () => {
  const ctx = { get: () => { throw new Error('model must not be called') } }
  const text = [
    '| T073 | 任务73 | 2026-07-31 | 2026-08-14 18:00 | 2026-08-14 23:59 | 湖南新华 | 待处理 | | | 旧备注 |',
    '| T105 | 任务105 | 2026-11-18 | 2026-12-04 18:00 | 2026-12-04 23:59 | 河北 | 待处理 | | | 备注 |',
    '| T106 | 任务106 | 2026-11-30 | 2026-12-04 18:00 | 2026-12-04 23:59 | 江西 | 待处理 | | | 备注 |',
    '| T107 | 任务107 | 2026-11-30 | 2026-12-04 18:00 | 2026-12-04 23:59 | 湖南 | 待处理 | | | 备注 |',
  ].join('\n')
  const tasks = parseTodolist(text).tasks
  const s = 't073已经提交报告等甲方确认，截止时间改在下周末t105上周五已经完成t106截止日期改在下周末t107截止时\n间改在下周末 增加一个新任务 甘肃新华项目 整理数据中心汇报资料及ai能力汇报资料，1月9号汇报  截止时间1月6号前'
  const r = fastInterpret(s, tasks, now)
  assert.equal(r.intent, 'confirm')
  assert.equal(r.drafts.length, 5)
  assert.deepEqual(r.drafts.map(d => d.action), ['update', 'update', 'update', 'update', 'create'])
  assert.equal(r.drafts[0].fields.note, '已经提交报告等甲方确认')
  assert.equal(r.drafts[0].fields.deadline, '2027-01-01 23:59')
  assert.equal(r.drafts[0].fields.status, undefined)
  assert.equal(r.drafts[1].fields.status, '已完成')
  assert.equal(r.drafts[3].fields.deadline, '2027-01-01 23:59')
  const created = r.drafts[4].fields
  assert.equal(created.description, '整理数据中心汇报资料及ai能力汇报资料')
  assert.equal(created.project, '甘肃新华项目')
  assert.equal(created.deadline, '2027-01-06 23:59')
  assert.equal(created.note, '1月9号汇报')
  const written = applyWrites(parseTodolist(text), r.drafts.map(d => ({ action: d.action, fields: d.fields })), now)
  assert.deepEqual(written.affectedIds, ['T073', 'T105', 'T106', 'T107', 'T108'])
  const after = parseTodolist(written.text).tasks
  assert.equal(after[4].description, '整理数据中心汇报资料及ai能力汇报资料')
  assert.equal(after[4].deadline, '2027-01-06 23:59')
})

test('online docs: parse 3-column table, normalize to 5 columns, mark status & note', () => {
  const docText = `## 工作量在线表

| 项目 | 链接 | 说明 |
| ---- | ---- | ---- |
| 湖南新华ERP工作管理 | [腾讯文档](https://docs.qq.com/sheet/DWUFVYnJQeEVld2VU?tab=2tklth) | 湖南现场ERP工作量记录 |
| 网格化项目计划 | [腾讯文档](https://docs.qq.com/sheet/DTXZNQmFmQUNiWHdQ?tab=3akyu3) | 网格化项目计划（计划管理） |

> 最后更新: 2026-11-30 13:13（北京时间）
`
  const parsed = parseOnlineDocs(docText)
  assert.equal(parsed.docs.length, 2)
  assert.equal(parsed.docs[0].status, '持续跟踪中')
  assert.equal(parsed.docs[0].url, 'https://docs.qq.com/sheet/DWUFVYnJQeEVld2VU?tab=2tklth')
  const r1 = applyOnlineDocWrite(docText, parsed.docs[1].url, { status: '已完结' }, now)
  assert.equal(r1.docs[0].status, '持续跟踪中')
  assert.equal(r1.docs[1].status, '已完结')
  assert.match(r1.text, /\| 项目 \| 链接 \| 说明 \| 状态 \| 备注 \|/)
  const r2 = applyOnlineDocWrite(r1.text, parsed.docs[0].url, { note: '每周五更新' }, now)
  assert.equal(r2.docs[0].note, '每周五更新')
  assert.equal(r2.docs[1].status, '已完结')
  assert.equal(r2.docs[1].note, '')
  assert.equal(parseOnlineDocs(r2.text).docs.length, 2)
  assert.throws(() => applyOnlineDocWrite(r2.text, parsed.docs[0].url, { status: '非法' }, now), /非法/)
})

test('online docs: add and delete rows in table form', () => {
  const docText = `## 工作量在线表

| 项目 | 链接 | 说明 | 状态 | 备注 |
| ---- | ---- | ---- | ---- | ---- |
| 甲项目 | [腾讯文档](https://docs.qq.com/sheet/AAA) | 说明甲 | 持续跟踪中 |  |

> 最后更新: 2026-11-30 13:13（北京时间）
`
  const added = applyOnlineDocAdd(docText, {
    project: '甘肃新华项目', url: 'https://docs.qq.com/sheet/DXYZ?tab=1',
    desc: '数据中心汇报资料', status: '待启动', note: '1月9号汇报',
  }, now)
  assert.equal(added.docs.length, 2)
  assert.equal(added.docs[1].project, '甘肃新华项目')
  assert.equal(added.docs[1].status, '待启动')
  assert.equal(added.docs[1].note, '1月9号汇报')
  assert.throws(() => applyOnlineDocAdd(added.text, { project: '重复', url: 'https://docs.qq.com/sheet/DXYZ?tab=1' }, now), /已在表格中/)
  const deleted = applyOnlineDocDelete(added.text, 'https://docs.qq.com/sheet/AAA', now)
  assert.equal(deleted.docs.length, 1)
  assert.equal(deleted.docs[0].project, '甘肃新华项目')
  assert.equal(parseTodolist(deleted.text).tasks.length, 0)
})

test('weekly backup time is configurable', () => {
  // 2026-12-26 is Saturday; Monday of that week is 2026-12-21.
  assert.equal(new Date(weeklyDueAt(now, 1, 9, 0)).toISOString(), '2026-12-21T01:00:00.000Z')
  assert.equal(new Date(weeklyDueAt(now, 5, 18, 30)).toISOString(), '2026-12-25T10:30:00.000Z')
})

test('empty-ledger template is valid and immediately usable', () => {
  assert.equal(DEFAULT_FILE_NAME, 'todolist.md')
  const text = renderTemplate(now)
  // Structurally valid: no task rows, so nothing for validateText to reject.
  assert.equal(validateText(text).ok, true)
  const parsed = parseTodolist(text)
  assert.equal(parsed.tasks.length, 0)
  // Every section the plugin reads or writes must already exist.
  for (const heading of [
    '# 待办事项清单 (Todolist)', '## 数据记录规则', '## 日期计算校验清单',
    '## 表格说明', '## 任务记录', '## 工作量在线表', '## 使用指南', '## 备份记录',
  ]) assert.ok(text.includes(heading), `template missing ${heading}`)
  // The 10-column task header must match the real ledger's 12-cell rows.
  const header = text.split('\n').find(l => l.startsWith('| 任务ID |'))
  assert.equal(header.split('|').length, 12)
  // Online-docs table is parseable from the start.
  const docs = parseOnlineDocs(text)
  assert.ok(docs.headerIndex >= 0 && docs.sepIndex >= 0)
  assert.equal(docs.docs.length, 0)
  // Timestamp is written in Beijing time.
  assert.ok(text.includes(`> 最后更新: ${now.time}（北京时间）`))
})

test('a task can be written into the generated template', () => {
  const text = renderTemplate(now)
  const parsed = parseTodolist(text)
  const out = applyWrites(parsed, [{
    action: 'create',
    fields: {
      description: '第一条任务', deadline: '2026-12-31 23:59',
      project: '测试项目', status: '待处理',
    },
  }], now)
  const check = parseTodolist(out.text)
  assert.equal(check.tasks.length, 1)
  assert.equal(check.tasks[0].id, 'T001')
  assert.equal(check.tasks[0].project, '测试项目')
  assert.equal(validateText(out.text).ok, true)
  // The generated row keeps the 12-cell shape.
  const row = out.text.split('\n').find(l => l.startsWith('| T001 |'))
  assert.equal(row.split('|').length, 12)
})

test('create with "新增任务" prefix and mid-sentence date keeps full description', () => {
  const sunday = { date: '2026-12-27', time: '2026-12-27 02:37', stamp: '20261227_023700', weekday: 7, hour: 2, isoWeek: '2026-W52' }
  const r = fastInterpret('新增任务 下周一先确定河北网格化项目的修改方案', [], sunday)
  assert.equal(r.intent, 'confirm')
  assert.equal(r.draft.action, 'create')
  assert.equal(r.draft.fields.description, '先确定河北网格化项目的修改方案')
  assert.equal(r.draft.fields.deadline, '2026-12-28 23:59')
  assert.equal(r.draft.fields.project, '河北网格化项目')
})

test('missing-field prompts: empty body, no project, multi-turn fill, skip project', async () => {
  const sunday = { date: '2026-12-27', time: '2026-12-27 03:06', stamp: '20261227_030600', weekday: 7, hour: 3, isoWeek: '2026-W52' }
  // 「新增任务」with no body must not turn the word 任务 into the description.
  const empty = fastInterpret('新增任务', [], sunday)
  assert.equal(empty.intent, 'ask')
  assert.deepEqual(empty.draft.missing, ['任务描述', '截止时间'])
  assert.equal(empty.draft.fields.description, undefined)

  // 「中心」is not an organisational suffix: 整理数据中心汇报资料 has no project.
  const noProject = fastInterpret('新增任务 整理数据中心汇报资料', [], sunday)
  assert.equal(noProject.draft.fields.project, undefined)
  assert.deepEqual(noProject.draft.soft, ['项目名称'])

  // Ask deadline → ask project → confirm.
  let r = fastInterpret('新增任务 整理本周周报', [], sunday)
  assert.equal(r.intent, 'ask')
  assert.deepEqual(r.draft.missing, ['截止时间'])
  r = await interpretChat({ text: '下周五 01-01', draft: r.draft, drafts: [r.draft], tasks: [], route: null, ctx: null, now: sunday })
  assert.equal(r.intent, 'ask')
  assert.deepEqual(r.draft.soft, ['项目名称'])
  assert.equal(r.draft.fields.deadline, '2027-01-01 23:59')
  assert.ok(r.quickOptions.includes('跳过项目'))
  r = await interpretChat({ text: '湖南新华', draft: r.draft, drafts: [r.draft], tasks: [], route: null, ctx: null, now: sunday })
  assert.equal(r.intent, 'confirm')
  assert.equal(r.draft.fields.project, '湖南新华')
  r = await interpretChat({ text: '确认写入', draft: r.draft, drafts: [r.draft], tasks: [], route: null, ctx: null, now: sunday })
  assert.equal(r.intent, 'write')

  // Skipping the project must not re-ask for it.
  let s = fastInterpret('新增任务 整理本周周报', [], sunday)
  s = await interpretChat({ text: '下周五 01-01', draft: s.draft, drafts: [s.draft], tasks: [], route: null, ctx: null, now: sunday })
  s = await interpretChat({ text: '跳过项目', draft: s.draft, drafts: [s.draft], tasks: [], route: null, ctx: null, now: sunday })
  assert.equal(s.intent, 'confirm')
  assert.deepEqual(s.draft.soft, [])
  assert.equal(s.draft.fields.project, undefined)
})

test('report range and filename', () => {
  const r = resolveRange('week', {}, now)
  assert.equal(r.from, '2026-12-21')
  assert.equal(r.to, '2026-12-27')
  assert.equal(reportFileName(r), '2026-W52-周报.md')
  const stats = computeStats(parseTodolist(FIXTURE).tasks, r, now)
  assert.equal(stats.completed.length, 0)
  const md = renderReport(parseTodolist(FIXTURE).tasks, r, now, '本周无变化。')
  assert.match(md, /# 周报 2026-12-21 ~ 2026-12-27/)
  assert.match(md, /本周无变化/)
})

test('detail note correction: replace, append and close in one write', () => {
  const p = parseTodolist(FIXTURE)
  const combined = applyWrite(p, 'update', { id: 'T002', status: '进行中', note: '手工修正备注；第二段' }, now)
  assert.equal(validateText(combined.text).ok, true)
  const changed = parseTodolist(combined.text).tasks[1]
  assert.equal(changed.status, '进行中')
  assert.equal(changed.note, '手工修正备注；第二段')
  const appended = applyWrite(parseTodolist(combined.text), 'close', { id: 'T002', noteAppend: '关闭补充说明' }, now)
  assert.equal(validateText(appended.text).ok, true)
  assert.equal(parseTodolist(appended.text).tasks[1].note, '手工修正备注；第二段；关闭补充说明')
  assert.equal(parseTodolist(appended.text).tasks[1].status, '已关闭')
  const cleared = applyWrite(parseTodolist(appended.text), 'update', { id: 'T002', note: '' }, now)
  assert.equal(parseTodolist(cleared.text).tasks[1].note, '')
})

test('confirm quick options include 智能分析', () => {
  const r = fastInterpret('T002 已完成', parseTodolist(FIXTURE).tasks, now)
  assert.equal(r.intent, 'confirm')
  assert.deepEqual(r.quickOptions, ['确认写入', '智能分析', '取消'])
})

test('reanalyzeChat forces model path and logs errors to 分析错误.md', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'todolist-reanalyze-'))
  const file = join(dir, 'todolist.md')
  await writeFile(file, FIXTURE, 'utf8')
  const logPath = join(dir, ERROR_LOG_NAME)
  const wrongDraft = { action: 'update', taskId: 'T002', fields: { note: '错误分析' } }
  const stubCtx = {
    get: (key) => key === 'llm' ? {
      stream: async function* () {
        yield { type: 'text-delta', text: JSON.stringify({
          intent: 'confirm', action: 'update', taskId: 'T002',
          fields: { status: '进行中', note: '正确分析第一段，正确分析第二段' },
        }) }
      },
    } : undefined,
  }
  try {
    const r = await reanalyzeChat({
      text: 'T002 状态改进行中，备注改成 正确分析第一段，正确分析第二段',
      history: [{ role: 'user', content: 'T002 状态改进行中，备注改成 正确分析第一段，正确分析第二段' }],
      draft: wrongDraft, drafts: [wrongDraft],
      tasks: parseTodolist(FIXTURE).tasks,
      route: { provider: 'stub', model: 'stub' },
      ctx: stubCtx, filePath: file,
    })
    assert.equal(r.modelAnalyzed, true)
    assert.equal(r.intent, 'confirm')
    assert.equal(r.draft.fields.status, '进行中')
    assert.equal(r.draft.fields.note, '正确分析第一段，正确分析第二段')
    assert.equal(r.errorLog, logPath)
    const first = await readFile(logPath, 'utf8')
    assert.match(first, /# 分析错误记录/)
    assert.match(first, /错误分析/)
    assert.match(first, /正确分析第一段，正确分析第二段/)
    // Second call appends instead of overwriting.
    await reanalyzeChat({
      text: 'T002 已完成', history: [], draft: wrongDraft, drafts: [wrongDraft],
      tasks: parseTodolist(FIXTURE).tasks, route: { provider: 'stub', model: 'stub' },
      ctx: stubCtx, filePath: file,
    })
    const second = await readFile(logPath, 'utf8')
    assert.equal(second.match(/## /g).length, 2)
    assert.equal((await readFile(file, 'utf8')), FIXTURE, 'ledger untouched by reanalysis')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('appendAnalysisError preserves original wording and logs model failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'todolist-errlog-'))
  const file = join(dir, 'todolist.md')
  try {
    const path = await appendAnalysisError({
      filePath: file, original: '用户原话\n第二行', wrongDraft: { fields: { note: '旧' } },
      error: '模型不可用', now,
    })
    assert.equal(path, join(dir, ERROR_LOG_NAME))
    const text = await readFile(path, 'utf8')
    assert.match(text, /用户原话\n第二行/)
    assert.match(text, /模型不可用/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('deadline phrasing 修改截止日期到下周末 parses without touching note', () => {
  const friday = { date: '2026-12-31', time: '2026-12-31 13:00', stamp: '20261231_130000', weekday: 4, hour: 13, isoWeek: '2026-W53' }
  const r = fastInterpret('T002 修改截止日期到下周末', parseTodolist(FIXTURE).tasks, friday)
  assert.equal(r.intent, 'confirm')
  assert.equal(r.draft.fields.deadline, '2027-01-08 23:59')
  assert.equal(r.draft.fields.note, undefined)
  assert.equal(r.draft.fields.status, undefined)
  const written = applyWrite(parseTodolist(FIXTURE), r.draft.action, r.draft.fields, friday)
  assert.equal(validateText(written.text).ok, true)
  const row = parseTodolist(written.text).tasks[1]
  assert.equal(row.deadline, '2027-01-08 23:59')
  assert.equal(row.note, '备注二')
  assert.equal(row.status, '待处理')
})

test('model draft empty fields do not blank status or other ledger cells', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'todolist-emptyfields-'))
  const file = join(dir, 'todolist.md')
  await writeFile(file, FIXTURE, 'utf8')
  const stubCtx = {
    get: (key) => key === 'llm' ? {
      stream: async function* () {
        yield { type: 'text-delta', text: JSON.stringify({
          intent: 'confirm', action: 'update', taskId: 'T002',
          fields: {
            description: '', deadline: '2027-01-08 23:59', project: '',
            status: '', completedAt: '', method: '', note: '',
            noteAppend: '', descriptionAppend: '', id: 'T002',
          },
        }) }
      },
    } : undefined,
  }
  try {
    const r = await reanalyzeChat({
      text: 'T112 修改截止日期到下周末', history: [],
      draft: { action: 'update', taskId: 'T002', fields: { note: '错误分析' } },
      tasks: parseTodolist(FIXTURE).tasks,
      route: { provider: 'stub', model: 'stub' }, ctx: stubCtx, filePath: file,
    })
    assert.equal(r.intent, 'confirm')
    assert.deepEqual(r.draft.fields, { deadline: '2027-01-08 23:59', id: 'T002' })
    const written = applyWrite(parseTodolist(FIXTURE), r.draft.action, r.draft.fields, now)
    assert.equal(validateText(written.text).ok, true)
    const row = parseTodolist(written.text).tasks[1]
    assert.equal(row.status, '待处理')
    assert.equal(row.project, '乙项目')
    assert.equal(row.note, '备注二')
    assert.equal(row.deadline, '2027-01-08 23:59')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('applyWrite ignores blank status even from a raw payload', () => {
  const r = applyWrite(parseTodolist(FIXTURE), 'update', { id: 'T002', status: '', deadline: '2026-12-31 23:59' }, now)
  assert.equal(validateText(r.text).ok, true)
  assert.equal(parseTodolist(r.text).tasks[1].status, '待处理')
})

const dir = await mkdtemp(join(tmpdir(), 'todolist-panel-test-'))
try {
  const file = join(dir, 'todolist.md')
  const backupDir = join(dir, '.dsh', 'backup')
  await writeFile(file, FIXTURE, 'utf8')
  const b1 = await ensureWeeklyBackup({ filePath: file, backupDir, keep: 0, now })
  assert.equal(b1.created, true)
  assert.equal(b1.path, join(backupDir, weeklyName(now)))
  const b2 = await ensureWeeklyBackup({ filePath: file, backupDir, keep: 0, now })
  assert.equal(b2.created, false)
  const temp = await tempBackup({ filePath: file, backupDir, now })
  assert.equal((await readFile(temp, 'utf8')).includes('T003'), true)
  test('weekly + temp backup', () => assert.equal(b1.count, 1))
} finally {
  await rm(dir, { recursive: true, force: true })
}

await Promise.all(pending)
console.log(`passed ${passed} checks`)
