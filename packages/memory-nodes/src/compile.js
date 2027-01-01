/**
 * dsh-memory-nodes — compile (二次编译) and injection text builders.
 *
 * The compiler asks the LLM to re-distil accumulated raw records into a fixed
 * five-section Markdown structure (design v1.0 §4.3/§7). Pure string logic only;
 * the actual LLM call lives in the entry module (ctx.llm.stream).
 */
import { maskSecrets, SECRET_DETECTION } from './store.js';

export const SECTIONS = ['概览', '关键事实', '偏好与约定', '进行中事项', '历史坑'];

/** Hard per-section entry caps; the compiler prompt and validator share this table. */
export const SECTION_CAPS = Object.freeze({ 概览: 2, 关键事实: 8, 偏好与约定: 6, 进行中事项: 3, 历史坑: 3 });

/** Max characters per entry, excluding the trailing [#seq] source annotation. */
export const MAX_ENTRY_CHARS = 80;

/** Trailing source annotation: [#12] or [#3,#7]. */
const SOURCE_TAG_RE = /\[#(\d+(?:,#\d+)*)\]\s*$/;

const KIND_LABEL = { observe: '观察', decision: '决策', preference: '偏好', fact: '事实', pitfall: '坑' };
const COMPACT_MARKER = '> …[已按预算精简]';

/** Parse the capture group of SOURCE_TAG_RE ("3" or "3,#7") into numbers. */
function tagNumbers(tagBody) {
  return String(tagBody).split(',').map(s => Number(s.replace(/^#/, '')));
}

/** Collect every seq referenced by [#seq] annotations in a compiled text. */
export function parseSourceSeqs(markdown) {
  const seqs = new Set();
  for (const line of String(markdown ?? '').split('\n')) {
    const m = SOURCE_TAG_RE.exec(line.trim());
    if (!m) continue;
    for (const n of tagNumbers(m[1])) seqs.add(n);
  }
  return seqs;
}

function renderRawLines(records) {
  return records
    .map(r => `${r.seq}. [${r.ts.slice(0, 16).replace('T', ' ')}][${KIND_LABEL[r.kind] ?? r.kind}] ${maskSecrets(r.text)}`)
    .join('\n');
}

/** Build the compiler user prompt: instructions + prior compiled + new raw records. */
export function buildCompilePrompt({ nodeLabel, priorCompiled, records, budgetBytes, force = false }) {
  const prior = priorCompiled?.trim()
    ? `【现有编译层（在其基础上合并、去重、更新；默认丢弃，除非能说明未来新会话会用到）】\n${priorCompiled.trim()}\n`
    : '【现有编译层】（暂无）\n';
  const sectionList = SECTIONS.map(s => `## ${s}`).join('、');
  const capList = SECTIONS.map(s => `${s}≤${SECTION_CAPS[s]}`).join('、');
  const lines = [
    `你是「${nodeLabel}」长期记忆节点的编译器。下面是该节点的现有编译层与新增原始记录。`,
    force ? '本次任务重点是精简：对现有编译层逐条重新裁决，保留仍然有效的结论并去掉过时、低价值内容。' : '请先对每条记录逐条裁决，再输出新的编译层 Markdown。',
    '',
    '【第一步：逐条裁决（只在你内部进行，不要输出裁决表）】',
    '对每条新增原始记录和现有编译层的每一条，判定为以下四种之一：',
    '- keep：长期有效、无法从仓库/AGENTS.md/代码直接推导、会影响未来新会话的行为或决策；',
    '- merge：与既有条目重复或可合并，合并后保留最新结论与全部来源 seq；',
    '- drop：寒暄、过程观察（observe）、一次性过程细节、构建/测试/运行结果、代码片段、长路径、URL 参数、临时环境状态；',
    '- expire：版本号/发布清单、待办进度、已完成的进行中事项、已被新记录推翻的内容、已修复且不会再犯的坑。',
    '准入三问（任一为否即 drop 或 expire）：① 30 天后是否仍成立？② 不记的话，下次新会话能否不靠翻仓库/AGENTS.md/代码就知道？③ 会不会改变未来行为或决策？',
    '默认丢弃，除非能说明未来新会话会用到。',
    '',
    '【第二步：输出要求】',
    `1. 结构固定为且仅为以下五个二级标题，顺序不变、不增不减：${sectionList}；`,
    `2. 每条一行、以 "- " 开头；每条正文不超过 ${MAX_ENTRY_CHARS} 个汉字（来源标注不计入）；`,
    `3. 每节条数上限：${capList}；宁可少写；某节没有可保留内容时只保留标题，不写占位条目；`,
    '4. 每条必须以 [#seq] 来源标注结尾（seq 为原始记录行首的序号；多条来源写成 [#3,#7]）；保留的旧条目沿用其原 [#seq]，合并时补上新 seq；禁止编造不存在的 seq；没有 [#seq] 标注的旧版遗留条目，只有在能被本次新增原始记录支持时才保留并标注对应 seq，否则丢弃；',
    '5. 同一事实以最新记录为准；已被推翻或过时的内容不要保留；「进行中事项」只保留仍待办且会跨会话继续的事项，「历史坑」只保留仍可能复发的；',
    `6. 全文不超过 ${budgetBytes} 字节（约 ${Math.floor(budgetBytes / 3)} 个汉字）；超限会按节顺序从后往前整条丢弃；`,
    '7. 不得包含任何密钥、令牌、凭据样式字符串；发现即以 [REDACTED] 代替；',
    '8. 只输出 Markdown 正文，不要解释、不要裁决表、不要代码围栏。',
    '',
    prior,
  ];
  if (records.length > 0) {
    lines.push(`【新增原始记录（共 ${records.length} 条，已按时间排序；行首数字即 seq）】`, renderRawLines(records));
  } else {
    lines.push('【新增原始记录】（无；请直接对现有编译层逐条重新裁决并精简）');
  }
  return lines.join('\n');
}

/**
 * Content contract for compiler output: five sections in fixed order, bullet-only
 * entries, per-section caps, per-entry length limit and a trailing [#seq] source
 * annotation on every entry. When options.allowedSeqs is given, cited seqs must
 * belong to it. Manual edits stay freeform via validateManual().
 */
export function validateCompiled(markdown, budgetBytes, options = {}) {
  const text = String(markdown ?? '');
  const base = validateManual(text, budgetBytes);
  if (!base.ok) return base;
  const lines = text.replace(/\r\n/g, '\n').split('\n').map(l => l.trim());
  const titles = lines.filter(l => l.startsWith('## ')).map(l => l.slice(3).trim());
  const missing = SECTIONS.filter(s => !titles.includes(s));
  if (missing.length > 0) return { ok: false, reason: `缺少小节: ${missing.join('、')}` };
  const extra = titles.filter(t => !SECTIONS.includes(t));
  if (extra.length > 0) return { ok: false, reason: `存在未定义小节: ${extra.join('、')}` };
  if (titles.join('|') !== SECTIONS.join('|')) return { ok: false, reason: `小节顺序或数量不符合要求: ${titles.join('、')}` };
  const allowed = options.allowedSeqs ? new Set([...options.allowedSeqs].map(Number)) : null;
  let section = null;
  let count = 0;
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('## ')) { section = line.slice(3).trim(); count = 0; continue; }
    if (!section) continue;
    if (line.startsWith('>')) continue; // compaction marker / notes
    if (!line.startsWith('- ')) return { ok: false, reason: `「${section}」存在非条目行（须以 "- " 开头）: ${line.slice(0, 20)}` };
    count += 1;
    const cap = SECTION_CAPS[section];
    if (count > cap) return { ok: false, reason: `「${section}」条目数 ${count} 超过上限 ${cap}` };
    const tag = SOURCE_TAG_RE.exec(line);
    if (!tag) return { ok: false, reason: `「${section}」第 ${count} 条缺少 [#seq] 来源标注` };
    const body = line.replace(SOURCE_TAG_RE, '').replace(/^- /, '').trim();
    if (!body) return { ok: false, reason: `「${section}」第 ${count} 条内容为空` };
    const chars = [...body].length;
    if (chars > MAX_ENTRY_CHARS) return { ok: false, reason: `「${section}」第 ${count} 条超过 ${MAX_ENTRY_CHARS} 字（${chars} 字）` };
    if (allowed) {
      const seqs = tagNumbers(tag[1]);
      const unknown = seqs.filter(n => !allowed.has(n));
      if (unknown.length > 0) return { ok: false, reason: `「${section}」第 ${count} 条来源标注引用不存在的记录 #${unknown.join('、#')}` };
    }
  }
  return { ok: true };
}

/** Secret + budget check for hand-edited memory (freeform structure allowed). */
export function validateManual(markdown, budgetBytes) {
  const text = String(markdown ?? '');
  if (SECRET_DETECTION.some(re => re.test(text))) {
    return { ok: false, reason: '输出疑似包含凭据样式字符串' };
  }
  if (budgetBytes && Buffer.byteLength(text, 'utf8') > budgetBytes) {
    return { ok: false, reason: `编译层超出预算 ${budgetBytes} 字节` };
  }
  return { ok: true };
}

/** Defensive post-processing applied even to a valid output. */
export function sanitizeCompiled(markdown) {
  return maskSecrets(String(markdown ?? '').trim());
}

function truncateLineByBytes(line, maxBytes) {
  const limit = Math.max(0, maxBytes - Buffer.byteLength('…', 'utf8'));
  let bytes = 0;
  let out = '';
  for (const ch of [...line]) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > limit) break;
    bytes += size;
    out += ch;
  }
  return out + '…';
}

/**
 * Deterministic size guard: keep all five section headings, drop trailing low-priority
 * bullet lines first, then truncate a single oversized line. Never fails a compile on size.
 */
export function compactCompiled(markdown, budgetBytes = 4096) {
  const clean = sanitizeCompiled(markdown).replace(/\r\n/g, '\n');
  if (Buffer.byteLength(clean, 'utf8') <= budgetBytes) return clean;
  const lines = clean.split('\n').filter(l => l.trim());
  const headerIdx = lines.map((l, i) => (l.trim().startsWith('## ') ? i : -1)).filter(i => i >= 0);
  const markerBytes = Buffer.byteLength('\n' + COMPACT_MARKER + '\n', 'utf8');
  if (headerIdx.length === 0) {
    // Freeform manual edit: keep leading lines, truncate by byte budget.
    const acc = [];
    let bytes = 0;
    let dropped = false;
    for (const line of lines) {
      const size = Buffer.byteLength(line, 'utf8') + 1;
      if (bytes + size <= budgetBytes - markerBytes) { acc.push(line); bytes += size; }
      else { dropped = true; break; }
    }
    let out = acc.join('\n');
    if (dropped) out += '\n' + COMPACT_MARKER;
    if (Buffer.byteLength(out, 'utf8') > budgetBytes) {
      out = truncateLineByBytes(out, budgetBytes - Buffer.byteLength('\n' + COMPACT_MARKER, 'utf8'))
        + '\n' + COMPACT_MARKER;
    }
    return out;
  }
  // Structured output: group by the canonical five sections, dropping unknown
  // headings/preamble and any stale compaction marker. Only whole entry lines are
  // ever dropped, so surviving entries keep their [#seq] annotations intact.
  const grouped = new Map(SECTIONS.map(s => [s, []]));
  let current = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('## ')) {
      const name = line.slice(3).trim();
      current = grouped.has(name) ? name : null;
      continue;
    }
    if (current === null || line.startsWith('>')) continue;
    grouped.get(current).push(line);
  }
  const headersBytes = SECTIONS.reduce((n, s) => n + Buffer.byteLength(`## ${s}`, 'utf8') + 1, 0);
  let remaining = Math.max(0, budgetBytes - markerBytes - headersBytes);
  const chosen = new Map(SECTIONS.map(s => [s, []]));
  let dropped = false;
  let exhausted = false;
  for (const name of SECTIONS) {
    if (exhausted) break;
    for (const item of grouped.get(name)) {
      const size = Buffer.byteLength(item, 'utf8') + 1;
      if (size <= remaining) {
        chosen.get(name).push(item);
        remaining -= size;
      } else {
        dropped = true;
        exhausted = true;
        break;
      }
    }
  }
  let out = SECTIONS.map(s => [`## ${s}`, ...chosen.get(s)].join('\n')).join('\n');
  if (dropped) out += '\n' + COMPACT_MARKER;
  return out;
}

/* ---------- injection text (design §5) ---------- */

export const USAGE_HEADER = [
  '<memory-nodes>',
  '以下是你的长期记忆（核心常驻部分）。与当前任务相关时直接使用；',
  '仅当满足「30 天后仍成立、无法从仓库直接推导、会影响未来行为」时才调用 memory_write；版本号/发布清单、待办进度、一次性排障过程不要写入；',
  '平台级只收跨项目通用的用户身份、沟通偏好与通用工作方式；涉及具体项目/代码库的事实与踩坑写入 project；不要写入凭据；',
  '需要检索其他相关条目时调用 memory_search；需要查看完整记忆时调用 memory_read。',
].join('\n');

function truncateByBytes(text, budgetBytes) {
  if (Buffer.byteLength(text, 'utf8') <= budgetBytes) return text;
  // Reserve room for the truncation marker; walk code points to avoid splitting one.
  const limit = Math.max(0, budgetBytes - Buffer.byteLength('\n…[已截断]', 'utf8'));
  const chars = [...text];
  let bytes = 0;
  let out = '';
  for (const ch of chars) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > limit) break;
    bytes += size;
    out += ch;
  }
  return out + '\n…[已截断]';
}

/**
 * Build the injected context text for one node: usage header + compiled body,
 * truncated to the per-node budget (default 8 KB).
 */
export function buildInjectText(compiled, budgetBytes = 8192) {
  const header = USAGE_HEADER;
  const tail = '\n</memory-nodes>';
  if (!compiled || !compiled.trim()) return `${header}\n（该节点暂无编译内容）${tail}`;
  // The whole message must fit the budget: header + tail are part of it.
  const bodyBudget = budgetBytes
    - Buffer.byteLength(header, 'utf8')
    - Buffer.byteLength(tail, 'utf8') - 2;
  const body = truncateByBytes(compiled.trim(), Math.max(512, bodyBudget));
  return `${header}\n${body}${tail}`;
}
