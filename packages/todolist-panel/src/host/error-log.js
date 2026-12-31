/**
 * Append-only log of mis-analyzed conversational inputs.
 *
 * Lives next to todolist.md as `分析错误.md`. Each "智能分析" click appends one
 * self-contained case (original wording, wrong draft, re-analysis result) so
 * the parser can be corrected later without touching the live ledger.
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { beijingNow } from './store.js'

export const ERROR_LOG_NAME = '分析错误.md'

const HEADER = '# 分析错误记录\n\n> 由待办面板「智能分析」自动追加，记录原始录入、错误分析结果与重新分析结果，供后续修正解析规则参考。'

function fence(value) {
  const text = String(value ?? '').trim().replace(/```/g, "'''")
  return `\n\`\`\`text\n${text}\n\`\`\``
}

/** Render one case as a Markdown section. */
export function renderAnalysisError({ now, original, wrongDraft, result, error }) {
  const blocks = [
    `## ${now.time}（北京时间）`,
    `- 原始录入：${fence(original)}`,
    `- 原分析结果（错误）：${fence(JSON.stringify(wrongDraft, null, 2))}`,
    result
      ? `- 智能分析结果：${fence(JSON.stringify(result, null, 2))}`
      : `- 智能分析结果：${fence(error || '模型不可用，未生成新草稿')}`,
  ]
  return blocks.join('\n')
}

/** Append a case to `<todolist dir>/分析错误.md`, creating the file if absent. */
export async function appendAnalysisError({
  filePath, original, wrongDraft, result, error, now = beijingNow(),
}) {
  const target = join(dirname(filePath), ERROR_LOG_NAME)
  await mkdir(dirname(target), { recursive: true })
  let existing = ''
  try {
    existing = await readFile(target, 'utf8')
  } catch (e) {
    if (e?.code !== 'ENOENT') throw e
  }
  const base = existing.trimEnd() || HEADER
  const entry = renderAnalysisError({ now, original, wrongDraft, result, error })
  const text = `${base}\n\n${entry}\n`
  const tmp = `${target}.dsh-tmp-${now.stamp}`
  try {
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, target)
  } finally {
    await unlink(tmp).catch(() => {})
  }
  return target
}
