// Offline unit tests for @local/session-docs pure Host logic.
// Uses Electron's ASAR-aware node to import ESM modules from the workspace.
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const EXE = 'D:\\Program Files\\DHS\\DeepSeek Harness.exe'
const DIR = 'D:\\obj\\dsh-mod-sel\\packages\\session-docs'
const script = String.raw`
(async () => {
  const base = 'file:///' + process.argv[2] + '/src/host/';
  const records = await import(base + 'records.js');
  const list = await import(base + 'list.js');

  let pass = 0, fail = 0;
  const eq = (name, got, want) => {
    const a = JSON.stringify(got), b = JSON.stringify(want);
    if (a === b) { pass++; console.log('PASS ' + name); }
    else { fail++; console.log('FAIL ' + name + ' got=' + a + ' want=' + b); }
  };
  const ok = (name, cond) => eq(name, !!cond, true);

  const CWD = 'D:\\obj\\work';
  const evt = (seq, turn, files, time) => ({ type: 'deliverables/presented', seq, time: time || seq * 10, data: { turn, callId: 'c' + seq, files } });

  // ---- validation ----
  eq('isPresentedData valid', records.isPresentedData({ turn: 1, callId: 'x', files: [] }), true);
  eq('isPresentedData bad turn', records.isPresentedData({ turn: 0, callId: 'x', files: [] }), false);
  eq('isPresentedFile valid', records.isPresentedFile({ path: 'a.md', description: 'd' }), true);
  eq('isPresentedFile blank path', records.isPresentedFile({ path: '  ' }), false);
  eq('isPresentedFile bad desc', records.isPresentedFile({ path: 'a', description: 1 }), false);

  // ---- dedup / latest-wins ----
  let s = records.initState(CWD);
  s = records.applyEvent(s, evt(5, 1, [{ path: 'a.md', description: 'first' }]));
  s = records.applyEvent(s, evt(9, 2, [{ path: 'a.md', description: 'latest' }]));
  const k = Object.keys(s.files)[0];
  eq('dedup one entry', Object.keys(s.files).length, 1);
  eq('dedup latest description', s.files[k].description, 'latest');
  eq('dedup latest seq', s.files[k].lastPresentedSeq, 9);

  // ---- same event higher index wins ----
  let s2 = records.applyEvent(records.initState(CWD), evt(3, 1, [{ path: 'b.md', description: 'low' }, { path: 'b.md', description: 'high' }]));
  eq('same event higher index', Object.values(s2.files)[0].description, 'high');
  eq('same event index coord', Object.values(s2.files)[0].lastPresentedIndex, 1);

  // ---- different dirs not merged ----
  let s3 = records.foldEvents([
    evt(1, 1, [{ path: 'x/a.md' }]),
    evt(2, 1, [{ path: 'y/a.md' }]),
  ], CWD);
  eq('different dirs kept', Object.keys(s3.files).length, 2);
  eq('displayName', records.displayName('y/a.md'), 'a.md');

  // ---- invalid events ignored (same reference) ----
  const empty = records.initState(CWD);
  ok('ignore non-present', records.applyEvent(empty, { type: 'tool/call', seq: 1 }) === empty);
  ok('ignore malformed present', records.applyEvent(empty, { type: 'deliverables/presented', seq: 1, data: { turn: 0 } }) === empty);

  // ---- stat classification ----
  eq('stat ok', list.classifyStat({ ok: true, stats: { mtimeMs: 1234.5, size: 8192 } }), { status: 'ok', mtimeMs: 1234.5, size: 8192 });
  eq('stat missing', list.classifyStat({ ok: false, error: { code: 'ENOENT' } }), { status: 'missing', mtimeMs: null, size: null });
  eq('stat notadir', list.classifyStat({ ok: false, error: { code: 'ENOTDIR' } }), { status: 'missing', mtimeMs: null, size: null });
  eq('stat denied', list.classifyStat({ ok: false, error: { code: 'EACCES' } }), { status: 'inaccessible', mtimeMs: null, size: null });

  // ---- sort order ----
  const docs = [
    { path: 'old.md', status: 'ok', mtimeMs: 100, lastPresentedSeq: 9, lastPresentedIndex: 0 },
    { path: 'new.md', status: 'ok', mtimeMs: 200, lastPresentedSeq: 2, lastPresentedIndex: 0 },
    { path: 'gone.md', status: 'missing', mtimeMs: null, lastPresentedAtMs: 150, lastPresentedSeq: 5, lastPresentedIndex: 0 },
  ];
  eq('sort by mtime desc', docs.slice().sort(list.compareDocs).map(d => d.path), ['new.md', 'gone.md', 'old.md']);

  const tie = [
    { path: 'z.md', status: 'ok', mtimeMs: 100, lastPresentedSeq: 3, lastPresentedIndex: 0 },
    { path: 'a.md', status: 'ok', mtimeMs: 100, lastPresentedSeq: 3, lastPresentedIndex: 0 },
    { path: 'm.md', status: 'ok', mtimeMs: 100, lastPresentedSeq: 5, lastPresentedIndex: 0 },
  ];
  eq('tie seq then path', tie.slice().sort(list.compareDocs).map(d => d.path), ['m.md', 'a.md', 'z.md']);

  eq('sortTime fallback', list.sortTime({ status: 'missing', mtimeMs: null, lastPresentedAtMs: 88 }), 88);
  eq('sortTime none', list.sortTime({ status: 'missing', mtimeMs: null }), Number.NEGATIVE_INFINITY);

  // ---- buildList with injected stat + per-file failure isolation ----
  const state = records.foldEvents([
    evt(10, 1, [{ path: 'a.md', description: 'A' }], 100),
    evt(11, 2, [{ path: 'b.md', description: 'B' }], 200),
  ], CWD);
  const statFn = (p) => p.endsWith('a.md') ? Promise.resolve({ mtimeMs: 500, size: 8491000 }) : Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' }));
  const keyFn = (p) => p.toLowerCase();
  const out = await list.buildList(state, statFn, 'sess-1', null, keyFn);
  eq('buildList schema', out.schemaVersion, 1);
  eq('buildList sessionId', out.sessionId, 'sess-1');
  eq('buildList items', out.items.length, 2);
  eq('buildList order a first', out.items[0].path.endsWith('a.md'), true);
  eq('buildList a status', out.items[0].status, 'ok');
  eq('buildList a size', out.items[0].size, 8491000);
  eq('buildList b status', out.items[1].status, 'missing');
  eq('buildList b keeps desc', out.items[1].description, 'B');
  ok('buildList generatedAt', Number.isFinite(out.generatedAtMs));

  // ---- workspace/changes fold + merge ----
  const changeEvt = { type: 'workspace/changes', seq: 20, time: 300, data: { turn: 1 } };
  const withChange = records.applyEvent(state, changeEvt);
  eq('change folded', withChange.changes.length, 1);
  eq('change seq', withChange.changes[0].seq, 20);
  ok('change idempotent', records.applyEvent(withChange, changeEvt) === withChange);
  const reader = (sid, seq) => seq === 20 ? {
    turn: 1, cwd: CWD, total: 2, added: 2, deleted: 0,
    files: [
      { path: 'a.md', display: 'a.md', added: 1, deleted: 0 },
      { path: 'c.md', display: 'c.md', added: 1, deleted: 0 },
    ],
  } : undefined;
  const merged = list.collectPaths(withChange, reader, 'sess-1', keyFn);
  eq('merged keys', Array.from(merged.keys()).map(k => k.split('\\').pop()).sort(), ['a.md', 'b.md', 'c.md']);
  eq('a is both', Array.from(merged.values()).find(x => x.path.endsWith('a.md')).source, 'both');
  eq('c source changed', Array.from(merged.values()).find(x => x.path.endsWith('c.md')).source, 'changed');
  const out2 = await list.buildList(withChange, (p) => Promise.resolve({ mtimeMs: 100, size: 10 }), 'sess-1', reader, keyFn);
  eq('merged list size', out2.items.length, 3);
  eq('present keeps coordinates', Array.from(out2.items).find(x => x.path.endsWith('a.md')).lastPresentedSeq, 10);
  eq('changed has no coordinates', Array.from(out2.items).find(x => x.path.endsWith('c.md')).lastPresentedSeq, undefined);

  // ---- v0.2.3: persistent file-tool edit fallback ----
  eq('STATE_VERSION 3', records.STATE_VERSION, 3);
  eq('initState edits/pending', records.initState(CWD), { cwd: CWD, files: {}, changes: [], edits: {}, pending: {} });

  const callEvt = (seq, turn, callId, name, args, time) => ({ type: 'tool/call', seq, time: time || seq * 10, data: { turn, callId, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
  const resultEvt = (seq, turn, callId, isError, time) => ({ type: 'tool/result', seq, time: time || seq * 10, data: { turn, message: { role: 'tool', toolCallId: callId, isError: !!isError, content: [] } } });

  // write + successful result -> edits
  let w = records.initState(CWD);
  w = records.applyEvent(w, callEvt(30, 1, 'call_w1', 'write', { file_path: 'out\\doc.md', content: 'x' }));
  ok('write call pending', !!w.pending['call_w1']);
  eq('write pending paths', w.pending['call_w1'].paths, ['D:\\obj\\work\\out\\doc.md']);
  w = records.applyEvent(w, resultEvt(31, 1, 'call_w1', false));
  eq('write pending cleared', w.pending, {});
  eq('write edits one', Object.keys(w.edits).length, 1);
  eq('write edit record', w.edits[Object.keys(w.edits)[0]], { path: 'D:\\obj\\work\\out\\doc.md', lastEditSeq: 31, lastEditTurn: 1, lastEditAtMs: 310 });

  // isError -> pending removed, no edits
  let e = records.initState(CWD);
  e = records.applyEvent(e, callEvt(32, 1, 'call_e1', 'write', { file_path: 'D:\\obj\\work\\bad.md' }));
  e = records.applyEvent(e, resultEvt(33, 1, 'call_e1', true));
  eq('isError no edits', e.edits, {});
  eq('isError pending cleared', e.pending, {});
  ok('unmatched result same ref', records.applyEvent(e, resultEvt(34, 1, 'call_none', false)) === e);

  // edit same path dedup, older seq does not overwrite
  let d = records.initState(CWD);
  d = records.applyEvent(d, callEvt(40, 2, 'call_d1', 'edit', { file_path: 'D:\\obj\\work\\a.md', old_string: 'a', new_string: 'b' }));
  d = records.applyEvent(d, resultEvt(41, 2, 'call_d1', false));
  d = records.applyEvent(d, callEvt(42, 2, 'call_d2', 'edit', { path: 'a.md', old_string: 'b', new_string: 'c' }));
  d = records.applyEvent(d, resultEvt(43, 2, 'call_d2', false));
  eq('edit dedup one entry', Object.keys(d.edits).length, 1);
  const dKey = Object.keys(d.edits)[0];
  eq('edit dedup latest seq', d.edits[dKey].lastEditSeq, 43);
  eq('edit dedup latest turn', d.edits[dKey].lastEditTurn, 2);
  d = records.applyEvent(d, callEvt(20, 1, 'call_d0', 'edit', { filePath: 'a.md' }));
  d = records.applyEvent(d, resultEvt(21, 1, 'call_d0', false));
  eq('older seq not overwrite', d.edits[dKey].lastEditSeq, 43);

  // apply_patch multi-file parsing
  const patch = ['*** Begin Patch', '*** Add File: new.md', '+hi', '*** Update File: sub\\two.md', '@@', '*** Move to: sub\\moved.md', '*** Delete File: old.md', '*** End Patch'].join('\n');
  let p = records.initState(CWD);
  p = records.applyEvent(p, callEvt(50, 3, 'call_p1', 'apply_patch', { input: patch }));
  eq('patch pending paths', p.pending['call_p1'].paths.map(x => x.split('\\').pop()), ['new.md', 'two.md', 'moved.md', 'old.md']);
  p = records.applyEvent(p, resultEvt(51, 3, 'call_p1', false));
  eq('patch edits count', Object.keys(p.edits).length, 4);

  // cwd-outside paths ignored; bad tool calls return same reference
  const before = records.initState(CWD);
  ok('outside cwd ignored', records.applyEvent(before, callEvt(60, 4, 'call_o1', 'write', { file_path: 'D:\\tmp\\temp\\hb_doc\\build.py' })) === before);
  ok('outside cwd patch ignored', records.applyEvent(before, callEvt(61, 4, 'call_o2', 'apply_patch', { input: '*** Begin Patch\n*** Update File: D:\\tmp\\temp\\hb_doc\\build.py\n@@\n*** End Patch' })) === before);
  ok('missing callId ignored', records.applyEvent(before, { type: 'tool/call', seq: 62, data: { turn: 1, name: 'write', arguments: '{"file_path":"x.md"}' } }) === before);
  ok('read tool ignored', records.applyEvent(before, callEvt(63, 1, 'call_r1', 'read', { file_path: 'x.md' })) === before);

  // summary available -> that turn's edits skipped; unavailable -> edits fill in
  let m = records.initState(CWD);
  m = records.applyEvent(m, callEvt(70, 1, 'call_m1', 'write', { file_path: 'D:\\obj\\work\\sum.md' }));
  m = records.applyEvent(m, resultEvt(71, 1, 'call_m1', false));
  m = records.applyEvent(m, callEvt(72, 2, 'call_m2', 'write', { file_path: 'D:\\obj\\work\\miss.md' }));
  m = records.applyEvent(m, resultEvt(73, 2, 'call_m2', false));
  m = records.applyEvent(m, { type: 'workspace/changes', seq: 80, time: 800, data: { turn: 1 } });
  const readerTurn1 = (sid, seq) => seq === 80 ? { turn: 1, cwd: CWD, files: [{ path: 'D:\\obj\\work\\sum.md', display: 'sum.md' }] } : undefined;
  const m1 = list.collectPaths(m, readerTurn1, 'sess-1', keyFn);
  eq('summary available no dup', m1.size, 2);
  eq('sum.md via summary', Array.from(m1.values()).find(x => x.path.endsWith('sum.md')).source, 'changed');
  eq('miss.md fills in', Array.from(m1.values()).find(x => x.path.endsWith('miss.md')).source, 'changed');
  const m2 = list.collectPaths(m, () => undefined, 'sess-1', keyFn);
  eq('summary unavailable edits fill both', Array.from(m2.values()).map(x => x.path.split('\\').pop()).sort(), ['miss.md', 'sum.md']);
  eq('summary unavailable all changed', Array.from(m2.values()).every(x => x.source === 'changed'), true);
  const m3 = list.collectPaths(m, () => { throw new Error('gone'); }, 'sess-1', keyFn);
  eq('throwing reader falls back to edits', m3.size, 2);

  // present + edit -> both, keeps present coordinates and description
  let b = records.initState(CWD);
  b = records.applyEvent(b, evt(90, 1, [{ path: 'D:\\obj\\work\\p.md', description: 'P' }], 900));
  b = records.applyEvent(b, callEvt(91, 1, 'call_b1', 'write', { file_path: 'D:\\obj\\work\\p.md' }));
  b = records.applyEvent(b, resultEvt(92, 1, 'call_b1', false));
  const bm = list.collectPaths(b, () => undefined, 'sess-1', keyFn);
  const bp = Array.from(bm.values()).find(x => x.path.endsWith('p.md'));
  eq('present+edit source both', bp.source, 'both');
  eq('present+edit keeps desc', bp.description, 'P');
  eq('present+edit keeps coords', bp.lastPresentedSeq, 90);

  // edits + changes on same path stays changed (not both)
  let c2 = records.initState(CWD);
  c2 = records.applyEvent(c2, callEvt(100, 2, 'call_c1', 'write', { file_path: 'D:\\obj\\work\\x.md' }));
  c2 = records.applyEvent(c2, resultEvt(101, 2, 'call_c1', false));
  c2 = records.applyEvent(c2, { type: 'workspace/changes', seq: 102, time: 1000, data: { turn: 3 } });
  const readerTurn3 = (sid, seq) => seq === 102 ? { turn: 3, cwd: CWD, files: [{ path: 'D:\\obj\\work\\x.md', display: 'x.md' }] } : undefined;
  const c2m = list.collectPaths(c2, readerTurn3, 'sess-1', keyFn);
  eq('edits+changes stays changed', Array.from(c2m.values()).find(x => x.path.endsWith('x.md')).source, 'changed');

  // ---- deleted fallback edits are dropped; present/changes rows stay ----
  let del = records.initState(CWD);
  del = records.applyEvent(del, callEvt(110, 1, 'call_g1', 'write', { file_path: 'D:\\obj\\work\\scratch.tmp' }));
  del = records.applyEvent(del, resultEvt(111, 1, 'call_g1', false));
  del = records.applyEvent(del, evt(112, 2, [{ path: 'D:\\obj\\work\\gone.md', description: 'G' }], 1120));
  del = records.applyEvent(del, { type: 'workspace/changes', seq: 113, time: 1130, data: { turn: 3 } });
  const readerGone = (sid, seq) => seq === 113
    ? { turn: 3, cwd: CWD, files: [{ path: 'D:\\obj\\work\\official.md', display: 'official.md' }] }
    : undefined;
  const goneStat = () => Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' }));
  const delList = await list.buildList(del, goneStat, 'sess-1', readerGone, keyFn);
  const delNames = delList.items.map(d => d.path.split('\\').pop()).sort();
  eq('deleted edits dropped', delNames.includes('scratch.tmp'), false);
  eq('deleted present kept', delNames.includes('gone.md'), true);
  eq('deleted changes kept', delNames.includes('official.md'), true);
  eq('deleted rows count', delList.items.length, 2);
  eq('deleted present status', delList.items.find(d => d.path.endsWith('gone.md')).status, 'missing');
  eq('deleted changes status', delList.items.find(d => d.path.endsWith('official.md')).status, 'missing');
  ok('no fromEdits leak', delList.items.every(d => !('fromEdits' in d)));

  console.log('RESULT pass=' + pass + ' fail=' + fail);
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error('THREW ' + e.stack); process.exitCode = 1; });
`

const tmp = path.join(process.env.TEMP || '.', 'session-docs-logic-test.mjs')
require('node:fs').writeFileSync(tmp, script, 'utf8')
try {
  const out = execFileSync(EXE, [tmp, DIR], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  process.stdout.write(out)
} finally {
  require('node:fs').unlinkSync(tmp)
}
