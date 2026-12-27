/**
 * Conversational entry interpreter.
 *
 * The model only judges intent, extracts fields and asks for missing required
 * values. This module NEVER writes todolist.md; the UI presents a confirmation
 * card and only a subsequent /write call mutates the file after backup.
 */
import { beijingNow, VALID_STATUSES } from './store.js'
import { callModel, modelCatalog, parseJsonObject, resolveRoute } from './llm.js'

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
  if (action === 'update' && 'deadline' in fields && !fields.deadline) missing.push('截止时间')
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

    const clauses = segment.replace(/T\d{3,}/i, '').split(/[，,；;]+|\s+(?:同时|并且)\s+/).map(x => x.trim()).filter(Boolean)
    const fields = {}
    let deadlineMissing = false
    for (const clause of clauses) {
      // Never let a clause carrying another task's ID leak into this draft.
      const clauseId = /T\d{3,}/i.exec(clause)?.[0]?.toUpperCase()
      if (clauseId && clauseId !== id) continue
      const replaceNote = /(?:的)?(?:备注|任务备注)\s*(?:改成|改为|设为|写成|替换为|为|[:：=])\s*(.+)$/.exec(clause)
      const appendNote = /(?:的)?(?:备注|任务备注)\s*(?:里|中|后)?\s*(?:加|追加|补充|添加)[：:\s]*(.+)$/i.exec(clause)
      const replaceDesc = /(?:的)?(?:任务描述|描述)\s*(?:改成|改为|设为|写成|替换为|[:：=])\s*(.+)$/.exec(clause)
      const appendDesc = /(?:的)?(?:任务描述|描述)\s*(?:里|中|后)?\s*(?:加|追加|补充|添加)[：:\s]*(.+)$/i.exec(clause)
      const replaceProject = /(?:项目归属客户|项目|归属客户|客户)\s*(?:改成|改为|设为|[:：=])\s*(.+)$/.exec(clause)
      const deadlineMatch = /(?:截止(?:日期|时间)?|期限)\s*(?:改成|改为|改到|改在|设为|延期(?:到)?|推迟(?:到)?|定在|[:：=])?\s*(.+)$/.exec(clause)
      const statusMatch = /(?:状态\s*(?:改成|改为|设为|=)\s*)?(已经完成|已完成|已经关闭|已关闭|待处理|进行中|已暂停|暂停|关闭|完成了|办完|做完)/.exec(clause)

      let matched = false
      if (replaceNote) fields.note = cleanValue(replaceNote[1])
      else if (appendNote) fields.noteAppend = cleanValue(appendNote[1])
      if (replaceDesc) fields.description = cleanValue(replaceDesc[1])
      else if (appendDesc) fields.descriptionAppend = cleanValue(appendDesc[1])
      if (replaceProject) fields.project = cleanValue(replaceProject[1])
      if (deadlineMatch) {
        const date = resolveChineseDate(deadlineMatch[1], now) || resolveChineseDate(clause, now)
        if (date) fields.deadline = date
        else deadlineMissing = true
        matched = true
      }
      if (statusMatch) {
        const sWord = statusMatch[1]
        fields.status = /关闭/.test(sWord) ? '已关闭'
          : /完成|办完|做完/.test(sWord) ? '已完成' : sWord
        matched = true
      }
      matched = matched || !!(replaceNote || appendNote || replaceDesc || appendDesc || replaceProject)
      if (!matched) {
        const rest = cleanValue(clause.replace(/T\d{3,}/i, '').replace(/^(?:把|将|的|给|任务)\s*/, ''))
        if (rest.length >= 2) fields.note = rest
      }
    }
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
    quickOptions: missing.length ? quickDateOptions(now) : ['确认写入', '取消'],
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
    quickOptions: ['确认写入', '取消'],
    draft,
  }
}

function applyCorrection(draft, text, now) {
  const next = { ...draft, fields: { ...draft.fields }, missing: [] }
  const t = String(text || '').trim()
  const fieldMatch = /(?:的)?(项目名称|项目|截止(?:时间)?|状态|任务描述|描述|备注)\s*(?:改成|改为|设为|写成|改到|=)\s*(.+)$/.exec(t)
  if (fieldMatch) {
    const key = fieldMatch[1].startsWith('项目') ? 'project'
      : fieldMatch[1].startsWith('截止') ? 'deadline'
        : fieldMatch[1].startsWith('状态') ? 'status'
          : fieldMatch[1].startsWith('备注') ? 'note' : 'description'
    let value = cleanValue(fieldMatch[2])
    if (key === 'deadline') value = resolveChineseDate(fieldMatch[2] + ' ' + t, now) || resolveChineseDate(value, now) || value
    if (key === 'status' && !VALID_STATUSES.includes(value)) return null
    next.fields[key] = value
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
  delete next.fields.noteAppend
  delete next.fields.descriptionAppend
  const missing = []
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
6. 状态合法值：${VALID_STATUSES.join('/')}。只能依据清单中真实存在的 ID 修改。`

export async function interpretChat({
  text, history = [], draft = null, drafts = null, tasks = [], route = null,
  config = {}, followSessionModel = true, umc = {}, ctx,
}) {
  const now = beijingNow()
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

  const catalog = await modelCatalog(ctx, umc)
  const selected = resolveRoute(route, config, catalog, followSessionModel)
  // Minimal context: only mentioned IDs plus a handful of active tasks.
  const mentioned = new Set((s.toUpperCase().match(/T\d{3,}/g) || []))
  const relevant = tasks.filter(t => mentioned.has(t.id) || (!['已完成', '已关闭'].includes(t.status) && t.group === 'overdue'))
  const taskSummary = relevant.slice(0, 14).map(t =>
    `${t.id} | ${t.description} | 截止 ${t.deadline || '无'} | ${t.status}`).join('\n')
  const system = SYSTEM_PROMPT.replace('{now}', now.time).replace('{tasks}', taskSummary || '（空）')
  const messages = [
    ...history.slice(-3).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') })),
    { role: 'user', content: s },
  ]
  try {
    const raw = await callModel(ctx, { route: selected, system, messages, maxTokens: 600, timeoutMs: 15000 })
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
