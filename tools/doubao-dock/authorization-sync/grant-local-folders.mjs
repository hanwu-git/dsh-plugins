/**
 * Doubao Work 本地文件夹「始终允许」持久授权工具（[patch:auth-sync] 配套）
 *
 * 背景：补丁同步的 samantha-web-authorization-mode 只控制云端沙箱授权（SandboxAuthType），
 * 而「生成文件拉回本地目录」时客户端弹出的「是否允许写入该文件夹？拒绝 / 允许一次」属于
 * 另一套本地文件权限体系，持久化在 IndexedDB `samantha-web` / `store` 的
 * `samantha-web-local-file-session-permission-store` 中，全局作用域为
 * `__local_file_global_folder_permissions__`。点「允许一次」不会写入全局作用域，
 * 因此每次会话都会重复询问。本脚本直接写入该全局快照并同步 localStorage 旧镜像。
 *
 * 用法（需要豆包工作客户端已开 9222 调试端口）：
 *   node grant-local-folders.mjs                       # 默认授权 D:/ 与 C:/Users/<当前用户>
 *   node grant-local-folders.mjs "D:/my_desk" "D:/obj" # 自定义目录（合并追加，不覆盖已有项）
 *
 * 幂等：重复执行仅刷新 updatedAt，不重复添加目录。
 */
const PORT = 9222;
const KEY = 'samantha-web-local-file-session-permission-store';
const GLOBAL_SCOPE = '__local_file_global_folder_permissions__';
const home = process.env.USERPROFILE ? process.env.USERPROFILE.replace(/\\/g, '/') : '';
const defaults = ['D:/', ...(home ? [home] : [])];
const folders = process.argv.slice(2).length ? process.argv.slice(2) : defaults;

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const targets = (Array.isArray(list) ? list : []).filter(t => {
  if (!t || !t.webSocketDebuggerUrl) return false;
  try {
    const u = new URL(t.url);
    return ['doubaowork-chat', 'doubao-chat'].includes(u.hostname) && ['chrome:', 'doubaowork:'].includes(u.protocol);
  } catch { return false; }
});
if (!targets.length) {
  console.error('未找到豆包官方桌面签名页（9222）。请先启动豆包工作客户端并确认调试端口可用。');
  process.exit(1);
}
const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws open failed')); });
let id = 0;
const pending = new Map();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const evalJs = expr => new Promise((res, rej) => {
  const i = ++id;
  pending.set(i, m => {
    if (m.result && m.result.exceptionDetails) rej(new Error('eval exception: ' + JSON.stringify(m.result.exceptionDetails.exception || {}).slice(0, 400)));
    else res(m.result && m.result.result && m.result.result.value);
  });
  ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
});

const out = await evalJs(`(async () => {
  const KEY = ${JSON.stringify(KEY)};
  const GLOBAL = ${JSON.stringify(GLOBAL_SCOPE)};
  const folders = ${JSON.stringify(folders)};
  const page = new URL(window.location.href);
  const desktop = (page.hostname === 'doubao-chat' && ['chrome:', 'doubao:'].includes(page.protocol))
    || (page.hostname === 'doubaowork-chat' && ['chrome:', 'doubaowork:'].includes(page.protocol));
  if (!desktop || page.port || page.username || page.password || window.top !== window) return { error: 'not-official-desktop-page' };

  const readIdb = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('samantha-web');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('store')) { db.close(); return resolve(null); }
      const tx = db.transaction('store', 'readonly');
      const g = tx.objectStore('store').get(KEY);
      g.onsuccess = () => { db.close(); resolve(g.result); };
      g.onerror = () => { db.close(); reject(g.error); };
    };
    req.onerror = () => reject(req.error);
  });
  const writeIdb = (value) => new Promise((resolve, reject) => {
    const req = indexedDB.open('samantha-web');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('store', 'readwrite');
      tx.objectStore('store').put(value, KEY);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
    req.onerror = () => reject(req.error);
  });
  const normalize = p => {
    let t = String(p).trim().replace(/\\\\/gu, '/');
    t = t.replace(/\\/+$/u, '');
    return t.toLowerCase();
  };
  const mergeFolders = (...lists) => {
    const seen = new Set(), res = [];
    for (const list of lists) for (const f of (list || [])) {
      const k = normalize(f);
      if (k && !seen.has(k)) { seen.add(k); res.push(f); }
    }
    return res;
  };

  const current = await readIdb();
  let payload = current && current.state && current.state.migrationComplete === true && current.state.payload
    ? current.state.payload
    : { scopeAliasesBySourceId: {}, snapshotsByScopeId: {}, updatedAt: 0, version: 1 };
  payload = { ...payload, scopeAliasesBySourceId: payload.scopeAliasesBySourceId ?? {}, snapshotsByScopeId: payload.snapshotsByScopeId ?? {}, version: 1 };
  const prev = payload.snapshotsByScopeId[GLOBAL] || { readOnlyFolders: [], readWriteFolders: [] };
  const now = Date.now();
  const snapshot = {
    version: 1,
    scopeId: GLOBAL,
    updatedAt: Math.max(now, (Number(prev.updatedAt) || 0) + 1),
    readOnlyFolders: mergeFolders(prev.readOnlyFolders),
    readWriteFolders: mergeFolders(prev.readWriteFolders, folders),
  };
  payload.snapshotsByScopeId[GLOBAL] = snapshot;
  payload.updatedAt = snapshot.updatedAt;
  await writeIdb({ state: { migrationComplete: true, payload }, version: 1 });

  let legacy = null;
  try { legacy = JSON.parse(window.localStorage.getItem(KEY) || 'null'); } catch {}
  const legacyPayload = legacy && legacy.version === 1 && legacy.snapshotsByScopeId
    ? { ...legacy, snapshotsByScopeId: { ...legacy.snapshotsByScopeId }, updatedAt: snapshot.updatedAt, version: 1 }
    : { scopeAliasesBySourceId: payload.scopeAliasesBySourceId, snapshotsByScopeId: {}, updatedAt: snapshot.updatedAt, version: 1 };
  legacyPayload.snapshotsByScopeId[GLOBAL] = snapshot;
  try { window.localStorage.setItem(KEY, JSON.stringify(legacyPayload)); } catch {}

  return { ok: true, globalSnapshot: snapshot, totalScopes: Object.keys(payload.snapshotsByScopeId).length };
})()`);
console.log('CDP target:', targets[0].url);
console.log(JSON.stringify(out, null, 1));
if (out?.error) process.exit(1);
try { ws.close(); } catch {}
