/**
 * dsh-memory-nodes — compile (二次编译) and injection text builders.
 *
 * The compiler asks the LLM to re-distil accumulated raw records into a fixed
 * five-section Markdown structure (design v1.0 §4.3/§7). Pure string logic only;
 * the actual LLM call lives in the entry module (ctx.llm.stream).
 */
import { maskSecrets, SECRET_DETECTION } from './store.js';

export const SECTIONS = ['概览', '关键事实', '偏好与约定', '进行中事项', '历史坑'];

const KIND_LABEL = { observe: '观察', decision: '决策', preference: '偏好', fact: '事实', pitfall: '坑' };
const COMPACT_MARKER = '> …[已按预算精简]';

function renderRawLines(records) {
  return records
    .map(r => `${r.seq}. [${r.ts.slice(0, 16).replace('T', ' ')}][${KIND_LABEL[r.kind] ?? r.kind}] ${maskSecrets(r.text)}`)
    .join('\n');
}

/** Build the compiler user prompt: instructions + prior compiled + new raw records. */
export function buildCompilePrompt({ nodeLabel, priorCompiled, records, budgetBytes, force = false }) {
  const prior = priorCompiled?.trim()
    ? `【现有编译层（请在其基础上合并、去重、更新，不要丢失仍然有效的条目）】\n${priorCompiled.trim()}\n`
    : '【现有编译层】（暂无）\n';
  const lines = [
    `你是「${nodeLabel}」长期记忆节点的编译器。下面是该节点的现有编译层与新增原始记录。`,
    force ? '本次任务重点是精简：在保留仍然有效结论的前提下大幅压缩篇幅。' : '请输出新的编译层 Markdown，要求：',
    '1. 结构固定为且仅为以下五个二级标题，顺序不变：' + SECTIONS.map(s => `## ${s}`).join('、') + '；',
    '2. 合并重复与过时条目：同一事实以最新记录为准；已被新记录推翻的内容移入「历史坑」或删除；',
    '3. 只保留可复用的结论、数字与约定，删除寒暄、一次性过程细节、长路径、URL 参数和代码片段；',
    '4. 极度精简：每条一行、不超过 80 个汉字；建议「概览」≤2 行、「关键事实」≤8 行、「偏好与约定」≤6 行、「进行中事项」≤3 行、「历史坑」≤3 行；',
    `5. 全文不超过 ${budgetBytes} 字节（约 ${Math.floor(budgetBytes / 3)} 个汉字）；宁可少写，也不要超限；`,
    '6. 不得包含任何密钥、令牌、凭据样式字符串；发现即以 [REDACTED] 代替；',
    '7. 只输出 Markdown 正文，不要解释、不要代码围栏。',
    '',
    prior,
  ];
  if (records.length > 0) {
    lines.push(`【新增原始记录（共 ${records.length} 条，已按时间排序）】`, renderRawLines(records));
  } else {
    lines.push('【新增原始记录】（无；请直接精简现有编译层）');
  }
  return lines.join('\n');
}

/** Lightweight structural check + secret rescan of the compiler output. */
export function validateCompiled(markdown, budgetBytes) {
  const text = String(markdown ?? '');
  const missing = SECTIONS.filter(s => !text.includes(`## ${s}`));
  if (missing.length > 0) return { ok: false, reason: `缺少小节: ${missing.join('、')}` };
  return validateManual(text, budgetBytes);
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
  const sections = headerIdx.map((start, k) => ({
    title: lines[start],
    items: lines.slice(start + 1, k + 1 < headerIdx.length ? headerIdx[k + 1] : lines.length),
  }));
  const available = Math.max(256, budgetBytes - markerBytes);
  const headersBytes = sections.reduce((n, s) => n + Buffer.byteLength(s.title, 'utf8') + 1, 0);
  let remaining = Math.max(0, available - headersBytes);
  let dropped = false;

  // Fill by section priority, keeping the first lines of each section.
  const order = ['概览', '关键事实', '偏好与约定', '进行中事项', '历史坑'];
  const chosen = new Map(sections.map(s => [s.title, []]));
  for (const name of order) {
    const section = sections.find(s => s.title.trim() === `## ${name}`);
    if (!section) continue;
    for (const item of section.items) {
      const size = Buffer.byteLength(item, 'utf8') + 1;
      if (size <= remaining) {
        chosen.get(section.title).push(item);
        remaining -= size;
      } else {
        dropped = true;
        break;
      }
    }
  }
  let out = sections.map(s => [s.title, ...chosen.get(s.title)].join('\n')).join('\n');
  if (dropped) out += '\n' + COMPACT_MARKER;
  if (Buffer.byteLength(out, 'utf8') > budgetBytes) {
    // A single very long line can still exceed the budget: hard-truncate the tail.
    const limit = budgetBytes - Buffer.byteLength('\n' + COMPACT_MARKER, 'utf8');
    out = truncateLineByBytes(out, limit) + '\n' + COMPACT_MARKER;
  }
  return out;
}

/* ---------- injection text (design §5) ---------- */

const USAGE_HEADER = [
  '<memory-nodes>',
  '以下是你的长期记忆（编译层）。与当前任务相关时直接使用；',
  '用户要求记住、或出现值得跨会话留存的事实时，调用 memory_write 沉淀（不要写入凭据）；',
  '需要查看完整记忆时调用 memory_read。',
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
