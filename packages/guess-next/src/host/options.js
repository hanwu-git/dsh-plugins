/**
 * 猜你下一步~ — pure option rules shared by the Host tool and the projection.
 *
 * No DSH imports here so offline tests can load this module with plain Node.
 * One option is a complete instruction the user would send as a follow-up
 * message; array order is priority order (index 0 = 最优先).
 */

export const TOOL_NAME = 'propose_next_steps'
export const PROPOSAL_KEY = 'guessNextOptions'
export const STATE_VERSION = 1
export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 3
export const MAX_OPTION_CHARS = 2000

export const TOOL_PARAMETERS = {
  options: {
    type: 'array',
    required: true,
    description: '下一步选项，2–3 个；数组顺序即推荐优先级，第一个最优先。',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: {
          type: 'string',
          required: true,
          description: '用户选中后直接发送给模型的完整中文指令：自包含（写明对象、范围、输出格式与关键约束），不要只写简短标题。',
        },
      },
    },
  },
}

export const TOOL_DESCRIPTION = [
  '当你的回复末尾确实存在「让用户选择下一步怎么走」的选项时调用：把 2–3 个可直接发送给模型的完整指令登记到回复末尾的「下一步操作」按钮区。',
  '按钮区排在文档归纳之后；只有调用本工具才会出现，不调用时界面不显示任何东西。',
  '只在真的存在可选项时才调用：至少有 2 个互相不同、都对用户有意义的下一步（例如：按某方案继续 / 换一种做法 / 先暂停并给出别的建议）；只有唯一显然的下一步、普通收尾、寒暄、等待确认或无需选择时，不要调用。',
  '特别地：只要你准备在回复中建议或询问用户是否安装、启用或升级某个插件（例如「需要我帮你执行安装 dsh-connect-doubao-plus@1.24.0 吗？」），就必须调用本工具：把「帮我安装 <完整包名@版本>，并确认启用结果」作为第 1 项（最优先），再配 1–2 个真实替代项（如「先不安装，说明风险与替代方案」或「先继续排查原问题，暂不动插件」），不要只发纯文字询问。',
  '最多 3 个；数组顺序就是推荐优先级，越优先越靠前，第一个会标记为「最优先」。',
  '每个 text 必须是用户单击/双击该按钮后会直接发送的完整指令：自包含（写明对象、范围、输出格式、关键约束），不要只写两三个字的标题或「继续」。可以较长，但要精炼。',
  '选项内容必须基于当前对话的真实上下文与已完成的工作；不要编造用户没说过的需求或套话式选项。',
  '工具调用成功后直接给出最终回复正文；不要在正文里重复列出这些选项。',
].join('\n')

export const GUIDANCE_TEXT = [
  '【猜你下一步~】你可以用 propose_next_steps 工具在回复末尾提供最多 3 个下一步选项按钮。',
  '仅当确实存在至少 2 个值得用户选择的下一步时才调用；没有真正的选择时不要调用，界面不会出现任何按钮。',
  '只要回复中询问或建议安装、启用、升级插件，就必须调用本工具：第 1 项写「帮我安装 <完整包名@版本>，并确认启用结果」，再配 1–2 个真实替代项，不要只发纯文字询问。',
  '选项按推荐优先级从高到低排列，每项的 text 是用户选中后会直接发送的完整指令。',
  '调用成功后直接写最终回复，不必在正文里重复这些选项。',
].join(' ')

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

/** Normalize one option text: strip control characters and collapse whitespace. */
export function normalizeOptionText(value) {
  if (typeof value !== 'string') return ''
  return value.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim()
}

function readRawItems(args, depth = 0) {
  let source = args
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source)
    } catch {
      return null
    }
    if (depth < 2) return readRawItems(source, depth + 1)
  }
  if (Array.isArray(source)) return source
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return null
  if (Array.isArray(source.options)) return source.options
  if (depth >= 2) return null
  if (typeof source.options === 'string') return readRawItems(source.options, depth + 1)
  if (source.arguments !== undefined) return readRawItems(source.arguments, depth + 1)
  return null
}

/**
 * Normalize an options array into `[{ text }]`: drop blanks/duplicates and
 * over-long entries, keep priority order, and cap at MAX_OPTIONS.
 * Returns null when fewer than MIN_OPTIONS usable options remain.
 */
export function normalizeProposal(list) {
  if (!Array.isArray(list)) return null
  const seen = new Set()
  const out = []
  for (const item of list) {
    const raw = typeof item === 'string' ? item : item && typeof item === 'object' ? item.text : undefined
    const text = normalizeOptionText(raw)
    if (text === '' || text.length > MAX_OPTION_CHARS || seen.has(text)) continue
    seen.add(text)
    out.push({ text })
    if (out.length >= MAX_OPTIONS) break
  }
  return out.length >= MIN_OPTIONS ? out : null
}

/**
 * Parse model-supplied tool arguments (object or JSON string) into a valid
 * proposal, or null. Used by the projection on `tool/call` events.
 */
export function parseOptionsInput(args) {
  return normalizeProposal(readRawItems(args))
}

/**
 * Validate the Host tool arguments. Throws an Error whose message tells the
 * model how to correct the call; returns the normalized option array.
 */
export function validateProposalArgs(args) {
  const list = readRawItems(args)
  if (list === null) {
    throw new Error('参数不合法：options 必须是 [{ "text": "完整指令" }, ...] 数组。')
  }
  const normalized = normalizeProposal(list)
  if (normalized === null) {
    const usable = list.length
    throw new Error(
      '需要至少 2 个不同的有效下一步选项（每个 text 为 1–' + MAX_OPTION_CHARS
      + ' 字符的完整指令，最多取前 3 个）。当前有效选项不足 2 个（传入 ' + usable
      + ' 项）。如果没有值得用户选择的下一步，请不要调用本工具，直接给出最终回复。',
    )
  }
  return normalized
}

/** Build the transcript call view for the proposal tool (generic card). */
export function presentProposalCall(args) {
  const options = parseOptionsInput(args)
  if (options === null) return undefined
  const lines = options.map((option, index) => (index + 1) + '. ' + option.text)
  return {
    card: 'generic',
    kind: 'other',
    title: '猜你下一步~ · 记录下一步选项',
    rawInput: { options },
    content: [{ type: 'text', text: lines.join('\n') }],
  }
}

/** Result text shown to the model after a successful proposal. */
export function renderProposalResult(optionsCount) {
  return '已记录 ' + optionsCount
    + ' 个下一步选项（按优先级排序），用户会在本条回复末尾的「下一步操作」按钮区看到它们。'
    + '请直接给出最终回复正文，不必在正文里重复列出这些选项。'
}
