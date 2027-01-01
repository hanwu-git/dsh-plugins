/**
 * dsh-memory-nodes — core extraction, keyword recall and query extraction.
 *
 * Pure logic with no DSH imports so the offline driver can exercise it directly.
 * Injection is split in two: a small always-resident core (概览 + 偏好与约定) and
 * on-demand recall of the remaining sections (关键事实/进行中事项/历史坑) scored
 * against the latest user message with a dependency-free keyword overlap.
 */
import { SECTIONS, USAGE_HEADER } from './compile.js';

/** Sections kept resident every turn (always injected, stable for prompt caching). */
export const CORE_SECTIONS = ['概览', '偏好与约定'];

/** Sections retrieved on demand by keyword relevance or memory_search. */
export const RECALL_SECTIONS = ['关键事实', '进行中事项', '历史坑'];

export const RECALL_TOP_K_DEFAULT = 3;
export const RECALL_MIN_SCORE_DEFAULT = 2;

const CORE_TAIL = '\n</memory-nodes>';
const SOURCE_TAG_RE = /\[#(\d+(?:,#\d+)*)\]\s*$/;
const CJK_RUN_RE = /[\u4e00-\u9fff]+/g;
const ASCII_WORD_RE = /[a-z0-9][a-z0-9_-]*/g;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'you', 'are', 'how', 'what', 'can',
  'please', 'from', 'have', 'not', 'but', 'into', 'your', 'our', 'its', 'will',
  'was', 'were', 'has', 'had', 'they', 'them', 'then', 'than', 'when', 'where',
  'which', 'while', 'about', 'there', 'their', 'been', 'being', 'also', 'just',
  'more', 'most', 'some', 'such', 'only', 'over', 'very', 'onto', 'does', 'did',
]);

// Common Chinese function-word bigrams that would otherwise create false matches.
const STOP_BIGRAMS = new Set([
  '怎么', '什么', '一下', '这个', '那个', '可以', '我们', '你们', '他们', '然后',
  '现在', '如果', '因为', '所以', '但是', '还是', '就是', '不是', '没有', '已经',
  '需要', '一个', '进行', '问题', '如何', '为何', '是否', '帮我', '继续', '以及',
  '或者', '关于', '对于', '哪些', '哪个', '怎样', '多少', '有没', '没有', '请帮',
  '你能', '你帮', '麻烦', '谢谢', '的话', '时候', '为什么',
]);

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/**
 * Dependency-free tokenizer: lowercase ASCII words (split on - and _) plus CJK
 * bigrams. Good enough for Chinese/English keyword overlap without embeddings.
 */
export function tokenize(text) {
  const raw = String(text ?? '').toLowerCase();
  const tokens = new Set();
  for (const m of raw.matchAll(ASCII_WORD_RE)) {
    for (const part of m[0].split(/[-_]+/)) {
      if (part.length >= 2 && !STOP_WORDS.has(part)) tokens.add(part);
    }
  }
  for (const run of raw.match(CJK_RUN_RE) ?? []) {
    const chars = [...run];
    if (chars.length < 2) continue;
    for (let i = 0; i + 1 < chars.length; i++) {
      const bg = chars[i] + chars[i + 1];
      if (!STOP_BIGRAMS.has(bg)) tokens.add(bg);
    }
  }
  return tokens;
}

/** Parse compiled Markdown into section lines and entries (with optional [#seq] tags). */
export function parseCompiled(markdown) {
  const sections = new Map();
  const entries = [];
  let current = null;
  let order = 0;
  for (const rawLine of String(markdown ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('## ')) {
      current = line.slice(3).trim();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (!current || line.startsWith('>')) continue;
    sections.get(current).push(line);
    const tag = SOURCE_TAG_RE.exec(line);
    const seqs = tag ? tag[1].split(',').map(s => Number(s.replace(/^#/, ''))).filter(Number.isFinite) : [];
    const text = line.replace(/^- /, '').replace(SOURCE_TAG_RE, '').trim();
    if (!text) continue;
    entries.push({ section: current, text, seqs, order: order++ });
  }
  return { sections, entries };
}

/** Retrieve entries ranked by distinct matched keyword tokens; ties keep document order. */
export function retrieveEntries(markdown, query, options = {}) {
  const foldedQuery = String(query ?? '').trim().toLowerCase();
  const queryTokens = tokenize(foldedQuery);
  if (queryTokens.size === 0) return [];
  const topK = clampInt(options.topK, RECALL_TOP_K_DEFAULT, 1, 50);
  const minScore = Number.isFinite(Number(options.minScore)) ? Number(options.minScore) : RECALL_MIN_SCORE_DEFAULT;
  const sectionFilter = Array.isArray(options.sections) ? new Set(options.sections) : null;
  const { entries } = parseCompiled(markdown);
  const scored = [];
  for (const entry of entries) {
    if (sectionFilter && !sectionFilter.has(entry.section)) continue;
    const tokens = tokenize(entry.text);
    let score = 0;
    for (const t of queryTokens) if (tokens.has(t)) score += 1;
    // Exact phrase match gets a bonus so short one-token queries (e.g. "周报") pass
    // the default threshold while a single common bigram in a long question does not.
    if (score > 0 && foldedQuery.length >= 2 && entry.text.toLowerCase().includes(foldedQuery)) score += 2;
    if (score >= Math.max(1, minScore)) scored.push({ ...entry, score });
  }
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, topK);
}

function truncateTextByBytes(text, budgetBytes) {
  if (budgetBytes <= 0) return '';
  if (Buffer.byteLength(text, 'utf8') <= budgetBytes) return text;
  const marker = '…[已截断]';
  const markerBytes = Buffer.byteLength(marker, 'utf8');
  if (budgetBytes <= markerBytes) return '';
  let bytes = 0;
  let out = '';
  for (const ch of [...text]) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > budgetBytes - markerBytes) break;
    bytes += size;
    out += ch;
  }
  return out + marker;
}

/**
 * Resident core body: only 概览 + 偏好与约定 (偏好 lines get budget priority), rendered
 * in canonical section order. Legacy freeform compiled text (no known headings) falls
 * back to a byte-truncated copy of the whole document.
 */
export function buildCoreMarkdown(markdown, budgetBytes = 1536) {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';
  const budget = Math.max(0, Number(budgetBytes) || 0);
  const parsed = parseCompiled(text);
  const knownHeading = SECTIONS.some(s => parsed.sections.has(s));
  if (!knownHeading) return truncateTextByBytes(text, budget);
  const blocks = CORE_SECTIONS
    .map(name => ({ name, lines: (parsed.sections.get(name) ?? []).filter(l => !l.startsWith('>')) }))
    .filter(b => b.lines.length > 0);
  if (blocks.length === 0) return '';
  let remaining = budget;
  for (const b of blocks) remaining -= Buffer.byteLength(`## ${b.name}`, 'utf8') + 1;
  const chosen = new Map(CORE_SECTIONS.map(s => [s, []]));
  // 偏好与约定 is more action-relevant than the overview, so it gets bytes first.
  const priority = ['偏好与约定', '概览'];
  for (const name of priority) {
    const block = blocks.find(b => b.name === name);
    if (!block) continue;
    for (const line of block.lines) {
      const cost = Buffer.byteLength(line, 'utf8') + 1;
      if (cost <= remaining) {
        chosen.get(name).push(line);
        remaining -= cost;
      }
    }
  }
  return blocks
    .filter(b => chosen.get(b.name).length > 0)
    .map(b => [`## ${b.name}`, ...chosen.get(b.name)].join('\n'))
    .join('\n');
}

/** Full wrapper for the always-resident core context. Empty text contributes nothing. */
export function buildCoreInjectText(compiled, budgetBytes = 1536) {
  const text = String(compiled ?? '').trim();
  if (!text) return '';
  const wrapperBytes = Buffer.byteLength(USAGE_HEADER, 'utf8') + Buffer.byteLength(CORE_TAIL, 'utf8') + 2;
  const body = buildCoreMarkdown(text, Math.max(0, budgetBytes - wrapperBytes));
  if (!body) return '';
  return `${USAGE_HEADER}\n${body}${CORE_TAIL}`;
}

/** Build the on-demand recall block for one node; returns '' when nothing matches. */
export function buildRecallInjectText(compiled, query, options = {}) {
  const label = options.label ? String(options.label) : '';
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : 1024;
  const hits = retrieveEntries(compiled, query, {
    topK: options.topK,
    minScore: options.minScore,
    sections: RECALL_SECTIONS,
  });
  if (hits.length === 0) return '';
  const head = [
    '<memory-recall>',
    `以下是与当前问题相关的长期记忆条目${label ? `（${label}）` : ''}，按关键词相关度挑选，仅供参考；来源 [#seq] 可回查；需要更多条目时调用 memory_search：`,
  ].join('\n');
  const tail = '\n</memory-recall>';
  let remaining = maxBytes - Buffer.byteLength(head, 'utf8') - Buffer.byteLength(tail, 'utf8') - 2;
  if (remaining <= 0) return '';
  const lines = [];
  for (const h of hits) {
    const tag = h.seqs.length > 0 ? ` [${h.seqs.map(n => `#${n}`).join(',')}]` : '';
    const line = `- [${h.section}] ${h.text}${tag}`;
    const cost = Buffer.byteLength(line, 'utf8') + 1;
    if (cost <= remaining) {
      lines.push(line);
      remaining -= cost;
    }
  }
  if (lines.length === 0) return '';
  return `${head}\n${lines.join('\n')}${tail}`;
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(b => b && b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join('\n');
}

/**
 * Latest real user text(s) from an assembly context. Prefers session.deriveMessages()
 * (surface after compaction) and falls back to scanning user/message events; plugin
 * runtime-context snapshots and assistant/tool messages are ignored.
 */
export function extractQueryText(context) {
  const session = context?.session ?? context?.agent?.session;
  if (!session) return '';
  const texts = [];
  try {
    if (typeof session.deriveMessages === 'function') {
      const messages = session.deriveMessages() ?? [];
      for (let i = messages.length - 1; i >= 0 && texts.length < 2; i--) {
        const m = messages[i];
        if (!m || m.role !== 'user') continue;
        const kind = m.source?.kind;
        if (kind && kind !== 'user') continue;
        const t = contentToText(m.content).trim();
        if (t) texts.push(t);
      }
    }
  } catch { /* tolerant: fall through */ }
  if (texts.length === 0 && typeof session.eventAt === 'function') {
    try {
      const seqNow = Number(session.seq ?? 0);
      for (let s = seqNow; s > 0 && texts.length < 2; s--) {
        const ev = session.eventAt(s);
        if (!ev || ev.type !== 'user/message') continue;
        const t = contentToText(ev.data?.content).trim();
        if (t) texts.push(t);
      }
    } catch { /* tolerant */ }
  }
  return texts.join('\n').slice(0, 2000);
}
