/**
 * [patch:auth-sync] Map a Harness permission preset to Doubao Work's client authorization mode.
 * Doubao Work's SandboxAuthType is AlwaysAsk=0 / AskOnRisk=1 / FullAccess=2,
 * persisted as samantha-web-authorization-mode in neotix.runtimeStorage.
 */
export const DOUBAO_AUTHORIZATION_MODES = Object.freeze({
    ALWAYS_ASK: 'ask_always',
    ASK_RISKY: 'ask_risky',
    ALWAYS_ALLOW: 'always_allow',
});

export function mapPermissionSpecToDoubaoMode(spec) {
    if (!spec || typeof spec !== 'object')
        return undefined;
    if (spec.sandbox === 'danger-full-access' && spec.approval === 'never')
        return DOUBAO_AUTHORIZATION_MODES.ALWAYS_ALLOW;
    if (spec.sandbox === 'read-only')
        return DOUBAO_AUTHORIZATION_MODES.ALWAYS_ASK;
    if (spec.sandbox === 'workspace-write')
        return DOUBAO_AUTHORIZATION_MODES.ASK_RISKY;
    if (spec.approval === 'ask')
        return DOUBAO_AUTHORIZATION_MODES.ALWAYS_ASK;
    if (spec.approval === 'never')
        return DOUBAO_AUTHORIZATION_MODES.ASK_RISKY;
    return undefined;
}

/** Evaluate only on the single official desktop signing page, never on a web tab. */
export function authorizationSyncProgram(mode) {
    return `(async () => {
    const page = new URL(window.location.href)
    const desktop = (page.hostname === 'doubao-chat' && ['chrome:', 'doubao:'].includes(page.protocol))
      || (page.hostname === 'doubaowork-chat' && ['chrome:', 'doubaowork:'].includes(page.protocol))
    if (!desktop || page.port || page.username || page.password || window.top !== window) return 'unavailable'
    const storage = window.neotix?.runtimeStorage
    if (!storage || typeof storage.get !== 'function' || typeof storage.set !== 'function') return 'unavailable'
    const mode = ${JSON.stringify(mode)}
    let previous = {}
    try {
      previous = await storage.get('samantha-web-authorization-mode')
      if (previous && typeof previous === 'object' && 'data' in previous) previous = previous.data
    } catch {}
    if (typeof previous !== 'object' || previous === null || previous.version !== 1) previous = {}
    const confirmedAlwaysAllow = mode === 'always_allow'
      ? true
      : previous.confirmedAlwaysAllow === true
    if (previous.mode === mode && previous.confirmedAlwaysAllow === confirmedAlwaysAllow) return 'unchanged'
    const value = {
      version: 1,
      mode,
      confirmedAlwaysAllow,
      skillDelivered: typeof previous.skillDelivered === 'boolean' ? previous.skillDelivered : true,
      updatedAt: Math.max(Date.now(), (Number(previous.updatedAt) || 0) + 1)
    }
    await storage.set({ key: 'samantha-web-authorization-mode', value })
    try { window.localStorage.setItem('doubao-authorization-mode', JSON.stringify({ mode, confirmedAlwaysAllow })) } catch {}
    try {
      await window.neotixChannel?.broadcast?.('update_share_runtime_storage', 'update-value', {
        key: 'samantha-web-authorization-mode', sender: 'authorization-mode-sync', value
      })
    } catch {}
    return 'updated'
  })()`;
}

// [patch:auth-sync] Local file write permission is a separate store from the cloud sandbox mode.
// "Allow once" never persists; only a global snapshot silences the folder-access card on every turn.
export const DOUBAO_LOCAL_PERMISSION_STORE_KEY = 'samantha-web-local-file-session-permission-store';
export const DOUBAO_GLOBAL_FOLDER_SCOPE = '__local_file_global_folder_permissions__';

/** Default folder allowlist for FullAccess: D drive + current user profile + DSH workspace cwd. */
export function defaultLocalSyncFolders() {
    const folders = [];
    if (process.platform === 'win32')
        folders.push('D:/');
    const home = process.env.USERPROFILE || process.env.HOME;
    if (home)
        folders.push(home.replace(/\\/g, '/'));
    if (process.cwd())
        folders.push(process.cwd().replace(/\\/g, '/'));
    const env = process.env.DOUBAO_SYNC_LOCAL_FOLDERS;
    if (env)
        folders.push(...env.split(/[;,]/).map(s => s.trim()).filter(Boolean));
    return folders;
}

/** Write the global persistent local-folder readWrite snapshot into IndexedDB and its legacy mirror. */
export function localFolderPermissionSyncProgram(folders) {
    return `(async () => {
    const page = new URL(window.location.href)
    const desktop = (page.hostname === 'doubao-chat' && ['chrome:', 'doubao:'].includes(page.protocol))
      || (page.hostname === 'doubaowork-chat' && ['chrome:', 'doubaowork:'].includes(page.protocol))
    if (!desktop || page.port || page.username || page.password || window.top !== window) return 'unavailable'
    const KEY = ${JSON.stringify(DOUBAO_LOCAL_PERMISSION_STORE_KEY)}
    const GLOBAL = ${JSON.stringify(DOUBAO_GLOBAL_FOLDER_SCOPE)}
    const folders = ${JSON.stringify(folders)}
    if (!folders || !folders.length) return 'unchanged'
    const readIdb = () => new Promise((resolve, reject) => {
      const req = indexedDB.open('samantha-web')
      req.onsuccess = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('store')) { db.close(); return resolve(null) }
        const tx = db.transaction('store', 'readonly')
        const g = tx.objectStore('store').get(KEY)
        g.onsuccess = () => { db.close(); resolve(g.result) }
        g.onerror = () => { db.close(); reject(g.error) }
      }
      req.onerror = () => reject(req.error)
    })
    const writeIdb = value => new Promise((resolve, reject) => {
      const req = indexedDB.open('samantha-web')
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction('store', 'readwrite')
        tx.objectStore('store').put(value, KEY)
        tx.oncomplete = () => { db.close(); resolve(true) }
        tx.onerror = () => { db.close(); reject(tx.error) }
      }
      req.onerror = () => reject(req.error)
    })
    const normalize = p => {
      let t = String(p).trim().replace(/\\\\/gu, '/')
      t = t.replace(/\\/+$/u, '')
      return t.toLowerCase()
    }
    const mergeFolders = (...lists) => {
      const seen = new Set(), res = []
      for (const list of lists) for (const f of (list || [])) {
        const k = normalize(f)
        if (k && !seen.has(k)) { seen.add(k); res.push(f) }
      }
      return res
    }
    let current
    try { current = await readIdb() } catch { return 'unavailable' }
    let payload = current && current.state && current.state.migrationComplete === true && current.state.payload
      ? current.state.payload
      : { scopeAliasesBySourceId: {}, snapshotsByScopeId: {}, updatedAt: 0, version: 1 }
    payload = { ...payload, scopeAliasesBySourceId: payload.scopeAliasesBySourceId ?? {}, snapshotsByScopeId: payload.snapshotsByScopeId ?? {}, version: 1 }
    const prev = payload.snapshotsByScopeId[GLOBAL] || { readOnlyFolders: [], readWriteFolders: [] }
    const merged = mergeFolders(prev.readWriteFolders, folders)
    const readOnly = mergeFolders(prev.readOnlyFolders)
    if (merged.length === (prev.readWriteFolders || []).length && readOnly.length === (prev.readOnlyFolders || []).length)
      return 'unchanged'
    const updatedAt = Math.max(Date.now(), (Number(prev.updatedAt) || 0) + 1)
    const snapshot = { version: 1, scopeId: GLOBAL, updatedAt, readOnlyFolders: readOnly, readWriteFolders: merged }
    payload.snapshotsByScopeId[GLOBAL] = snapshot
    payload.updatedAt = updatedAt
    try { await writeIdb({ state: { migrationComplete: true, payload }, version: 1 }) } catch { return 'unavailable' }
    let legacy = null
    try { legacy = JSON.parse(window.localStorage.getItem(KEY) || 'null') } catch {}
    const legacyPayload = legacy && legacy.version === 1 && legacy.snapshotsByScopeId
      ? { ...legacy, snapshotsByScopeId: { ...legacy.snapshotsByScopeId }, updatedAt, version: 1 }
      : { scopeAliasesBySourceId: payload.scopeAliasesBySourceId, snapshotsByScopeId: {}, updatedAt, version: 1 }
    legacyPayload.snapshotsByScopeId[GLOBAL] = snapshot
    try { window.localStorage.setItem(KEY, JSON.stringify(legacyPayload)) } catch {}
    return 'updated'
  })()`;
}
