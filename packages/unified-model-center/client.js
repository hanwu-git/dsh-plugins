/**
 * @local/unified-model-center — browser half.
 *
 * One model picker for every connected provider: horizontal provider tabs,
 * hover to switch, per-provider "frequent" section, and a real model switch
 * through the host's modelDirectories service (the only call that actually
 * changes the session model). Lives entirely in this bundle, so upgrading any
 * connector plugin cannot break it.
 */
window.__ModuleLoader__.load({
  id: 'dsh-unified-model-center',
  factory(require) {
    const React = require('react')
    const reactDom = require('react-dom')
    const h = React.createElement
    const { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore, useCallback } = React

    const STYLE_ID = 'umc-styles'
    const FREQ_KEY = 'umc:freq:v1'
    const HIDDEN_CLASS = 'umc-active'
    const LOCALE_NS = 'settings.unifiedModelCenter'
    const UPDATE_CHECK_PATH = '/plugins/unified-model-center/check-updates'
    const UPDATE_IGNORE_KEY = 'umc:update-ignore:v1'
    const NOOP_PROJECTION = () => undefined

    /* The native Agent Teams switch is hidden together with the model picker.
       Reuse DSH's own 'agent-team' locale and remote endpoint so the copy and
       persistence semantics stay identical to the native menu. */
    const TEAM_LOCALE_KEYS = {
      label: 'command.title', on: 'mode.on', off: 'mode.off',
      description: 'mode.description', failed: 'mode.failed',
      disableTitle: 'disable.title', disableDescription: 'disable.description',
      disableWarning: 'disable.warning', disableCancel: 'disable.cancel',
      disableConfirm: 'disable.confirm',
    }
    const TEAM_TEXT = {
      label: '智能体团队协作', on: '开启', off: '关闭',
      description: '通过共享任务板协调多个智能体的分工与进度，复杂任务表现更佳，token 开销也相应更高。',
      failed: '无法确认智能体团队协作设置已保存，请重试：{message}',
      disableTitle: '确认关闭智能体团队协作？',
      disableDescription: '对话过程中关闭智能体团队协作，将停止共享任务工具和团队协调指令。',
      disableWarning: '关闭后可能影响缓存复用、增加后续 token 用量与开销，并影响当前任务的协作效果。',
      disableCancel: '取消', disableConfirm: '确认关闭',
      unavailable: '智能体团队协作服务暂不可用',
    }
    let teamScope = undefined
    let getRuntimeRemote = () => undefined
    function tt(tTeam, key, vars) {
      if (typeof tTeam === 'function') {
        const k = TEAM_LOCALE_KEYS[key]
        const v = k ? tTeam(k, vars) : undefined
        if (typeof v === 'string' && v !== k) return v
      }
      let text = TEAM_TEXT[key] || key
      if (vars) for (const name of Object.keys(vars)) {
        text = text.split('{' + name + '}').join(String(vars[name]))
      }
      return text
    }
    function saveTeamMode(sessionId, enabled) {
      const api = (teamScope && teamScope.remote && teamScope.remote.agentTeams) || getRuntimeRemote()
      if (!api || typeof api.setEnabled !== 'function') {
        return Promise.reject(new Error(TEAM_TEXT.unavailable))
      }
      return api.setEnabled(sessionId, enabled)
    }

    const LOCALE = {
      zh: {
        nav: '模型中心',
        title: '统一模型中心 · 模型显示',
        intro: '勾选要在模型中心显示的模型，用 ↑↓ 调整顺序（常用区按使用频率自动排在最前）。此处设置只影响「模型中心」弹窗，不改变 DSH 原生选择器或其它连接器的配置。',
        search: '搜索模型…', showAll: '全部显示', hideAll: '全部隐藏', refreshAll: '重新获取全部模型',
        saved: '已在本地生效', saving: '正在同步到配置…', saveFailed: '同步配置失败：',
        saveToHost: '保存到配置', saveToHostHint: '勾选与排序已即时生效；点击同步写入 DSH 配置（重启 / 换机仍保留）',
        savedHost: '已同步到 DSH 配置', unsavedHint: '有改动未同步到 DSH 配置（已在本机生效）',
        savedLocalOnly: '已生效（本机保存）',
        hiddenCount: '已隐藏 {count} 个模型', loading: '正在读取连接器模型…',
        noResults: '没有匹配的模型', noModels: '连接器里没有可用模型（请先在对应客户端登录）', moveUp: '上移', moveDown: '下移',
        effort: '思考', image: '生图', refresh: '重新获取模型', refreshing: '获取中…', refreshed: '已重新获取', refreshFailed: '获取失败：',
        updateTitle: '插件有更新', updateFound: '发现 {count} 个自研插件有新版本：', updateGo: '前往插件页更新', updateCancel: '稍后再说',
        updateIgnore: '忽略此版本', updateNone: '已是最新', updateCheckFail: '更新检测暂不可用',
        providerEnabled: '整个渠道显示 / 关闭（关闭后模型中心与积分浮窗都不再显示该渠道）',
        providerOff: '已关闭（模型中心与积分浮窗均隐藏）',
        providerSignedOut: '未登录',
        providerNoModels: '该渠道当前没有模型（可能未登录或未开通）',
        hiddenHint: '关闭某个渠道请用它分组标题前的勾选，单个模型用下方勾选',
        healthProbe: '检测', healthProbing: '检测中…', healthCheckedAt: '最近检测 {time}',
        healthOk: '正常', healthWarn: '额度紧张', healthBad: '限流中',
        healthBadReset: '限流中 · {reset}', healthBadNoReset: '限流中 · 未提供恢复时间',
        healthNoProbe: '豆包工作渠道无单模型探针，已刷新渠道状态',
        healthReasonRecentFail: '近期连续失败', healthReasonExhausted: '额度已用尽',
        healthReasonSignedOut: '未登录', healthReasonRateLimited: '上游限流',
        healthReasonProbeFailed: '检测响应异常', healthChannelOnly: '仅渠道级预警',
        rateFromCache: '倍率来自豆包工作客户端本地缓存', rateFromSnapshot: '倍率为内置快照（{date}），仅供参考',
        rateFromCatalog: '倍率来自 dsh-connect-doubao-plus 模型目录',
      },
      en: {
        nav: 'Model Center',
        title: 'Unified Model Center · Visibility',
        intro: 'Check the models to show in the model center and use ↑↓ to reorder (frequent ones are auto-pinned on top). This only affects the Model Center popup, not the native picker or other connectors.',
        search: 'Search models…', showAll: 'Show all', hideAll: 'Hide all', refreshAll: 'Re-fetch all models',
        saved: 'Applied locally', saving: 'Syncing to config…', saveFailed: 'Config sync failed: ',
        saveToHost: 'Save to config', saveToHostHint: 'Toggles and order apply instantly; click to sync into the DSH config (persists across restarts / machines)',
        savedHost: 'Synced to DSH config', unsavedHint: 'Unsynced changes (applied on this machine)',
        savedLocalOnly: 'Applied (saved on this machine)',
        hiddenCount: '{count} models hidden', loading: 'Loading connector models…',
        noResults: 'No matching models', noModels: 'No models available (sign in to the clients first)', moveUp: 'Move up', moveDown: 'Move down',
        effort: 'thinking', image: 'image', refresh: 'Re-fetch models', refreshing: 'Fetching…', refreshed: 'Re-fetched', refreshFailed: 'Fetch failed: ',
        updateTitle: 'Plugin updates', updateFound: '{count} self-built plugins have new versions:', updateGo: 'Open Plugins to update', updateCancel: 'Later',
        updateIgnore: 'Ignore this version', updateNone: 'Up to date', updateCheckFail: 'Update check unavailable',
        providerEnabled: 'Show / hide this whole channel (hiding it also removes the row from the credit panel)',
        providerOff: 'Off (hidden in the model center and the credit panel)',
        providerSignedOut: 'Not signed in',
        providerNoModels: 'This channel has no models right now (not signed in, or not enabled)',
        hiddenHint: 'Use the checkbox in a group header to turn a whole channel off; use the row checkboxes for single models',
        healthProbe: 'Test', healthProbing: 'Testing…', healthCheckedAt: 'Last checked {time}',
        healthOk: 'OK', healthWarn: 'Low quota', healthBad: 'Rate limited',
        healthBadReset: 'Rate limited · {reset}', healthBadNoReset: 'Rate limited · no reset time given',
        healthNoProbe: 'Doubao Work has no per-model probe; channel status refreshed',
        healthReasonRecentFail: 'Recent consecutive failures', healthReasonExhausted: 'Quota exhausted',
        healthReasonSignedOut: 'Not signed in', healthReasonRateLimited: 'Upstream rate limit',
        healthReasonProbeFailed: 'Probe response invalid', healthChannelOnly: 'Channel-level only',
        rateFromCache: 'Rate from the Doubao Work client cache on this machine', rateFromSnapshot: 'Rate from a bundled snapshot ({date}), for reference only',
        rateFromCatalog: 'Rate from the dsh-connect-doubao-plus model catalog',
      },
    }
    function tr(t, key, vars) {
      let s = t(key)
      if (vars) for (const k of Object.keys(vars)) s = String(s).split('{' + k + '}').join(vars[k])
      return s
    }

    /* ---------------- provider definitions / endpoints ---------------- */
    // Qoder's usage/refresh routes return one row per model with the same
    // shape for both regions; keep the projection in one place.
    const parseQoderModels = j => (j.models || []).map(m => ({
      id: m.key || m.id, name: m.name,
      rate: m.creditMultiplier == null ? null : ('x' + Number(m.creditMultiplier).toFixed(2)),
      ctx: m.contextWindow || null, image: !!m.supportsImages,
      effort: m.supportsThinking ? (m.thinkingEfforts || []) : null,
      badge: null,
    }))
    /* ---------------- dsh-connect-doubao-plus (豆包工作) ----------------
     * The plus connector registers the `doubao` provider and exposes its own
     * routes:
     *   GET  /catalog → { ok, models: [{ id, name, badge, rate, reasoningLevels }] }
     *   POST /catalog → force-refresh discovery (needs x-dsh-doubao-write)
     *   GET  /__save  → stored settings incl. enabledModelIds
     *   GET  /auth    → { signedIn, ... }
     *   GET  /quota   → { ok, exhausted, error, ... }
     * /catalog lists every known model, but only the ids ticked in the plus
     * settings are registered with ctx.llm — keep the model center to those so
     * every row can actually be selected.
     */
    const DOUBAO_PLUS = '/plugins/dsh-connect-doubao-plus'
    const DOUBAO_CATALOG_PATH = DOUBAO_PLUS + '/catalog'
    const DOUBAO_SAVE_PATH = DOUBAO_PLUS + '/__save'
    const DOUBAO_AUTH_PATH = DOUBAO_PLUS + '/auth'
    const DOUBAO_QUOTA_PATH = DOUBAO_PLUS + '/quota'
    const DOUBAO_WRITE_HEADERS = { 'x-dsh-doubao-write': '1' }
    // Every chat model in dsh-connect-doubao-plus declares this context window.
    const DOUBAO_CONTEXT_WINDOW = 256000
    const parseDoubaoPlusModels = (j, enabledIds) => (j.models || [])
      .filter(m => !enabledIds || enabledIds.has(m.id))
      .map(m => {
        const levels = (m.reasoningLevels || []).map(l => l.id).filter(Boolean)
        const rate = m.rate && typeof m.rate.text === 'string' && m.rate.text !== '' ? m.rate : null
        return {
          id: m.id, name: m.name,
          modelItemKey: m.id,
          rate: rate ? rate.text : null,
          rateSource: rate ? 'catalog' : null,
          promo: !!rate && rate.kind === 'promo',
          ctx: DOUBAO_CONTEXT_WINDOW,
          image: m.id === 'image-gen',
          effort: levels.length ? levels : null,
          badge: m.badge || null,
        }
      })
    const PROVIDERS = [
      {
        id: 'loomy', label: 'Loomy', providerId: 'loomy', providerIds: ['loomy'],
        path: '/plugins/dsh-loomy-connect/status',
        refreshPath: '/plugins/dsh-loomy-connect/status?refresh=1', refreshMethod: 'GET',
        parse: j => (j.models || []).map(m => ({
          id: m.id, name: m.name,
          rate: m.rate == null ? null : ('x' + m.rate),
          ctx: m.contextWindow || null,
          image: !!m.image,
          effort: null,
          badge: null,
        })),
      },
      {
        id: 'trae', label: 'Trae', providerId: 'trae', providerIds: ['trae'],
        // Trae's usage route exposes only the 4 registered models; the POST
        // refresh route returns the full discovered catalog (35 models).
        path: '/plugins/dsh-connect-trae/models/refresh', method: 'POST',
        refreshPath: '/plugins/dsh-connect-trae/models/refresh', refreshMethod: 'POST',
        parse: j => (j.models || []).map(m => {
          const eff = (m.reasoning && m.reasoning.supported) || []
          return {
            id: m.id, name: m.name,
            rate: m.creditMultiplier == null ? null : ('x' + Number(m.creditMultiplier).toFixed(2)),
            ctx: m.maxContextWindow || m.contextWindow || null,
            image: /image|生图|seedream|vision/i.test(m.id + m.name),
            effort: eff.length ? eff : null, badge: null,
          }
        }),
      },
      {
        id: 'workbuddy', label: 'WorkBuddy', providerId: 'workbuddy', providerIds: ['workbuddy', 'workbuddy-global'],
        path: '/plugins/dsh-connect-workbuddy/usage',
        refreshPath: '/plugins/dsh-connect-workbuddy/models/refresh', refreshMethod: 'POST',
        parse: j => (j.models || []).map(m => {
          const efforts = (m.reasoning && m.reasoning.supportedEfforts) || []
          return {
            id: m.id, name: m.name,
            rate: m.creditMultiplier == null ? null : ('x' + Number(m.creditMultiplier).toFixed(2)),
            ctx: m.contextWindow || null, image: !!m.supportsImages,
            effort: efforts.length ? efforts : null, badge: null,
            free: m.creditMultiplier === 0,
          }
        }),
      },
      {
        id: 'qoder', label: 'Qoder 国内', providerId: 'qoder', providerIds: ['qoder'],
        path: '/plugins/dsh-connect-qoder/usage?region=cn',
        refreshPath: '/plugins/dsh-connect-qoder/models/refresh?region=cn', refreshMethod: 'POST',
        parse: parseQoderModels,
      },
      // Qoder registers one DSH provider per region (qoder / qoder-global) and
      // its usage route defaults to `cn` when `region` is absent, so the global
      // channel must pass region=global on every call. The id stays in step with
      // credit-hud's channel id (qoderGlobal) so this switch hides the matching
      // row in the credit panel.
      {
        id: 'qoderGlobal', label: 'Qoder 国际', providerId: 'qoder-global', providerIds: ['qoder-global'],
        path: '/plugins/dsh-connect-qoder/usage?region=global',
        refreshPath: '/plugins/dsh-connect-qoder/models/refresh?region=global', refreshMethod: 'POST',
        parse: parseQoderModels,
      },
      // Tabbit's own model route already splits models by region. Each region
      // is a separate DSH provider, so keep two tabs with the exact ids the
      // adapter registered — the picker resolves the model by real group id.
      ...['cn', 'global'].map((region) => ({
        id: 'tabbit' + (region === 'cn' ? 'Cn' : 'Global'),
        label: region === 'cn' ? 'Tabbit 国内' : 'Tabbit 国际',
        providerId: 'tabbit-' + region,
        providerIds: ['tabbit-' + region],
        path: '/plugins/dsh-connect-tabbit/models',
        refreshPath: '/plugins/dsh-connect-tabbit/models?refresh=1', refreshMethod: 'GET',
        parse: j => (j.models || [])
          // The route reports region as the full provider id (`tabbit-cn`),
          // not the bare `cn` this loop key uses. Comparing against the bare
          // key silently matched nothing and left both tabs empty.
          .filter(m => !region || m.region === 'tabbit-' + region)
          .map(m => ({
            id: m.id, name: m.name,
            rate: m.usageMultiplier == null ? null : ('x' + Number(m.usageMultiplier).toFixed(2)),
            ctx: m.contextWindow || null,
            image: !!m.supportsVision,
            effort: null, badge: null,
          })),
      })),
      {
        id: 'doubao', label: '豆包工作', providerId: 'doubao', providerIds: ['doubao'],
        // dsh-connect-doubao-plus registers the same `doubao` provider; its
        // /catalog carries the model list (badge / rate / reasoning levels).
        path: DOUBAO_CATALOG_PATH,
        refreshPath: DOUBAO_CATALOG_PATH, refreshMethod: 'POST',
        refreshHeaders: DOUBAO_WRITE_HEADERS,
        parse: parseDoubaoPlusModels,
      },
      // Custom OpenAI-compatible provider declared in cordis.patch.yml.
      // No plugin HTTP endpoint exists, so its catalog is static.
      {
        id: 'longcat', label: 'LongCat', providerId: 'longcat', providerIds: ['longcat'],
        staticModels: [
          { id: 'LongCat-2.5', name: 'LongCat-2.5', rate: null, ctx: 1048576, image: true, effort: null, badge: null },
          { id: 'LongCat-2.6-Flash-Preview', name: 'LongCat-2.6-Flash-Preview', rate: null, ctx: 1048576, image: true, effort: null, badge: null },
        ],
      },
    ]

    /* ---------------- provider identity contract ----------------
     * A model id is unique only WITHIN a DSH provider, and UMC's HTTP catalogs
     * are refreshed independently from the Host's `ctx.llm` catalog. Several
     * connectors ship the exact same slug (`deepseek-v4.1-flash-1214` on both
     * Trae and Loomy, `glm-5.3-flash` on Trae and WorkBuddy, ...). Therefore a
     * pick MUST be resolved inside the clicked channel's own provider groups;
     * a global "first group with this id wins" fallback silently switches the
     * session to a different — even hidden — channel when the Host catalog
     * lags behind or the provider is temporarily unavailable.
     */
    const providerIdsOf = p => Array.isArray(p && p.providerIds) && p.providerIds.length
      ? p.providerIds
      : [String((p && p.providerId) || (p && p.id) || '')]
    const matchesProvider = (p, provider) => {
      if (provider == null || !p) return false
      const id = String(provider)
      return providerIdsOf(p).includes(id) || id === p.id
    }
    /**
     * Resolve one picked row strictly within the owning channel.
     * @returns {{ groupId: string, selection: { provider: string, model: string, reasoningEffort?: string } } | null}
     */
    function resolveSelection(groups, provider, model) {
      if (!provider || !model || !Array.isArray(groups)) return null
      for (const groupId of providerIdsOf(provider)) {
        const group = groups.find(g => g && g.id === groupId)
        if (!group) continue
        const found = (group.models || []).find(m => m && m.id === model.id)
        if (!found) continue
        const effort = found.reasoning && found.reasoning.defaultEffort
        return {
          groupId,
          selection: {
            provider: group.id,
            model: found.id,
            ...(effort ? { reasoningEffort: effort } : {}),
          },
        }
      }
      return null
    }
    // Opt-in test hook: absent in normal runs, lets scripts/verify-provider-resolution.mjs
    // exercise the exact provider-scoped resolution used by the popup.
    if (typeof window !== 'undefined' && window.__UMC_TEST_HOOK__) {
      window.__UMC_TEST_HOOK__({
        PROVIDERS, providerIdsOf, matchesProvider, resolveSelection,
        loadOne, ensureDoubaoRates, doubaoPlusHealth, parseDoubaoPlusModels,
        filterRegisteredModels, topFrequent,
      })
    }

    const TTL = 60000

    /* ---------------- Tabbit connection status (shared by both tabs) ----------------
     * One read serves both Tabbit tabs: account count, daily check-in and the
     * remaining cycle quota. Everything comes from the plugin's own read-only
     * usage route; nothing is written and no extra upstream call is made. */
    const TABBIT_USAGE_PATH = '/plugins/dsh-connect-tabbit/usage'
    let tabbitUsage = { loading: true, regions: {} }
    const tabbitListeners = new Set()
    function subscribeTabbit(l) { tabbitListeners.add(l); return () => tabbitListeners.delete(l) }
    function getTabbitUsage() { return tabbitUsage }
    let tabbitInflight = null
    function loadTabbitUsage(force) {
      if (tabbitInflight) return tabbitInflight
      if (!force && !tabbitUsage.loading && Date.now() - (tabbitUsage.at || 0) < TTL) return Promise.resolve()
      tabbitInflight = (async () => {
        try {
          const res = await fetch(TABBIT_USAGE_PATH, { headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const json = await res.json()
          const regions = {}
          for (const r of (json.regions || [])) {
            const credits = Array.isArray(r.credits) ? r.credits.filter(x => x && x.status === 'ok') : []
            let remaining = 0
            let percent = false
            for (const row of credits) {
              const v = typeof row.remaining === 'number' ? row.remaining : null
              if (v === null) continue
              remaining += v
              percent = percent || row.unit === 'percent' || row.kind === 'quota'
            }
            regions[r.region] = {
              accounts: Array.isArray(r.pool) ? r.pool.length : 0,
              credits: credits.length,
              remaining: percent ? Math.round(remaining * 100) / 100 : remaining,
              percent,
              available: r.available !== false,
            }
          }
          tabbitUsage = { loading: false, regions, at: Date.now() }
        } catch (e) {
          tabbitUsage = { loading: false, regions: {}, at: Date.now(), error: String(e && e.message || e) }
        } finally {
          tabbitInflight = null
          for (const l of tabbitListeners) l()
        }
      })()
      return tabbitInflight
    }

    /* ---------------- connector health (限流健康检测) ----------------
     * Two layers, both read-only from the browser's point of view:
     *   1) cheap预警: read each connector's existing read-only routes, cached
     *      5 min, refreshed automatically when the model center opens.
     *   2) precise probe: only when the user clicks a channel's 检测 button;
     *      loomy reuses its status POST test-chat, doubao-work has no per-model
     *      probe endpoint so it just re-reads the channel verdict (channel-level
     *      only).
     * A credential never reaches the browser; all calls are same-origin.
     */
    const HEALTH_TTL_MS = 5 * 60 * 1000
    const PROBE_TTL_MS = 10 * 60 * 1000
    const HEALTH_FALLBACK_RESET_MS = 30 * 60 * 1000
    const LIMIT_WORDS = /429|rate.?limit|限流|风控|risk.?challenge|quota.?exhaust|额度已用尽|too many requests/i
    let healthStore = { channels: {}, probe: {}, inflight: {}, at: 0 }
    const healthListeners = new Set()
    function subscribeHealth(l) { healthListeners.add(l); return () => healthListeners.delete(l) }
    function getHealth() { return healthStore }
    function emitHealth() { for (const l of healthListeners) l() }

    const jsonGet = async (path) => {
      const res = await fetch(path, { headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      return res.json()
    }

    /** Map dsh-connect-doubao-plus payloads to a channel health verdict. */
    function doubaoPlusHealth(auth, quota, catalog) {
      if (auth && auth.signedIn === false) return { level: 'warn', reason: 'signedOut' }
      if (quota) {
        if (quota.exhausted === true) return { level: 'warn', reason: 'quotaExhausted' }
        if (LIMIT_WORDS.test(String(quota.error || ''))) return { level: 'bad', reason: 'rateLimited' }
      }
      if (!catalog || !Array.isArray(catalog.models) || catalog.models.length === 0) {
        return { level: 'warn', reason: 'signedOut' }
      }
      return { level: 'ok' }
    }

    /** Cheap channel-level预警 for the two in-scope providers. */
    async function loadHealthChannel(providerId) {
      try {
        if (providerId === 'doubao') {
          // dsh-connect-doubao-plus: session from /auth, quota exhaustion from
          // /quota, model availability from /catalog — all read-only GETs.
          const [auth, quota, catalog] = await Promise.all([
            jsonGet(DOUBAO_AUTH_PATH).catch(() => null),
            jsonGet(DOUBAO_QUOTA_PATH).catch(() => null),
            jsonGet(DOUBAO_CATALOG_PATH).catch(() => null),
          ])
          return doubaoPlusHealth(auth, quota, catalog)
        }
        if (providerId === 'loomy') {
          const j = await jsonGet('/plugins/dsh-loomy-connect/status')
          return j && j.status === 'signed-in' ? { level: 'ok' } : { level: 'warn', reason: 'signedOut' }
        }
      } catch { /* unreachable route → unknown, silent */ }
      return { level: 'unknown' }
    }

    function ensureHealth(force) {
      if (!force && healthStore.at > 0 && Date.now() - healthStore.at < HEALTH_TTL_MS) return Promise.resolve()
      if (healthStore.inflight.auto) return healthStore.inflight.auto
      healthStore.inflight.auto = (async () => {
        const channels = {}
        for (const id of ['doubao', 'loomy']) channels[id] = await loadHealthChannel(id)
        healthStore = { ...healthStore, channels, at: Date.now() }
        emitHealth()
      })().finally(() => { healthStore.inflight.auto = null })
      return healthStore.inflight.auto
    }

    /** Precise per-model probe, triggered only by the channel's 检测 button. */
    async function probeChannel(providerId, modelIds) {
      if (!modelIds || modelIds.length === 0) return
      const start = Date.now()
      const probe = { ...healthStore.probe }
      for (const modelId of modelIds) {
        const key = providerId + '::' + modelId
        if (providerId === 'loomy') {
          try {
            const res = await fetch('/plugins/dsh-loomy-connect/status', {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ action: 'test-chat', modelId }),
              signal: AbortSignal.timeout(15000),
            })
            const j = await res.json().catch(() => ({}))
            if (res.ok && j && j.ok === true) probe[key] = { level: 'ok', at: Date.now() }
            else if (LIMIT_WORDS.test(String((j && j.error) || '')) || res.status === 429) {
              probe[key] = { level: 'bad', reason: 'rateLimited', ...(j && typeof j.resetAt === 'number' ? { resetAt: j.resetAt } : {}), at: Date.now() }
            } else probe[key] = { level: 'warn', reason: 'probeFailed', at: Date.now() }
          } catch {
            probe[key] = { level: 'warn', reason: 'probeFailed', at: Date.now() }
          }
        } else {
          // dsh-connect-doubao-plus has no single-model probe: re-read channel signals.
          const ch = await loadHealthChannel('doubao')
          probe[key] = { ...ch, at: Date.now(), channelOnly: true }
          break // one channel refresh serves all doubao models
        }
      }
      healthStore = { ...healthStore, probe, probeAt: providerId === 'doubao' ? Date.now() : healthStore.probeAt, checked: { ...(healthStore.checked || {}), [providerId]: Date.now() } }
      emitHealth()
      return Date.now() - start
    }

    function healthOf(providerId, modelId) {
      const p = healthStore.probe[providerId + '::' + modelId]
      if (p && Date.now() - (p.at || 0) < PROBE_TTL_MS) return p
      const ch = healthStore.channels[providerId]
      if (ch && ch.level !== 'unknown') return ch
      return { level: 'unknown' }
    }

    function fmtReset(ms) {
      const left = ms - Date.now()
      if (left <= 0) return '已过恢复时间'
      const mins = Math.round(left / 60000)
      if (mins < 60) return '约 ' + Math.max(1, mins) + ' 分钟后'
      const hours = Math.round(left / 3600000)
      return '约 ' + Math.max(1, hours) + ' 小时后'
    }

    /* ---------------- doubao-work model rates (catalog first, cache fallback) ----------------
     * dsh-connect-doubao-plus already puts the menu's rate on each /catalog
     * row. Rows without one fall back to the Host's read-only route
     * /plugins/unified-model-center/doubao-rates, which parses the DoubaoWork
     * desktop client's own Preferences cache. Failure here is silent: rows
     * simply show no rate pill. */
    const RATES_TTL_MS = 10 * 60 * 1000
    const DOUBAO_RATES_PATH = '/plugins/unified-model-center/doubao-rates'
    let doubaoRates = { map: new Map(), at: 0, source: null, inflight: null }
    function ensureDoubaoRates(force) {
      if (!force && doubaoRates.at > 0 && Date.now() - doubaoRates.at < RATES_TTL_MS) return Promise.resolve()
      if (doubaoRates.inflight) return doubaoRates.inflight
      doubaoRates.inflight = (async () => {
        try {
          const res = await fetch(DOUBAO_RATES_PATH, { headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const j = await res.json()
          const map = new Map()
          for (const r of (Array.isArray(j.rates) ? j.rates : [])) {
            if (r && typeof r.key === 'string' && typeof r.text === 'string' && r.text !== '') {
              map.set(r.key, { text: r.text, kind: r.kind === 'promo' ? 'promo' : 'ratio' })
            }
          }
          doubaoRates = { ...doubaoRates, map, at: Date.now(), source: j.source === 'snapshot' ? 'snapshot' : 'live', inflight: null }
        } catch {
          // Keep whatever map we had; on first failure the map stays empty.
          doubaoRates = { ...doubaoRates, at: Date.now(), inflight: null }
        }
      })()
      return doubaoRates.inflight
    }
    /** Prefer the catalog's own rate; else merge the cached one by model id. */
    function applyDoubaoRate(model) {
      if (model.rate) return model
      const key = model.modelItemKey
      if (typeof key !== 'string' || key === '') return model
      const hit = doubaoRates.map.get(key)
      if (!hit) return model
      return { ...model, rate: hit.text, rateSource: 'cache', promo: hit.kind === 'promo' }
    }

    /* ---------------- data store (module level, one fetch per window) ---------------- */
    let snapshot = { loading: true, providers: [], error: null }
    const listeners = new Set()
    let inflight = null
    let fetchedAt = 0

    function notify() { for (const l of listeners) l() }
    function subscribe(l) { listeners.add(l); return () => listeners.delete(l) }
    function getSnapshot() { return snapshot }

    async function loadOne(p, useRefresh) {
      if (Array.isArray(p.staticModels)) {
        return { ...p, models: p.staticModels, signedIn: true, error: null }
      }
      const url = useRefresh && p.refreshPath ? p.refreshPath : p.path
      const method = (useRefresh && p.refreshMethod ? p.refreshMethod : p.method) || 'GET'
      const isDoubao = p.id === 'doubao'
      try {
        const opts = {
          method,
          headers: {
            accept: 'application/json',
            ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
            ...(useRefresh && p.refreshHeaders ? p.refreshHeaders : {}),
          },
          credentials: 'same-origin', cache: 'no-store',
        }
        if (method === 'POST') opts.body = '{}'
        const res = await fetch(url, opts)
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const json = await res.json()
        // dsh-connect-doubao-plus: /catalog lists every known model, but only
        // ids ticked in its settings are registered with ctx.llm. Its catalog
        // can also answer from a static fallback while signed out, so the
        // session verdict comes from /auth rather than the catalog alone.
        let enabledIds = null
        let authSignedOut = false
        if (isDoubao) {
          const [saved, auth] = await Promise.all([
            jsonGet(DOUBAO_SAVE_PATH).catch(() => null),
            jsonGet(DOUBAO_AUTH_PATH).catch(() => null),
          ])
          const ids = saved && saved.value && saved.value.enabledModelIds
          if (Array.isArray(ids)) enabledIds = new Set(ids.filter(id => typeof id === 'string'))
          if (auth && auth.signedIn === false) authSignedOut = true
        }
        // A bare {models:[]} without a signed-in marker must not be read as
        // logged in. Trae's refresh and Doubao's catalog report models/ok.
        const signedIn = !authSignedOut && (json.status === 'signed-in' || json.signedIn === true
          || (json.ok === true && Array.isArray(json.models))
          || (Array.isArray(json.models) && json.status === undefined && json.signedIn === undefined && json.ok === undefined))
        const models = signedIn ? p.parse(json, enabledIds) : []
        // doubao-work: rows without a catalog rate fall back to the local cache.
        const withRates = isDoubao ? models.map(applyDoubaoRate) : models
        return { ...p, models: withRates, signedIn: !!signedIn, error: signedIn ? null : '未登录' }
      } catch (e) {
        return { ...p, models: [], signedIn: false, error: String(e && e.message || e) }
      }
    }

    async function fetchAll() {
      void loadTabbitUsage(false)
      void ensureDoubaoRates(false)
      const results = await Promise.all(PROVIDERS.map(p => loadOne(p, false)))
      const order = id => PROVIDERS.findIndex(x => x.id === id)
      results.sort((a, b) => order(a.id) - order(b.id))
      snapshot = { loading: false, providers: results, error: null }
      fetchedAt = Date.now()
      notify()
    }

    /** Re-discover models for one connector, then merge just that provider. */
    async function refreshProvider(id) {
      const p = PROVIDERS.find(x => x.id === id)
      if (!p) return
      const fresh = await loadOne(p, true)
      const order = id => PROVIDERS.findIndex(x => x.id === id)
      const providers = (snapshot.providers || []).map(x => x.id === id ? { ...fresh } : x)
      if (!providers.some(x => x.id === id)) { providers.push(fresh); providers.sort((a, b) => order(a.id) - order(b.id)) }
      snapshot = { ...snapshot, providers }
      fetchedAt = Date.now()
      notify()
      return fresh
    }

    function ensureData(force) {
      if (inflight) return inflight
      if (!force && Date.now() - fetchedAt < TTL && !snapshot.loading) return Promise.resolve()
      inflight = fetchAll().finally(() => { inflight = null })
      return inflight
    }

    /* ---------------- own settings: hidden / modelOrder / providerOrder ----------------
     * localStorage is the SOURCE OF TRUTH for these UI preferences. Clicking a
     * checkbox or an ↑↓ button never touches configForms: the Host settings
     * write does two full Loader recompositions plus a patch write, which made
     * every toggle feel frozen. `saveToHost()` is the explicit, user-triggered
     * mirror into the profile config so preferences survive a new machine.
     */
    const SETTINGS_NS = 'unified-model-center'
    const keyOf = (provider, id) => provider + '::' + String(id)
    const asArray = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : [])
    const PREFS_KEY = 'umc:prefs:v1'
    const SYNCED_KEY = 'umc:prefs-synced:v1'
    const CHANNELS_KEY = 'umc:disabled-providers:v1'
    const FIELDS = ['hidden', 'modelOrder', 'providerOrder', 'disabledProviders']
    const DEFAULT_PREFS = { hidden: [], modelOrder: [], providerOrder: [], disabledProviders: [] }
    const sameArray = (a, b) => {
      const x = asArray(a), y = asArray(b)
      return x.length === y.length && x.every((v, i) => v === y[i])
    }
    const clonePrefs = p => ({
      hidden: asArray(p && p.hidden),
      modelOrder: asArray(p && p.modelOrder),
      providerOrder: asArray(p && p.providerOrder),
      disabledProviders: asArray(p && p.disabledProviders),
    })
    const samePrefs = (a, b) => FIELDS.every(f => sameArray(a && a[f], b && b[f]))

    // Module-level preferences store. Initialized by initPrefs() in apply(),
    // then driven synchronously by local edits and cross-window storage events.
    let prefs = clonePrefs(DEFAULT_PREFS)
    let syncedPrefs = clonePrefs(DEFAULT_PREFS)
    let hostForm
    const prefsListeners = new Set()
    const syncListeners = new Set()
    /**
     * Channel switches: localStorage is the SOURCE OF TRUTH, not a mirror.
     *
     * The key and `umc:channels-changed` event are shared with the credit panel.
     */
    function readStoredChannels() {
      try {
        const raw = localStorage.getItem(CHANNELS_KEY)
        const list = raw === null ? [] : JSON.parse(raw)
        return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []
      } catch {
        return []
      }
    }
    function writeStoredChannels(disabled) {
      const list = asArray(disabled)
      try { localStorage.setItem(CHANNELS_KEY, JSON.stringify(list)) } catch { /* private mode: session-only */ }
      // Same-window listeners do not receive their own 'storage' event.
      try { window.dispatchEvent(new CustomEvent('umc:channels-changed', { detail: list })) } catch { /* ignore */ }
      return list
    }
    function readStoredPrefs() {
      try {
        const raw = localStorage.getItem(PREFS_KEY)
        if (raw === null) return undefined
        const value = JSON.parse(raw)
        return value && typeof value === 'object' && !Array.isArray(value) ? clonePrefs(value) : undefined
      } catch {
        return undefined
      }
    }
    function writeStoredPrefs(value) {
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify({
          hidden: asArray(value.hidden),
          modelOrder: asArray(value.modelOrder),
          providerOrder: asArray(value.providerOrder),
        }))
      } catch { /* private mode: session-only */ }
    }
    function readStoredSynced() {
      try {
        const raw = localStorage.getItem(SYNCED_KEY)
        if (raw === null) return undefined
        const value = JSON.parse(raw)
        return value && typeof value === 'object' && !Array.isArray(value) ? clonePrefs(value) : undefined
      } catch {
        return undefined
      }
    }
    function writeStoredSynced(value) {
      try { localStorage.setItem(SYNCED_KEY, JSON.stringify(clonePrefs(value))) } catch { /* ignore */ }
    }
    function setPrefs(value) {
      const fromStore = asArray(value && value.disabledProviders)
      // localStorage wins whenever it holds an entry — including an empty list,
      // which is how the user re-enables a channel. Only a browser that has
      // never recorded a choice (key absent) falls back to the Host value.
      let disabled
      try {
        const raw = localStorage.getItem(CHANNELS_KEY)
        disabled = raw === null ? fromStore : readStoredChannels()
      } catch {
        disabled = fromStore
      }
      const next = {
        hidden: asArray(value && value.hidden),
        modelOrder: asArray(value && value.modelOrder),
        providerOrder: asArray(value && value.providerOrder),
        disabledProviders: disabled,
      }
      if (samePrefs(prefs, next)) return false
      prefs = next
      for (const l of prefsListeners) l()
      return true
    }
    function notifySync() { for (const l of syncListeners) l() }
    function subscribeSync(l) { syncListeners.add(l); return () => syncListeners.delete(l) }
    function isDirty() { return !samePrefs(prefs, syncedPrefs) }
    function persistLocally(value) {
      const next = clonePrefs(value)
      if (!sameArray(prefs.disabledProviders, next.disabledProviders)) writeStoredChannels(next.disabledProviders)
      writeStoredPrefs(next)
      setPrefs(next)
      notifySync()
      return prefs
    }
    function initPrefs(hostValue) {
      const stored = readStoredPrefs()
      if (stored === undefined) {
        // One-time migration of an existing profile's Host config into localStorage.
        const base = clonePrefs(hostValue || DEFAULT_PREFS)
        syncedPrefs = base
        persistLocally(base)
        writeStoredSynced(base)
      } else {
        setPrefs(stored)
        // Remember what was last synced so a reload still shows the unsynced hint.
        syncedPrefs = readStoredSynced() || clonePrefs(prefs)
      }
    }
    async function saveToHost() {
      if (!hostForm) return { ok: false, error: 'configForms unavailable' }
      const target = clonePrefs(prefs)
      const ops = []
      for (const field of FIELDS) {
        if (!sameArray(syncedPrefs[field], target[field])) ops.push({ op: 'set', path: [field], value: target[field] })
      }
      if (ops.length === 0) return { ok: true, saved: 0, dirty: false }
      try {
        const ok = await hostForm.mutate(ops)
        if (ok === false) throw new Error('rejected')
        const merged = clonePrefs(syncedPrefs)
        for (const op of ops) merged[op.path[0]] = op.value.slice()
        syncedPrefs = merged
        writeStoredSynced(merged)
        notifySync()
        return { ok: true, saved: ops.length, dirty: isDirty() }
      } catch (e) {
        return { ok: false, error: e && e.message || String(e) }
      }
    }
    try {
      window.addEventListener('storage', (e) => {
        if (!e || (e.key !== PREFS_KEY && e.key !== CHANNELS_KEY && e.key !== SYNCED_KEY)) return
        setPrefs(readStoredPrefs() || clonePrefs(DEFAULT_PREFS))
        syncedPrefs = readStoredSynced() || syncedPrefs
        notifySync()
      })
    } catch { /* ignore */ }
    function subscribePrefs(l) { prefsListeners.add(l); return () => prefsListeners.delete(l) }
    function getPrefs() { return prefs }

    function byOrder(list, keyOfItem, order) {
      const rank = new Map(asArray(order).map((k, i) => [k, i]))
      return list.map((item, index) => ({ item, index })).sort((a, b) => {
        const ra = rank.get(keyOfItem(a.item)), rb = rank.get(keyOfItem(b.item))
        if (ra !== undefined && rb !== undefined) return ra - rb
        if (ra !== undefined) return -1
        if (rb !== undefined) return 1
        return a.index - b.index
      }).map(e => e.item)
    }

    /** Apply this plugin's own hidden/order preferences to raw HTTP models.
     *
     * `disabledProviders` drops a channel entirely — it never reaches the tab
     * strip, the search results, or the settings groups. This is deliberately
     * separate from `hidden`, which only drops single models, because a user
     * who switches off "Tabbit 国际" means the whole channel, not 34 rows.
     */
    function applyPrefs(providers, p) {
      const hidden = new Set(asArray(p.hidden))
      const disabled = new Set(asArray(p.disabledProviders))
      const ordered = byOrder(providers, x => x.id, p.providerOrder)
        .filter(provider => !disabled.has(provider.id))
      return ordered.map(provider => ({
        ...provider,
        models: byOrder(provider.models, m => keyOf(provider.id, m.id), p.modelOrder)
          .filter(m => !hidden.has(keyOf(provider.id, m.id))),
      }))
    }

    /**
     * Keep only models the Host actually registered with ctx.llm.
     *
     * Connector HTTP catalogs can be ahead of what a connector really serves:
     * Tabbit's /models returns the full gateway roster while its adapter only
     * registers the ids ticked in enabledModelIds; Trae and WorkBuddy filter
     * their registered catalog the same way, and retired rows can linger in a
     * saved directory. Such a row can never be picked, so it must not show up
     * in the frequently-used (常用) block or the full list either.
     *
     * `groups` is the Host model directory snapshot (`state.groups`). An empty
     * or missing snapshot means "not loaded yet" — keep the HTTP rows instead
     * of blanking every tab before the first directory load resolves.
     */
    function filterRegisteredModels(providers, groups) {
      if (!Array.isArray(providers)) return []
      if (!Array.isArray(groups) || groups.length === 0) return providers
      const registered = new Map()
      for (const g of groups) {
        if (!g || typeof g.id !== 'string') continue
        let ids = registered.get(g.id)
        if (!ids) { ids = new Set(); registered.set(g.id, ids) }
        for (const m of (Array.isArray(g.models) ? g.models : [])) {
          if (m && m.id != null) ids.add(String(m.id))
        }
      }
      return providers.map(p => {
        const allowed = new Set()
        for (const pid of providerIdsOf(p)) {
          const ids = registered.get(pid)
          if (ids) for (const id of ids) allowed.add(id)
        }
        return { ...p, models: (Array.isArray(p.models) ? p.models : []).filter(m => allowed.has(String(m.id))) }
      })
    }

    /** Top used models of a channel, restricted to the models it currently offers. */
    function topFrequent(provider, freqOf, limit = 3) {
      const favs = []
      for (const m of (provider && Array.isArray(provider.models) ? provider.models : [])) {
        const f = freqOf(provider.id, m.id)
        if (f > 0) favs.push([m, f])
      }
      favs.sort((a, b) => b[1] - a[1])
      return favs.slice(0, limit)
    }

    /* ---------------- cross-plugin service: the model center's available models ----------------
     * memory-nodes' compile-model picker consumes this instead of enumerating ctx.llm itself,
     * so its dropdown is exactly the model center's selectable list: connector catalog filtered
     * by the user's channel/model preferences and by the host's registered model groups.
     */
    const MODEL_CENTER_SERVICE = 'dshModelCenter'
    function createModelCenterService(modelDirectories) {
      async function listAvailable() {
        try { await ensureData(false) } catch (e) { /* keep the last snapshot */ }
        let hostGroups = []
        try {
          if (modelDirectories && typeof modelDirectories.readCatalog === 'function') {
            const state = await modelDirectories.readCatalog()
            hostGroups = (state && state.value && Array.isArray(state.value.groups)) ? state.value.groups : []
          }
        } catch (e) { hostGroups = [] }
        const visible = filterRegisteredModels(applyPrefs(snapshot.providers || [], getPrefs()), hostGroups)
        const models = []
        for (const p of visible) {
          const label = p.label || p.id
          for (const m of (Array.isArray(p.models) ? p.models : [])) {
            let provider = p.providerId || (Array.isArray(p.providerIds) && p.providerIds[0]) || p.id
            if (hostGroups.length > 0) {
              const resolved = resolveSelection(hostGroups, p, m)
              if (!resolved) continue
              provider = resolved.selection.provider
            }
            models.push({
              id: provider + '\u0001' + m.id,
              provider,
              providerName: label,
              model: m.id,
              modelName: m.name || m.id,
              label: label + ' · ' + (m.name || m.id),
            })
          }
        }
        return { loading: !!snapshot.loading, error: snapshot.error || null, models }
      }
      return {
        listAvailable,
        async refresh() {
          try { await ensureData(true) } catch (e) { /* snapshot carries the error */ }
          if (modelDirectories && typeof modelDirectories.refreshCatalog === 'function') {
            try { await modelDirectories.refreshCatalog() } catch (e) { /* keep the last catalog */ }
          }
        },
        subscribe(listener) {
          const offSnap = subscribe(listener)
          const offPrefs = subscribePrefs(listener)
          return () => {
            try { offSnap() } catch (e) { /* gone */ }
            try { offPrefs() } catch (e) { /* gone */ }
          }
        },
      }
    }

    /* ---------------- frequency (per provider, persisted) ---------------- */
    let freq = {}
    try { freq = JSON.parse(localStorage.getItem(FREQ_KEY) || '{}') || {} } catch (e) { freq = {} }
    function saveFreq() { try { localStorage.setItem(FREQ_KEY, JSON.stringify(freq)) } catch (e) {} }
    function bumpFreq(providerId, modelId) {
      const k = providerId + '::' + modelId
      freq[k] = (freq[k] || 0) + 1
      saveFreq()
    }
    function getFreq(providerId, modelId) { return freq[providerId + '::' + modelId] || 0 }

    /* ---------------- styles ---------------- */
    const CSS = `
      .umc-trigger{display:inline-flex;align-items:center;gap:6px;
        background:var(--dsw-alias-button-tool-bar-fill,rgba(128,128,128,.14));
        border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:999px;padding:4px 11px 4px 9px;
        cursor:pointer;font-size:12px;color:var(--dsw-alias-label-primary,#e8e8ea);transition:.15s;white-space:nowrap;max-width:230px}
      .umc-trigger:hover{background:var(--dsw-alias-button-tool-bar-hover,rgba(128,128,128,.24))}
      .umc-trigger .umc-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#35c46a);flex:0 0 auto}
      .umc-trigger .umc-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .umc-trigger .umc-caret{color:var(--dsw-alias-label-tertiary,#9a9aa2);font-size:9px;flex:0 0 auto}
      .umc-pop{position:fixed;width:min(560px,calc(100vw - 24px));height:min(510px,calc(100vh - 24px));display:flex;flex-direction:column;
        background:var(--dsw-alias-bg-layer-2,#202024);border:1px solid var(--dsw-alias-border-l2,#3d3d45);
        border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.6);overflow:hidden;z-index:100000;color:var(--dsw-alias-label-primary,#e8e8ea)}
      .umc-search{padding:10px 12px 8px;flex:0 0 auto}
      .umc-search-box{display:flex;align-items:center;gap:8px;background:var(--dsw-alias-bg-l1,rgba(0,0,0,.2));
        border:1px solid var(--dsw-alias-border-l2,#3a3a42);border-radius:9px;padding:7px 11px}
      .umc-search-box input{flex:1;background:none;border:none;outline:none;color:var(--dsw-alias-label-primary,#e8e8ea);font-size:12.5px;font-family:inherit}
      .umc-search-box input::placeholder{color:var(--dsw-alias-label-tertiary,#6e6e78)}
      .umc-tabs{display:flex;gap:4px;padding:0 12px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,#2e2e35);overflow-x:auto;flex:0 0 auto}
      .umc-tab{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:8px;font-size:12px;
        color:var(--dsw-alias-label-secondary,#9a9aa2);cursor:pointer;white-space:nowrap;border:1px solid transparent;transition:.13s}
      .umc-tab:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16));color:var(--dsw-alias-label-primary,#e8e8ea)}
      .umc-tab.on{background:var(--dsw-alias-interactive-bg-active,rgba(128,128,128,.28));color:var(--dsw-alias-label-primary,#fff);border-color:var(--dsw-alias-border-l3,#4a4a55)}
      .umc-tab .umc-tdot{width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#35c46a)}
      .umc-tab .umc-cnt{font-size:10px;color:var(--dsw-alias-label-tertiary,#6e6e78);background:rgba(128,128,128,.18);border-radius:999px;padding:0 5px}
      .umc-tab .umc-refresh{
        display:inline-flex;align-items:center;justify-content:center;
        width:17px;height:17px;margin-left:1px;padding:0;
        border:0.5px solid var(--dsw-alias-border-l3,#4a4a55);border-radius:5px;
        background:transparent;color:var(--dsw-alias-label-secondary,#9a9aa2);
        font:inherit;font-size:11px;line-height:1;cursor:pointer;flex:none}
      .umc-tab .umc-refresh:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16));color:var(--dsw-alias-label-primary,#e8e8ea)}
      .umc-tab .umc-refresh:disabled{opacity:.45;cursor:default}
      .umc-list{flex:1 1 auto;min-height:0;overflow-y:auto;padding:0 8px 8px}
      .umc-list::-webkit-scrollbar{width:8px}
      .umc-list::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2,#3a3a42);border-radius:4px}
      .umc-group{font-size:10px;color:var(--dsw-alias-label-tertiary,#6e6e78);letter-spacing:.06em;padding:8px 6px 4px;display:flex;align-items:center;gap:6px}
      .umc-group .umc-star{color:var(--dsw-alias-state-warn-primary,#f0b400)}
      .umc-row{display:flex;align-items:center;gap:9px;padding:7px 9px;border-radius:8px;cursor:pointer;transition:.12s;position:relative}
      .umc-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16))}
      .umc-row.cur{background:var(--dsw-alias-interactive-bg-hover-accent,rgba(79,140,255,.22))}
      .umc-row.cur::before{content:"";position:absolute;left:0;top:7px;bottom:7px;width:2.5px;border-radius:2px;background:var(--dsw-alias-brand-primary,#4f8cff)}
      .umc-name{flex:0 1 auto;font-size:12.5px;color:var(--dsw-alias-label-primary,#e8e8ea);max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:80px}
      .umc-row.cur .umc-name{color:var(--dsw-alias-label-primary,#fff);font-weight:600}
      .umc-right{margin-left:auto;display:flex;align-items:center;gap:5px;flex:0 0 auto}
      .umc-pill{font-size:10px;border-radius:999px;padding:1.5px 7px;white-space:nowrap;line-height:1.5;border:1px solid transparent}
      .umc-pill.rate{background:rgba(128,128,128,.18);color:var(--dsw-alias-label-secondary,#c9c9d2);border-color:rgba(128,128,128,.25)}
      .umc-pill.rate.lo{background:rgba(53,196,106,.14);color:var(--dsw-alias-state-success-primary,#6ee79b);border-color:rgba(53,196,106,.3)}
      .umc-pill.ctx{background:rgba(79,140,255,.14);color:var(--dsw-alias-brand-text,#8ea6d8);border-color:rgba(79,140,255,.25)}
      .umc-pill.free{background:rgba(240,180,0,.14);color:var(--dsw-alias-state-warn-primary,#f0b400);border-color:rgba(240,180,0,.3)}
      .umc-pill.think{background:rgba(160,120,220,.14);color:#bd9ce8;border-color:rgba(160,120,220,.3)}
      .umc-pill.src{background:rgba(128,128,128,.12);color:var(--dsw-alias-label-tertiary,#a0a0b4)}
      .umc-pill.health.ok{background:rgba(53,196,106,.14);color:var(--dsw-alias-state-success-primary,#6ee79b);border-color:rgba(53,196,106,.3)}
      .umc-pill.health.warn{background:rgba(240,180,0,.14);color:var(--dsw-alias-state-warn-primary,#f0b400);border-color:rgba(240,180,0,.3)}
      .umc-pill.health.bad{background:rgba(240,80,80,.14);color:#ff8a8a;border-color:rgba(240,80,80,.35)}
      .umc-health-btn{font-size:10px;line-height:1.4;border:1px solid rgba(128,128,128,.35);background:transparent;color:var(--dsw-alias-label-secondary,#c9c9d2);border-radius:999px;padding:1px 8px;cursor:pointer}
      .umc-health-btn:hover{border-color:rgba(79,140,255,.55);color:var(--dsw-alias-brand-text,#8ea6d8)}
      .umc-health-btn:disabled{opacity:.55;cursor:default}
      .umc-health-at{font-size:10px;color:var(--dsw-alias-label-tertiary,#6e6e78)}
      .umc-freq{height:3px;border-radius:2px;background:rgba(128,128,128,.3);width:40px;overflow:hidden}
      .umc-freq i{display:block;height:100%;background:var(--dsw-alias-brand-primary,#4f8cff)}
      .umc-check{color:var(--dsw-alias-brand-primary,#4f8cff);font-size:13px}
      .umc-foot{border-top:1px solid var(--dsw-alias-border-l1,#2e2e35);padding:8px 14px;display:flex;align-items:center;
        justify-content:space-between;font-size:10.5px;color:var(--dsw-alias-label-tertiary,#6e6e78);flex:0 0 auto;gap:8px}
      .umc-foot .umc-msg{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .umc-foot .umc-msg.err{color:var(--dsw-alias-state-error-primary,#ff8080)}
      .umc-foot .umc-msg.ok{color:var(--dsw-alias-state-success-primary,#6ee79b)}
      /* ---- Agent Teams option (integrated from the hidden native model menu) ---- */
      .umc-team{display:flex;align-items:center;gap:10px;padding:8px 14px;border-top:1px solid var(--dsw-alias-border-l1,#2e2e35);
        background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.12));flex:0 0 auto;cursor:pointer;transition:background .13s}
      .umc-team:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16))}
      .umc-team-copy{flex:1 1 auto;min-width:0}
      .umc-team-line{display:flex;align-items:center;gap:7px;font-size:12px}
      .umc-team-label{font-weight:600;color:var(--dsw-alias-label-primary,#e8e8ea)}
      .umc-team-state{font-size:10px;border-radius:999px;padding:1px 7px;line-height:1.5;
        background:rgba(128,128,128,.18);color:var(--dsw-alias-label-secondary,#c9c9d2)}
      .umc-team.on .umc-team-state{background:rgba(53,196,106,.16);color:var(--dsw-alias-state-success-primary,#6ee79b)}
      .umc-team-desc{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary,#6e6e78);
        margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .umc-team-err{font-size:10.5px;line-height:1.4;color:var(--dsw-alias-state-error-primary,#ff8080);margin-top:3px}
      .umc-team-switch{flex:0 0 auto;width:34px;height:19px;border-radius:999px;padding:2px;
        border:1px solid var(--dsw-alias-border-l3,#4a4a55);background:rgba(128,128,128,.32);
        cursor:pointer;transition:.15s;box-sizing:border-box}
      .umc-team-switch.on{background:var(--dsw-alias-brand-primary,#4f8cff);border-color:transparent}
      .umc-team-switch:disabled{opacity:.5;cursor:default}
      .umc-team-knob{display:block;width:13px;height:13px;border-radius:50%;
        background:var(--dsw-alias-label-primary,#e8e8ea);transition:transform .15s}
      .umc-team-switch.on .umc-team-knob{background:var(--dsw-alias-bg-base,#101014);transform:translateX(15px)}
      .umc-team.confirm{display:block;cursor:default}
      .umc-team.confirm:hover{background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.12))}
      .umc-team-title{font-size:12px;font-weight:600;color:var(--dsw-alias-state-warn-primary,#f0b400)}
      .umc-team.confirm .umc-team-desc{font-size:11px;white-space:normal;margin-top:4px}
      .umc-team-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
      .umc-team-btn{appearance:none;font:inherit;font-size:11.5px;line-height:1.5;cursor:pointer;
        border:.5px solid var(--dsw-alias-border-l3,#4a4a55);border-radius:7px;padding:3px 11px;
        background:transparent;color:var(--dsw-alias-label-primary,#e8e8ea)}
      .umc-team-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16))}
      /* --dsw-alias-brand-primary can resolve to near-white in DSH's dark theme;
         white text on it becomes invisible. Use a fixed high-contrast accent. */
      .umc-team-btn.primary{background:#4f8cff;border-color:transparent;color:#fff}
      .umc-team-btn:disabled{opacity:.55;cursor:default}
      .umc-empty{padding:18px;text-align:center;color:var(--dsw-alias-label-tertiary,#6e6e78);font-size:12px}
      /* ---- Tabbit connection strip (inside the model popup) ---- */
      .umc-conn{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 8px 6px;padding:7px 10px;
        border:.5px solid var(--dsw-alias-border-l2,#3a3a42);border-radius:9px;
        background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.12));font-size:11px;
        color:var(--dsw-alias-label-secondary,#9a9aa2)}
      .umc-conn.on .umc-conn-dot{background:var(--dsw-alias-state-success-primary,#35c46a)}
      .umc-conn.off .umc-conn-dot{background:var(--dsw-alias-state-idle-primary,#6e6e78)}
      .umc-conn-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-idle-primary,#6e6e78);flex:none}
      .umc-conn b{color:var(--dsw-alias-label-primary,#e8e8ea);font-weight:600}
      .umc-conn .umc-conn-sep{color:var(--dsw-alias-border-l3,#4a4a55)}
      /* ---- update notice ---- */
      .umc-upd-mask{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100001;display:flex;align-items:center;justify-content:center}
      .umc-upd{width:min(620px,calc(100vw - 32px));max-height:min(80vh,700px);display:flex;flex-direction:column;
        background:var(--dsw-alias-bg-layer-2,#202024);border:1px solid var(--dsw-alias-border-l2,#3d3d45);border-radius:14px;
        box-shadow:0 18px 60px rgba(0,0,0,.6);color:var(--dsw-alias-label-primary,#e8e8ea);overflow:hidden}
      .umc-upd-hd{padding:14px 18px;border-bottom:.5px solid var(--dsw-alias-border-l2,#3d3d45);font-size:15px;font-weight:600}
      .umc-upd-body{padding:10px 18px;overflow:auto;flex:1}
      .umc-upd-lead{font-size:12px;color:var(--dsw-alias-label-secondary,#9a9aa2);margin-bottom:8px}
      .umc-upd-item{border:.5px solid var(--dsw-alias-border-l2,#3d3d45);border-radius:10px;padding:10px 12px;margin-bottom:8px;background:var(--dsw-alias-bg-layer-3,rgba(128,128,128,.06))}
      .umc-upd-name{font-size:13px;font-weight:600;display:flex;align-items:center;gap:8px}
      .umc-upd-name small{font-weight:400;color:var(--dsw-alias-label-tertiary,#6e6e78)}
      .umc-upd-log{font-size:11px;line-height:1.6;color:var(--dsw-alias-label-secondary,#9a9aa2);white-space:pre-wrap;margin-top:6px;max-height:160px;overflow:auto}
      .umc-upd-ft{padding:10px 18px;border-top:.5px solid var(--dsw-alias-border-l2,#3d3d45);display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
      .umc-upd-btn{appearance:none;font:inherit;font-size:12px;line-height:1.5;cursor:pointer;border:.5px solid var(--dsw-alias-border-l3,#4a4a55);
        border-radius:8px;padding:5px 12px;background:transparent;color:var(--dsw-alias-label-primary,#e8e8ea)}
      .umc-upd-btn:hover{background:var(--dsw-alias-bg-layer-3,rgba(128,128,128,.16))}
      .umc-upd-btn.primary{background:#4f8cff;border-color:transparent;color:#fff}
      /* Hide the native picker anchor when our component explicitly marks it.
         The class is applied by JS only after the anchor is located, so a
         failed detection never hides the user's only picker. */
      [data-slot="conversation.input.model"].umc-native-hidden{display:none!important}
      /* Belt-and-braces CSS fallback: also hide while our trigger is in the DOM. */
      body:has([data-umc-trigger]) [data-slot="conversation.input.model"]{display:none!important}
      /* ---- settings page ---- */
      .umc-set-intro{font-size:12px;color:var(--dsw-alias-label-secondary,#9a9aa2);line-height:1.7;margin-bottom:6px}
      .umc-set-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}
      .umc-set-btn{border:0.5px solid var(--dsw-alias-border-l3,#4a4a55);border-radius:var(--dsw-radius-sm,6px);
        padding:5px 11px;background:transparent;color:var(--dsw-alias-label-primary,#e8e8ea);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
      .umc-set-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16))}
      .umc-set-btn:disabled{opacity:.45;cursor:default}
      .umc-set-btn.primary{background:#4f8cff;border-color:transparent;color:#fff}
      .umc-set-btn.primary:hover:not(:disabled){filter:brightness(1.08);background:#4f8cff}
      .umc-set-btn.primary:disabled{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16));color:var(--dsw-alias-label-tertiary,#6e6e78)}
      .umc-set-search{flex:1 1 200px;max-width:320px;height:30px;box-sizing:border-box;
        border:0.5px solid var(--dsw-alias-border-l4,#55555f);border-radius:var(--dsw-radius-md,8px);
        padding:0 10px;outline:none;background:var(--dsw-alias-bg-l1,rgba(0,0,0,.2));color:var(--dsw-alias-label-primary,#e8e8ea);font:inherit;font-size:12px}
      .umc-set-msg{font-size:11px;color:var(--dsw-alias-label-tertiary,#6e6e78)}
      .umc-set-msg.err{color:var(--dsw-alias-state-error-primary,#ff8080)}
      .umc-set-group{border:0.5px solid var(--dsw-alias-settings-card-stroke,#3a3a42);border-radius:var(--dsw-radius-lg,10px);
        background:var(--dsw-alias-settings-card-fill,rgba(128,128,128,.06));overflow:hidden;margin-bottom:8px}
      .umc-set-gh{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:0.5px solid var(--dsw-alias-border-l2,#3a3a42);
        background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.12))}
      .umc-set-gname{font-weight:600;font-size:12px;flex:1 1 auto;color:var(--dsw-alias-label-primary,#e8e8ea)}
      .umc-set-move{border:0.5px solid var(--dsw-alias-border-l3,#4a4a55);border-radius:var(--dsw-radius-sm,6px);
        width:24px;height:24px;padding:0;background:transparent;color:var(--dsw-alias-label-secondary,#9a9aa2);
        font:inherit;font-size:12px;line-height:1;cursor:pointer;flex:none}
      .umc-set-move:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16))}
      .umc-set-model{display:flex;align-items:center;gap:9px;padding:6px 12px;font-size:12px}
      .umc-set-model[data-hidden='true']{opacity:.55}
      .umc-set-model .umc-mname{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        font-family:var(--ds-font-family-code,monospace);color:var(--dsw-alias-label-primary,#e8e8ea)}
      .umc-set-model .umc-mmeta{font-size:10px;color:var(--dsw-alias-label-tertiary,#6e6e78);white-space:nowrap}
      .umc-set-group[data-off='true']{opacity:.62}
      .umc-set-group[data-off='true'] .umc-set-model{display:none}
      .umc-set-off{font-size:10px;border-radius:999px;padding:1px 7px;white-space:nowrap;
        background:rgba(240,180,0,.14);color:var(--dsw-alias-state-warn-primary,#f0b400);
        border:1px solid rgba(240,180,0,.3)}
      .umc-set-empty{font-size:11px;color:var(--dsw-alias-label-tertiary,#6e6e78);padding:6px 12px}
    `
    function ensureStyles() {
      // A prior plugin instance may have left an older <style> in the DOM
      // across enable/disable or HMR; refresh it so upgrades always apply.
      const existing = document.getElementById(STYLE_ID)
      if (existing && existing.textContent === CSS) return
      const el = existing || document.createElement('style')
      el.id = STYLE_ID
      el.textContent = CSS
      if (!existing) document.head.appendChild(el)
    }

    /* ---------------- native picker suppression ----------------
     * The host renders the toolbar as:
     *   [data-slot="conversation.input.right"]  <- our trigger lives here
     *   [data-slot="conversation.input.model"]  <- the native picker
     * Both sit inside one common parent (the "standardControls" div). The
     * native anchor carries `display:contents`, so a CSS-only rule that used
     * `body:has([data-umc-trigger]) [data-slot="conversation.input.model"]`
     * proved unreliable in practice. We therefore hide the native anchor
     * directly: walk up from our own trigger to the shared parent, find the
     * sibling `conversation.input.model` anchor, and mark it hidden. A
     * MutationObserver re-applies after any React re-render. If anything
     * fails, we simply leave both pickers visible — never leave none.
     */
    const NATIVE_HIDDEN_CLASS = 'umc-native-hidden'
    let nativeObserver = null
    function findNativeAnchor(triggerEl) {
      if (!triggerEl || typeof document === 'undefined') return null
      // Walk up until a parent contains BOTH our trigger and a model anchor.
      let node = triggerEl.parentElement
      for (let depth = 0; node && depth < 8; depth++) {
        const model = node.querySelector('[data-slot="conversation.input.model"]')
        const right = node.querySelector('[data-slot="conversation.input.right"]')
        if (model && right && (node.contains(triggerEl))) return model
        node = node.parentElement
      }
      return null
    }
    function hideNativePicker(triggerEl) {
      if (!triggerEl || typeof document === 'undefined') return
      const anchor = findNativeAnchor(triggerEl)
      if (!anchor) {
        // Do not guess: if we cannot find it, keep both pickers visible.
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[unified-model-center] native model anchor not found; leaving native picker visible')
        }
        return
      }
      anchor.classList.add(NATIVE_HIDDEN_CLASS)
      if (!nativeObserver) {
        // Coalesce the burst of mutations produced by streaming chat output
        // into one check per animation frame.
        let scheduled = false
        const reapply = () => {
          scheduled = false
          const t = document.querySelector('[data-umc-trigger]')
          if (!t) { stopNativeSuppression(); return }
          const el = findNativeAnchor(t)
          if (el && !el.classList.contains(NATIVE_HIDDEN_CLASS)) {
            el.classList.add(NATIVE_HIDDEN_CLASS)
          }
        }
        try {
          nativeObserver = new MutationObserver(() => {
            if (scheduled) return
            scheduled = true
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reapply)
            else window.setTimeout(reapply, 0)
          })
          nativeObserver.observe(document.body, { childList: true, subtree: true })
        } catch (e) { /* MutationObserver unavailable: one-shot hide still applies */ }
      }
    }
    function stopNativeSuppression() {
      if (nativeObserver) {
        try { nativeObserver.disconnect() } catch (e) {}
        nativeObserver = null
      }
      if (typeof document !== 'undefined') {
        document.querySelectorAll('.' + NATIVE_HIDDEN_CLASS).forEach(el => el.classList.remove(NATIVE_HIDDEN_CLASS))
      }
    }

    /* ---- update notice helpers ---- */
    function readIgnored() {
      try { return JSON.parse(localStorage.getItem(UPDATE_IGNORE_KEY) || '{}') || {} } catch { return {} }
    }
    function isIgnored(name, version) {
      const ignored = readIgnored()
      return typeof ignored[name] === 'string' && ignored[name] === version
    }
    function ignoreVersion(name, version) {
      try {
        const ignored = readIgnored()
        ignored[name] = version
        localStorage.setItem(UPDATE_IGNORE_KEY, JSON.stringify(ignored))
      } catch { /* private mode: ignoring is best-effort */ }
    }

    function fmtCtx(n) {
      if (!n) return null
      if (n >= 1000000) return '1M'
      if (n >= 1000) return Math.round(n / 1000) + 'K'
      return String(n)
    }
    function lowRate(r) {
      if (!r) return false
      const m = String(r).match(/([\d.]+)\s*x/i)
      return !!m && parseFloat(m[1]) <= 0.1
    }

    function placePop(anchor) {
      if (!anchor || typeof window === 'undefined') return { left: 20, top: 120 }
      const r = anchor.getBoundingClientRect()
      const W = 560, H = 510
      const left = Math.max(12, Math.min(r.left, window.innerWidth - W - 12))
      let top = r.top - H - 10
      if (top < 12) top = r.bottom + 10
      return { left, top: Math.max(12, Math.min(top, window.innerHeight - H - 12)) }
    }

    /** Shared health badge used by both the popup row and the settings editor. */
    function healthPill(providerId, modelId, t) {
      if (providerId !== 'doubao' && providerId !== 'loomy') return null
      const hlt = healthOf(providerId, modelId)
      if (!hlt || hlt.level === 'unknown') return null
      const reason = hlt.reason
      const reasonText = reason === 'recentFail' ? tr(t, 'healthReasonRecentFail')
        : reason === 'quotaExhausted' ? tr(t, 'healthReasonExhausted')
        : reason === 'signedOut' ? tr(t, 'healthReasonSignedOut')
        : reason === 'rateLimited' ? tr(t, 'healthReasonRateLimited')
        : reason === 'probeFailed' ? tr(t, 'healthReasonProbeFailed') : ''
      const levelText = hlt.level === 'ok' ? tr(t, 'healthOk')
        : hlt.level === 'warn' ? tr(t, 'healthWarn')
        : (hlt.resetAt ? tr(t, 'healthBadReset', { reset: fmtReset(hlt.resetAt) }) : tr(t, 'healthBadNoReset'))
      const checkedAt = hlt.at || (hlt.level === 'bad' && hlt.resetAt === undefined ? 0 : healthStore.at)
      const tip = (reasonText ? reasonText + ' · ' : '') + (checkedAt ? tr(t, 'healthCheckedAt', { time: new Date(checkedAt).toLocaleTimeString('zh-CN', { hour12: false }) }) : '')
      return h('span', {
        className: 'umc-pill health ' + hlt.level,
        title: tip,
      }, levelText)
    }

    /* ---------------- one model row ---------------- */
    function Row({ provider, model, current, freqMax, showFreq, showSource, onPick, t }) {
      const pills = []
      if (model.rate) {
        // Doubao-work rates: the plus catalog first, then the local-cache fallback.
        const rateTip = (provider.id === 'doubao' && t)
          ? (model.rateSource === 'catalog'
              ? tr(t, 'rateFromCatalog')
              : (doubaoRates.source === 'snapshot'
                  ? tr(t, 'rateFromSnapshot', { date: '2026-12-08' })
                  : tr(t, 'rateFromCache')))
          : undefined
        pills.push(h('span', { key: 'r', className: 'umc-pill rate' + (lowRate(model.rate) ? ' lo' : ''), ...(rateTip ? { title: rateTip } : {}) }, model.rate))
      }
      if (model.free) pills.push(h('span', { key: 'f', className: 'umc-pill free' }, '免费'))
      if (model.promo) pills.push(h('span', { key: 'p', className: 'umc-pill free' }, '优惠'))
      const ctx = fmtCtx(model.ctx)
      if (ctx) pills.push(h('span', { key: 'c', className: 'umc-pill ctx' }, ctx))
      if (model.effort && model.effort.length) pills.push(h('span', { key: 'e', className: 'umc-pill think' }, '思考 ' + model.effort.length + '档'))
      if (model.image) pills.push(h('span', { key: 'i', className: 'umc-pill think' }, '生图'))
      if (showSource) pills.push(h('span', { key: 's', className: 'umc-pill src' }, provider.label))
      const hp = healthPill(provider.providerId || provider.id, model.id, t)
      if (hp) pills.push(h('span', { key: 'h' }, hp))
      const f = getFreq(provider.id, model.id)
      const bar = showFreq && f
        ? h('div', { className: 'umc-freq', title: '本连接使用 ' + f + ' 次' },
            h('i', { style: { width: Math.max(8, Math.min(100, f / (freqMax || f || 1) * 100)) + '%' } }))
        : null
      return h('div', {
        className: 'umc-row' + (current ? ' cur' : ''),
        onClick: () => onPick(provider, model),
      },
        h('span', { className: 'umc-name', title: model.name }, model.name),
        h('span', { className: 'umc-right' },
          pills, bar, current ? h('span', { className: 'umc-check' }, '✓') : null))
    }

    /** Tabbit connection strip: account count, quota, daily check-in. */
    function ConnectionStrip({ provider }) {
      const store = useSyncExternalStore(subscribeTabbit, getTabbitUsage)
      const region = provider && provider.providerId === 'tabbit-global' ? 'global' : 'cn'
      const info = store.regions[region]
      const isTabbit = provider && /^tabbit-(cn|global)$/.test(String(provider.providerId || ''))
      if (!isTabbit) return null
      if (store.loading || !info) {
        return h('div', { className: 'umc-conn' }, 'Tabbit ' + (region === 'cn' ? '国内' : '国际') + ' · 正在读取连接状态…')
      }
      if (!info.available) {
        return h('div', { className: 'umc-conn off' },
          h('span', { className: 'umc-conn-dot' }), 'Tabbit ' + (region === 'cn' ? '国内' : '国际') + ' · 网关不可达')
      }
      const remain = info.percent ? fmtPercent(info.remaining) + '%' : String(info.remaining)
      return h('div', { className: 'umc-conn on' },
        h('span', { className: 'umc-conn-dot' }),
        'Tabbit ' + (region === 'cn' ? '国内' : '国际'),
        h('span', { className: 'umc-conn-sep' }, '·'),
        h('span', null, '账号 ', h('b', null, String(info.accounts))),
        h('span', { className: 'umc-conn-sep' }, '·'),
        h('span', null, '周期剩余 ', h('b', null, remain)),
        h('span', { className: 'umc-conn-sep' }, '·'),
        h('span', null, info.accounts > 0 ? '已连接' : '未登录'))
    }
    function fmtPercent(v) {
      return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)
    }

    /* ---------------- agent-team toggle (from hidden native model menu) ---------------- */
    function TeamModeBar({ sessionId, team, modelSelection, locked, tTeam }) {
      const [pending, setPending] = useState(false)
      const [confirm, setConfirm] = useState(false)
      const [error, setError] = useState(null)
      const enabled = !!team.enabled
      const blocked = pending || !!locked || modelSelection === undefined
      const save = useCallback(async (next) => {
        if (pending || !!locked || modelSelection === undefined) return
        setPending(true)
        setError(null)
        try {
          const res = await saveTeamMode(sessionId, next)
          if (res && res.ok === false) {
            setError(tt(tTeam, 'failed', { message: (res.error && res.error.message) || 'unknown' }))
          } else {
            setConfirm(false)
          }
        } catch (e) {
          setError(tt(tTeam, 'failed', { message: (e && e.message) || String(e) }))
        } finally {
          setPending(false)
        }
      }, [pending, locked, modelSelection, sessionId, tTeam])
      const request = useCallback((next) => {
        if (blocked) return
        // Mirror the native TeamModePane: turning Team off after the session
        // has used a model requires an explicit confirmation.
        if (!next && modelSelection !== undefined && modelSelection.lastUsed !== null) {
          setError(null)
          setConfirm(true)
          return
        }
        void save(next)
      }, [blocked, modelSelection, save])

      if (confirm) {
        return h('div', { className: 'umc-team confirm', 'data-umc-team-confirm': '' },
          h('div', { className: 'umc-team-title' }, tt(tTeam, 'disableTitle')),
          h('div', { className: 'umc-team-desc' },
            tt(tTeam, 'disableDescription'), ' ', tt(tTeam, 'disableWarning')),
          error ? h('div', { className: 'umc-team-err', role: 'alert' }, error) : null,
          h('div', { className: 'umc-team-actions' },
            h('button', {
              type: 'button', className: 'umc-team-btn', disabled: pending,
              onMouseDown: e => e.stopPropagation(),
              onClick: e => { e.stopPropagation(); setConfirm(false) },
            }, tt(tTeam, 'disableCancel')),
            h('button', {
              type: 'button', className: 'umc-team-btn primary', disabled: pending,
              onMouseDown: e => e.stopPropagation(),
              onClick: e => { e.stopPropagation(); void save(false) },
            }, pending ? '…' : tt(tTeam, 'disableConfirm'))))
      }

      return h('div', {
        className: 'umc-team' + (enabled ? ' on' : ''),
        'data-umc-team': '',
        onClick: () => { request(!enabled) },
      },
        h('div', { className: 'umc-team-copy' },
          h('div', { className: 'umc-team-line' },
            h('span', { className: 'umc-team-label' }, tt(tTeam, 'label')),
            h('span', { className: 'umc-team-state' }, tt(tTeam, enabled ? 'on' : 'off'))),
          error ? h('div', { className: 'umc-team-err', role: 'alert' }, error)
            : h('div', { className: 'umc-team-desc', title: tt(tTeam, 'description') }, tt(tTeam, 'description'))),
        h('button', {
          type: 'button', role: 'switch', 'aria-checked': enabled,
          'aria-label': tt(tTeam, 'label'), title: tt(tTeam, 'description'),
          className: 'umc-team-switch' + (enabled ? ' on' : ''),
          disabled: blocked,
          onMouseDown: e => e.stopPropagation(),
          onClick: e => { e.stopPropagation(); request(!enabled) },
        }, h('span', { className: 'umc-team-knob' })))
    }

    /* ---------------- settings page: which models show / order ---------------- */
    function buildEditorGroups(providers, p) {
      const hidden = new Set(asArray(p.hidden))
      const disabled = new Set(asArray(p.disabledProviders))
      // Disabled channels stay in the list so the user can switch them back on;
      // they are only marked, not removed.
      const ordered = byOrder(providers, x => x.id, p.providerOrder)
      return ordered.map(provider => ({
        id: provider.id,
        name: provider.label,
        enabled: !disabled.has(provider.id),
        signedIn: provider.signedIn !== false,
        models: byOrder(provider.models, m => keyOf(provider.id, m.id), p.modelOrder)
          .map(m => ({
            id: m.id, name: m.name, visible: !hidden.has(keyOf(provider.id, m.id)),
            rate: m.rate, ctx: m.ctx, effort: m.effort, image: m.image,
          })),
      }))
    }

    function serializeGroups(groups, previousHidden) {
      const known = new Set()
      const hidden = [], modelOrder = [], disabledProviders = []
      const providerOrder = groups.map(g => g.id)
      for (const g of groups) {
        if (g.enabled === false) disabledProviders.push(g.id)
        for (const m of g.models) {
          const k = keyOf(g.id, m.id)
          known.add(k)
          modelOrder.push(k)
          if (!m.visible) hidden.push(k)
        }
      }
      for (const k of asArray(previousHidden)) if (!known.has(k)) hidden.push(k)
      return { hidden, modelOrder, providerOrder, disabledProviders }
    }

    function cloneGroups(groups) {
      return groups.map(g => ({ ...g, models: g.models.map(m => ({ ...m })) }))
    }

    function ModelCenterSettingsPage(props) {
      const { t } = props
      const store = useSyncExternalStore(subscribe, getSnapshot)
      const hStore = useSyncExternalStore(subscribeHealth, getHealth)
      const [groups, setGroups] = useState(undefined)
      const [query, setQuery] = useState('')
      const [msg, setMsg] = useState(null)
      const [busySave, setBusySave] = useState(false)
      const [dirty, setDirty] = useState(isDirty)
      const [probing, setProbing] = useState(null)
      const [probeNote, setProbeNote] = useState(null)
      const prefsRef = React.useRef(clonePrefs(getPrefs()))
      const suppressRebuild = React.useRef(false)

      useEffect(() => { ensureStyles() }, [])

      const rebuild = useCallback(() => {
        if (suppressRebuild.current) return
        const p = getPrefs()
        prefsRef.current = p
        setGroups(buildEditorGroups(store.providers, p))
      }, [store.providers])

      useEffect(() => {
        void ensureData(false)
        void ensureHealth(false)
        const unsubPrefs = subscribePrefs(rebuild)
        const unsubSync = subscribeSync(() => setDirty(isDirty()))
        return () => { unsubPrefs(); unsubSync() }
      }, [rebuild])

      // Rebuild the editor whenever the underlying model data changes.
      useEffect(() => { rebuild() }, [store.providers, rebuild])

      /** Instant local apply: no RPC, no Host config write, no waiting. */
      const applyGroups = (next) => {
        const prefs = serializeGroups(next, prefsRef.current.hidden)
        prefsRef.current = prefs
        suppressRebuild.current = true
        try { persistLocally(prefs) } finally { suppressRebuild.current = false }
        setGroups(next)
      }
      const doSave = async () => {
        setBusySave(true)
        try {
          const res = await saveToHost()
          if (!res.ok) throw new Error(res.error)
          setMsg({ kind: 'ok', text: res.saved ? t('savedHost') : t('saved') })
        } catch (e) {
          setMsg({ kind: 'err', text: t('saveFailed') + ' ' + (e && e.message || e) + ' · ' + t('savedLocalOnly') })
        } finally {
          setBusySave(false)
        }
      }

      const toggle = (gi, mi) => {
        const next = cloneGroups(groups)
        next[gi].models[mi].visible = !next[gi].models[mi].visible
        applyGroups(next)
      }
      const setAll = (visible) => {
        const next = cloneGroups(groups)
        for (const g of next) for (const m of g.models) m.visible = visible
        applyGroups(next)
      }
      const toggleProvider = (gi) => {
        const next = cloneGroups(groups)
        next[gi].enabled = next[gi].enabled === false
        applyGroups(next)
      }
      const runProbe = async (g) => {
        if (g.id !== 'doubao' && g.id !== 'loomy') return
        const visible = g.models.filter(m => m.visible).map(m => m.id)
        const targets = visible.length ? visible : g.models.map(m => m.id)
        setProbing(g.id)
        setProbeNote(null)
        try {
          await ensureHealth(true)
          await probeChannel(g.id, targets)
          if (g.id === 'doubao') setProbeNote(tr(t, 'healthNoProbe'))
        } catch (e) {
          setProbeNote(String(e && e.message || e))
        } finally {
          setProbing(null)
        }
      }
      const move = (gi, dir) => {
        const next = cloneGroups(groups)
        const target = gi + dir
        if (target < 0 || target >= next.length) return
        const tmp = next[gi]; next[gi] = next[target]; next[target] = tmp
        applyGroups(next)
      }
      const moveModel = (gi, mi, dir) => {
        const next = cloneGroups(groups)
        const arr = next[gi].models, target = mi + dir
        if (target < 0 || target >= arr.length) return
        const tmp = arr[mi]; arr[mi] = arr[target]; arr[target] = tmp
        applyGroups(next)
      }

      if (store.loading || groups === undefined) {
        return h('p', { className: 'umc-set-intro' }, t('loading'))
      }
      const q = query.trim().toLowerCase()
      const matches = m => !q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
      const visibleCount = groups.reduce((n, g) => n + g.models.filter(matches).length, 0)
      const hiddenCount = groups.reduce((n, g) => n + g.models.filter(m => !m.visible).length, 0)

      return h('div', null,
        h('p', { className: 'umc-set-intro' }, t('intro')),
        h('div', { className: 'umc-set-bar' },
          h('input', {
            className: 'umc-set-search', value: query, placeholder: t('search'),
            onChange: e => setQuery(e.target.value),
          }),
          h('button', { type: 'button', className: 'umc-set-btn', onClick: () => setAll(true) }, t('showAll')),
          h('button', { type: 'button', className: 'umc-set-btn', onClick: () => setAll(false) }, t('hideAll')),
          h('button', { type: 'button', className: 'umc-set-btn', onClick: () => { void Promise.all([ensureData(true), ensureHealth(true)]).then(() => setMsg({ kind: 'ok', text: t('refreshed') })) } }, t('refreshAll')),
          h('button', {
            type: 'button', className: 'umc-set-btn primary',
            disabled: !dirty || busySave,
            title: t('saveToHostHint'),
            onClick: () => void doSave(),
          }, busySave ? t('saving') : t('saveToHost')),
        ),
        msg ? h('p', { className: 'umc-set-msg' + (msg.kind === 'err' ? ' err' : '') }, msg.text) : null,
        probeNote ? h('p', { className: 'umc-set-msg' }, probeNote) : null,
        h('p', { className: 'umc-set-msg' },
          t('hiddenCount', { count: String(hiddenCount) })
            + (busySave ? ' · ' + t('saving') : dirty ? ' · ' + t('unsavedHint') : '')),
        visibleCount === 0 && groups.length === 0
          ? h('p', { className: 'umc-set-intro' }, t('noModels'))
          : h(React.Fragment, null,
            visibleCount === 0
              ? h('p', { className: 'umc-set-intro' }, q ? t('noResults') : t('noModels'))
              : null,
            groups.map((g, gi) => {
              const shown = g.models.filter(matches)
              // A channel with no models (e.g. Tabbit 国际 before sign-in) must
              // still render: that row carries its on/off switch, and without it
              // the user can neither see the channel nor disable it.
              const off = g.enabled === false
              if (shown.length === 0 && !q && g.models.length > 0) return null
              return h('div', { key: g.id, className: 'umc-set-group', 'data-off': off ? 'true' : undefined },
                h('div', { className: 'umc-set-gh' },
                  h('input', {
                    type: 'checkbox', checked: !off, title: t('providerEnabled'),
                    onChange: () => toggleProvider(gi),
                  }),
                  h('span', { className: 'umc-set-gname' }, g.name + ' (' + g.models.length + ')'),
                  (g.id === 'doubao' || g.id === 'loomy')
                    ? h('button', {
                        type: 'button', className: 'umc-health-btn',
                        title: tr(t, 'healthCheckedAt', { time: hStore.checked && hStore.checked[g.id] ? new Date(hStore.checked[g.id]).toLocaleTimeString('zh-CN', { hour12: false }) : '—' }),
                        disabled: probing === g.id,
                        onClick: () => void runProbe(g),
                      }, probing === g.id ? tr(t, 'healthProbing') : tr(t, 'healthProbe'))
                    : null,
                  hStore.checked && hStore.checked[g.id]
                    ? h('span', { className: 'umc-health-at' }, tr(t, 'healthCheckedAt', { time: new Date(hStore.checked[g.id]).toLocaleTimeString('zh-CN', { hour12: false }) }))
                    : null,
                  off ? h('span', { className: 'umc-set-off' }, t('providerOff')) : null,
                  !g.signedIn ? h('span', { className: 'umc-set-off' }, t('providerSignedOut')) : null,
                  h('button', { type: 'button', className: 'umc-set-move', title: t('moveUp'), disabled: !!q, onClick: () => move(gi, -1) }, '↑'),
                  h('button', { type: 'button', className: 'umc-set-move', title: t('moveDown'), disabled: !!q, onClick: () => move(gi, 1) }, '↓'),
                ),
                g.models.length === 0
                  ? h('div', { className: 'umc-set-empty' }, t('providerNoModels'))
                  : null,
                g.models.map((m, mi) => {
                  if (!matches(m)) return null
                  return h('div', { key: m.id, className: 'umc-set-model', 'data-hidden': m.visible ? undefined : 'true' },
                    h('input', { type: 'checkbox', checked: m.visible, onChange: () => toggle(gi, mi) }),
                    h('span', { className: 'umc-mname', title: m.id }, m.name),
                    h('span', { className: 'umc-mmeta' },
                      [m.rate, m.ctx ? fmtCtx(m.ctx) : null, m.effort ? t('effort') : null, m.image ? t('image') : null]
                        .filter(Boolean).join(' · ')),
                    healthPill(g.id, m.id, t),
                    h('button', { type: 'button', className: 'umc-set-move', title: t('moveUp'), disabled: !!q, onClick: () => moveModel(gi, mi, -1) }, '↑'),
                    h('button', { type: 'button', className: 'umc-set-move', title: t('moveDown'), disabled: !!q, onClick: () => moveModel(gi, mi, 1) }, '↓'),
                  )
                })
              )
            })
          )
      )
    }

    /* ---------------- update notice ----------------
     * The Host polls 5 self-built bundles 30 s after startup. We only render a
     * notice for versions the user has not chosen to ignore. "Update" navigates
     * to the Plugins page (least invasive: no auto-install behind the user's
     * back); "Ignore" remembers the version so it will not be shown again until
     * a newer one appears.
     */
    function openPluginsPage() {
      try {
        // Preferred: the shell exposes a sidebar tab for the Plugins page.
        const nav = document.querySelector('[data-nav-id="plugins"], [data-sidebar-item="plugins"], [data-tab="plugins"]')
        if (nav && typeof nav.click === 'function') { nav.click(); return }
      } catch { /* fall through to a plain message */ }
      // No stable public navigation API across DSH builds: surface the command
      // so the user can act without us guessing internal DOM.
      window.prompt('打开插件页更新：设置 → 插件；或在终端运行：', 'dsh plugin add hanwu-git/dsh-plugins')
    }

    function UpdateNotice({ t, updates, onClose }) {
      const go = (name) => {
        ignoreVersion(name, '__go__')
        onClose()
        openPluginsPage()
      }
      return h('div', { className: 'umc-upd-mask', onMouseDown: e => { if (e.target && e.target.className === 'umc-upd-mask') onClose() } },
        h('div', { className: 'umc-upd', role: 'dialog', 'aria-label': t('updateTitle') },
          h('div', { className: 'umc-upd-hd' }, t('updateTitle')),
          h('div', { className: 'umc-upd-body' },
            h('div', { className: 'umc-upd-lead' }, tr(t, 'updateFound', { count: updates.length })),
            updates.map(u => h('div', { key: u.name, className: 'umc-upd-item' },
              h('div', { className: 'umc-upd-name' }, u.title || u.name,
                h('small', null, u.installed + ' → ' + u.latest)),
              u.changelog ? h('div', { className: 'umc-upd-log' }, u.changelog) : null,
            ))
          ),
          h('div', { className: 'umc-upd-ft' },
            h('button', { type: 'button', className: 'umc-upd-btn', onClick: () => {
              for (const u of updates) ignoreVersion(u.name, u.latest)
              onClose()
            } }, t('updateIgnore')),
            h('button', { type: 'button', className: 'umc-upd-btn', onClick: onClose }, t('updateCancel')),
            h('button', { type: 'button', className: 'umc-upd-btn primary', onClick: () => go(updates[0] && updates[0].name) }, t('updateGo')),
          )
        )
      )
    }

    /* ---------------- main control ---------------- */
    function UnifiedModelControl(props) {
      // sessionId arrives as the FIRST positional argument of the slot's inject
      // face for session-scoped slots (host runInject passes binding.key).
      const { sessionId, modelDirectories } = props
      // The refresh button uses copy too; fall back to built-in zh if the
      // injected translate is missing so the control can never crash away.
      const t = props.t || ((key) => (LOCALE.zh[key] ?? key))
      const tTeam = props.tTeam
      // Standard session-scoped slot props: projection and session selectors
      // come from the slot owner and stay bound to the active session.
      const useProj = typeof props.useProjection === 'function' ? props.useProjection : NOOP_PROJECTION
      const useSess = typeof props.useSession === 'function' ? props.useSession : NOOP_PROJECTION
      const useSessionsList = typeof props.useSessions === 'function' ? props.useSessions : NOOP_PROJECTION
      const teamProjection = useProj('agentTeam')
      const modelSelectionProjection = useProj('modelSelection')
      const addressedChild = useSess(s => s && s.subagent != null)
      const listedChild = useSessionsList(s => s && s.byId && s.byId[sessionId] && s.byId[sessionId].origin === 'subagent')
      // Only root sessions expose the Team switch, exactly like the native menu.
      const showTeam = !addressedChild && !listedChild && teamProjection !== undefined
      const store = useSyncExternalStore(subscribe, getSnapshot)
      const prefs = useSyncExternalStore(subscribePrefs, getPrefs)
      const [open, setOpen] = useState(false)
      const [activeTab, setActiveTab] = useState('workbuddy')
      const [query, setQuery] = useState('')
      const [pos, setPos] = useState({ left: 20, top: 120 })
      const [current, setCurrent] = useState(null)
      const [hostGroups, setHostGroups] = useState(null)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null)
      const [refreshing, setRefreshing] = useState(null)
      const [updateNotice, setUpdateNotice] = useState(null)
      const rootRef = useRef(null)
      const panelRef = useRef(null)

      useEffect(() => { ensureStyles() }, [])

      // 30 s after startup, check the five self-built bundles for updates.
      // A session-start timer means one check per DSH launch, not per refresh.
      useEffect(() => {
        let alive = true
        const timer = window.setTimeout(async () => {
          try {
            const res = await fetch(UPDATE_CHECK_PATH, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
            if (!res.ok) return
            const data = await res.json()
            const fresh = (data.updates || []).filter(u => !isIgnored(u.name, u.latest))
            if (alive && fresh.length) setUpdateNotice(fresh)
          } catch { /* update check is best-effort, never blocks the picker */ }
        }, 30_000)
        return () => { alive = false; window.clearTimeout(timer) }
      }, [])

      // Suppress the native picker only after our trigger is in the DOM.
      // If detection fails, both pickers stay visible (no picker-less state).
      useEffect(() => {
        ensureStyles()
        const el = rootRef.current
        if (!el) return stopNativeSuppression
        // Defer one frame so the host has committed the sibling model anchor.
        const raf = (typeof requestAnimationFrame === 'function')
          ? requestAnimationFrame(() => hideNativePicker(el))
          : window.setTimeout(() => hideNativePicker(el), 0)
        return () => {
          if (typeof cancelAnimationFrame === 'function' && raf) cancelAnimationFrame(raf)
          else window.clearTimeout(raf)
          stopNativeSuppression()
        }
      }, [])

      // Keep hidden state after any re-render that swaps the anchor node.
      useEffect(() => { void ensureData(false) }, [])

      // The host's per-session directory is the single source of truth for the
      // active model AND for which models a channel can actually route. Its
      // snapshot carries the catalog `groups`; subscribe to them so the picker
      // drops rows the connector no longer registers (disabled/retired models).
      useEffect(() => {
        if (!modelDirectories || !sessionId) return undefined
        let dir
        try { dir = modelDirectories.directoryFor(sessionId) } catch (e) { return undefined }
        const sync = () => {
          const st = dir.store.getSnapshot()
          if (st && st.current && st.current.provider && st.current.model) {
            setCurrent({ provider: st.current.provider, model: st.current.model })
          }
          if (st && Array.isArray(st.groups)) setHostGroups(st.groups)
        }
        sync()
        const unsub = dir.store.subscribe(sync)
        // Populate the catalog on mount; load() is cached once ready.
        try { void Promise.resolve(dir.load()).then(sync).catch(() => {}) } catch (e) {}
        return () => { try { unsub() } catch (e) {} }
      }, [modelDirectories, sessionId])

      // Clear a transient notice after a few seconds.
      useEffect(() => {
        if (!notice) return undefined
        const timer = window.setTimeout(() => setNotice(null), 3200)
        return () => window.clearTimeout(timer)
      }, [notice])

      useLayoutEffect(() => {
        if (!open) return
        const place = () => setPos(placePop(rootRef.current))
        place()
        window.addEventListener('resize', place)
        return () => window.removeEventListener('resize', place)
      }, [open])

      useEffect(() => {
        if (!open) return
        const onDown = e => {
          const el = e.target
          if (rootRef.current && rootRef.current.contains(el)) return
          if (panelRef.current && panelRef.current.contains(el)) return
          setOpen(false)
        }
        const onKey = e => { if (e.key === 'Escape') setOpen(false) }
        document.addEventListener('pointerdown', onDown, true)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('pointerdown', onDown, true)
          document.removeEventListener('keydown', onKey)
        }
      }, [open])

      // Models hidden in this plugin's own settings are excluded here, while
      // keeping the rich HTTP metadata (rate / context / effort) intact. Then
      // intersect with the Host's live directory: connector catalogs can list
      // models that are disabled or retired and therefore not selectable.
      const visibleProviders = filterRegisteredModels(applyPrefs(store.providers, prefs), hostGroups)
      const activeProvider = visibleProviders.find(p => p.id === activeTab) || visibleProviders[0]

      const setMsg = (kind, text) => setNotice({ kind, text })

      const doRefresh = useCallback(async (id) => {
        if (refreshing) return
        setRefreshing(id)
        setNotice(null)
        try {
          const fresh = await refreshProvider(id)
          // The HTTP routes and the Host's ctx.llm registry refresh on separate
          // schedules; ask the Host catalog to re-read so the registered-models
          // filter follows the connector (e.g. Tabbit enabledModelIds changes).
          if (modelDirectories && typeof modelDirectories.refreshCatalog === 'function') {
            try { await modelDirectories.refreshCatalog() } catch (e) { /* keep HTTP result */ }
          }
          const n = fresh && fresh.models ? fresh.models.length : 0
          setMsg(n > 0 ? 'ok' : 'err', n > 0 ? t('refreshed') + ' · ' + n + ' 个' : t('refreshFailed') + '无模型')
        } catch (e) {
          setMsg('err', t('refreshFailed') + ' ' + (e && e.message || e))
        } finally {
          setRefreshing(null)
        }
      }, [refreshing, t, modelDirectories])

      const doPick = useCallback(async (provider, model) => {
        if (busy || !modelDirectories || !sessionId) {
          setMsg('err', '模型切换服务暂不可用（请在会话中使用）')
          return
        }
        setBusy(true)
        setNotice(null)
        try {
          const dir = modelDirectories.directoryFor(sessionId)
          await dir.load()
          const state = dir.store.getSnapshot()
          // Resolve ONLY within the clicked channel's own DSH provider groups.
          // A bare-id fallback across all groups hijacks same-named models on
          // another connector (e.g. Trae -> Loomy for
          // `deepseek-v4.1-flash-1214`).
          const resolved = resolveSelection(state.groups || [], provider, model)
          if (!resolved) {
            setMsg('err', '「' + provider.label + '」当前可用目录中没有 ' + model.name
              + '，请点该渠道 ↻ 刷新后重试（不会切到其他渠道）')
            return
          }
          const result = await dir.select(resolved.selection)
          if (result && result.ok === false) {
            setMsg('err', '切换失败：' + ((result.error && result.error.message) || '请重试'))
          } else {
            bumpFreq(provider.id, model.id)
            setCurrent({ provider: resolved.selection.provider, model: resolved.selection.model })
            // A successful pick closes the popup; the trigger label is the
            // immediate confirmation. Failures keep it open with an error.
            setOpen(false)
            setQuery('')
            setNotice(null)
          }
        } catch (e) {
          setMsg('err', '切换失败：' + (e && e.message || e))
        } finally {
          setBusy(false)
        }
      }, [busy, modelDirectories, sessionId])

      const isCurrent = (p, m) => current != null && current.model === m.id && matchesProvider(p, current.provider)

      // Exact provider+model match against the live catalog; never use the
      // '/'-suffix shortcut, which mislabels same-named models on other providers.
      let triggerLabel = '模型中心 · 选择模型'
      if (current) {
        for (const p of visibleProviders) {
          if (!matchesProvider(p, current.provider)) continue
          const m = p.models.find(x => x.id === current.model)
          if (m) { triggerLabel = '模型中心 · ' + p.label + ' ' + m.name; break }
        }
        if (triggerLabel === '模型中心 · 选择模型') {
          triggerLabel = '模型中心 · ' + (current.provider ? current.provider + ' ' : '') + (current.model || '选择模型')
        }
      }

      let body
      if (store.loading) {
        body = h('div', { className: 'umc-empty' }, '正在读取连接器的模型…')
      } else if (query.trim()) {
        const q = query.trim().toLowerCase()
        const hits = []
        for (const p of visibleProviders) for (const m of p.models) {
          if (m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)) hits.push([p, m])
        }
        body = h('div', null,
          h('div', { className: 'umc-group' }, '搜索结果 · ' + hits.length + ' 项（跨全部连接）'),
          hits.length ? hits.map(([p, m], i) => h(Row, {
            key: p.id + ':' + m.id + ':' + i, provider: p, model: m,
            current: isCurrent(p, m), showSource: true, onPick: doPick, t,
          })) : h('div', { className: 'umc-empty' }, '没有匹配的模型'))
      } else if (activeProvider) {
        // 常用 is derived from the channel's current (registered + visible)
        // models, never from raw frequency keys — retired models simply drop out.
        const favs = topFrequent(activeProvider, getFreq, 3)
        const freqMax = favs.length ? favs[0][1] : 1
        body = h('div', null,
          favs.length ? h('div', null,
            h('div', { className: 'umc-group' },
              h('span', { className: 'umc-star' }, '★'), ' ' + activeProvider.label + ' 常用 · 按使用频率'),
            favs.map(([m]) => h(Row, {
              key: 'f:' + m.id, provider: activeProvider, model: m,
              current: isCurrent(activeProvider, m), showFreq: true, freqMax, onPick: doPick, t,
            }))
          ) : null,
          h('div', { className: 'umc-group' }, activeProvider.label + ' · 全部 ' + activeProvider.models.length + ' 个模型'),
          activeProvider.models.length ? activeProvider.models.map(m => h(Row, {
            key: m.id, provider: activeProvider, model: m,
            current: isCurrent(activeProvider, m), onPick: doPick, t,
          })) : h('div', { className: 'umc-empty' },
            activeProvider.signedIn ? '该连接暂无模型' : ('未登录：' + (activeProvider.error || '请先在客户端登录')))
        )
      } else {
        body = h('div', { className: 'umc-empty' }, '没有可用的连接器')
      }

      const popover = open && typeof document !== 'undefined' && document.body
        ? reactDom.createPortal(
            h('div', {
              ref: panelRef, className: 'umc-pop', role: 'dialog', 'aria-label': '统一模型中心',
              style: { left: pos.left + 'px', top: pos.top + 'px' },
              onMouseDown: e => { if (e.target && e.target.closest && e.target.closest('button')) e.preventDefault() },
            },
              h('div', { className: 'umc-search' },
                h('div', { className: 'umc-search-box' },
                  h('span', null, '⌕'),
                  h('input', {
                    value: query, placeholder: '搜索模型…（跨所有连接器）',
                    onChange: e => setQuery(e.target.value),
                  }))),
              h('div', { className: 'umc-tabs' },
                visibleProviders.map(p => h('div', {
                  key: p.id,
                  className: 'umc-tab' + (activeTab === p.id ? ' on' : ''),
                  onMouseEnter: () => { setActiveTab(p.id); setQuery('') },
                  onClick: () => { setActiveTab(p.id); setQuery('') },
                },
                  h('span', { className: 'umc-tdot' }), p.label,
                  h('span', { className: 'umc-cnt' }, String(p.models.length)),
                  h('button', {
                    type: 'button', className: 'umc-refresh',
                    title: t('refresh'), disabled: refreshing === p.id,
                    onMouseDown: e => e.stopPropagation(),
                    onClick: e => { e.stopPropagation(); void doRefresh(p.id) },
                  }, refreshing === p.id ? '…' : '↻')))),
              h(ConnectionStrip, { provider: activeProvider }),
              h('div', { className: 'umc-list' }, body),
              showTeam ? h(TeamModeBar, {
                sessionId, team: teamProjection, modelSelection: modelSelectionProjection,
                locked: props.locked, tTeam,
              }) : null,
              h('div', { className: 'umc-foot' },
                h('span', { className: 'umc-msg' + (notice ? ' ' + notice.kind : '') },
                  notice ? notice.text : '悬停标签切换连接 · 点击模型即切换'),
                h('span', null, busy ? '切换中…' : (activeProvider ? activeProvider.label + ' ' + activeProvider.models.length + ' 个' : '')))
            ),
            document.body)
        : null

      return h('div', { ref: rootRef, 'data-umc-trigger': '', style: { display: 'inline-flex' } },
        h('button', {
          type: 'button', className: 'umc-trigger', 'aria-expanded': open, 'aria-haspopup': 'dialog',
          title: '统一模型中心 · 切换所有已连接平台的模型',
          onMouseDown: e => e.preventDefault(),
          // Opening the popup lands on the provider that actually serves the
          // session's model, instead of a fixed default tab.
          onClick: () => setOpen(o => {
            if (!o) {
              const owner = current && visibleProviders.find(p => matchesProvider(p, current.provider))
              if (owner) setActiveTab(owner.id)
            }
            return !o
          }),
        },
          h('span', { className: 'umc-dot' }),
          h('span', { className: 'umc-label' }, triggerLabel),
          h('span', { className: 'umc-caret' }, '▾')),
        popover,
        updateNotice && typeof document !== 'undefined' && document.body
          ? reactDom.createPortal(
              h(UpdateNotice, { t, updates: updateNotice, onClose: () => setUpdateNotice(null) }),
              document.body)
          : null
      )
    }

    return {
      inject: ['slots', 'modelDirectories', 'locale', 'configForms'],
      apply(ctx) {
        let modelDirectories
        try { modelDirectories = ctx.get('modelDirectories') } catch (e) { modelDirectories = undefined }

        let t = (key) => (LOCALE.zh[key] ?? key)
        let tTeam = undefined
        try {
          ctx.effect(() => ctx.locale.register(LOCALE_NS, LOCALE), 'unified-model-center: locale')
          t = ctx.locale.bind(LOCALE_NS)
          try { tTeam = ctx.locale.bind('agent-team') } catch (e) { tTeam = undefined }
        } catch (e) {
          console.error('[unified-model-center] locale unavailable, using built-in zh:', e)
        }

        // Agent Teams remote endpoint; inject the nested namespace too so the
        // callback fires only after api-remotes has mounted agentTeams.
        getRuntimeRemote = () => {
          try {
            return ctx.get('remote.agentTeams') || (ctx.get('remote') && ctx.get('remote').agentTeams)
          } catch (e) { return undefined }
        }
        try {
          ctx.inject(['remote', 'remote.agentTeams'], (scope) => {
            teamScope = scope
            return () => { teamScope = undefined }
          })
        } catch (e) {
          console.warn('[unified-model-center] agent-team remote unavailable:', e)
        }

        // Own preferences live in localStorage so clicks never wait on the
        // Host config write. The config form is a one-time migration source
        // and an explicit save target via "保存到配置", never a live override.
        try {
          hostForm = ctx.configForms.get(SETTINGS_NS)
          const hostValue = () => clonePrefs(hostForm.getSnapshot().value || {})
          initPrefs(hostValue())
          ctx.effect(() => hostForm.subscribe(() => {
            if (readStoredPrefs() === undefined) initPrefs(hostValue())
          }), 'unified-model-center: prefs migration')
        } catch (e) {
          console.error('[unified-model-center] configForms unavailable:', e)
          initPrefs(undefined)
        }

        // Cross-plugin service: let other settings pages (memory-nodes' compile-model
        // picker) read the model center's filtered available-model list instead of
        // enumerating the host's raw provider routes themselves.
        try {
          const modelCenterService = createModelCenterService(modelDirectories)
          if (typeof ctx.provide === 'function') ctx.provide(MODEL_CENTER_SERVICE, modelCenterService)
          if (typeof window !== 'undefined') {
            window.__dshModelCenter = modelCenterService
            ctx.effect(() => () => {
              if (window.__dshModelCenter === modelCenterService) delete window.__dshModelCenter
            }, 'unified-model-center: model center global')
          }
        } catch (e) {
          console.error('[unified-model-center] model center service unavailable:', e)
        }

        try {
          ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
            name: 'conversation.input.right',
            id: 'unified-model-center',
            order: 95,
            // session-scoped slot: the host passes binding.key (sessionId) as
            // the FIRST positional argument to inject. Capture it here.
            inject: (sessionId) => ({ sessionId, modelDirectories, t, tTeam }),
          }, UnifiedModelControl))
        } catch (e) {
          console.error('[unified-model-center] slot registration failed:', e)
        }

        // Settings page under the gear menu (bottom-left), with a nav icon.
        try {
          const injected = () => ({ t })
          ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NS], () => {
            console.info('[unified-model-center] settings namespace served, registering page')
            return ctx.slots.inject('settings.section', () => {
              const d1 = ctx.slots.register({
                name: 'settings.section', id: 'unified-model-center',
                order: 36, label: () => tr(t, 'nav'), locale: LOCALE_NS, inject: injected,
              }, ModelCenterSettingsPage)
              const d2 = ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
                name: 'settings.section.icon', id: 'unified-model-center', locale: LOCALE_NS,
              }, ({ size }) => h('svg', {
                width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
                stroke: 'currentColor', 'stroke-width': 1.8, 'aria-hidden': 'true',
              },
                h('rect', { x: 3, y: 4, width: 18, height: 5, rx: 2 }),
                h('rect', { x: 3, y: 10, width: 18, height: 5, rx: 2 }),
                h('rect', { x: 3, y: 16, width: 12, height: 4, rx: 2 }),
              )))
              return () => { try { d1() } catch (e) {} try { d2() } catch (e) {} }
              })
          }), 'unified-model-center: settings section')
        } catch (e) {
          console.error('[unified-model-center] settings section failed:', e)
        }
      },
    }
  },
})
