/**
 * Pure todolist.md parsing, validation, urgency sorting and serialization.
 *
 * The live file `D:\BD_work\TODOLIST\todolist.md` has a 10-column Markdown
 * table under `## 任务记录`. Splitting a row on `|` yields 12 cells (empty
 * first/last), matching the 12-cell rule in the workspace AGENTS.md.
 * Every row whose trimmed text starts with `| T` is a task row.
 */

export const FIELDS = [
  'id', 'description', 'createdAt', 'plannedAt', 'deadline',
  'project', 'status', 'completedAt', 'method', 'note',
]

export const VALID_STATUSES = ['待处理', '已完成', '进行中', '暂停', '已暂停', '已关闭']
export const DOC_STATUSES = ['待启动', '持续跟踪中', '已完结', '暂停']
export const DOC_DEFAULT_STATUS = '持续跟踪中'

const TASK_ROW = /^\|\s*T(\d{3,})\s*\|/
const TZ_OFFSET_MS = 8 * 3600 * 1000

/** Current time in Asia/Shanghai, independent of the host machine's timezone. */
export function beijingNow(nowMs = Date.now()) {
  const shifted = new Date(nowMs + TZ_OFFSET_MS)
  const y = shifted.getUTCFullYear()
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const d = String(shifted.getUTCDate()).padStart(2, '0')
  const hh = String(shifted.getUTCHours()).padStart(2, '0')
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0')
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0')
  const date = `${y}-${m}-${d}`
  const time = `${date} ${hh}:${mm}`
  const stamp = `${y}${m}${d}_${hh}${mm}${ss}`
  const weekday = shifted.getUTCDay() || 7 // 1=Mon .. 7=Sun
  return { date, time, stamp, weekday, hour: shifted.getUTCHours(), isoWeek: isoWeekKey(date) }
}

/** ISO 8601 week key (YYYY-Www), Monday-based; week 1 contains Jan 4. */
export function isoWeekKey(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''))
  if (!m) return ''
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3])
  const utc = Date.UTC(year, month - 1, day)
  const d = new Date(utc)
  const dow = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dow)
  const isoYear = d.getUTCFullYear()
  const yearStart = Date.UTC(isoYear, 0, 1)
  const week = Math.ceil((((d.getTime() - yearStart) / 86400000) + 1) / 7)
  return `${isoYear}-W${String(week).padStart(2, '0')}`
}

/** Monday 00:00 (Beijing) of the week containing dateStr, as UTC ms. */
function weekStartMs(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''))
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - TZ_OFFSET_MS)
  const dow = d.getUTCDay() || 7
  return d.getTime() - (dow - 1) * 86400000
}

/** Extract YYYY-MM-DD from a cell; `-` / empty / non-date yields null. */
export function parseDay(cell) {
  const s = String(cell || '').trim()
  if (!s || s === '-' || s === '—') return null
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s|$|[（(])/.exec(s)
  if (!m) return null
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function dayMs(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '')
  if (!m) return null
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - TZ_OFFSET_MS
}

/** Split a Markdown table row into its 10 cells; tolerates unescaped pipes in notes. */
export function splitCells(line) {
  const raw = String(line).split('|')
  if (raw.length < 2) return []
  const cells = raw.slice(1, raw.length - (raw[raw.length - 1].trim() === '' ? 1 : 0)).map(c => c.trim())
  if (cells.length > FIELDS.length) {
    return [...cells.slice(0, FIELDS.length - 1), cells.slice(FIELDS.length - 1).join('|')]
  }
  return cells
}

export function formatRow(fields) {
  const cells = FIELDS.map(key => String(fields[key] ?? '').replace(/\s*\|\s*/g, ' / ').trim())
  return `| ${cells.join(' | ')} |`
}

/** Validate every task row against the 12-cell / status / id rules. */
export function validateText(text) {
  const errors = []
  const seen = new Set()
  const lines = String(text).split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!TASK_ROW.test(line) && !line.startsWith('| T')) continue
    const rawCells = line.split('|').length
    if (rawCells !== 12) errors.push(`line ${i + 1}: expected 12 cells, got ${rawCells}`)
    const cells = splitCells(line)
    const id = cells[0] || ''
    if (!/^T\d{3,}$/.test(id)) errors.push(`line ${i + 1}: invalid id ${id}`)
    if (seen.has(id)) errors.push(`line ${i + 1}: duplicate id ${id}`)
    seen.add(id)
    if (cells.length === FIELDS.length && !VALID_STATUSES.includes(cells[6])) {
      errors.push(`line ${i + 1}: invalid status ${cells[6]}`)
    }
  }
  return { ok: errors.length === 0, errors }
}

/** Parse the whole document, preserving every non-task line verbatim. */
export function parseTodolist(text) {
  const source = String(text ?? '')
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(/\r?\n/)
  const tasks = []
  const rowIndexes = []
  for (let i = 0; i < lines.length; i++) {
    if (!TASK_ROW.test(lines[i])) continue
    const cells = splitCells(lines[i])
    if (cells.length !== FIELDS.length) continue
    const row = {}
    FIELDS.forEach((key, idx) => { row[key] = cells[idx] })
    row.id = row.id.toUpperCase()
    row.line = i
    tasks.push(row)
    rowIndexes.push(i)
  }
  return { source, eol, lines, tasks, rowIndexes, lastRowIndex: rowIndexes.length ? rowIndexes[rowIndexes.length - 1] : -1 }
}

/** Urgency group and overdue days in Beijing time. */
export function urgencyOf(task, now = beijingNow()) {
  const day = parseDay(task.deadline)
  if (!day) return { group: 'none', overdueDays: 0, dueDay: null }
  const today = dayMs(now.date)
  const due = dayMs(day)
  const diff = Math.floor((today - due) / 86400000)
  if (diff > 0) return { group: 'overdue', overdueDays: diff, dueDay: day }
  if (diff === 0) return { group: 'today', overdueDays: 0, dueDay: day }
  const wk = weekStartMs(now.date)
  if (due < wk + 7 * 86400000) return { group: 'week', overdueDays: 0, dueDay: day }
  return { group: 'later', overdueDays: 0, dueDay: day }
}

const GROUP_ORDER = { overdue: 0, today: 1, week: 2, later: 3, none: 4 }

/** Sort by urgency: overdue (oldest first), today, this week, later, no deadline. */
export function sortTasks(tasks, now = beijingNow()) {
  return tasks.map(task => ({ ...task, ...urgencyOf(task, now) })).sort((a, b) => {
    const g = GROUP_ORDER[a.group] - GROUP_ORDER[b.group]
    if (g !== 0) return g
    if (a.group === 'overdue') return b.overdueDays - a.overdueDays || (a.dueDay || '').localeCompare(b.dueDay || '')
    if (a.group === 'none') return a.id.localeCompare(b.id)
    return (a.dueDay || '').localeCompare(b.dueDay || '') || a.id.localeCompare(b.id)
  })
}

export function nextTaskId(tasks) {
  let max = 0
  for (const t of tasks) {
    const n = parseInt(String(t.id || '').replace(/^T/i, ''), 10)
    if (Number.isFinite(n) && n > max) max = n
  }
  return `T${String(max + 1).padStart(3, '0')}`
}

/**
 * Apply one write action to the document text and return the new text plus
 * the affected task id. Never mutates the input; the caller owns backup/rollback.
 */
export function applyWrite(parsed, action, fields = {}, now = beijingNow()) {
  const lines = parsed.lines.slice()
  const existing = parsed.tasks
  let affectedId = fields.id || fields.taskId || ''
  const status = fields.status

  if (action === 'create') {
    const id = nextTaskId(existing)
    const deadline = String(fields.deadline || '').trim()
    if (!deadline) throw new Error('截止时间必填')
    const row = {
      id,
      description: String(fields.description || '').trim(),
      createdAt: String(fields.createdAt || now.time),
      plannedAt: String(fields.plannedAt || ''),
      deadline,
      project: String(fields.project || ''),
      status: status && VALID_STATUSES.includes(status) ? status : '待处理',
      completedAt: '',
      method: '',
      note: String(fields.note || ''),
    }
    if (!row.description) throw new Error('任务描述必填')
    affectedId = id
    // Insert right after the last task row, preserving any following sections.
    const insertAt = parsed.lastRowIndex >= 0 ? parsed.lastRowIndex + 1 : lines.findIndex(l => l.startsWith('## 任务记录')) + 1
    if (insertAt < 0 || insertAt > lines.length) throw new Error('找不到任务表格插入位置')
    lines.splice(insertAt, 0, formatRow(row))
  } else {
    const idx = parsed.tasks.findIndex(t => t.id === affectedId)
    if (idx < 0) throw new Error(`任务不存在: ${affectedId}`)
    const prev = parsed.tasks[idx]
    const next = { ...prev }
    for (const key of FIELDS) {
      if (key !== 'id' && Object.prototype.hasOwnProperty.call(fields, key)) {
        // An empty status is never valid; ignore it rather than blanking the row.
        if (key === 'status' && !String(fields[key] ?? '').trim()) continue
        next[key] = String(fields[key] ?? '').trim()
      }
    }
    // Append-only text operations (used by "给 T106 备注加：…").
    for (const [key, suffixKey] of [['note', 'noteAppend'], ['description', 'descriptionAppend']]) {
      const suffix = String(fields[suffixKey] ?? '').trim()
      if (suffix) next[key] = next[key] ? `${next[key]}；${suffix}` : suffix
    }
    if (action === 'close') next.status = '已关闭'
    if (next.status === '已完成' && !next.completedAt) next.completedAt = now.time
    if (next.status !== '已完成' && next.status !== '已关闭') next.completedAt = ''
    if (status && !VALID_STATUSES.includes(status)) throw new Error(`非法状态: ${status}`)
    if (next.status && !VALID_STATUSES.includes(next.status)) throw new Error(`非法状态: ${next.status}`)
    if (action === 'update' && 'deadline' in fields && !next.deadline) throw new Error('截止时间不能为空')
    lines[parsed.tasks[idx].line] = formatRow(next)
  }

  // Update the trailing "最后更新" timestamp line.
  const stampLine = `> 最后更新: ${now.time}（北京时间）`
  const stampIdx = lines.findIndex(l => /^>\s*最后更新\s*[:：]/.test(l))
  if (stampIdx >= 0) lines[stampIdx] = stampLine
  else lines.push('', stampLine)

  const text = lines.join(parsed.eol)
  const check = validateText(text)
  if (!check.ok) throw new Error(`写入校验失败: ${check.errors[0]}`)
  return { text, affectedId }
}

/**
 * Apply several write actions to one document as a single unit. Re-parses after
 * each step so inserted rows shift subsequent line numbers correctly.
 */
export function applyWrites(parsed, items, now = beijingNow()) {
  let currentText = parsed.source.replace(/^\uFEFF/, '')
  const affectedIds = []
  for (const item of items) {
    const { text, affectedId } = applyWrite(parseTodolist(currentText), item.action, item.fields || {}, now)
    currentText = text
    affectedIds.push(affectedId)
  }
  const check = validateText(currentText)
  if (!check.ok) throw new Error(`批量写入校验失败: ${check.errors[0]}`)
  return { text: currentText, affectedIds }
}

/** Parse the `## 工作量在线表` section of todolist.md. */
export function parseOnlineDocs(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s*工作量在线表\s*$/.test(lines[i].trim())) { start = i; break }
  }
  if (start < 0) return { docs: [], headerIndex: -1, sepIndex: -1, endIndex: -1, eol, lines, start }
  let headerIndex = -1, sepIndex = -1, endIndex = lines.length
  const docs = []
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim()
    if (line.startsWith('## ')) { endIndex = i; break }
    if (!line.startsWith('|')) continue
    const cells = splitCells(line)
    if (headerIndex < 0) { headerIndex = i; continue }
    if (sepIndex < 0 && cells.every(c => /^:?-{3,}:?$/.test(c))) { sepIndex = i; continue }
    if (cells.length < 2) continue
    const urlMatch = /https?:\/\/docs\.qq\.com\/[^\s)\]]+/.exec(cells[1] || '')
    docs.push({
      line: i,
      project: cells[0] || '',
      url: (urlMatch ? urlMatch[0] : cells[1] || '').replace(/\\&/g, '&'),
      desc: cells[2] || '',
      status: DOC_STATUSES.includes(cells[3]) ? cells[3] : DOC_DEFAULT_STATUS,
      note: cells[4] || '',
    })
  }
  return { docs, headerIndex, sepIndex, endIndex, eol, lines, start }
}

/**
 * Update status / note of one online document row and normalize the table to
 * 5 columns (项目 | 链接 | 说明 | 状态 | 备注). Existing 3-column rows are
 * upgraded with the default status and an empty note.
 */
export function applyOnlineDocWrite(text, url, patch = {}, now = beijingNow()) {
  const parsed = parseOnlineDocs(text)
  if (parsed.headerIndex < 0 || parsed.sepIndex < 0) throw new Error('找不到「工作量在线表」')
  const target = parsed.docs.find(d => d.url === url)
  if (!target) throw new Error('找不到对应的在线文档链接')
  const status = patch.status !== undefined ? String(patch.status).trim() : target.status
  const note = patch.note !== undefined ? String(patch.note).trim() : target.note
  if (!DOC_STATUSES.includes(status)) throw new Error(`非法文档状态: ${status}`)

  const lines = parsed.lines.slice()
  lines[parsed.headerIndex] = '| 项目 | 链接 | 说明 | 状态 | 备注 |'
  lines[parsed.sepIndex] = '| ---- | ---- | ---- | ---- | ---- |'
  const cell = (v) => String(v ?? '').replace(/\s*\|\s*/g, ' / ').trim()
  for (const doc of parsed.docs) {
    const isTarget = doc.url === url
    const row = [
      cell(doc.project),
      cell(parsed.lines[doc.line] ? splitCells(parsed.lines[doc.line])[1] : doc.url),
      cell(doc.desc),
      cell(isTarget ? status : doc.status),
      cell(isTarget ? note : doc.note),
    ]
    lines[doc.line] = `| ${row.join(' | ')} |`
  }
  const stampLine = `> 最后更新: ${now.time}（北京时间）`
  const stampIdx = lines.findIndex(l => /^>\s*最后更新\s*[:：]/.test(l))
  if (stampIdx >= 0) lines[stampIdx] = stampLine
  else lines.push('', stampLine)

  const out = lines.join(parsed.eol)
  const docs = parseOnlineDocs(out).docs
  const check = docs.find(d => d.url === url)
  if (!check || check.status !== status || check.note !== note) throw new Error('在线文档写入回读校验失败')
  return { text: out, docs, affected: { project: target.project, url, status, note } }
}

/** Append one new online-document row to `## 工作量在线表`. */
export function applyOnlineDocAdd(text, doc = {}, now = beijingNow()) {
  const parsed = parseOnlineDocs(text)
  if (parsed.headerIndex < 0 || parsed.sepIndex < 0) throw new Error('找不到「工作量在线表」')
  const project = String(doc.project || '').trim()
  let url = String(doc.url || '').trim()
  if (!project) throw new Error('项目名称必填')
  if (!/^https?:\/\/[^\s)\]]+$/i.test(url)) throw new Error('请填写有效的 http(s) 链接')
  const note = String(doc.note || '').trim()
  const desc = String(doc.desc || '').trim()
  const status = DOC_STATUSES.includes(doc.status) ? doc.status : DOC_DEFAULT_STATUS
  if (parsed.docs.some(d => d.url === url)) throw new Error('该链接已在表格中')

  const lines = parsed.lines.slice()
  lines[parsed.headerIndex] = '| 项目 | 链接 | 说明 | 状态 | 备注 |'
  lines[parsed.sepIndex] = '| ---- | ---- | ---- | ---- | ---- |'
  const cell = (v) => String(v ?? '').replace(/\s*\|\s*/g, ' / ').trim()
  for (const d of parsed.docs) {
    lines[d.line] = `| ${[
      cell(d.project),
      cell(splitCells(lines[d.line])[1] || d.url),
      cell(d.desc),
      cell(d.status),
      cell(d.note),
    ].join(' | ')} |`
  }
  const linkCell = `[腾讯文档](${url})`
  const row = `| ${cell(project)} | ${linkCell} | ${cell(desc)} | ${cell(status)} | ${cell(note)} |`
  const insertAt = parsed.docs.length ? parsed.docs[parsed.docs.length - 1].line + 1 : parsed.sepIndex + 1
  lines.splice(insertAt, 0, row)
  const stampLine = `> 最后更新: ${now.time}（北京时间）`
  const stampIdx = lines.findIndex(l => /^>\s*最后更新\s*[:：]/.test(l))
  if (stampIdx >= 0) lines[stampIdx] = stampLine
  else lines.push('', stampLine)

  const out = lines.join(parsed.eol)
  const docs = parseOnlineDocs(out).docs
  const check = docs.find(d => d.url === url)
  if (!check || check.project !== project || check.status !== status) throw new Error('新增在线文档回读校验失败')
  return { text: out, docs, affected: { project, url, desc, status, note } }
}

/** Remove one online-document row by URL. */
export function applyOnlineDocDelete(text, url, now = beijingNow()) {
  const parsed = parseOnlineDocs(text)
  if (parsed.headerIndex < 0 || parsed.sepIndex < 0) throw new Error('找不到「工作量在线表」')
  const target = parsed.docs.find(d => d.url === url)
  if (!target) throw new Error('找不到对应的在线文档链接')
  const lines = parsed.lines.slice()
  lines.splice(target.line, 1)
  const stampLine = `> 最后更新: ${now.time}（北京时间）`
  const stampIdx = lines.findIndex(l => /^>\s*最后更新\s*[:：]/.test(l))
  if (stampIdx >= 0) lines[stampIdx] = stampLine
  else lines.push('', stampLine)

  const out = lines.join(parsed.eol)
  const docs = parseOnlineDocs(out).docs
  if (docs.some(d => d.url === url)) throw new Error('删除在线文档回读校验失败')
  return { text: out, docs, affected: { project: target.project, url, deleted: true } }
}

/** File name used when a directory is given instead of a full path. */
export const DEFAULT_FILE_NAME = 'todolist.md'

/**
 * A complete, empty ledger. Mirrors the section layout of the real
 * `todolist.md` so a fresh machine starts from the same shape instead of an
 * authoring task: 数据记录规则 / 日期计算校验清单 / 表格说明 / 任务记录 /
 * 工作量在线表 / 使用指南 / 备份记录, with zero task rows.
 */
export function renderTemplate(now = beijingNow()) {
  const lines = [
    '# 待办事项清单 (Todolist)',
    '',
    '此文件用于跟踪任务，包含生成时间、计划完成时间、截止日期和项目归属客户等信息。',
    '',
    '## 数据记录规则',
    '',
    '1. **时区基准**：所有时间基于**北京时间（Asia/Shanghai）**',
    '2. **时间基准**：所有时间以系统当前时间为准，任务生成时间默认使用用户录入时的系统时间',
    '3. **日期格式**：统一使用 YYYY-MM-DD HH:MM 格式',
    '4. **星期计算**：备注中涉及"本周X"/"下周X"的描述，必须基于实际日期准确计算，禁止随意填写',
    '5. **更新检查**：每次更新任务时，需核对日期和星期描述的一致性',
    '',
    '## 日期计算校验清单（更新任务时必须执行）',
    '',
    '- [ ] 确认系统当前日期（查看 env 中的 Today\'s date）',
    '- [ ] 确认今天星期几',
    '- [ ] 推算目标日期星期几',
    '- [ ] 验证"本周X"/"下周X"描述准确性',
    '- [ ] 更新任务时重新核对所有相关日期',
    '',
    '## 表格说明',
    '',
    '- **任务ID**: 唯一标识符（自动生成）',
    '- **任务描述**: 任务的具体内容',
    '- **生成时间**: 任务创建的时间（YYYY-MM-DD HH:MM）',
    '- **计划完成时间**: 预计完成的时间（YYYY-MM-DD HH:MM）',
    '- **截止时间 (Deadline)**: 必须完成的最后期限（YYYY-MM-DD HH:MM）',
    '- **项目归属客户**: 任务所属的客户或项目名称',
    '- **状态**: 待处理 / 进行中 / 已完成',
    '- **完成时间**: 实际完成的时间（YYYY-MM-DD HH:MM，仅当状态为已完成时填写）',
    '- **完成方法**: 任务完成的具体方式（例如：邮件发送、会议确认等）',
    '- **备注**: 其他补充信息',
    '',
    '## 任务记录',
    '',
    '| 任务ID | 任务描述 | 生成时间 | 计划完成时间 | 截止时间 | 项目归属客户 | 状态 | 完成时间 | 完成方法 | 备注 |',
    '| ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- |',
    '',
    '## 工作量在线表',
    '',
    '| 项目 | 链接 | 说明 | 状态 | 备注 |',
    '| ---- | ---- | ---- | ---- | ---- |',
    '',
    '## 使用指南',
    '',
    '1. **添加任务**: 在待办面板「对话补录」里说一句话，确认后写入。',
    '2. **更新状态**: 说「T001 已完成」，确认后写入。',
    '3. **修改信息**: 说「把 T001 备注改成 …」，确认后写入。',
    '',
    `> 最后更新: ${now.time}（北京时间）`,
    '',
    '## 备份记录',
    '',
    '| 备份时间 | 备份文件名 |',
    '| ---- | ---- |',
    '',
  ]
  return lines.join('\n')
}
