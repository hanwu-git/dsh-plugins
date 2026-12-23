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
