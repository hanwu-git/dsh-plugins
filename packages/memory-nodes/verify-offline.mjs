// dsh-memory-nodes offline regression driver (M2+M3, verified 2027-01-02, P1 recall).
// Re-run after changes, from any directory, with Electron node:
//   $env:ELECTRON_RUN_AS_NODE='1'; & "<DSH executable>" verify-offline.mjs
// Uses an isolated temp DSH_HOME; never touches the real ~/.dsh.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + detail : ''));
}
function eq(name, actual, expected) {
  check(name, Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected),
    'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
}

// ---------- isolated home ----------
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-verify-'));
process.env.DSH_HOME = scratch;
console.log('DSH_HOME=' + scratch);

const HERE = new URL('./', import.meta.url).href;
const plugin = await import(new URL('./index.js', HERE).href);
const store = await import(new URL('./src/store.js', HERE).href);
const compile = await import(new URL('./src/compile.js', HERE).href);
const recall = await import(new URL('./src/recall.js', HERE).href);
const { createMemoryService } = plugin;
const WORKSPACE = path.join(scratch, 'ws-demo'); // fake workspace path

// ---------- fake ctx ----------
function makeFakeCtx(llmImpl) {
  const captured = { listeners: [], contexts: [], tools: [], llmCalls: [], routes: [] };
  const ctx = {
    on(event, fn) { captured.listeners.push({ event, fn }); },
    inject(_deps, fn) {
      fn({
        effect: (fn2) => { fn2(); },
        connection: { fetch: { register: def => captured.routes.push(def) } },
      });
    },
    systemPrompt: { context: def => captured.contexts.push(def) },
    tools: { register: def => captured.tools.push(def) },
    llm: {
      async *stream(options) {
        captured.llmCalls.push(options);
        for (const piece of llmImpl(options)) yield piece;
      },
    },
  };
  return { ctx, captured };
}

const FIVE_TITLES = ['概览', '关键事实', '偏好与约定', '进行中事项', '历史坑'];
const FIVE = (body = '内容条目一。', tag = '[#1]') => FIVE_TITLES
  .map(s => `## ${s}\n- ${body} ${tag}`).join('\n');

const textChunks = (text) => [
  { type: 'block-start', index: 0 },
  { type: 'text-delta', text },
  { type: 'block-end', index: 0 },
  { type: 'finish', reason: { kind: 'stop' } },
];

// ---------- 1. store layer ----------
{
  const id1 = store.workspaceIdFor(WORKSPACE);
  const id2 = store.workspaceIdFor(WORKSPACE);
  eq('S1 workspace id deterministic', id1, id2);
  check('S1b id shape slug-12hex', /^[a-z0-9\u4e00-\u9fa5-]+-[0-9a-f]{12}$/.test(id1), id1);
  check('S1c different paths differ', store.workspaceIdFor(WORKSPACE + 'x') !== id1);
  check('S2 memoryRoot under scratch', store.memoryRoot().startsWith(scratch), store.memoryRoot());
  const rec = await store.appendRaw(store.PLATFORM, null, { kind: 'fact', text: 'API key is sk-abcdefghijklmnop123456 and daily deploy at 8pm' });
  check('S3 append assigns seq 1', rec.seq === 1);
  check('S3b secret masked on write', rec.text.includes('[REDACTED]') && !rec.text.includes('sk-abcdefghijklmnop'), rec.text);
  let threw = null;
  try { await store.appendRaw(store.PLATFORM, null, { kind: 'bogus', text: 'x' }); } catch (e) { threw = e; }
  check('S4 invalid kind rejected', threw !== null && /kind must be/.test(threw.message));
  threw = null;
  try { await store.appendRaw(store.PLATFORM, null, { kind: 'observe', text: '过程观察不应再被接受' }); } catch (e) { threw = e; }
  check('S4b retired observe kind rejected', threw !== null && /kind must be/.test(threw.message));
  threw = null;
  try { await store.appendRaw(store.PLATFORM, null, { kind: 'fact', text: 'x'.repeat(2001) }); } catch (e) { threw = e; }
  check('S5 oversized text rejected', threw !== null && /2000/.test(threw.message));
  const meta0 = await store.readMeta(store.PLATFORM, null);
  eq('S6 meta null before compile', meta0, null);
}

// ---------- 2. compile text builders ----------
{
  const prompt = compile.buildCompilePrompt({ nodeLabel: '平台级', priorCompiled: null, records: [{ seq: 1, ts: '2026-11-18T08:00:00.000Z', kind: 'fact', text: '含 sk-abcdefghijklmnop123456 应脱敏' }], budgetBytes: 8192 });
  check('C1 prompt lists five sections', ['概览', '关键事实', '偏好与约定', '进行中事项', '历史坑'].every(s => prompt.includes('## ' + s)));
  check('C2 prompt masks raw secrets', !prompt.includes('sk-abcdefghijklmnop'));
  check('C2b prompt carries keep/drop rubric and seq annotation',
    /keep/.test(prompt) && /drop/.test(prompt) && /expire/.test(prompt) && /默认丢弃/.test(prompt) && prompt.includes('[#seq]'));
  const verdictOk = compile.validateCompiled(FIVE());
  check('C3 valid five-section md passes', verdictOk.ok === true, verdictOk.reason);
  const verdictBad = compile.validateCompiled('## 概览\n只有一节');
  check('C4 missing sections rejected', verdictBad.ok === false && /缺少小节/.test(verdictBad.reason));
  const sanitized = compile.sanitizeCompiled(FIVE('token: abcdefghijklmnop123456'));
  check('C5 sanitize masks credential pairs', sanitized.includes('[REDACTED]'));
  const big = '字'.repeat(9000);
  const injected = compile.buildInjectText('## 概览\n' + big, 8192);
  check('C6 inject budget respected', Buffer.byteLength(injected, 'utf8') <= 8192, Buffer.byteLength(injected, 'utf8'));
  check('C7 truncation marker present', injected.includes('…[已截断]'));
  const empty = compile.buildInjectText(null, 8192);
  check('C8 empty compiled → placeholder text', empty.includes('暂无编译内容'));
  const falsePositive = '## 概览\n- 新建 skill `doubao-task-orchestrator` 固化编排 [#1]\n' + SECTIONS_SLICE();
  check('C9 sk-orchestrator not flagged as credential', compile.validateCompiled(falsePositive, 4096).ok === true
    && !compile.sanitizeCompiled(falsePositive).includes('[REDACTED]'));
  const realSecret = compile.sanitizeCompiled(FIVE('key sk-abcdefghijklmnop123456'));
  check('C10 real sk-key is redacted', realSecret.includes('[REDACTED]') && !realSecret.includes('sk-abcdefghijklmnop'));
  // Contract-valid text at max section caps that still exceeds the 4096-byte budget.
  const longBody = '长期事实'.repeat(19) + '。'; // 77 chars, within the 80-char limit
  const capped = FIVE_TITLES
    .map(s => `## ${s}\n` + Array.from({ length: compile.SECTION_CAPS[s] }, () => `- ${longBody} [#1]`).join('\n')).join('\n');
  check('C11a max-cap contract text is valid and over budget',
    compile.validateCompiled(capped, 8192).ok === true && Buffer.byteLength(capped, 'utf8') > 4096,
    String(Buffer.byteLength(capped, 'utf8')));
  const compacted = compile.compactCompiled(capped, 4096);
  check('C11 compact keeps five sections within budget',
    Buffer.byteLength(compacted, 'utf8') <= 4096 && compile.validateCompiled(compacted, 4096).ok === true,
    String(Buffer.byteLength(compacted, 'utf8')));
  check('C11b compact drops whole lines only and marks trim',
    compacted.includes('…[已按预算精简]')
    && compacted.split('\n').filter(l => l.startsWith('- ')).every(l => l.endsWith('[#1]')));
  check('C12 compact handles freeform text', compile.compactCompiled('自由条目\n' + '长句'.repeat(3000), 512).startsWith('自由条目'));
  const noTag = FIVE_TITLES.map(s => s === '概览' ? '## 概览\n- 无来源条目' : `## ${s}\n- 内容。 [#1]`).join('\n');
  const vNoTag = compile.validateCompiled(noTag, 4096);
  check('C13 entry without [#seq] rejected', vNoTag.ok === false && /来源标注/.test(vNoTag.reason), vNoTag.reason);
  const vLong = compile.validateCompiled(FIVE('长'.repeat(81)), 8192);
  check('C14 entry over 80 chars rejected', vLong.ok === false && /超过 80 字/.test(vLong.reason), vLong.reason);
  const tooMany = FIVE_TITLES.map(s => `## ${s}\n` + (s === '关键事实'
    ? Array.from({ length: 9 }, (_, i) => `- 条目${i} [#1]`).join('\n')
    : '- 内容。 [#1]')).join('\n');
  const vMany = compile.validateCompiled(tooMany, 8192);
  check('C15 section over cap rejected', vMany.ok === false && /超过上限 8/.test(vMany.reason), vMany.reason);
  const vUnknown = compile.validateCompiled(FIVE('内容。', '[#9]'), 4096, { allowedSeqs: [1, 2] });
  check('C16 unknown source seq rejected', vUnknown.ok === false && /不存在的记录/.test(vUnknown.reason), vUnknown.reason);
  const vKnown = compile.validateCompiled(FIVE('内容。', '[#1,#2]'), 4096, { allowedSeqs: [1, 2] });
  check('C17 known multi-source tags accepted', vKnown.ok === true, vKnown.reason);
  const nonBullet = FIVE_TITLES.map(s => `## ${s}\n` + (s === '概览' ? '普通段落 [#1]' : '- 内容。 [#1]')).join('\n');
  const vNonBullet = compile.validateCompiled(nonBullet, 4096);
  check('C18 non-bullet line rejected', vNonBullet.ok === false && /非条目行/.test(vNonBullet.reason), vNonBullet.reason);
  const wrongOrder = ['关键事实', '概览', '偏好与约定', '进行中事项', '历史坑'].map(s => `## ${s}\n- 内容。 [#1]`).join('\n');
  check('C19 wrong section order rejected', compile.validateCompiled(wrongOrder, 4096).ok === false);
  check('C20 parseSourceSeqs collects multi tags',
    [...compile.parseSourceSeqs(FIVE('内容。', '[#3,#7]'))].sort((a, b) => a - b).join(',') === '3,7');
  const emptySection = FIVE_TITLES.map(s => `## ${s}` + (s === '历史坑' ? '' : '\n- 内容。 [#1]')).join('\n');
  check('C21 empty section (heading only) accepted', compile.validateCompiled(emptySection, 4096).ok === true);
}

function SECTIONS_SLICE() {
  return ['关键事实', '偏好与约定', '进行中事项', '历史坑']
    .map(s => `## ${s}\n- 内容。 [#1]`).join('\n');
}

// ---------- 2b. core extraction + on-demand keyword recall ----------
{
  const doc = [
    '## 概览',
    '- 平台级记忆覆盖业务与文档规则。 [#1]',
    '## 关键事实',
    '- 豆包预算上限 128000 tokens，压缩阈值 54272。 [#2]',
    '- 周报使用宋体 11pt 与 1.5 倍行距。 [#3]',
    '## 偏好与约定',
    '- 交互先给结论再给理由，时间用 UTC+8。 [#4]',
    '## 进行中事项',
    '- 待重写 shared-browser 的 authorize 鉴权分支。 [#5]',
    '## 历史坑',
    '- 手工标题会导致 Word 无导航目录，必须用真大纲。 [#6]',
  ].join('\n');
  const core = recall.buildCoreMarkdown(doc, 1536);
  check('K1 core keeps only 概览 + 偏好与约定',
    core.includes('## 概览') && core.includes('## 偏好与约定')
    && !core.includes('## 关键事实') && !core.includes('## 进行中事项') && !core.includes('## 历史坑'), core);
  const coreInject = recall.buildCoreInjectText(doc, 1024);
  check('K2 core inject respects byte budget', Buffer.byteLength(coreInject, 'utf8') <= 1024, String(Buffer.byteLength(coreInject, 'utf8')));
  const prefHeader = Buffer.byteLength('## 偏好与约定', 'utf8') + 1;
  const ovHeader = Buffer.byteLength('## 概览', 'utf8') + 1;
  const prefLine = Buffer.byteLength('- 交互先给结论再给理由，时间用 UTC+8。 [#4]', 'utf8') + 1;
  const tight = recall.buildCoreMarkdown(doc, prefHeader + ovHeader + prefLine);
  check('K3 core budget prioritises 偏好与约定', tight.includes('## 偏好与约定') && !tight.includes('## 概览'), tight);
  check('K3b freeform legacy compiled falls back to truncated core',
    recall.buildCoreMarkdown('自由格式的旧记忆内容', 512).includes('自由格式的旧记忆内容'));
  const hits = recall.retrieveEntries(doc, '豆包预算压缩阈值是多少', { topK: 3, sections: recall.RECALL_SECTIONS });
  check('K4 recall ranks matching fact first',
    hits.length >= 1 && hits[0].section === '关键事实' && hits[0].seqs.join(',') === '2' && hits[0].score >= 2,
    JSON.stringify(hits[0]));
  check('K5 recall candidates exclude core sections', hits.every(h => recall.RECALL_SECTIONS.includes(h.section)));
  eq('K6 unrelated query recalls nothing', recall.retrieveEntries(doc, '今天天气怎么样', { topK: 3, sections: recall.RECALL_SECTIONS }), []);
  const shortHit = recall.retrieveEntries(doc, '周报', { topK: 3, sections: recall.RECALL_SECTIONS });
  check('K6b short exact query recalls via phrase bonus', shortHit.length === 1 && shortHit[0].seqs.join(',') === '3' && shortHit[0].score >= 2, JSON.stringify(shortHit[0]));
  const recallText = recall.buildRecallInjectText(doc, 'Word 手工标题 导航 目录', { label: '平台级', topK: 2, maxBytes: 1024, minScore: 1 });
  check('K7 recall block carries section label and [#seq]',
    recallText.includes('<memory-recall>') && recallText.includes('[历史坑]') && recallText.includes('[#6]') && recallText.includes('平台级'), recallText);
  check('K8 recall respects byte budget',
    Buffer.byteLength(recall.buildRecallInjectText(doc, '豆包 预算 压缩 阈值 周报 宋体 行距 手工 标题 导航', { topK: 5, maxBytes: 300 }), 'utf8') <= 300);
  const q1 = recall.extractQueryText({
    session: {
      deriveMessages: () => [
        { role: 'assistant', content: [{ type: 'text', text: '助手话' }] },
        { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '注入的上下文' }] },
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一问 关于豆包预算' }] },
        { role: 'assistant', content: [{ type: 'text', text: '答' }] },
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第二问 关于 Word 标题' }] },
      ],
    },
  });
  check('K9 query extraction picks latest real user messages only',
    q1.includes('第二问') && q1.includes('第一问') && !q1.includes('注入的上下文'), q1);
  const q2 = recall.extractQueryText({
    session: {
      seq: 3,
      eventAt: (s) => ({
        1: { type: 'user/message', data: { content: [{ type: 'text', text: '事件回退查询' }] } },
        2: { type: 'assistant/message' },
        3: { type: 'turn/end' },
      }[s]),
    },
  });
  check('K10 query extraction falls back to user/message events', q2 === '事件回退查询', q2);
  eq('K11 no session yields empty query', recall.extractQueryText({}), '');
}

// ---------- 3. service: registration shape ----------
let service, captured, llmOutput = [];
{
  const fake = makeFakeCtx(() => textChunks(llmOutput.shift() ?? ''));
  service = createMemoryService(fake.ctx, { autoCompile: false });
  captured = fake.captured;
  service.register();
  eq('R1 four contexts registered (2 core + 2 recall)', captured.contexts.length, 4);
  eq('R1b context names', captured.contexts.map(c => c.name), ['memory:platform', 'memory:project', 'memory:platform-recall', 'memory:project-recall']);
  check('R1c context orders 300/305/310/315', captured.contexts.map(c => c.order).join(',') === '300,305,310,315');
  check('R1d interpolate false', captured.contexts.every(c => c.interpolate === false));
  eq('R2 three tools registered', captured.tools.length, 3);
  check('R2c default inject budget is 4096', service.config.compiledInjectBytes === 4096, String(service.config.compiledInjectBytes));
  check('R2c2 default core/recall config', service.config.coreInjectBytes === 2048
    && service.config.recallInjectBytes === 1024 && service.config.recallTopK === 3 && service.config.recallMinScore === 2,
    JSON.stringify([service.config.coreInjectBytes, service.config.recallInjectBytes, service.config.recallTopK, service.config.recallMinScore]));
  eq('R2b tool names', captured.tools.map(t => t.name), ['memory_write', 'memory_read', 'memory_search']);
  {
    const write = captured.tools.find(t => t.name === 'memory_write');
    check('R2d write description carries admission rubric',
      /准入三问/.test(write.description) && /30 天后/.test(write.description) && /版本号/.test(write.description));
    eq('R2e observe retired from writable kinds', write.parameters.kind.enum, ['decision', 'preference', 'fact', 'pitfall']);
    check('R2f platform scope tightened', /一律选 project/.test(write.parameters.node.description));
  }
  eq('R3 one session/event listener', captured.listeners.filter(l => l.event === 'session/event').length, 1);
}

// ---------- 3b. settings RPC route (design §8 channel) ----------
{
  eq('R4 one rpc route registered', captured.routes.length, 1);
  const route = captured.routes[0];
  check('R4b route path/method', route.path === '/api/dsh-memory-nodes/rpc' && route.methods.includes('POST'), route.path);
  const call = async (payload) => {
    const request = new Request('http://local/api/dsh-memory-nodes/rpc', {
      method: 'POST',
      body: JSON.stringify({ type: 'client-request', rpcId: 'r1', method: 'dsh-memory-nodes/rpc', payload }),
    });
    const response = await route.fetch(request);
    return (await response.json()).result;
  };
  const nodesResult = await call({ action: 'nodes' });
  check('R5 nodes action ok', nodesResult.ok === true && Array.isArray(nodesResult.value.nodes) && nodesResult.value.nodes.length >= 1, JSON.stringify(nodesResult.value?.nodes?.length));
  check('R5c nodes include budget, injection config and full compiled',
    nodesResult.value.budget === 4096 && 'compiled' in nodesResult.value.nodes[0]
    && nodesResult.value.injection?.coreInjectBytes === 2048 && nodesResult.value.injection?.recallInjectBytes === 1024);
  check('R5b platform node present with summary shape', nodesResult.value.nodes.some(n => n.node === 'platform' && typeof n.rawCount === 'number'));
  const badResult = await call({ action: 'bogus' });
  check('R6 unknown action rejected', badResult.ok === false && /unknown action/.test(badResult.error.message));
  const compileResult = await call({ action: 'compile', node: 'platform' });
  check('R7 compile without configured model errors cleanly', compileResult.ok === false && /未配置编译模型/.test(compileResult.error.message), compileResult.error?.message);
}

// ---------- 4. injection providers before compile ----------
{
  const platformCtx = captured.contexts.find(c => c.name === 'memory:platform');
  const projectCtx = captured.contexts.find(c => c.name === 'memory:project');
  const platformRecallCtx = captured.contexts.find(c => c.name === 'memory:platform-recall');
  eq('I1 platform inject empty before compile', platformCtx.text(), '');
  eq('I2 project inject empty without agent', projectCtx.text({ agent: undefined }), '');
  const out = projectCtx.text({ agent: { session: { header: { cwd: WORKSPACE } } } });
  eq('I3 project inject empty before compile', out, '');
  eq('I3b recall inject empty before compile',
    platformRecallCtx.text({ session: { deriveMessages: () => [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '豆包预算' }] }] } }), '');
  const remembered = await store.workspacePathFor(store.workspaceIdFor(WORKSPACE));
  check('I4 workspace remembered via provider', remembered === path.resolve(WORKSPACE), remembered);
}

// ---------- 5. tools: write/read ----------
{
  const write = captured.tools.find(t => t.name === 'memory_write');
  const read = captured.tools.find(t => t.name === 'memory_read');
  const execAgent = { agent: { session: { id: 'sess-1', header: { cwd: WORKSPACE } } } };
  const w1 = await write.execute({ node: 'platform', kind: 'preference', text: '用户偏好正式中文汇报' }, {});
  check('T1 platform write returns seq', w1.seq >= 2, JSON.stringify(w1));
  let threw = null;
  try { await write.execute({ node: 'project', kind: 'fact', text: '无 cwd 应拒绝' }, {}); } catch (e) { threw = e; }
  check('T2 project write without cwd rejected', threw !== null && /工作目录/.test(threw.message));
  const w2 = await write.execute({ node: 'project', kind: 'fact', text: '示例项目事实' }, execAgent);
  check('T3 project write with agent cwd ok', w2.node === 'project' && w2.seq >= 1, JSON.stringify(w2));
  const r = await read.execute({ node: 'platform' }, {});
  check('T4 read returns compiled empty + recent', r.compiled === '' && r.recent.length >= 2, JSON.stringify(r.recent.length));
  const rendered = write.output.render({}, w1);
  check('T5 write render mentions platform', /平台级/.test(rendered[0].text));
  const search = captured.tools.find(t => t.name === 'memory_search');
  const s0 = await search.execute({ query: '记忆' }, execAgent);
  check('T6 memory_search returns empty before any compile', Array.isArray(s0.results) && s0.results.length === 0);
}

// ---------- 5b. manual editing / raw CRUD / project deletion RPC ----------
{
  const route = captured.routes[0];
  const call = async (payload) => {
    const request = new Request('http://local/api/dsh-memory-nodes/rpc', {
      method: 'POST',
      body: JSON.stringify({ type: 'client-request', rpcId: 'r3', method: 'dsh-memory-nodes/rpc', payload }),
    });
    return (await (await route.fetch(request)).json()).result;
  };
  const save = await call({ action: 'saveCompiled', node: 'platform', markdown: FIVE('手工精简后的平台记忆。') });
  check('M1 saveCompiled ok', save.ok === true && save.value.meta.updatedBy === 'manual', JSON.stringify(save.error));
  check('M2 saved compiled on disk', store.readCompiledSync(store.PLATFORM, null).includes('手工精简后的平台记忆'));
  const add = await call({ action: 'addRaw', node: 'platform', kind: 'fact', text: '手工新增一条记录' });
  check('M3 addRaw ok', add.ok === true && add.value.record.seq > 0, JSON.stringify(add.value));
  const seq = add.value.record.seq;
  const list = await call({ action: 'raw', node: 'platform' });
  check('M4 raw lists added record', list.ok === true && list.value.records.some(r => r.seq === seq));
  const del = await call({ action: 'deleteRaw', node: 'platform', seq });
  check('M5 deleteRaw ok', del.ok === true && del.value.deleted === true);
  const list2 = await call({ action: 'raw', node: 'platform' });
  check('M6 deleted raw gone', !list2.value.records.some(r => r.seq === seq));
  const addRetired = await call({ action: 'addRaw', node: 'platform', kind: 'observe', text: '退役 kind 应被拒绝' });
  check('M6b addRaw rejects retired observe kind', addRetired.ok === false && /kind must be/.test(addRetired.error.message));
  const badNode = await call({ action: 'saveCompiled', node: 'bogus', markdown: 'x' });
  check('M7 invalid node rejected', badNode.ok === false && /unknown node/.test(badNode.error.message));
  const DEAD_WS = path.join(scratch, 'ws-obsolete');
  store.rememberWorkspaceSync(DEAD_WS);
  await store.appendRaw(store.PROJECT, DEAD_WS, { kind: 'fact', text: '待删除项目记录' });
  const delProj = await call({ action: 'deleteProject', workspacePath: DEAD_WS });
  check('M8 deleteProject removes dir and index', delProj.ok === true && delProj.value.removedFromIndex === true
    && !fs.existsSync(path.join(store.memoryRoot(), 'projects', delProj.value.id)));
  const nodesAfter = await call({ action: 'nodes' });
  check('M9 deleted project absent from nodes', !nodesAfter.value.nodes.some(n => n.workspacePath === path.resolve(DEAD_WS)));
}

// ---------- 6. compile: fixed configured model only; core + recall injection ----------
{
  service.dispose();
  const fakeCfg = makeFakeCtx(() => textChunks(llmOutput.shift() ?? ''));
  service = createMemoryService(fakeCfg.ctx, {
    autoCompile: false,
    compileProvider: 'workbuddy', compileModel: 'deep-model',
  });
  captured = fakeCfg.captured;
  service.register();

  // Missing config must fail without any LLM call (no lastRoute fallback).
  const fakeMissing = makeFakeCtx(() => textChunks(FIVE('不应被调用')));
  const svcMissing = createMemoryService(fakeMissing.ctx, { autoCompile: false });
  let missingErr = null;
  try { await svcMissing.compileNode(store.PLATFORM, null, { by: 'manual' }); } catch (e) { missingErr = e; }
  check('L0 missing compile model config fails without calling LLM',
    missingErr !== null && /未配置编译模型/.test(missingErr.message) && fakeMissing.captured.llmCalls.length === 0,
    missingErr?.message);
  svcMissing.dispose();

  // A session request using a flash model must NOT influence the compile route.
  const listener = captured.listeners.find(l => l.event === 'session/event');
  listener.fn({ id: 'sess-1' }, { type: 'request/header', data: { header: { config: { provider: 'longcat', model: 'LongCat-2.6-Flash-Preview' } } } });
  llmOutput.push(FIVE('编译后的平台事实。'));
  const res = await service.compileNode(store.PLATFORM, null, { by: 'manual' });
  check('L1 compile succeeds with fixed configured route', res.ok === true, JSON.stringify(res.meta?.compiledThrough));
  check('L2 llm call uses fixed route and ignores session model',
    captured.llmCalls[0]?.provider === 'workbuddy' && captured.llmCalls[0]?.model === 'deep-model',
    JSON.stringify({ provider: captured.llmCalls[0]?.provider, model: captured.llmCalls[0]?.model }));
  const compiled = store.readCompiledSync(store.PLATFORM, null);
  check('L3 compiled.md on disk with sections', compiled !== null && compiled.includes('## 概览'));
  const meta = await store.readMeta(store.PLATFORM, null);
  check('L4 meta updatedBy/model/through', meta.updatedBy === 'manual' && meta.model === 'workbuddy/deep-model' && meta.compiledThrough >= 2, JSON.stringify(meta));
  check('L5 llm options carry purpose/system/maxTokens', captured.llmCalls[0].purpose === 'memory-compile' && typeof captured.llmCalls[0].system === 'string' && captured.llmCalls[0].maxTokens > 0);
  const platformCtx = captured.contexts.find(c => c.name === 'memory:platform');
  const injected = platformCtx.text();
  check('L6 core inject has wrapper and only 概览 + 偏好与约定',
    injected.includes('<memory-nodes>') && injected.includes('## 概览') && injected.includes('## 偏好与约定')
    && !injected.includes('## 关键事实') && !injected.includes('## 进行中事项') && !injected.includes('## 历史坑'), injected);
  eq('L7 cached core inject identical', platformCtx.text(), injected);
  const platformRecall = captured.contexts.find(c => c.name === 'memory:platform-recall');
  const recallInjected = platformRecall.text({
    session: { deriveMessages: () => [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '请回忆平台事实' }] }] },
  });
  check('L7b recall context injects matching non-core entries with [#seq]',
    recallInjected.includes('<memory-recall>') && recallInjected.includes('[关键事实]') && recallInjected.includes('[#1]'), recallInjected);
  eq('L7c unrelated message gets no recall block', platformRecall.text({
    session: { deriveMessages: () => [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天天气怎么样' }] }] },
  }), '');
  eq('L7d recall without any user message is empty', platformRecall.text({ session: {} }), '');
  llmOutput.push(FIVE('精简后的平台事实。'));
  let compactRes = null;
  let compactErr = null;
  try { compactRes = await service.compileNode(store.PLATFORM, null, { by: 'manual', force: true }); }
  catch (e) { compactErr = e; }
  check('L8 force compact compile with no new raw succeeds', compactRes.ok === true
    && store.readCompiledSync(store.PLATFORM, null).includes('精简后的平台事实'), compactErr?.message);
}

// ---------- 7. compile failures preserve prior layer ----------
{
  const before = store.readCompiledSync(store.PLATFORM, null);
  await store.appendRaw(store.PLATFORM, null, { kind: 'fact', text: '失败路径的增量记录' });
  llmOutput.push('## 概览\n结构不完整');
  let threw = null;
  try { await service.compileNode(store.PLATFORM, null, { by: 'manual' }); } catch (e) { threw = e; }
  check('N1 invalid structure fails', threw !== null && /结构不合格/.test(threw.message));
  check('N2 prior compiled preserved', store.readCompiledSync(store.PLATFORM, null) === before);
  const meta = await store.readMeta(store.PLATFORM, null);
  check('N3 lastError recorded', typeof meta.lastError === 'string' && /结构不合格/.test(meta.lastError), meta.lastError);
  const fakeErr = makeFakeCtx(() => [{ type: 'finish', reason: { kind: 'error', failure: { message: 'gateway down', code: 'X' } } }]);
  const svc2 = createMemoryService(fakeErr.ctx, { compileProvider: 'p', compileModel: 'm', autoCompile: false });
  svc2.register();
  let threw2 = null;
  try { await svc2.compileNode(store.PLATFORM, null, { by: 'manual' }); } catch (e) { threw2 = e; }
  check('N4 error finish surfaces', threw2 !== null && /gateway down/.test(threw2.message));
  check('N5 prior compiled still intact', store.readCompiledSync(store.PLATFORM, null) === before);
}

// ---------- 7b. compileNode rejects source annotations not backed by records/prior layer ----------
{
  const before = store.readCompiledSync(store.PLATFORM, null);
  await store.appendRaw(store.PLATFORM, null, { kind: 'fact', text: '来源校验路径的增量记录' });
  llmOutput.push(FIVE('伪造来源条目。', '[#999]'));
  let threw = null;
  try { await service.compileNode(store.PLATFORM, null, { by: 'manual' }); } catch (e) { threw = e; }
  check('N6 compileNode rejects fabricated [#seq]', threw !== null && /不存在的记录/.test(threw.message), threw?.message);
  check('N7 prior compiled preserved after source rejection', store.readCompiledSync(store.PLATFORM, null) === before);
}

// ---------- 8. single-flight ----------
{
  await store.appendRaw(store.PLATFORM, null, { kind: 'fact', text: '并发路径的增量记录' });
  llmOutput.push(FIVE('并发一')); // the losing concurrent call never reaches the LLM
  const [a, b] = await Promise.allSettled([
    service.compileNode(store.PLATFORM, null, { by: 'manual' }),
    service.compileNode(store.PLATFORM, null, { by: 'manual' }),
  ]);
  const okOne = [a, b].filter(r => r.status === 'fulfilled' && r.value?.ok === true).length;
  const rejected = [a, b].filter(r => r.status === 'rejected' && /编译正在进行中/.test(String(r.reason?.message))).length;
  check('F1 exactly one concurrent compile wins', okOne === 1 && rejected === 1, `ok=${okOne} rejected=${rejected}`);
}

// ---------- 9. history rotation ----------
{
  for (let i = 0; i < 4; i++) {
    await store.appendRaw(store.PLATFORM, null, { kind: 'fact', text: '历史轮记录 ' + i });
    llmOutput.push(FIVE('历史轮' + ['一', '二', '三', '四'][i]));
    await service.compileNode(store.PLATFORM, null, { by: 'manual' });
  }
  const dir = path.join(store.memoryRoot(), 'platform', 'history');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
  check('H1 history capped at 3', files.length === 3, files.join(','));
  const compiled = store.readCompiledSync(store.PLATFORM, null);
  check('H2 latest compiled is round four', compiled.includes('历史轮四'));
}

// ---------- 10. project node compile + inject switch ----------
{
  llmOutput.push(FIVE('项目级编译内容。'));
  const res = await service.compileNode(store.PROJECT, WORKSPACE, { by: 'manual' });
  check('P1 project compile ok', res.ok === true);
  const projectCtx = captured.contexts.find(c => c.name === 'memory:project');
  const injected = projectCtx.text({ agent: { session: { header: { cwd: WORKSPACE } } } });
  check('P2 project inject shows project content', injected.includes('项目级编译内容'));
  const viaSession = projectCtx.text({ session: { header: { cwd: WORKSPACE } } });
  check('P2b project inject also resolves cwd from AssembleContext.session', viaSession.includes('项目级编译内容'), viaSession);
  const other = projectCtx.text({ agent: { session: { header: { cwd: WORKSPACE + '-other' } } } });
  eq('P3 other workspace injects empty', other, '');
  const projectRecall = captured.contexts.find(c => c.name === 'memory:project-recall');
  const pr = projectRecall.text({
    agent: { session: { header: { cwd: WORKSPACE } } },
    session: { deriveMessages: () => [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '项目级编译内容 相关' }] }] },
  });
  check('P4 project recall block carries project label and [#seq]',
    pr.includes('<memory-recall>') && pr.includes('项目级·ws-demo') && pr.includes('[#1]'), pr);
  eq('P4b project recall empty for other workspace', projectRecall.text({
    session: {
      header: { cwd: WORKSPACE + '-other' },
      deriveMessages: () => [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '项目级编译内容' }] }],
    },
  }), '');
}

// ---------- 10a. memory_search tool (model-driven on-demand retrieval) ----------
{
  const search = captured.tools.find(t => t.name === 'memory_search');
  const execProject = { agent: { session: { id: 'sess-1', header: { cwd: WORKSPACE } } } };
  const sr1 = await search.execute({ query: '历史轮四', node: 'platform', limit: 2 }, execProject);
  check('M10 memory_search returns platform hits with section/seq',
    sr1.results.length === 2 && sr1.results.every(r => r.node === 'platform' && r.seqs.includes(1) && typeof r.section === 'string'),
    JSON.stringify(sr1.results));
  const sr2 = await search.execute({ query: '项目级编译内容', node: 'project', limit: 1 }, execProject);
  check('M10b memory_search project scope uses cwd',
    sr2.results.length === 1 && sr2.results[0].node === 'project' && sr2.results[0].text.includes('项目级编译内容'),
    JSON.stringify(sr2.results));
  const sr3 = await search.execute({ query: '完全无关的词汇', node: 'all', limit: 3 }, execProject);
  eq('M10c memory_search unrelated returns empty', sr3.results, []);
  let noCwdErr = null;
  try { await search.execute({ query: '历史轮四', node: 'project' }, {}); } catch (e) { noCwdErr = e; }
  check('M10d memory_search project without cwd rejected', noCwdErr !== null && /工作目录/.test(noCwdErr.message));
  const renderedSearch = search.output.render({}, sr1);
  check('M10e memory_search render lists results',
    renderedSearch[0].text.includes('记忆检索结果') && renderedSearch[0].text.includes('历史轮四'));
  let emptyQueryErr = null;
  try { await search.execute({ query: '   ' }, execProject); } catch (e) { emptyQueryErr = e; }
  check('M10f memory_search rejects empty query', emptyQueryErr !== null && /query/.test(emptyQueryErr.message));
}

// ---------- 10b. RPC nodes lists the compiled project workspace ----------
{
  const route = captured.routes[0];
  const request = new Request('http://local/api/dsh-memory-nodes/rpc', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'r2', method: 'dsh-memory-nodes/rpc', payload: { action: 'nodes' } }),
  });
  const body = await (await route.fetch(request)).json();
  const projectEntry = body.result.value.nodes.find(n => n.node === 'project');
  check('X1 project workspace listed via rpc', projectEntry !== undefined && projectEntry.compiledBytes > 0, JSON.stringify(projectEntry?.workspacePath));
}

// ---------- 11. auto compile path (delta=1, debounced turn/end) ----------
{
  const fake = makeFakeCtx(() => textChunks(llmOutput.shift() ?? FIVE('自动编译轮。')));
  const svc = createMemoryService(fake.ctx, {
    autoCompile: true, autoCompileRawDelta: 1,
    compileProvider: 'deepseek', compileModel: 'deepseek-chat', // fixed route config, no session capture
  });
  svc.register();
  const listener = fake.captured.listeners.find(l => l.event === 'session/event');
  const write = fake.captured.tools.find(t => t.name === 'memory_write');
  await write.execute({ node: 'platform', kind: 'fact', text: '触发自动编译的记录' }, {});
  listener.fn({ id: 's' }, { type: 'turn/end' });
  await new Promise(r => setTimeout(r, 6200));
  const meta = await store.readMeta(store.PLATFORM, null);
  check('A1 auto compile ran after turn/end', meta?.updatedBy === 'auto', JSON.stringify(meta));
  check('A1b auto compile uses fixed route from config',
    fake.captured.llmCalls.length > 0 && fake.captured.llmCalls[0].provider === 'deepseek' && fake.captured.llmCalls[0].model === 'deepseek-chat');
  const projectMeta = await store.readMeta(store.PROJECT, WORKSPACE + '-auto');
  eq('A2 no spurious project compile without cwd', projectMeta, null);
  svc.dispose();
}

// ---------- 12. trim watermark ----------
{
  for (let i = 0; i < 5; i++) await store.appendRaw(store.PROJECT, WORKSPACE, { kind: 'fact', text: 'trim test ' + i });
  await store.writeCompiled(store.PROJECT, WORKSPACE, FIVE('trim'), { compiledThrough: 3, rawCount: 3 });
  const kept = await store.trimRaw(store.PROJECT, WORKSPACE, { rawMaxLines: 2, rawMaxBytes: 1_000_000, historyKeep: 3 });
  check('W1 trim keeps only newest lines', kept === 2, 'kept=' + kept);
  const lines = (await store.readRawSince(store.PROJECT, WORKSPACE, 0)).map(r => r.seq);
  check('W2 kept lines are newest', JSON.stringify(lines) === JSON.stringify([5, 6]), JSON.stringify(lines));
}

// ---------- summary ----------
service.dispose();

// ---------- 13. concurrent appendRaw must not assign duplicate seq ----------
{
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    store.appendRaw(store.PLATFORM, null, { kind: 'fact', text: '并发写入 ' + i })));
  const seqs = results.map(r => r.seq);
  check('Q1 concurrent appends get distinct seqs', new Set(seqs).size === seqs.length, seqs.join(','));
  const seq = seqs[0];
  const removed = await store.deleteRawRecord(store.PLATFORM, null, seq);
  check('Q2 deleteRawRecord removes exact seq', removed === true
    && !(await store.readRawSince(store.PLATFORM, null, 0)).some(r => r.seq === seq));
}
const fails = results.filter(r => !r.ok);
console.log('--- SUMMARY ' + (results.length - fails.length) + '/' + results.length + ' passed');
if (fails.length > 0) {
  console.log('FAILED: ' + fails.map(f => f.name).join('; '));
  process.exitCode = 1;
} else {
  console.log('ALL-CHECKS-PASSED');
}
fs.rmSync(scratch, { recursive: true, force: true });
