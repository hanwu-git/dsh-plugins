/**
 * Task report generation: range statistics + Markdown file under reportDir.
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beijingNow, isoWeekKey, parseDay, sortTasks } from './store.js'
import { ensureDir } from './backup.js'
import { callModel, modelCatalog, resolveRoute } from './llm.js'

function plusDays(dateStr, delta) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) return dateStr
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

export function resolveRange(range = 'week', custom = {}, now = beijingNow()) {
  const today = now.date
  const monday = plusDays(today, -((now.weekday - 1)))
  if (range === 'lastWeek') return { from: plusDays(monday, -7), to: plusDays(monday, -1), kind: 'week', title: '上周周报' }
  if (range === 'month') return { from: `${today.slice(0, 7)}-01`, to: today, kind: 'month', title: '月报' }
  if (range === 'last30') return { from: plusDays(today, -29), to: today, kind: 'custom', title: '近 30 天报告' }
  if (range === 'custom') {
    const from = parseDay(custom.from) || plusDays(monday, -7)
    const to = parseDay(custom.to) || today
    return { from, to, kind: 'custom', title: '自定义报告' }
  }
  return { from: monday, to: plusDays(monday, 6), kind: 'week', title: '周报' }
}

export function reportFileName(rangeInfo) {
  if (rangeInfo.kind === 'week') return `${isoWeekKey(rangeInfo.from)}-周报.md`
  if (rangeInfo.kind === 'month') return `${rangeInfo.from.slice(0, 7)}-月报.md`
  return `${rangeInfo.from.replace(/-/g, '')}-${rangeInfo.title}.md`
}

export function computeStats(tasks, rangeInfo, now = beijingNow()) {
  const inRange = (day) => !!day && day >= rangeInfo.from && day <= rangeInfo.to
  const created = tasks.filter(t => inRange(parseDay(t.createdAt)))
  const completed = tasks.filter(t => t.status === '已完成' && inRange(parseDay(t.completedAt)))
  const closed = tasks.filter(t => t.status === '已关闭' && inRange(parseDay(t.completedAt)))
  const overdue = sortTasks(tasks, now).filter(t => t.group === 'overdue' && !['已完成', '已关闭'].includes(t.status))
  const noDeadline = tasks.filter(t => !parseDay(t.deadline) && t.status !== '已完成' && t.status !== '已关闭')
  return { created, completed, closed, overdue, noDeadline }
}

export function renderReport(tasks, rangeInfo, now = beijingNow(), summary = '') {
  const stats = computeStats(tasks, rangeInfo, now)
  const lines = [
    `# ${rangeInfo.title} ${rangeInfo.from} ~ ${rangeInfo.to}`,
    '',
    `完成 ${stats.completed.length} 项 · 新增 ${stats.created.length} 项 · 关闭 ${stats.closed.length} 项 · 逾期 ${stats.overdue.length} 项`,
    '',
  ]
  if (summary) lines.push(summary, '')
  lines.push('## 区间完成', '')
  for (const t of stats.completed) lines.push(`- ${t.id} ${t.description}（完成 ${t.completedAt || '—'}）`)
  if (!stats.completed.length) lines.push('- 无')
  lines.push('', '## 区间新增', '')
  for (const t of stats.created) lines.push(`- ${t.id} ${t.description}${t.deadline ? `（截止 ${t.deadline}）` : '（缺截止时间）'}`)
  if (!stats.created.length) lines.push('- 无')
  lines.push('', '## 风险与逾期', '')
  for (const t of stats.overdue) lines.push(`- ${t.id} 逾期 ${t.overdueDays} 天，建议关闭或重设截止：${t.description}`)
  for (const t of stats.noDeadline) lines.push(`- ${t.id} 缺截止时间，待补：${t.description}`)
  if (!stats.overdue.length && !stats.noDeadline.length) lines.push('- 无')
  lines.push('', `> 生成于 ${now.time}（北京时间）`, '')
  return lines.join('\n')
}

/** Generate and write the Markdown report; returns path, markdown and stats. */
export async function generateReport({
  tasks, range = 'week', custom = {}, reportDir, config = {}, followSessionModel = true,
  umc = {}, route = null, ctx,
}) {
  const now = beijingNow()
  const rangeInfo = resolveRange(range, custom, now)
  const stats = computeStats(tasks, rangeInfo, now)

  let summary = ''
  try {
    const catalog = await modelCatalog(ctx, umc)
    const selected = resolveRoute(route, config, catalog, followSessionModel)
    const brief = [
      `统计区间 ${rangeInfo.from} ~ ${rangeInfo.to}`,
      `完成 ${stats.completed.length} 项：${stats.completed.slice(0, 15).map(t => `${t.id} ${t.description}`).join('；')}`,
      `新增 ${stats.created.length} 项：${stats.created.slice(0, 15).map(t => `${t.id} ${t.description}`).join('；')}`,
      `逾期 ${stats.overdue.length} 项：${stats.overdue.slice(0, 10).map(t => `${t.id}（逾期 ${t.overdueDays} 天）`).join('；')}`,
    ].join('\n')
    summary = await callModel(ctx, {
      route: selected,
      system: '你是待办周报助手。用 2~4 句中文归纳下面的任务变化，指出风险与建议，不要列清单、不要 Markdown 标题。',
      messages: [{ role: 'user', content: brief }],
      maxTokens: 500,
      timeoutMs: 30000,
    })
  } catch { /* deterministic report is always valid */ }

  const markdown = renderReport(tasks, rangeInfo, now, summary)
  await ensureDir(reportDir)
  const path = join(reportDir, reportFileName(rangeInfo))
  await writeFile(path, markdown, 'utf8')
  return { path, markdown, stats: { from: rangeInfo.from, to: rangeInfo.to, completed: stats.completed.length, created: stats.created.length, closed: stats.closed.length, overdue: stats.overdue.length } }
}
