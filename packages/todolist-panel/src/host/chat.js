/**
 * Conversational entry interpreter.
 *
 * The model only judges intent, extracts fields and asks for missing required
 * values. This module NEVER writes todolist.md; the UI presents a confirmation
 * card and only a subsequent /write call mutates the file after backup.
 */
import { beijingNow, VALID_STATUSES } from './store.js'
import { callModel, modelCatalog, parseJsonObject, resolveRoute } from './llm.js'
import { appendAnalysisError } from './error-log.js'

const WEEKDAYS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }

function plusDays(dateStr, delta) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) return dateStr
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

function mondayOf(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) return dateStr
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  const dow = d.getUTCDay() || 7
  return plusDays(dateStr, -(dow - 1))
}

/** Resolve a Chinese relative or explicit date to `YYYY-MM-DD 23:59` (Beijing). */
export function resolveChineseDate(text, now = beijingNow()) {
  const s = String(text || '').trim()
  if (!s) return null
  const year = Number(now.date.slice(0, 4))
  // Relative weekday first: "下周五 1月1日" is anchored to 下周五, not a
  // bare month/day that might resolve to the wrong year on its own.
  if (/今天|今日/.test(s)) return `${now.date} 23:59`
  if (/明天|明日/.test(s)) return `${plusDays(now.date, 1)} 23:59`
  if (/后天/.test(s)) return `${plusDays(now.date, 2)} 23:59`
  // "下周末" follows the workspace convention: next Friday (下周五).
  const weekend = /(下下|下|本|这)?\s*周末/.exec(s)
  if (weekend) {
    const prefix = weekend[1] || '本'
    const base = prefix === '下下' ? plusDays(mondayOf(now.date), 14)
      : prefix === '下' ? plusDays(mondayOf(now.date), 7)
        : mondayOf(now.date)
    const friday = plusDays(base, 4)
    // If the current week's Friday has already passed, "周末" means next Friday.
    const target = prefix === '本' || prefix === '这' ? friday
      : (friday < now.date ? plusDays(friday, 7) : friday)
    return `${target} 23:59`
  }
  const rel = /(下下|下|本|这)?周([一二三四五六日天])/.exec(s)
  if (rel) {
    const weekday = WEEKDAYS[rel[2]]
    const prefix = rel[1] || '本'
    const base = prefix === '下下' ? plusDays(mondayOf(now.date), 14)
      : prefix === '下' ? plusDays(mondayOf(now.date), 7)
        : mondayOf(now.date)
    return `${plusDays(base, weekday - 1)} 23:59`
  }
  const explicit = /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/.exec(s)
  if (explicit) {
    const y = Number(explicit[1]), m = Number(explicit[2]), d = Number(explicit[3])
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const time = /\d{1,2}:\d{2}/.exec(s)?.[0] || '23:59'
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')} ${time}`
    }
  }
  const short = /(?<!\d)(\d{1,2})[-/月](\d{1,2})[日号]?(?!\d)/.exec(s)
  if (short && /月|[-/]/.test(short[0])) {
    const m = Number(short[1]), d = Number(short[2])
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const nextYear = m < Number(now.date.slice(5, 7)) ? year + 1 : year
      return `${nextYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')} 23:59`
    }
  }
  const monthOnly = /(\d{1,2})月(?!\d)/.exec(s)
  if (monthOnly) {
    const m = Number(monthOnly[1])
    if (m >= 1 && m <= 12) {
      const y = m < Number(now.date.slice(5, 7)) ? year + 1 : year
      return `${y}-${String(m).padStart(2, '0')}-28 23:59`
    }
  }
  const plus = /(\d+)\s*天(?:后|之后)?/.exec(s)
  if (plus && /后|之后/.test(s)) return `${plusDays(now.date, Number(plus[1]))} 23:59`
  return null
}

function quickDateOptions(now = beijingNow()) {
  const base = mondayOf(now.date)
  const sunday = plusDays(base, 6)
  const nextWed = plusDays(plusDays(base, 7), 2)
  const nextFri = plusDays(plusDays(base, 7), 4)
  return [
    `今天 ${now.date.slice(5)}`,
    `本周日 ${sunday.slice(5)}`,
    `下周三 ${nextWed.slice(5)}`,
    `下周五 ${nextFri.slice(5)}`,
    '具体日期…',
  ]
}

/** Whether the sentence contains a date expression we can resolve locally. */
export function hasDateExpression(text) {
  return /今天|今日|明天|明日|后天|周[一二三四五六日天]|周末|下月|\d{1,4}\s*[-/年]\s*\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*[日号]?|\d+\s*天后/.test(String(text || ''))
}

function normalizeDraft(raw, tasks, now) {
  if (!raw || typeof raw !== 'object') return null
  const action = raw.action === 'create' || raw.action === 'update' || raw.action === 'close'
    ? raw.action : 'create'
  const fields = raw.fields && typeof raw.fields === 'object' ? { ...raw.fields } : {}
  for (const key of Object.keys(fields)) {
    if (fields[key] === null || fields[key] === undefined) delete fields[key]
    else fields[key] = String(fields[key]).trim()
  }
  // Models often echo the full schema with empty strings for unchanged fields
  // ("status": "", "note": "", "project": ""). Keeping them would blank live
  // ledger cells or fail status validation on write, so drop empty values.
  const emptyDeadline = action === 'update' && 'deadline' in fields && !fields.deadline
  for (const key of Object.keys(fields)) if (fields[key] === '') delete fields[key]
  if (fields.status && !VALID_STATUSES.includes(fields.status)) delete fields.status
  if (fields.deadline) {
    const resolved = resolveChineseDate(fields.deadline, now)
    if (resolved) fields.deadline = resolved
  }
  const taskId = String(raw.taskId || fields.id || '').toUpperCase()
  if (action !== 'create') {
    const found = tasks.find(t => t.id === taskId)
    if (!found) return { error: `找不到任务 ${taskId || '（未指定）'}` }
    fields.id = found.id
  }
  const missing = []
  if (action === 'create' && !fields.description) missing.push('任务描述')
  if (action === 'create' && !fields.deadline) missing.push('截止时间')
  if (emptyDeadline) missing.push('截止时间')
  // 项目归属客户 is filled on all 108 ledger rows, so treat an unknown project as
  // a soft gap: ask once, offer existing names, and let「跳过项目」leave it blank.
  const soft = []
  if (action === 'create' && !fields.project && !raw.projectSkipped) soft.push('项目名称')
  return { action, taskId: fields.id || taskId, fields, missing, soft, projects: knownProjects(tasks).slice(0, 5) }
}

const cleanValue = (v) => String(v || '').trim().replace(/^[:：=\s]+/, '').replace(/[。；;，,]+$/, '').trim()

const VERB_PREFIX = /^(?:先|尽快|立即|本周|下周|今天|明天|后天|新增|添加|登记|新建|增加|任务|一个|把|给|在|对|关于|请|要|需|确定|整理|完成|提供|提交|推进|落实|沟通|跟进|修改|汇报|准备|开展|启动|制定|梳理|确认|编制|审核|发送|组织|协调|联系|配合|协助|研究|评估|分析|编写|更新|补充|调整|明确|出具|拟定|落实)+/

/** Infer 项目归属客户 from explicit clause, existing ledger projects, or a project-like span. */
function extractProject(text, tasks = []) {
  const s = String(text || '')
  const explicit = /(?:项目(?:归属客户)?|客户|归属客户)\s*[:：=为]\s*([^\s，,；;]+)/.exec(s)
  if (explicit) return cleanValue(explicit[1])
  const known = tasks.map(t => String(t.project || '').trim()).filter(Boolean)
    .sort((a, b) => b.length - a.length)
  for (const name of known) if (s.includes(name)) return name
  // Only suffixes that name an organisational entity. "中心" was dropped: it
  // matched ordinary phrases like「整理数据中心汇报资料」and produced a bogus project.
  const span = /(?:[\u4e00-\u9fa5A-Za-z0-9]{2,14}?(?:项目|公司|集团|新华))/.exec(s)
  if (span) {
    const cleaned = cleanValue(span[0].replace(VERB_PREFIX, ''))
    if (cleaned.length >= 2) return cleaned
  }
  return ''
}

/** Projects already used in the ledger, most frequent first — used as quick options. */
function knownProjects(tasks = []) {
  const count = new Map()
  for (const t of tasks) {
    const name = String(t.project || '').trim()
    if (!name) continue
    count.set(name, (count.get(name) || 0) + 1)
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
}

/** "新增任务" with no body at all must not turn the word 任务 into a description. */
const ONLY_TASK_WORD = /^(?:一个|一条|一项)?\s*(?:新任务|任务|待办)$/

/**
 * Parse one creation instruction, e.g.
 * "甘肃新华项目 整理数据中心汇报资料及ai能力汇报资料，1月9号汇报 截止时间1月6号前"
 * into { description, project, deadline, note }.
 */
function parseCreate(body, tasks, now) {
  let rest = String(body || '').trim()
  const fields = {}
  const deadlineClause = /(?:截止(?:时间)?|最晚|deadline)\s*(?:[:：=]|为|在|到|改到|前)?\s*([^\s，,；;]+(?:\s*前)?)/i.exec(rest)
  if (deadlineClause) {
    const date = resolveChineseDate(deadlineClause[1], now) || resolveChineseDate(deadlineClause[0], now)
    if (date) fields.deadline = date
    rest = rest.replace(deadlineClause[0], ' ')
  }
  const noteClause = /([^\s，,；;]*\d{1,2}\s*月\s*\d{1,2}\s*[日号]?[^\s，,；;]*|备注[：:][^\s，,；;]+)/.exec(rest)
  if (noteClause) {
    fields.note = cleanValue(noteClause[1])
    rest = rest.replace(noteClause[0], ' ')
  }
  const tokens = rest.split(/\s+/).map(x => cleanValue(x)).filter(Boolean)
  if (tokens.length >= 2 && /(?:项目|公司|客户|集团|新华)$/.test(tokens[0])) {
    fields.project = tokens.shift()
  }
  fields.description = cleanValue(tokens.join(' '))
  if (!fields.deadline) {
    const fallback = resolveChineseDate(rest, now)
    if (fallback) fields.deadline = fallback
    // Remove only the date phrase itself, never everything after it — the
    // description often follows the date ("下周一先确定河北网格化项目的修改方案").
    const stripped = cleanValue(rest
      .replace(/(?:下下|下|本|这)?\s*周[一二三四五六日天]|周末|今天|今日|明天|明日|后天|\d{1,4}\s*[-/年]\s*\d{1,2}\s*[-/月]\s*\d{1,2}\s*[日号]?|\d{1,2}\s*月\s*\d{1,2}\s*[日号]?|\d+\s*天后/g, ' ')
      .replace(/\s*(?:截止(?:时间)?|deadline)\s*[:：=]?\s*/gi, ''))
    if (stripped) fields.description = stripped
  }
  if (!fields.project) {
    const inferred = extractProject(fields.description || rest, tasks)
    if (inferred) fields.project = inferred
  }
  if (ONLY_TASK_WORD.test(String(fields.description || '').trim())) delete fields.description
  return normalizeDraft({ action: 'create', fields }, tasks, now)
}

/**
 * Field keywords that can open a new field inside one task segment. Order
 * matters: longer heads come first so「任务备注」wins over「备注」. Whitespace
 * may sit between the characters of a keyword — a line wrap or dictation turns
 *「截止时间」into「截止时 间」— so each character is joined by `\s*`.
 */
const looseWord = (word) => [...word].map(ch => ch.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\s*')
const FIELD_HEAD = new RegExp([
  ['任务备注', '备注'],
  ['任务描述', '描述'],
  ['截止时间', '截止日期', '截止', '期限'],
  ['状态'],
  ['项目归属客户', '归属客户', '项目名称', '客户名称', '客户', '项目'],
].map(group => `(${group.map(looseWord).join('|')})`).join('|'), 'g')

/** Two-character change verbs (also used to trim a value's leading verb). */
const COMPOUND_VERB = '改成|改成为|改为|改到|改至|改在|设置为|设定为|设为|设置|写成|替换成|替换为|更换成|更换为|变更为|变成|调整为|调整至|调整到|调整|更新为|更新成|更新|延期到|延期至|推迟到|提前到|提前至|定在|定于|延期|推迟|提前|追加|再加上|加上|添加|补充|增加|再加|设置'
/** Single-character verbs: only a verb, never a value prefix. */
const BARE_VERB = '改|加|是|为|即'
/** A keyword opens a field only when one of these follows it. */
const HEAD_VERB = new RegExp(`^(?:${COMPOUND_VERB}|${BARE_VERB})`)
/** Leading verb of a value; a bare verb is stripped only before a separator. */
const VALUE_VERB = new RegExp(`^\\s*(?:(?:${COMPOUND_VERB})|(?:${BARE_VERB})(?=[\\s:：=]))\\s*[:：=]?\\s*`)
/** 「备注加：xxx」appends; everything else replaces. */
const APPEND_HEAD = /^\s*(?:的)?(?:(?:里|中|后面?)\s*)?(?:追加|添加|补充|增加|再加上|加上|再加|加(?=[\s:：=]))(?:\s*[:：=]\s*)?/
/** Free-text leftovers that only restate when something happened. */
const TIME_FILLER = /^(?:(?:上|本|这|下|上个|下个)?周[一二三四五六日天]?|周末|昨天|今天|明[日天]|后天|刚刚|已经|已|曾经|就|才|现在|目前|当时|于|在|是|的|了|着|过|[\s，,。.；;、:：])*$/
const STATUS_WORD = /(已经完成|已经关闭|已完成|已关闭|已暂停|待处理|进行中|完成了|办完|做完|暂停|关闭)/

function statusValue(word) {
  if (/关闭/.test(word)) return '已关闭'
  if (/完成|办完|做完/.test(word)) return '已完成'
  return word
}

/** Whether the text right before a keyword makes it a field head, not a value. */
function headLead(text, index) {
  if (index <= 0) return true
  return /(?:[\s\u3000，,；;、（(【\[：:＝=]|的|把|将|给|向|对|关于|请|需要|需|要|修改|改动|变更|更新|调整|然后|同时|并且|另外)$/.test(text.slice(0, index))
}

/**
 * A keyword is a real field boundary only when a change verb follows it, or
 * (for 截止/状态) a date or status value. This keeps free text such as
 *「状态机设计文档」inside the note value while still splitting
 *「备注改成 …，截止改到 …」into two fields.
 */
function headSignal(kind, rest) {
  const r = String(rest || '').replace(/^[\s\u3000]+/, '')
  if (!r) return false
  // 「备注：xxx」— a colon alone is enough to open a field.
  if (/^[:：=]/.test(r)) return true
  if (HEAD_VERB.test(r)) return true
  // 「截止日期到下周末」/「截止到 1月9号」— a preposition before the date also
  // opens a deadline field, not just a change verb.
  if (kind === 'deadline' && /^(?:(?:到|至|在|于|前)\s*)?(?:\d|今天|今日|明[日天]|后天|周[一二三四五六日天]|周末|[下本这]周|[下本这]月|明[年月]|今[年月])/.test(r)) return true
  if (kind === 'status' && /^(?:已经|已|待处理|进行中|已暂停|暂停|关闭|已完成|完成|办完|做完|未完成|还没有)/.test(r)) return true
  return false
}

/** Split one task segment into field spans; kind === null means free text. */
function splitFieldSpans(text) {
  const s = String(text || '')
  const heads = []
  const re = new RegExp(FIELD_HEAD.source, 'g')
  let m
  while ((m = re.exec(s))) {
    const kind = m[1] ? 'note' : m[2] ? 'description' : m[3] ? 'deadline' : m[4] ? 'status' : 'project'
    if (!headLead(s, m.index) || !headSignal(kind, s.slice(m.index + m[0].length))) continue
    heads.push({ kind, index: m.index, end: m.index + m[0].length })
  }
  const cuts = [{ kind: null, index: 0, end: 0 }, ...heads]
  const spans = []
  for (let i = 0; i < cuts.length; i += 1) {
    const from = cuts[i].end
    const to = i + 1 < cuts.length ? cuts[i + 1].index : s.length
    if (to > from) spans.push({ kind: cuts[i].kind, text: s.slice(from, to) })
  }
  return spans
}

/** 「备注加：xxx」→ append, 「备注改成 xxx」→ replace. */
function readTextValue(raw) {
  const s = String(raw || '')
  const append = APPEND_HEAD.exec(s)
  if (append) {
    const text = cleanValue(s.slice(append[0].length))
    if (text) return { append: true, text }
  }
  return { append: false, text: cleanValue(s.replace(VALUE_VERB, '')) }
}

/**
 * Turn field spans into draft fields. A note value runs until the next field
 * keyword, so「备注：ppt 已精简完毕，需要提供中启、耀欣的报价单据 截止 …」keeps
 * the whole sentence instead of stopping at the first comma.
 */
function fieldsFromSpans(spans, now) {
  const fields = {}
  let deadlineMissing = false
  let explicit = false
  const addNote = (text, append) => {
    if (append) {
      fields.noteAppend = fields.noteAppend ? `${fields.noteAppend}；${text}` : text
      delete fields.note
    } else {
      fields.note = fields.note ? `${fields.note.replace(/[，,；;]$/, '')}，${text}` : text
      delete fields.noteAppend
    }
  }
  for (const span of spans) {
    const raw = String(span.text || '')
    // Never let text carrying another task's ID leak into this draft.
    if (/T\d{3,}/i.test(raw)) continue
    if (span.kind === 'note' || span.kind === 'description') {
      const read = readTextValue(raw)
      if (!read.text) continue
      explicit = true
      if (span.kind === 'description') {
        if (read.append) {
          fields.descriptionAppend = fields.descriptionAppend ? `${fields.descriptionAppend}；${read.text}` : read.text
          delete fields.description
        } else {
          fields.description = fields.description ? `${fields.description.replace(/[，,；;]$/, '')}，${read.text}` : read.text
          delete fields.descriptionAppend
        }
      } else addNote(read.text, read.append)
      continue
    }
    if (span.kind === 'deadline') {
      const date = resolveChineseDate(raw, now)
      if (date) fields.deadline = date
      else deadlineMissing = true
      explicit = true
      continue
    }
    if (span.kind === 'project') {
      const value = cleanValue(raw.replace(VALUE_VERB, ''))
      if (value) fields.project = value
      explicit = true
      continue
    }
    // Free text, or a 状态 field: a status word wins, the rest is note text.
    const status = STATUS_WORD.exec(raw)
    let rest = raw
    if (status) {
      fields.status = statusValue(status[1])
      if (span.kind === 'status') explicit = true
      rest = cleanValue(raw.replace(status[0], ' '))
      if (span.kind === 'status' || !rest || TIME_FILLER.test(rest)) continue
    } else {
      rest = cleanValue(raw.replace(/^[\s\u3000]*(?:把|将|给|对|向|关于|请|需要|需|要|再|然后|同时|并且|另外|的|修改|改动|变更|调整|更新)\s*/, ''))
    }
    if (rest.length >= 2) addNote(rest, false)
  }
  return { fields, deadlineMissing, explicit }
}

/**
 * Zero-latency deterministic interpreter for the common phrasings:
 *   - 新增：xxx（截止下周五）
 *   - T073 已完成 / 关闭 T073
 *   - 把 T073 备注改成 xxx / T073 备注为 xxx
 *   - 给 T073 备注加：xxx
 *   - T073 截止改到下周五 / 把 T073 备注改成 xxx，截止改到下周五 1月1日
 * Returns null when the phrasing needs the model's help.
 */
export function fastInterpret(text, tasks, now = beijingNow()) {
  const s = String(text || '').trim().replace(/\s+/g, ' ')
  if (!s) return { intent: 'ask', reply: '请说要做什么。', draft: null }
  if (/^(取消|算了|不写了|放弃)$/i.test(s)) return { intent: 'cancel', reply: '已取消，未写入任何内容。', draft: null }
  if (/^(确认|确定|确认写入|写入|好|好的|可以|就这么写|ok|yes)$/i.test(s)) return { intent: 'write', reply: '确认写入。', draft: null }

  const CREATE_HEAD = /^(?:新增|添加|登记|新建|加一条|加个任务)(?:\s*(?:一个|一条|一项))?\s*(?:新任务|任务|待办)?[：:\s]*(.+)$/
  const CREATE_ANY = /(?:新增|添加|登记|新建|加一条|加个任务|增加)(?:\s*(?:一个|一条|一项))?\s*(?:新任务|任务|待办)?/i
  const createHead = CREATE_HEAD.exec(s)
  // A creation instruction may appear anywhere, including after several task
  // edits ("…t107截止时间改在下周末 增加一个新任务 甘肃新华项目 …").
  const createAt = createHead ? 0 : s.search(CREATE_ANY)
  const head = createAt > 0 ? s.slice(0, createAt) : (createHead ? '' : s)
  const tail = createAt >= 0 ? s.slice(createAt).replace(CREATE_ANY, '') : ''
  if (createHead && !/T\d{3,}/i.test(s)) {
    return draftMissingReply(parseCreate(s.replace(CREATE_HEAD, '$1').trim(), tasks, now), now)
  }
  if (createAt < 0 && !/T\d{3,}/i.test(s)) return null

  // Split at EVERY task-ID boundary, including IDs glued directly to Chinese
  // text ("下周末t105 上周五已经完成t106"), which is how voice/dictation input
  // arrives. Only avoid cutting inside an ASCII word ("ATT105").
  const segments = head.split(/(?<![A-Za-z0-9])(?=[Tt]\d{3,})/).map(x => x.trim()).filter(x => /T\d{3,}/i.test(x))

  const drafts = []
  const errors = []
  const seenIds = new Set()
  for (const segment of segments) {
    const id = /T\d{3,}/i.exec(segment)[0].toUpperCase()
    if (seenIds.has(id)) continue
    seenIds.add(id)
    const task = tasks.find(t => t.id === id)
    if (!task) { errors.push(`没有找到 ${id}，请核对任务 ID。`); continue }

    const body = segment.replace(/T\d{3,}/i, ' ')
    const { fields, deadlineMissing } = fieldsFromSpans(splitFieldSpans(body), now)
    if (Object.keys(fields).length === 0 && !deadlineMissing) {
      errors.push(`对 ${id} 未识别到具体修改，请补充「备注」「状态」或「截止时间」。`)
      continue
    }
    const draft = normalizeDraft({ action: fields.status === '已关闭' ? 'close' : 'update', taskId: id, fields }, tasks, now)
    if (deadlineMissing && !draft.error) { draft.missing = ['截止时间']; draft.fields.deadline = '' }
    if (draft.error) errors.push(draft.error)
    else drafts.push(draft)
  }
  if (tail.trim()) {
    const createDraft = parseCreate(tail.trim(), tasks, now)
    if (createDraft.error) errors.push(createDraft.error)
    else drafts.push(createDraft)
  }
  if (drafts.length === 0) {
    return { intent: 'ask', reply: errors.join(' ') || '没有识别到可执行的任务修改。', draft: null, drafts: null, quickOptions: [] }
  }
  const missing = drafts.filter(d => d.missing?.length > 0)
  const reply = errors.length
    ? `${errors.join(' ')} 其余已识别的内容如下：`
    : missing.length ? '已识别多条修改，还差必填字段：截止时间。' : '好，补齐后是这样，确认没问题我就写入：'
  return {
    intent: missing.length ? 'ask' : 'confirm',
    reply,
    draft: drafts[0],
    drafts,
    quickOptions: missing.length ? quickDateOptions(now) : ['确认写入', '智能分析', '取消'],
  }
}

function deterministicInterpret(text, tasks, now) {
  const fast = fastInterpret(text, tasks, now)
  return fast || { intent: 'ask', reply: '没听明白要登记还是修改任务。可以说「新增：湖北新华投标资料准备」「T106 已完成」「把 T073 备注改成 …，截止改到下周五」。', draft: null }
}

function draftMissingReply(draft, now) {
  if (!draft) return { intent: 'ask', reply: '没有识别到可执行的任务动作。', draft: null }
  if (draft.error) return { intent: 'ask', reply: draft.error, draft: null }
  if (draft.missing.length > 0) {
    return {
      intent: 'ask',
      reply: `收到，登记为「新增任务」。还差一项必填：${draft.missing.join('、')}。哪天要？`,
      quickOptions: draft.missing.includes('截止时间') ? quickDateOptions(now) : [],
      draft,
    }
  }
  if (draft.soft?.length > 0) {
    return {
      intent: 'ask',
      reply: `收到，还差一项：${draft.soft.join('、')}（可以跳过，跳过就留空）。是哪个项目？`,
      quickOptions: [...(draft.projects || []), '跳过项目'],
      draft,
    }
  }
  return {
    intent: 'confirm',
    reply: draft.fields?.noteAppend || draft.fields?.descriptionAppend
      ? `好，追加内容后是这样，确认没问题我就写入：`
      : '好，补齐后是这样，确认没问题我就写入：',
    quickOptions: ['确认写入', '智能分析', '取消'],
    draft,
  }
}

function applyCorrection(draft, text, now) {
  const next = { ...draft, fields: { ...draft.fields }, missing: [] }
  const t = String(text || '').trim()
  // Same span rules as the main path, so a correction such as
  //「备注改成 报价单据还没齐，截止改到 12月31日」keeps the whole note.
  const { fields, deadlineMissing, explicit } = fieldsFromSpans(splitFieldSpans(t), now)
  // Free text alone is not a correction: only an explicit field keyword (or an
  // unresolvable deadline) counts, so「下周五 01-01」still fills the date.
  if (explicit) {
    if ('note' in fields) delete next.fields.noteAppend
    if ('noteAppend' in fields) delete next.fields.note
    if ('description' in fields) delete next.fields.descriptionAppend
    if ('descriptionAppend' in fields) delete next.fields.description
    if ('status' in fields && !VALID_STATUSES.includes(fields.status)) delete fields.status
    Object.assign(next.fields, fields)
  } else if (/^跳过项目$/.test(t)) {
    delete next.fields.project
    next.projectSkipped = true
  } else if (next.soft?.includes('项目名称') && t && !hasDateExpression(t) && t.length <= 24) {
    next.fields.project = cleanValue(t)
    next.projectSkipped = false
  } else if (next.missing?.includes('截止时间') || !next.fields.deadline) {
    const date = resolveChineseDate(t, now)
    if (date) next.fields.deadline = date
    else return null
  } else {
    return null
  }
  const missing = []
  // An unresolvable date keeps the previous value instead of blanking the field.
  if (deadlineMissing) missing.push('截止时间')
  if (next.action === 'create' && !next.fields.description) missing.push('任务描述')
  if (next.action === 'create' && !next.fields.deadline) missing.push('截止时间')
  next.missing = missing
  const soft = []
  if (next.action === 'create' && !next.fields.project && !next.projectSkipped) soft.push('项目名称')
  next.soft = soft
  return next
}

const SYSTEM_PROMPT = `你是待办清单助手，只做判断与追问，绝不执行写入。
当前北京时间：{now}。任务清单摘要（每行：ID | 描述 | 截止时间 | 状态）：
{tasks}

用户说一句话，可能包含多件事。只输出一个 JSON 对象，不要解释、不要 Markdown 围栏：
{"intent":"ask|confirm|cancel","action":"create|update|close","taskId":"Txxx","fields":{"description":"","deadline":"YYYY-MM-DD HH:MM","project":"","status":"","completedAt":"","method":"","note":"","noteAppend":"","descriptionAppend":""},"question":"缺字段时的一句追问","quickOptions":["可选快捷回复"]}

规则：
1. 新增任务必须填 description 与 deadline（YYYY-MM-DD HH:MM）；相对日期按北京时间换算。缺必填字段时 intent="ask"，question 明确问缺哪一项，quickOptions 给 3~4 个日期选项。
2. 信息齐全时 intent="confirm"，fields 填完整，question 用一句话复述补齐结果。
3. 用户明确说「确认写入」时 intent="confirm" 且 action="write"（前端会据此调用写入接口）；说「取消」时 intent="cancel"。
4. 用户纠正已复述的草稿（如「改成 12-31」）时只返回变更后的 fields 与 intent="confirm"。
5. 用户说「给 Txxx 备注加：…」「给 Txxx 描述追加：…」时，使用 noteAppend / descriptionAppend 字段填新增文字，不要覆盖原内容。
6. 状态合法值：${VALID_STATUSES.join('/')}。只能依据清单中真实存在的 ID 修改。
7. 备注 / 任务描述可能包含多个分句（例：「ppt 已精简完毕，需要提供中启、耀欣的报价单据」），必须整段原样保留，不得只取第一句、按逗号截断或丢字。`

export async function interpretChat({
  text, history = [], draft = null, drafts = null, tasks = [], route = null,
  config = {}, followSessionModel = true, umc = {}, ctx,
  now = beijingNow(),
}) {
  const s = String(text || '').trim()
  const activeDrafts = Array.isArray(drafts) && drafts.length ? drafts : (draft ? [draft] : [])
  // Fast deterministic path: zero model latency for confirmations, new tasks,
  // status changes, note replacement/append and deadline changes.
  const fast = fastInterpret(s, tasks, now)
  if (fast) {
    if (fast.intent === 'write') {
      return activeDrafts.length && activeDrafts.every(d => !d.missing?.length)
        ? { intent: 'write', reply: '确认写入。', draft: activeDrafts[0], drafts: activeDrafts }
        : { intent: 'ask', reply: '还没有可写入的草稿，请先用一句话说明要做什么。', draft: null, quickOptions: [] }
    }
    return fast
  }
  if (/^(确认|确定|确认写入|写入|就这么写|ok|yes)$/i.test(s) && draft) {
    if (draft.missing?.length > 0) return draftMissingReply(draft, now)
    return { intent: 'write', reply: '确认写入。', draft, drafts: activeDrafts }
  }
  if (activeDrafts.length && activeDrafts.some(d => d.missing?.length > 0 || d.soft?.length > 0)) {
    const corrected = activeDrafts.map(d => (d.missing?.length || d.soft?.length) ? applyCorrection(d, s, now) : d)
    if (corrected.some(Boolean)) {
      const next = corrected.map((d, i) => d || activeDrafts[i])
      const missing = next.some(d => d.missing?.length > 0)
      const soft = !missing && next.some(d => d.soft?.length > 0)
      return {
        intent: missing || soft ? 'ask' : 'confirm',
        reply: missing ? '已识别多条修改，还差必填字段：截止时间。'
          : soft ? '收到，还差一项：项目名称（可以跳过）。是哪个项目？'
            : '好，补齐后是这样，确认没问题我就写入：',
        draft: next[0], drafts: next,
        quickOptions: missing ? quickDateOptions(now)
          : soft ? [...(next[0].projects || []), '跳过项目']
            : ['确认写入', '取消'],
      }
    }
  }
  if (draft && /(改成|改为|设为|改到)/.test(s)) {
    const corrected = applyCorrection(draft, s, now)
    if (corrected) {
      const res = draftMissingReply(corrected, now)
      return { ...res, drafts: [corrected] }
    }
  }

  try {
    const { raw } = await modelInterpret({ text: s, history, tasks, route, config, followSessionModel, umc, ctx, now })
    const parsed = parseJsonObject(raw)
    if (parsed) {
      if (parsed.intent === 'cancel') return { intent: 'cancel', reply: '已取消，未写入任何内容。', draft: null }
      if (parsed.intent === 'write' && draft) return { intent: 'write', reply: '确认写入。', draft, drafts: activeDrafts }
      const nextDraft = normalizeDraft({
        action: parsed.action, taskId: parsed.taskId, fields: parsed.fields,
      }, tasks, now)
      if (nextDraft && !nextDraft.error) {
        // Dates are always resolved from the user's own wording, never from a
        // model's guessed YYYY-MM-DD conversion.
        if (hasDateExpression(s)) {
          const localDate = resolveChineseDate(s, now)
          if (localDate) {
            if (nextDraft.action === 'create' || 'deadline' in nextDraft.fields) nextDraft.fields.deadline = localDate
          }
        }
        if (/(备注|任务备注)\s*(?:改成|改为|设为|写成|替换为)/.test(s)) {
          delete nextDraft.fields.noteAppend
        }
        const res = draftMissingReply(nextDraft, now)
        if (parsed.question && res.intent === 'ask') res.reply = parsed.question
        if (Array.isArray(parsed.quickOptions) && parsed.quickOptions.length && res.intent === 'ask') {
          res.quickOptions = parsed.quickOptions.slice(0, 5)
        }
        return { ...res, drafts: [nextDraft] }
      }
      return { intent: 'ask', reply: parsed.question || nextDraft?.error || '请再说明一下任务信息。', draft: null, quickOptions: [] }
    }
  } catch (error) {
    const fallback = deterministicInterpret(s, tasks, now)
    return { ...fallback, reply: `${fallback.reply}（模型不可用，已按规则解析：${String(error.message || error).slice(0, 160)}）` }
  }
  return deterministicInterpret(s, tasks, now)
}

async function modelInterpret({
  text, history = [], tasks = [], route = null, config = {},
  followSessionModel = true, umc = {}, ctx, now, extraSystem = '',
}) {
  const catalog = await modelCatalog(ctx, umc)
  const selected = resolveRoute(route, config, catalog, followSessionModel)
  // Minimal context: only mentioned IDs plus a handful of active tasks.
  const mentioned = new Set((String(text || '').toUpperCase().match(/T\d{3,}/g) || []))
  const relevant = tasks.filter(t => mentioned.has(t.id) || (!['已完成', '已关闭'].includes(t.status) && t.group === 'overdue'))
  const taskSummary = relevant.slice(0, 14).map(t =>
    `${t.id} | ${t.description} | 截止 ${t.deadline || '无'} | ${t.status}`).join('\n')
  const system = SYSTEM_PROMPT.replace('{now}', now.time).replace('{tasks}', taskSummary || '（空）') + extraSystem
  // An explicit "re-analyze" uses only the user's own utterances: the previous
  // wrong assistant draft must not anchor the model's new interpretation.
  const context = history.filter(m => m.role === 'user').slice(-3)
    .map(m => ({ role: 'user', content: String(m.content || '') }))
  // `history` usually already ends with the current utterance; avoid sending
  // the same original wording twice to the model.
  if (context.length && context[context.length - 1].content === String(text || '')) context.pop()
  const messages = [...context, { role: 'user', content: String(text || '') }]
  const raw = await callModel(ctx, { route: selected, system, messages, maxTokens: 600, timeoutMs: 15000 })
  return { raw, selected }
}

/**
 * "智能分析" path: bypasses fastInterpret and correction, forces a model call
 * on the user's original wording, and logs the mis-analysis case to
 * `<todolist dir>/分析错误.md` for later parser improvements.
 */
export async function reanalyzeChat({
  text, history = [], draft = null, drafts = null, tasks = [], route = null,
  config = {}, followSessionModel = true, umc = {}, ctx, filePath = '',
}) {
  const now = beijingNow()
  const s = String(text || '').trim()
  const activeDrafts = Array.isArray(drafts) && drafts.length ? drafts : (draft ? [draft] : [])
  const extraSystem = activeDrafts.length
    ? `\n8. 上一轮自动分析给出的草稿被用户标记为「分析错误」，仅供参考、切勿照抄：${JSON.stringify(activeDrafts)}。请只依据用户原始录入与任务清单重新判断，备注 / 任务描述的全部分句必须原样保留。`
    : ''
  let result = null
  let error = ''
  try {
    const { raw } = await modelInterpret({ text: s, history, tasks, route, config, followSessionModel, umc, ctx, now, extraSystem })
    const parsed = parseJsonObject(raw)
    if (parsed?.intent === 'cancel') {
      result = { intent: 'cancel', reply: '已取消，未写入任何内容。', draft: null, drafts: null, quickOptions: [] }
    } else if (parsed) {
      const nextDraft = normalizeDraft({ action: parsed.action, taskId: parsed.taskId, fields: parsed.fields }, tasks, now)
      if (nextDraft && !nextDraft.error) {
        if (hasDateExpression(s)) {
          const localDate = resolveChineseDate(s, now)
          if (localDate && (nextDraft.action === 'create' || 'deadline' in nextDraft.fields)) nextDraft.fields.deadline = localDate
        }
        if (/(备注|任务备注)\s*(?:改成|改为|设为|写成|替换为)/.test(s)) delete nextDraft.fields.noteAppend
        const res = draftMissingReply(nextDraft, now)
        if (parsed.question && res.intent === 'ask') res.reply = parsed.question
        if (Array.isArray(parsed.quickOptions) && parsed.quickOptions.length && res.intent === 'ask') {
          res.quickOptions = parsed.quickOptions.slice(0, 5)
        }
        result = { ...res, drafts: [nextDraft], modelAnalyzed: true }
      }
    }
    if (!result) error = '模型未返回可解析的草稿'
  } catch (e) {
    error = String(e?.message || e)
  }
  let errorLog = ''
  if (filePath && s) {
    try {
      errorLog = await appendAnalysisError({
        filePath, original: s, wrongDraft: activeDrafts,
        result: result?.drafts || result?.draft || null,
        error: error || undefined, now,
      }) || ''
    } catch (e) {
      error = `${error ? `${error}；` : ''}错误记录写入失败：${String(e?.message || e)}`
    }
  }
  if (result) return { ...result, errorLog }
  return {
    intent: 'ask',
    reply: `智能分析未完成：${error || '模型未返回有效草稿'}。原草稿保留，可重试或手工修正。`,
    draft: draft || null,
    drafts: activeDrafts.length ? activeDrafts : null,
    quickOptions: activeDrafts.length ? ['确认写入', '智能分析', '取消'] : ['取消'],
    errorLog,
  }
}
