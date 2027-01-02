/**
 * dsh-memory-nodes — platform and project level long-term memory nodes.
 *
 * Design: D:\obj\DHSws\DSH记忆节点设计方案-v1.0-20261118.md
 *
 * Zero-import plugin: no @deepseek-ai/* module imports (profile plugins cannot
 * reliably bare-import host packages; see the loomy investigation). All DSH
 * seams are consumed through ctx at runtime:
 *   ctx.systemPrompt.context()  — inject both compiled nodes (design §5)
 *   ctx.tools.register()        — memory_write / memory_read (design §6)
 *   ctx.on('session/event')     — route capture + turn/end auto-compile (§7)
 *   ctx.llm.stream()            — the re-compilation engine (§7)
 *
 * Message objects are hand-built to the runtime shape proven in
 * dsh-llm/src/message.ts (frozen plain object, randomUUID id).
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  PLATFORM, PROJECT, DEFAULT_LIMITS,
  appendRaw, readRawSince, readMeta, writeCompiled, recordCompileError,
  summarizeNode, maskSecrets, rememberWorkspaceSync, readCompiledSync, nodeDir, listWorkspaces,
  listRawRecords, deleteRawRecord, deleteProjectWorkspace,
  readSettingsSync, writeCompileRoute,
} from './src/store.js';
import { buildCompilePrompt, validateCompiled, validateManual, sanitizeCompiled, compactCompiled, parseSourceSeqs } from './src/compile.js';
import { buildCoreInjectText, buildRecallInjectText, extractQueryText, retrieveEntries } from './src/recall.js';

export const name = 'memory-nodes';

/** Services required before apply runs; missing ones keep the plugin inactive. */
export const inject = ['tools', 'llm', 'systemPrompt', 'workingDirectory'];

/** Inject order for the memory contexts: after all official contexts (max 210). */
const PLATFORM_ORDER = 300;
const PROJECT_ORDER = 305;
const PLATFORM_RECALL_ORDER = 310;
const PROJECT_RECALL_ORDER = 315;

const COMPILE_SYSTEM = '你是长期记忆编译器。只输出符合要求的 Markdown 正文，不含解释、前言或代码围栏。';

// observe is retired as a writable kind (process observations are not long-term memory);
// legacy raw records of that kind remain readable and are labelled by the compiler.
const KINDS = ['decision', 'preference', 'fact', 'pitfall'];

/** Normalize raw row config without a schemastery schema (zero-import constraint). */
function normalizeConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const num = (value, fallback, min, max) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || (max !== undefined && n > max)) return fallback;
    return n;
  };
  const str = (value) => (typeof value === 'string' && value.trim() ? value.trim() : '');
  const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
  return {
    compileProvider: str(c.compileProvider),
    compileModel: str(c.compileModel),
    autoCompile: bool(c.autoCompile, true),
    autoCompileRawDelta: num(c.autoCompileRawDelta, 20, 1),
    autoCompileIntervalHours: num(c.autoCompileIntervalHours, 24, 0.1),
    compiledInjectBytes: num(c.compiledInjectBytes, 4096, 1024, 65536),
    coreInjectBytes: num(c.coreInjectBytes, 2048, 256, 16384),
    recallInjectBytes: num(c.recallInjectBytes, 1024, 128, 16384),
    recallTopK: num(c.recallTopK, 3, 1, 10),
    recallMinScore: num(c.recallMinScore, 2, 0, 50),
    rawMaxBytes: num(c.rawMaxBytes, DEFAULT_LIMITS.rawMaxBytes, 4096),
    rawMaxLines: num(c.rawMaxLines, DEFAULT_LIMITS.rawMaxLines, 10),
    compileMaxOutputTokens: num(c.compileMaxOutputTokens, 4096, 256, 32768),
    compileTimeoutMs: num(c.compileTimeoutMs, 60000, 5000),
  };
}

/** Hand-built frozen user message matching dsh-llm/src/message.ts runtime shape. */
function userMessage(text) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'dsh-memory-nodes' },
  });
}

/** Collect one ctx.llm.stream() run into text + terminal finish (design §7). */
async function runLlmText(ctx, options) {
  let text = '';
  let finish = null;
  for await (const chunk of ctx.llm.stream(options)) {
    options.signal?.throwIfAborted();
    if (chunk.type === 'text-delta') text += chunk.text;
    else if (chunk.type === 'finish') finish = chunk.reason;
  }
  if (finish === null) throw new Error('记忆编译流在 finish 前结束');
  if (finish.kind === 'error' || finish.kind === 'aborted') {
    const err = new Error(finish.failure?.message ?? '记忆编译流终止');
    err.code = finish.failure?.code;
    throw err;
  }
  if (finish.kind === 'max-tokens') throw new Error('记忆编译输出达到 maxTokens 上限，请提高 compileMaxOutputTokens');
  return text;
}

/** Node label used in prompts and errors. */
function nodeLabel(node, workspacePath) {
  if (node === PLATFORM) return '平台级（跨项目）';
  return `项目级（${workspacePath ? path.basename(workspacePath) : 'unknown'}）`;
}

export function createMemoryService(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig);
  const compiling = new Set();       // single-flight keys (design §7)
  const controllers = new Set();     // in-flight compiles aborted on dispose
  const injectCache = new Map();     // node dir -> { sig, text }
  let timer = null;
  let pendingCwd = null;

  /* ---------- workspace resolution ---------- */

  const cwdOfAgent = (agent) => {
    const cwd = agent?.session?.header?.cwd;
    return typeof cwd === 'string' && cwd ? cwd : null;
  };
  /** AssembleContext carries the Session directly; older/plugin paths may pass agent. */
  const cwdOfContext = (context) => {
    const cwd = context?.agent?.session?.header?.cwd ?? context?.session?.header?.cwd;
    return typeof cwd === 'string' && cwd ? cwd : null;
  };

  /* ---------- compiled read with mtime cache for the injection hot path ---------- */

  function readCompiledCached(node, workspacePath) {
    const dir = nodeDir(node, workspacePath);
    const file = path.join(dir, 'compiled.md');
    let stat = null;
    try { stat = fs.statSync(file); } catch { return null; }
    const sig = `${stat.size}|${stat.mtimeMs}`;
    const hit = injectCache.get(dir);
    if (hit && hit.sig === sig) return hit.text;
    const text = readCompiledSync(node, workspacePath);
    if (injectCache.size > 16) injectCache.clear();
    injectCache.set(dir, { sig, text });
    return text;
  }

  /* ---------- compile route: chosen in the settings page, verified against the host ---------- */

  /** Settings-page choice wins; the profile config stays a fallback. */
  function resolveCompileRoute() {
    const stored = readSettingsSync();
    if (stored) return { provider: stored.compileProvider, model: stored.compileModel, source: 'settings' };
    if (config.compileProvider && config.compileModel) {
      return { provider: config.compileProvider, model: config.compileModel, source: 'config' };
    }
    return null;
  }

  /** Refuse a route the host does not advertise, with a message that names the fix. */
  async function assertRouteAvailable(route) {
    let listed;
    try { listed = await ctx.llm.listModels(route.provider); } catch { return; }
    if (!(listed ?? []).some(m => m?.id === route.model)) {
      throw new Error(`编译模型不可用：${route.provider}/${route.model} 不在宿主可用模型列表中，请在「设置 → 记忆节点」重新选择`);
    }
  }

  /* ---------- compile engine (design §7) ---------- */

  async function compileNode(node, workspacePath, { by = 'manual', signal, force = false } = {}) {
    const key = node === PROJECT ? `project:${workspacePath}` : 'platform';
    if (compiling.has(key)) throw new Error('该记忆节点编译正在进行中');
    compiling.add(key);
    const controller = new AbortController();
    controllers.add(controller);
    signal?.addEventListener('abort', () => controller.abort(), { once: true });
    let timeout = null;
    try {
      const meta = await readMeta(node, workspacePath);
      const since = meta?.compiledThrough ?? 0;
      const records = await readRawSince(node, workspacePath, since);
      // Fixed compile route only: never silently fall back to whatever model the
      // current session happens to use (that was how flash models were doing the distillation).
      const route = resolveCompileRoute();
      if (!route) {
        throw new Error('未配置编译模型：请在「设置 → 记忆节点」选择编译模型');
      }
      await assertRouteAvailable(route);
      const priorCompiled = readCompiledSync(node, workspacePath);
      if (!force && records.length === 0) return { ok: false, skipped: '没有新的原始记录' };
      if (force && records.length === 0 && !priorCompiled?.trim()) {
        return { ok: false, skipped: '没有可精简的编译内容' };
      }
      const prompt = buildCompilePrompt({
        nodeLabel: nodeLabel(node, workspacePath),
        priorCompiled,
        records,
        budgetBytes: config.compiledInjectBytes,
        force,
      });
      const options = {
        provider: route.provider,
        model: route.model,
        messages: [userMessage(prompt)],
        system: COMPILE_SYSTEM,
        maxTokens: config.compileMaxOutputTokens,
        purpose: 'memory-compile',
        signal: controller.signal,
      };
      const timed = new Promise((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error(`记忆编译超时（${config.compileTimeoutMs} ms）`));
        }, config.compileTimeoutMs);
      });
      const text = await Promise.race([runLlmText(ctx, options), timed]);
      const markdown = compactCompiled(text, config.compiledInjectBytes);
      // Every cited [#seq] must come from this batch's raw records or from source tags
      // carried by the prior compiled layer (merged entries keep their original seqs).
      const allowedSeqs = new Set([
        ...records.map(r => Number(r.seq)),
        ...parseSourceSeqs(priorCompiled),
      ]);
      const verdict = validateCompiled(markdown, config.compiledInjectBytes, { allowedSeqs });
      if (!verdict.ok) throw new Error(`编译输出结构不合格：${verdict.reason}`);
      const newMeta = await writeCompiled(node, workspacePath, markdown, {
        updatedBy: by,
        model: `${route.provider}/${route.model}`,
        compiledThrough: records.length ? records[records.length - 1].seq : (meta?.compiledThrough ?? 0),
        rawCount: records.length ? records[records.length - 1].seq : (meta?.rawCount ?? 0),
      }, { ...DEFAULT_LIMITS, rawMaxBytes: config.rawMaxBytes, rawMaxLines: config.rawMaxLines });
      injectCache.delete(nodeDir(node, workspacePath));
      return { ok: true, meta: newMeta };
    } catch (error) {
      if (controller.signal.aborted) throw error;
      await recordCompileError(node, workspacePath, error?.message ?? String(error)).catch(() => {});
      throw error;
    } finally {
      if (timeout) clearTimeout(timeout);
      controllers.delete(controller);
      compiling.delete(key);
    }
  }

  /* ---------- auto compile evaluation (design §7 trigger 2) ---------- */

  async function evaluateAuto() {
    const cwd = pendingCwd;
    const checks = [[PLATFORM, null]];
    if (cwd) checks.push([PROJECT, cwd]);
    for (const [node, ws] of checks) {
      try {
        const meta = await readMeta(node, ws);
        const since = meta?.compiledThrough ?? 0;
        const records = await readRawSince(node, ws, since);
        if (records.length === 0) continue;
        const idleMs = meta?.updatedAt ? Date.now() - Date.parse(meta.updatedAt) : Number.POSITIVE_INFINITY;
        const due = records.length >= config.autoCompileRawDelta
          || idleMs >= config.autoCompileIntervalHours * 3_600_000;
        if (due) await compileNode(node, ws, { by: 'auto' });
      } catch { /* failures are recorded in meta; auto path never throws */ }
    }
  }

  function scheduleAuto(delayMs = 5000) {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      void evaluateAuto();
    }, delayMs);
    timer.unref?.();
  }

  /* ---------- registration ---------- */

  /* ---------- settings page data plane (design §8, loomy-settings channel) ---------- */

  const RPC_PATH = '/api/dsh-memory-nodes/rpc';
  const RPC_ENDPOINT = 'dsh-memory-nodes/rpc';

  async function nodes() {
    const list = [{ node: 'platform', workspacePath: null, ...(await summarizeNode(PLATFORM, null)) }];
    for (const ws of await listWorkspaces()) {
      list.push({ node: 'project', workspaceId: ws.id, workspacePath: ws.path, ...(await summarizeNode(PROJECT, ws.path)) });
    }
    return list;
  }

  function registerRpcRoute() {
    ctx.inject(['connection'], (scope) => {
      scope.effect(() => scope.connection.fetch.register({
        path: RPC_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let message;
          try { message = await request.json(); } catch {
            return new Response('body is not JSON', { status: 400 });
          }
          const rpcId = typeof message?.rpcId === 'string' ? message.rpcId : 'invalid-request';
          const reply = result => Response.json({ type: 'server-response', rpcId, result });
          if (message?.type !== 'client-request' || message.method !== RPC_ENDPOINT) {
            return reply({ ok: false, error: { code: 'gateway/bad-request', message: `expected ${RPC_ENDPOINT}`, details: {} } });
          }
          const action = message.payload?.action;
          try {
            if (action === 'nodes') {
              return reply({ ok: true, value: {
                nodes: await nodes(),
                budget: config.compiledInjectBytes,
                injection: {
                  coreInjectBytes: config.coreInjectBytes,
                  recallInjectBytes: config.recallInjectBytes,
                  recallTopK: config.recallTopK,
                  recallMinScore: config.recallMinScore,
                },
              } });
            }
            if (action === 'route') {
              return reply({ ok: true, value: { route: resolveCompileRoute() } });
            }
            if (action === 'setCompileRoute') {
              const provider = String(message.payload?.provider ?? '').trim();
              const model = String(message.payload?.model ?? '').trim();
              if (!provider || !model) throw new Error('编译模型选择无效');
              const listed = await ctx.llm.listModels(provider);
              if (!(listed ?? []).some(m => m?.id === model)) {
                throw new Error(`编译模型不可用：${provider}/${model} 不在宿主可用模型列表中`);
              }
              const saved = await writeCompileRoute({ compileProvider: provider, compileModel: model });
              if (!saved) throw new Error('编译模型保存失败');
              return reply({ ok: true, value: { route: resolveCompileRoute() } });
            }
            if (action === 'raw') {
              const { node, workspacePath } = targetOf(message.payload ?? {});
              return reply({ ok: true, value: { records: await listRawRecords(node, workspacePath ?? null) } });
            }
            if (action === 'saveCompiled') {
              const { node, workspacePath } = targetOf(message.payload ?? {});
              const original = sanitizeCompiled(message.payload?.markdown);
              const markdown = compactCompiled(original, config.compiledInjectBytes);
              // Manual edits may be freeform; structural sections apply to LLM compiles.
              const verdict = validateManual(markdown, config.compiledInjectBytes);
              if (!verdict.ok) throw new Error(`编译层不合格：${verdict.reason}`);
              const meta = await writeCompiled(node, workspacePath ?? null, sanitizeCompiled(markdown), {
                updatedBy: 'manual', model: null,
              }, { ...DEFAULT_LIMITS, rawMaxBytes: config.rawMaxBytes, rawMaxLines: config.rawMaxLines });
              injectCache.delete(nodeDir(node, workspacePath ?? null));
              return reply({ ok: true, value: { meta, bytes: Buffer.byteLength(markdown, 'utf8'), compacted: markdown !== original } });
            }
            if (action === 'addRaw') {
              const { node, workspacePath } = targetOf(message.payload ?? {});
              const record = await appendRaw(node, workspacePath ?? null, {
                kind: message.payload?.kind,
                text: maskSecrets(String(message.payload?.text ?? '')),
              });
              if (config.autoCompile) scheduleAuto();
              return reply({ ok: true, value: { record } });
            }
            if (action === 'deleteRaw') {
              const { node, workspacePath } = targetOf(message.payload ?? {});
              const seq = Number(message.payload?.seq);
              if (!Number.isInteger(seq) || seq <= 0) throw new Error('seq 无效');
              const deleted = await deleteRawRecord(node, workspacePath ?? null, seq);
              return reply({ ok: true, value: { deleted, seq } });
            }
            if (action === 'deleteProject') {
              const workspacePath = message.payload?.workspacePath;
              if (typeof workspacePath !== 'string' || !workspacePath.trim()) throw new Error('缺少 workspacePath');
              const result = await deleteProjectWorkspace(workspacePath);
              for (const dir of [...injectCache.keys()]) injectCache.delete(dir);
              return reply({ ok: true, value: result });
            }
            if (action === 'compile') {
              const { node, workspacePath } = targetOf(message.payload ?? {});
              const result = await compileNode(node, workspacePath ?? null, {
                by: 'manual', force: message.payload?.force === true,
              });
              return reply({ ok: true, value: result });
            }
            return reply({ ok: false, error: { code: 'memory-nodes/bad-action', message: `unknown action: ${action}`, details: {} } });
          } catch (error) {
            return reply({ ok: false, error: { code: 'memory-nodes/failed', message: String(error?.message ?? error), details: {} } });
          }
        },
      }), 'dsh-memory-nodes: rpc route');
    });
  }

  /** Validate node + workspacePath pair for all RPC actions. */
  function targetOf(payload) {
    const node = payload?.node;
    if (node !== PLATFORM && node !== PROJECT) throw new Error(`unknown node: ${node}`);
    const workspacePath = node === PROJECT ? payload.workspacePath : null;
    if (node === PROJECT && (typeof workspacePath !== 'string' || !workspacePath.trim())) {
      throw new Error('项目级记忆需要 workspacePath');
    }
    return { node, workspacePath };
  }

  function register() {
    // Turn/end debounce (practices: wait on durable events).
    ctx.on('session/event', (session, event) => {
      if (event?.type !== 'turn/end' || !config.autoCompile) return;
      const cwd = typeof session?.header?.cwd === 'string' && session.header.cwd ? session.header.cwd : pendingCwd;
      if (cwd) pendingCwd = cwd;
      scheduleAuto();
    });

    // Injected contexts: always-resident core (概览 + 偏好与约定) per node, plus
    // on-demand recall of the remaining sections against the latest user message.
    // Empty text contributes nothing (PromptContext contract).
    ctx.systemPrompt.context({
      name: 'memory:platform',
      order: PLATFORM_ORDER,
      interpolate: false,
      text: () => {
        const compiled = readCompiledCached(PLATFORM, null);
        return compiled ? buildCoreInjectText(compiled, config.coreInjectBytes) : '';
      },
    });
    ctx.systemPrompt.context({
      name: 'memory:project',
      order: PROJECT_ORDER,
      interpolate: false,
      text: (context) => {
        const cwd = cwdOfContext(context);
        if (!cwd) return '';
        rememberWorkspaceSync(cwd);
        const compiled = readCompiledCached(PROJECT, cwd);
        return compiled ? buildCoreInjectText(compiled, config.coreInjectBytes) : '';
      },
    });
    ctx.systemPrompt.context({
      name: 'memory:platform-recall',
      order: PLATFORM_RECALL_ORDER,
      interpolate: false,
      text: (context) => {
        const query = extractQueryText(context);
        if (!query) return '';
        const compiled = readCompiledCached(PLATFORM, null);
        if (!compiled) return '';
        return buildRecallInjectText(compiled, query, {
          label: '平台级',
          topK: config.recallTopK,
          maxBytes: config.recallInjectBytes,
          minScore: config.recallMinScore,
        });
      },
    });
    ctx.systemPrompt.context({
      name: 'memory:project-recall',
      order: PROJECT_RECALL_ORDER,
      interpolate: false,
      text: (context) => {
        const query = extractQueryText(context);
        if (!query) return '';
        const cwd = cwdOfContext(context);
        if (!cwd) return '';
        rememberWorkspaceSync(cwd);
        const compiled = readCompiledCached(PROJECT, cwd);
        if (!compiled) return '';
        return buildRecallInjectText(compiled, query, {
          label: `项目级·${path.basename(cwd)}`,
          topK: config.recallTopK,
          maxBytes: config.recallInjectBytes,
          minScore: config.recallMinScore,
        });
      },
    });

    // Model tools (design §6).
    ctx.tools.register({
      name: 'memory_write',
      description: [
        '向长期记忆沉淀一条可跨会话复用的记录。写入后由后台编译器逐条裁决（保留/合并/丢弃/过期移除）再生成编译层；被判定无效的记录不会进入编译层。',
        '准入三问（全部为「是」才写）：① 30 天后是否仍成立？② 不记的话，下次新会话能否不靠翻仓库/AGENTS.md/代码就知道？③ 会不会改变未来行为或决策？',
        '不要写入：版本号/发布清单、构建或测试结果、待办进度、一次性排障过程、临时环境状态、代码片段、能从 git log/CHANGELOG/仓库直接读到的内容、凭据密钥。',
      ].join('\n'),
      parameters: {
        node: {
          type: 'string', required: true, enum: ['platform', 'project'],
          description: 'platform=跨项目长期适用的内容：用户身份、沟通偏好、通用工作方式与硬约定；project=仅与当前项目/代码库相关的稳定事实、已拍板决定与可复发踩坑。凡是关于某个仓库、工具链、项目进度或实现细节的，一律选 project；拿不准选 project。',
        },
        kind: {
          type: 'string', required: true, enum: KINDS,
          description: 'decision=已拍板且仍约束未来做法的决定（写清理由）；preference=用户明确表达、可指导未来行为的偏好或工作约定；fact=长期稳定的客观事实（不含版本号快照、构建结果、待办进度）；pitfall=仍可能复发的坑与规避方法（已修复且不会再犯的不写）。',
        },
        text: {
          type: 'string', required: true,
          description: '一条自包含的记录，不超过 2000 字符；写清主语、结论与适用范围；凭据样式字符串会被自动脱敏。',
        },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            node: { type: 'string' },
            seq: { type: 'number' },
            uncompiled: { type: 'number' },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: `已记录到${value.node === 'platform' ? '平台级' : '项目级'}记忆 #${value.seq}（待编译 ${value.uncompiled} 条）。`,
        }],
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const cwd = args.node === 'project' ? cwdOfAgent(exec?.agent) : null;
        if (args.node === 'project' && !cwd) throw new Error('项目级记忆需要当前会话具有工作目录');
        const record = await appendRaw(args.node, cwd, {
          kind: args.kind,
          text: maskSecrets(args.text),
          sessionId: exec?.agent?.session?.id,
        });
        const meta = await readMeta(args.node, cwd);
        const uncompiled = record.seq - (meta?.compiledThrough ?? 0);
        if (config.autoCompile) scheduleAuto();
        return { node: args.node, seq: record.seq, uncompiled };
      },
    });

    ctx.tools.register({
      name: 'memory_read',
      description: '读取长期记忆节点当前内容：编译层全文与最近的原始记录。用于回忆之前沉淀的事实或核对记忆现状。',
      parameters: {
        node: {
          type: 'string', required: true, enum: ['platform', 'project'],
          description: 'platform=平台级节点；project=当前项目的节点。',
        },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            node: { type: 'string' },
            compiled: { type: 'string' },
            recent: { type: 'array', items: { type: 'string' } },
          },
        },
        render: (args, value) => [{
          type: 'text',
          text: `【${args.node === 'platform' ? '平台级' : '项目级'}记忆 · 编译层】\n${value.compiled || '（暂无编译内容）'}\n【最近原始记录 ${value.recent.length} 条】\n${value.recent.join('\n') || '（无）'}`,
        }],
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const cwd = args.node === 'project' ? cwdOfAgent(exec?.agent) : null;
        if (args.node === 'project' && !cwd) throw new Error('项目级记忆需要当前会话具有工作目录');
        const compiled = readCompiledSync(args.node, cwd) ?? '';
        const all = await readRawSince(args.node, cwd, 0);
        const recent = all.slice(-20).map(r => `${r.seq}. [${r.kind}] ${r.text}`);
        return { node: args.node, compiled: compiled.slice(0, 16384), recent };
      },
    });

    ctx.tools.register({
      name: 'memory_search',
      description: '按关键词检索长期记忆的编译层条目（概览 / 关键事实 / 偏好与约定 / 进行中事项 / 历史坑），返回相关条目、所属小节与 [#seq] 来源。核心小节默认已常驻注入，其余小节按当前问题自动召回少量；需要更多或精确查找时调用本工具。',
      parameters: {
        query: { type: 'string', required: true, description: '检索关键词或问题描述（中文按双字词、英文按单词匹配）。' },
        node: { type: 'string', enum: ['all', 'platform', 'project'], description: '检索范围：all=平台级+当前项目（默认）；platform=仅平台级；project=仅当前项目。' },
        limit: { type: 'number', description: '最多返回条目数（1-10，默认 5）。' },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            query: { type: 'string' },
            results: {
              type: 'array',
              items: {
                type: 'object', additionalProperties: false,
                properties: {
                  node: { type: 'string' },
                  section: { type: 'string' },
                  text: { type: 'string' },
                  seqs: { type: 'array', items: { type: 'number' } },
                  score: { type: 'number' },
                },
              },
            },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.results.length === 0
            ? '未找到与查询相关的记忆条目。'
            : `【记忆检索结果 ${value.results.length} 条】\n` + value.results.map(r =>
              `- [${r.node === 'platform' ? '平台级' : '项目级'}·${r.section}] ${r.text}${r.seqs.length ? ` [#${r.seqs.join(',#')}]` : ''}（相关度 ${r.score}）`).join('\n'),
        }],
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const query = String(args?.query ?? '').trim();
        if (!query) throw new Error('memory_search: query 不能为空');
        const scope = args?.node ?? 'all';
        if (!['all', 'platform', 'project'].includes(scope)) throw new Error(`memory_search: node 无效: ${scope}`);
        const limit = Math.max(1, Math.min(10, Number.isFinite(Number(args?.limit)) ? Math.trunc(Number(args.limit)) : 5));
        const sources = [];
        if (scope === 'platform' || scope === 'all') {
          const compiled = readCompiledSync(PLATFORM, null);
          if (compiled) sources.push({ node: PLATFORM, compiled });
        }
        if (scope === 'project' || scope === 'all') {
          const cwd = cwdOfAgent(exec?.agent);
          if (scope === 'project' && !cwd) throw new Error('项目级记忆检索需要当前会话具有工作目录');
          if (cwd) {
            const compiled = readCompiledSync(PROJECT, cwd);
            if (compiled) sources.push({ node: PROJECT, compiled });
          }
        }
        const results = [];
        for (const source of sources) {
          for (const hit of retrieveEntries(source.compiled, query, { topK: limit, minScore: config.recallMinScore })) {
            results.push({ node: source.node, section: hit.section, text: hit.text, seqs: hit.seqs, score: hit.score, order: hit.order });
          }
        }
        results.sort((a, b) => b.score - a.score || a.order - b.order);
        return { query, results: results.slice(0, limit).map(({ order, ...r }) => r) };
      },
    });

    // Settings-page channel (loomy-settings-proven connection.rpc pattern).
    registerRpcRoute();
  }

  function dispose() {
    if (timer) { clearTimeout(timer); timer = null; }
    for (const controller of controllers) controller.abort();
    controllers.clear();
  }

  return {
    register,
    dispose,
    compileNode,
    evaluateAuto,
    config,
    nodes,
    summarize: (node, workspacePath) => summarizeNode(node, workspacePath),
  };
}

export function apply(ctx, config) {
  const service = createMemoryService(ctx, config);
  service.register();
  return () => service.dispose();
}
