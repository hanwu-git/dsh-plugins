/**
 * @local/skill-manager — browser half.
 *
 * Registers a **技能管理** page in Settings (`settings.section` slot). The page
 * lists every skill the agent can currently invoke, with its name, category and
 * one-line purpose, and deletes user-installed ones on request.
 *
 * All data comes from the Host routes in index.js through same-origin fetch:
 * the browser never decides what is deletable, it only renders the Host's
 * verdict and asks for confirmation.
 */
window.__ModuleLoader__.load({
  id: '@local/skill-manager',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    const NS = 'skillManager'
    const LIST_PATH = '/skill-manager/list'
    const REMOVE_PATH = '/skill-manager/remove'
    const DETAIL_PATH = '/skill-manager/detail'
    const SUMMARIZE_PATH = '/skill-manager/summarize'
    const MODELS_PATH = '/skill-manager/models'
    const README_PATH = '/skill-manager/readme'
    const CACHE_PATH = '/skill-manager/cache'
    /** Where the chosen summary model is remembered. */
    const ROUTE_KEY = 'skill-manager:summary-route:v1'

    const zh = {
      nav: '技能管理',
      title: '技能管理',
      subtitle: '这里列出当前 DSH 能调用的全部技能。用户安装的技能可以直接删除。',
      loading: '正在读取技能列表…',
      loadFailed: '读取失败：{message}',
      retry: '重试',
      refresh: '刷新',
      search: '搜索技能名或说明…',
      filterAll: '全部类别',
      filterOnlyDeletable: '只看可删除',
      clearFilters: '清除筛选',
      sortLabel: '排序',
      sortCategory: '按类别',
      sortName: '按名称',
      sortDeletable: '按可删除',
      sortDeletableFirst: '可删除优先',
      sortReadOnlyFirst: '不可删除优先',
      sortAsc: '升序',
      sortDesc: '降序',
      shown: '显示 {shown} / {total}',
      noMatchHint: '换个关键词，或清除筛选条件。',
      expand: '展开详情',
      collapse: '收起详情',
      genSummary: '生成中文概括',
      summarizing: '正在生成…',
      detailSummary: '中文概括',
      detailOriginal: '原始说明',
      detailBody: '技能正文（SKILL.md）',
      summaryFailed: '中文概括生成失败（{name}）：{message}',
      modelLabel: '概括模型',
      modelAuto: '自动选择',
      modelNone: '未连接模型',
      modelHint: '中文概括由这个模型生成',
      diag: '检查模型',
      diagOk: '模型可用：{provider} / {model}（来源：{source}）',
      diagFail: '模型不可用：{message}',
      diagStale: '插件服务端还是旧版本，请重启 DSH 后再试。',
      help: '使用说明',
      helpTitle: '技能管理 · 使用说明',
      helpClose: '关闭',
      cacheHint: '已翻译的中文概括会保存在本地，重启后不再重复翻译；点击清空可强制重新生成',
      cacheClear: '清空译文缓存（{n}）',
      cacheCleared: '译文缓存已清空，下次会重新翻译。',
      total: '共 {n} 个技能',
      deletableCount: '其中 {n} 个可删除',
      incomplete: '技能发现未完成，列表可能不全；稍后刷新重试。',
      empty: '没有匹配的技能。',
      emptyAll: '当前没有任何技能。',
      colName: '技能',
      colCategory: '类别',
      colDesc: '功能说明',
      colAction: '操作',
      catUser: '用户安装',
      catProject: '项目级',
      catCustom: '自定义目录',
      catPlugin: '插件提供',
      catBundled: '内置',
      catUnknown: '未知',
      delete: '删除',
      deleting: '删除中…',
      readOnly: '不可删除',
      confirmTitle: '删除技能「{name}」？',
      confirmBody: '将删除目录 {dir}，其中所有文件与子目录会一并移除。此操作不可撤销。',
      confirmYes: '确认删除',
      confirmNo: '取消',
      deleteDone: '已删除「{name}」',
      deleteFailed: '删除失败：{message}',
      dismiss: '知道了',
      modelOnly: '仅模型可调用',
      userOnly: '仅手动调用',
      noDesc: '（无说明）',
      pathLabel: '目录',
      rootsTitle: '用户技能目录',
    }

    const en = {
      nav: 'Skills',
      title: 'Skills',
      subtitle: 'Every skill this DSH instance can invoke. Skills you installed can be deleted here.',
      loading: 'Reading the skill catalog…',
      loadFailed: 'Could not load: {message}',
      retry: 'Retry',
      refresh: 'Refresh',
      search: 'Search name or description…',
      filterAll: 'All categories',
      filterOnlyDeletable: 'Deletable only',
      clearFilters: 'Clear filters',
      sortLabel: 'Sort',
      sortCategory: 'Category',
      sortName: 'Name',
      sortDeletable: 'Deletable',
      sortDeletableFirst: 'deletable first',
      sortReadOnlyFirst: 'read-only first',
      sortAsc: 'Ascending',
      sortDesc: 'Descending',
      shown: 'Showing {shown} / {total}',
      noMatchHint: 'Try another keyword, or clear the filters.',
      expand: 'Show details',
      collapse: 'Hide details',
      genSummary: 'Generate Chinese summary',
      summarizing: 'Generating…',
      detailSummary: 'Chinese summary',
      detailOriginal: 'Original description',
      detailBody: 'Skill body (SKILL.md)',
      summaryFailed: 'Chinese summary failed ({name}): {message}',
      modelLabel: 'Summary model',
      modelAuto: 'Automatic',
      modelNone: 'No model connected',
      modelHint: 'This model writes the Chinese summaries',
      diag: 'Check model',
      diagOk: 'Model ready: {provider} / {model} (source: {source})',
      diagFail: 'Model unavailable: {message}',
      diagStale: 'The plugin server is still an older build. Restart DSH and try again.',
      help: 'Help',
      helpTitle: 'Skill manager · Help',
      helpClose: 'Close',
      cacheHint: 'Translated summaries are stored locally and are not re-translated after a restart. Clear to force regeneration.',
      cacheClear: 'Clear summary cache ({n})',
      cacheCleared: 'Summary cache cleared; the next pass will translate again.',
      total: '{n} skills',
      deletableCount: '{n} deletable',
      incomplete: 'Skill discovery did not finish; the list may be incomplete. Refresh to retry.',
      empty: 'No skill matches.',
      emptyAll: 'There are no skills.',
      colName: 'Skill',
      colCategory: 'Category',
      colDesc: 'Purpose',
      colAction: 'Action',
      catUser: 'Installed',
      catProject: 'Project',
      catCustom: 'Custom root',
      catPlugin: 'Plugin',
      catBundled: 'Built-in',
      catUnknown: 'Unknown',
      delete: 'Delete',
      deleting: 'Deleting…',
      readOnly: 'Read-only',
      confirmTitle: 'Delete the skill “{name}”?',
      confirmBody: 'This removes {dir} and everything inside it. It cannot be undone.',
      confirmYes: 'Delete',
      confirmNo: 'Cancel',
      deleteDone: 'Deleted “{name}”',
      deleteFailed: 'Delete failed: {message}',
      dismiss: 'Dismiss',
      modelOnly: 'Model only',
      userOnly: 'Manual only',
      noDesc: '(no description)',
      pathLabel: 'Directory',
      rootsTitle: 'User skill roots',
    }

    let t = key => (zh[key] !== undefined ? zh[key] : key)

    /** Interpolate `{name}` placeholders in a localized string. */
    function fmt(key, vars) {
      const template = t(key)
      if (!vars) return template
      return template.replace(/\{(\w+)\}/g, (whole, name) =>
        vars[name] === undefined ? whole : String(vars[name]))
    }

    const CATEGORY_LABEL = {
      user: 'catUser',
      project: 'catProject',
      custom: 'catCustom',
      plugin: 'catPlugin',
      bundled: 'catBundled',
      unknown: 'catUnknown',
    }

    /** Display order for categories: the ones a user acts on first come first. */
    const CATEGORY_RANK = {
      user: 0,
      project: 1,
      custom: 2,
      plugin: 3,
      bundled: 4,
      unknown: 5,
    }

    const styles = {
      wrap: { padding: '4px 2px 24px', display: 'flex', flexDirection: 'column', gap: 14 },
      head: { display: 'flex', flexDirection: 'column', gap: 4 },
      headRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
      /* The "?" affordance: small, circular, quiet until hovered. */
      /* A button for a rare, secondary action: readable but visually quiet. */
      btnQuiet: {
        padding: '5px 10px', fontSize: 12, cursor: 'pointer', borderRadius: 6,
        color: 'var(--dsw-alias-label-secondary, #a0a0a8)',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l1, #2c2c31)',
      },
      helpBtn: {
        flex: '0 0 auto', width: 22, height: 22, lineHeight: '20px', padding: 0,
        fontSize: 13, fontWeight: 600, textAlign: 'center', cursor: 'pointer',
        borderRadius: '50%',
        color: 'var(--dsw-alias-label-secondary, #a0a0a8)',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l2, #3a3a40)',
      },
      /* The README panel: a full overlay so long text has room to scroll. */
      helpOverlay: {
        position: 'fixed', inset: 0, zIndex: 60,
        background: 'rgba(0,0,0,.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
      },
      helpPanel: {
        display: 'flex', flexDirection: 'column',
        width: 'min(760px, 100%)', maxHeight: '80vh',
        borderRadius: 12, overflow: 'hidden',
        background: 'var(--dsw-alias-bg-layer-1, #1b1b1f)',
        border: '1px solid var(--dsw-alias-border-l2, #3a3a40)',
        boxShadow: '0 18px 48px rgba(0,0,0,.5)',
      },
      helpHead: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
        padding: '12px 16px',
        borderBottom: '1px solid var(--dsw-alias-border-l2, #3a3a40)',
      },
      helpBody: {
        padding: '4px 16px 16px', overflowY: 'auto',
        fontSize: 12.5, lineHeight: 1.7,
        color: 'var(--dsw-alias-label-primary, #f2f2f5)',
      },
      title: { margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      subtitle: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 },
      toolbar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      search: {
        flex: '1 1 220px', minWidth: 180, padding: '6px 10px', fontSize: 13,
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 6, outline: 'none',
      },
      btn: {
        padding: '6px 12px', fontSize: 13, cursor: 'pointer', borderRadius: 6,
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l2)',
      },
      btnDanger: {
        padding: '4px 10px', fontSize: 12, cursor: 'pointer', borderRadius: 6,
        color: 'var(--dsw-alias-state-error-primary)',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-state-error-primary)',
      },
      btnDisabled: { opacity: 0.5, cursor: 'not-allowed' },
      meta: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      select: {
        padding: '6px 8px', fontSize: 12.5, cursor: 'pointer', borderRadius: 6,
        color: 'var(--dsw-alias-label-primary, #f2f2f5)',
        background: 'var(--dsw-alias-bg-layer-2, #202024)',
        border: '1px solid var(--dsw-alias-border-l2, #3a3a40)', outline: 'none',
      },
      toggle: {
        display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 10px',
        fontSize: 12.5, cursor: 'pointer', borderRadius: 6,
        color: 'var(--dsw-alias-label-primary, #f2f2f5)',
        background: 'var(--dsw-alias-bg-layer-2, #202024)',
        border: '1px solid var(--dsw-alias-border-l2, #3a3a40)', userSelect: 'none',
      },
      toggleOn: {
        display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 10px',
        fontSize: 12.5, cursor: 'pointer', borderRadius: 6,
        color: 'var(--dsw-alias-label-primary, #f2f2f5)',
        background: 'var(--dsw-alias-bg-layer-3, rgba(47,111,224,.18))',
        border: '1px solid var(--dsw-alias-brand-primary, #2f6fe0)',
        userSelect: 'none',
      },
      thButton: {
        display: 'inline-flex', alignItems: 'center', gap: 4,
        padding: 0, margin: 0, font: 'inherit', cursor: 'pointer',
        color: 'inherit', background: 'transparent', border: 'none',
      },
      sortMark: { fontSize: 10, opacity: 0.75 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
      th: {
        textAlign: 'left', padding: '8px 10px', fontWeight: 600, fontSize: 12,
        color: 'var(--dsw-alias-label-secondary)',
        borderBottom: '1px solid var(--dsw-alias-border-l2)',
        whiteSpace: 'nowrap',
      },
      td: {
        padding: '8px 10px', verticalAlign: 'top',
        borderBottom: '1px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-primary)',
      },
      name: { fontWeight: 600, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5 },
      tag: {
        display: 'inline-block', padding: '1px 7px', fontSize: 11, borderRadius: 999,
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap',
      },
      flag: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginLeft: 6 },
      desc: { fontSize: 12.5, lineHeight: 1.55, color: 'var(--dsw-alias-label-primary)' },
      /* The Chinese one-liner: the row's headline, so it reads first. */
      descZh: {
        fontSize: 12.5, lineHeight: 1.55, color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500, marginBottom: 3,
      },
      /* The original description, shown smaller under the Chinese line. */
      descOriginal: {
        fontSize: 11.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)',
        marginTop: 2,
      },
      /* The clickable "expand" affordance under the description. */
      expandBtn: {
        marginTop: 4, padding: 0, font: 'inherit', fontSize: 11.5, cursor: 'pointer',
        color: 'var(--dsw-alias-brand-primary, #2f6fe0)', background: 'transparent',
        border: 'none', textDecoration: 'underline',
      },
      detailBox: {
        marginTop: 8, padding: '10px 12px', borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-2, #202024)',
        border: '1px solid var(--dsw-alias-border-l2, #3a3a40)',
        maxHeight: 320, overflowY: 'auto',
      },
      detailLabel: {
        fontSize: 11, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)',
        marginBottom: 4, display: 'block',
      },
      detailBody: {
        fontSize: 12, lineHeight: 1.65, color: 'var(--dsw-alias-label-primary)',
        whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0,
      },
      path: {
        display: 'block', marginTop: 3, fontSize: 11,
        color: 'var(--dsw-alias-label-secondary)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        wordBreak: 'break-all',
      },
      notice: {
        padding: '8px 12px', fontSize: 12.5, borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6,
      },
      noticeError: {
        padding: '8px 12px', fontSize: 12.5, borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-state-error-primary)',
        color: 'var(--dsw-alias-state-error-primary)', lineHeight: 1.6,
      },
      overlay: {
        position: 'fixed', inset: 0, zIndex: 60, display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,0.45)',
      },
      dialog: {
        width: 'min(480px, calc(100vw - 32px))', padding: 18, borderRadius: 10,
        background: 'var(--dsw-alias-bg-primary)',
        border: '1px solid var(--dsw-alias-border-l2)',
        boxShadow: '0 12px 40px rgba(0,0,0,0.28)',
        display: 'flex', flexDirection: 'column', gap: 12,
      },
      dialogTitle: { margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      dialogBody: { fontSize: 13, lineHeight: 1.65, color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-word' },
      dialogRow: { display: 'flex', justifyContent: 'flex-end', gap: 8 },
    }

    async function postJson(path, body) {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok) {
        const message = payload && payload.message ? payload.message : `HTTP ${response.status}`
        const error = new Error(message)
        error.code = payload && payload.code ? payload.code : ''
        throw error
      }
      return payload
    }

    /**
     * Whether a row matches the text query (name, description, whenToUse).
     * @param row - one catalog row.
     * @param query - raw query text; blank matches everything.
     * @returns whether the row matches.
     */
    function matchesQuery(row, query) {
      const needle = String(query || '').trim().toLowerCase()
      if (!needle) return true
      const name = String(row && row.name ? row.name : '').toLowerCase()
      const description = String(row && row.description ? row.description : '').toLowerCase()
      const whenToUse = String(row && row.whenToUse ? row.whenToUse : '').toLowerCase()
      return name.includes(needle) || description.includes(needle) || whenToUse.includes(needle)
    }

    /**
     * Compare two rows for a sort key.
     *
     * The direction applies to the *group* only: rows inside one group always
     * keep their ascending name order, otherwise a descending sort would read
     * as random noise inside each category. `deletable` is written so that
     * ascending means "read-only first", which is why the caller flips the
     * group delta instead of the whole comparison.
     *
     * @param a - left row.
     * @param b - right row.
     * @param sortKey - 'category' | 'name' | 'deletable'.
     * @param direction - 1 for ascending, -1 for descending.
     * @returns a negative, zero, or positive number.
     */
    function compareRows(a, b, sortKey, direction) {
      const dir = direction === -1 ? -1 : 1
      const nameA = String(a && a.name ? a.name : '')
      const nameB = String(b && b.name ? b.name : '')
      if (sortKey === 'category') {
        const delta = (CATEGORY_RANK[a && a.category] ?? 99) - (CATEGORY_RANK[b && b.category] ?? 99)
        return delta !== 0 ? delta * dir : nameA.localeCompare(nameB)
      }
      if (sortKey === 'deletable') {
        // Ascending = read-only first, so a deletable row sorts after.
        const delta = Number(Boolean(a && a.deletable)) - Number(Boolean(b && b.deletable))
        return delta !== 0 ? delta * dir : nameA.localeCompare(nameB)
      }
      return nameA.localeCompare(nameB) * dir
    }

    /**
     * Apply filter and sort state to the catalog rows.
     *
     * @param rows - the full catalog.
     * @param view - { query, category, onlyDeletable, sortKey, sortDir }.
     * @returns a new array; the input is never mutated.
     */
    function selectRows(rows, view) {
      const state = view || {}
      const category = state.category === undefined ? 'all' : state.category
      const sortKey = state.sortKey || 'category'
      const direction = state.sortDir === 'desc' ? -1 : 1
      const matched = (Array.isArray(rows) ? rows : []).filter(row => {
        if (category !== 'all' && (!row || row.category !== category)) return false
        if (state.onlyDeletable && !(row && row.deletable)) return false
        return matchesQuery(row, state.query)
      })
      return matched.sort((a, b) => compareRows(a, b, sortKey, direction))
    }

    /**
     * The categories actually present in the catalog, in display order.
     *
     * A row whose category is not one of the known keys is reported under
     * `unknown`, matching how the row itself is labelled.
     *
     * @param rows - the full catalog.
     * @returns the present category keys.
     */
    function presentCategories(rows) {
      const known = new Set(Object.keys(CATEGORY_RANK))
      const seen = new Set()
      for (const row of Array.isArray(rows) ? rows : []) {
        const key = row && row.category
        seen.add(known.has(key) ? key : 'unknown')
      }
      return Object.keys(CATEGORY_RANK).filter(key => seen.has(key))
    }

    /**
     * Whether any filter narrows the list. Sorting alone does not count.
     * @param view - filter state.
     * @returns whether a filter is active.
     */
    function isFiltering(view) {
      const state = view || {}
      return String(state.query || '').trim() !== '' ||
        (state.category !== undefined && state.category !== 'all') ||
        Boolean(state.onlyDeletable)
    }

    function SkillManagerPage() {
      const [rows, setRows] = useState([])
      const [roots, setRoots] = useState([])
      const [complete, setComplete] = useState(true)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [query, setQuery] = useState('')
      const [categoryFilter, setCategoryFilter] = useState('all')
      const [onlyDeletable, setOnlyDeletable] = useState(false)
      const [sortKey, setSortKey] = useState('category')
      const [sortDir, setSortDir] = useState('asc')
      const [pending, setPending] = useState(null)
      // Which row's detail panel is open, and the detail/summary payloads that
      // have been fetched so far. Both are keyed by skill name.
      const [expanded, setExpanded] = useState('')
      const [details, setDetails] = useState({})
      const [detailBusy, setDetailBusy] = useState('')
      // Chinese summaries generated in this session, keyed by skill name. The
      // Host cache means a restart re-reads them without a model call.
      const [summaries, setSummaries] = useState({})
      const [summarizing, setSummarizing] = useState(false)
      // The model that writes summaries. Kept in localStorage so the choice
      // survives a reload; empty means "let the Host pick".
      const [route, setRoute] = useState(() => {
        try {
          const raw = window.localStorage.getItem(ROUTE_KEY)
          const parsed = raw ? JSON.parse(raw) : null
          if (parsed && typeof parsed.provider === 'string' && typeof parsed.model === 'string') return parsed
        } catch { /* ignore a corrupt entry */ }
        return { provider: '', model: '' }
      })
      const [modelGroups, setModelGroups] = useState([])
      const [modelNote, setModelNote] = useState('')
      const [diagnosing, setDiagnosing] = useState(false)
      // The README panel behind the "?" button. Fetched on first open and kept,
      // so reopening is instant.
      const [helpOpen, setHelpOpen] = useState(false)
      const [readme, setReadme] = useState('')
      const [readmeNote, setReadmeNote] = useState('')
      const [readmeBusy, setReadmeBusy] = useState(false)
      /** How many summaries the Host has cached on disk. */
      const [cacheCount, setCacheCount] = useState(-1)
      const [busyName, setBusyName] = useState('')
      const [banner, setBanner] = useState(null)

      /** Read how many summaries are cached on disk. */
      const refreshCacheCount = useCallback(async () => {
        try {
          const data = await postJson(CACHE_PATH, {})
          setCacheCount(typeof data.count === 'number' ? data.count : -1)
        } catch {
          setCacheCount(-1)
        }
      }, [])

      /** Drop every cached summary, so the next pass retranslates from scratch. */
      const clearCache = useCallback(async () => {
        try {
          await postJson(CACHE_PATH, { action: 'clear' })
          setCacheCount(0)
          setSummaries({})
          setBanner({ kind: 'ok', text: t('cacheCleared') })
        } catch (failure) {
          setBanner({ kind: 'error', text: String(failure && failure.message ? failure.message : failure) })
        }
      }, [])

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          const data = await postJson(LIST_PATH, {})
          setRows(Array.isArray(data.rows) ? data.rows : [])
          setRoots(Array.isArray(data.roots) ? data.roots : [])
          setComplete(data.complete !== false)
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setLoading(false)
        }
        // The cache count drives whether the clear button is offered at all.
        refreshCacheCount()
      }, [refreshCacheCount])

      useEffect(() => { load() }, [load])

      /** Load the model catalog once, so the page can offer a route picker. */
      useEffect(() => {
        let cancelled = false
        ;(async () => {
          try {
            const data = await postJson(MODELS_PATH, {})
            if (cancelled) return
            setModelGroups(Array.isArray(data.groups) ? data.groups : [])
            setModelNote(typeof data.note === 'string' ? data.note : '')
          } catch (failure) {
            if (!cancelled) setModelNote(failure.message || String(failure))
          }
        })()
        return () => { cancelled = true }
      }, [])

      /** Remember the chosen route so a reload keeps using the same model. */
      const chooseRoute = useCallback((next) => {
        setRoute(next)
        try {
          window.localStorage.setItem(ROUTE_KEY, JSON.stringify(next))
        } catch { /* a blocked storage must not break the page */ }
      }, [])
      /* Filtering: text query + category + deletable-only. Sorting: column + direction. */
      const filtered = useMemo(
        () => selectRows(rows, { query, category: categoryFilter, onlyDeletable, sortKey, sortDir }),
        [rows, query, categoryFilter, onlyDeletable, sortKey, sortDir],
      )

      /** Toggle direction when the same column is clicked; otherwise start ascending. */
      const toggleSort = useCallback((key) => {
        if (sortKey === key) {
          setSortDir(sortDir === 'asc' ? 'desc' : 'asc')
        } else {
          setSortKey(key)
          setSortDir('asc')
        }
      }, [sortKey, sortDir])

      const deletableCount = useMemo(() => rows.filter(row => row.deletable).length, [rows])

      /** Categories present in the current data, so the filter never offers an empty option. */
      const categoryOptions = useMemo(
        () => presentCategories(rows).map(key => ({ key, label: t(CATEGORY_LABEL[key] || 'catUnknown') })),
        [rows],
      )

      const filtering = isFiltering({ query, category: categoryFilter, onlyDeletable })

      /** Open or close one row's detail panel, fetching the body on first open. */
      const toggleDetail = useCallback(async (row) => {
        if (expanded === row.name) {
          setExpanded('')
          return
        }
        setExpanded(row.name)
        if (details[row.name] !== undefined) return
        setDetailBusy(row.name)
        try {
          const data = await postJson(DETAIL_PATH, { name: row.name })
          setDetails(current => ({ ...current, [row.name]: data }))
        } catch (failure) {
          setDetails(current => ({
            ...current,
            [row.name]: { ok: false, note: failure.message || String(failure) },
          }))
        } finally {
          setDetailBusy('')
        }
      }, [expanded, details])

      /**
       * Fill in the Chinese summaries the list is missing.
       *
       * Runs in small batches rather than one big request: a single batch of 40
       * skills can take minutes and leaves the table stuck on "generating".
       * Each batch updates the table as it lands, so rows fill in progressively.
       */
      const fillSummaries = useCallback(async (targets) => {
        const names = targets
          .filter(row => row.needsSummary && summaries[row.name] === undefined && !row.summaryZh)
          .map(row => row.name)
        if (names.length === 0) return
        setSummarizing(true)
        const BATCH = 4
        try {
          for (let i = 0; i < names.length; i += BATCH) {
            const slice = names.slice(i, i + BATCH)
            let results = {}
            try {
              const data = await postJson(SUMMARIZE_PATH, { names: slice, route })
              results = data && data.results ? data.results : {}
            } catch (failure) {
              // One failed batch must not abandon the rest.
              for (const name of slice) results[name] = { ok: false, code: 'request-failed', reason: String(failure && failure.message ? failure.message : failure) }
            }
            setSummaries(current => {
              const next = { ...current }
              for (const name of slice) {
                const value = results[name]
                // `deferred` means the Host ran out of time budget, not that the
                // row is unsummarizable: leave it unset so the next pass retries
                // it instead of writing an empty result that sticks.
                if (value && value.code === 'deferred') continue
                next[name] = value && value.ok && typeof value.summaryZh === 'string' ? value.summaryZh : ''
              }
              return next
            })
            // Surface why a summary was not produced: a misconfigured model
            // route must be visible, not silently swallowed.
            const firstFailure = slice
              .map(name => [name, results[name]])
              .find(([, value]) => value && value.ok === false && value.code !== 'deferred')
            if (firstFailure) {
              const [failedName, value] = firstFailure
              setBanner({
                kind: 'error',
                text: fmt('summaryFailed', {
                  name: failedName,
                  message: `${value.code || 'failed'}${value.reason ? ` — ${value.reason}` : ''}`,
                }),
              })
              // A route-level failure would repeat for every remaining batch;
              // stop here and let the user fix the model choice.
              if (value.code === 'no-model' || value.code === 'no-providers'
                || value.code === 'no-llm-service' || value.code === 'model-failed'
                || value.code === 'timeout') {
                break
              }
            }
          }
        } finally {
          setSummarizing(false)
        }
      }, [summaries, route])

      /** The text the description column shows for one row. */
      const summaryFor = useCallback((row) => {
        const generated = summaries[row.name]
        if (typeof generated === 'string' && generated !== '') return generated
        if (typeof row.summaryZh === 'string' && row.summaryZh !== '') return row.summaryZh
        return ''
      }, [summaries])

      /**
       * Fill in every missing Chinese summary once the list has loaded.
       *
       * Runs after `summaryFor` exists, and re-runs only when the set of rows
       * needing a summary actually changes — otherwise filling one batch would
       * immediately schedule another. A row the Host reports as already Chinese
       * is skipped there, so this never calls the model for it.
       */
      const pendingSummaries = useMemo(() => {
        return rows
          .filter(row => row.needsSummary && summaries[row.name] === undefined && !row.summaryZh)
          .map(row => row.name)
          .join('\u0000')
      }, [rows, summaries])

      // Guard against re-entering while a pass is running: `fillSummaries` is
      // rebuilt whenever `summaries` changes, and without this the effect would
      // start a second pass on every batch that lands.
      const summaryPassRef = useRef(false)
      // A row the Host keeps deferring must not be retried forever: after a few
      // passes it is written off, so the table settles instead of looping.
      const summaryTriesRef = useRef(0)
      useEffect(() => {
        if (pendingSummaries === '' || summarizing || summaryPassRef.current) return
        if (summaryTriesRef.current >= 6) return
        summaryTriesRef.current += 1
        summaryPassRef.current = true
        const names = pendingSummaries.split('\u0000').slice(0, 12)
        Promise.resolve(fillSummaries(rows.filter(row => names.includes(row.name))))
          .finally(() => { summaryPassRef.current = false })
      }, [pendingSummaries, summarizing, rows, fillSummaries])


      /** Open the help panel, fetching the README the first time. */
      const openHelp = useCallback(async () => {
        setHelpOpen(true)
        if (readme !== '' || readmeBusy) return
        setReadmeBusy(true)
        try {
          const data = await postJson(README_PATH, {})
          setReadme(typeof data.markdown === 'string' ? data.markdown : '')
          setReadmeNote(typeof data.note === 'string' ? data.note : '')
        } catch (failure) {
          setReadmeNote(String(failure && failure.message ? failure.message : failure))
        } finally {
          setReadmeBusy(false)
        }
      }, [readme, readmeBusy])

      /** Ask the Host which model it would use, without calling the model. */
      const diagnose = useCallback(async () => {
        setDiagnosing(true)
        try {
          const data = await postJson(SUMMARIZE_PATH, { dryRun: true, route })
          if (data && data.ok) {
            const sourceLabel = {
              page: '页面所选',
              config: '插件配置',
              'default-selection': '当前默认模型',
              'first-available': '第一个可用渠道',
            }[data.source] || data.source || ''
            setBanner({
              kind: 'ok',
              text: fmt('diagOk', { provider: data.provider, model: data.model, source: sourceLabel }),
            })
          } else {
            setBanner({
              kind: 'error',
              text: fmt('diagFail', {
                message: `${(data && data.code) || 'unknown'}${data && data.reason ? ` — ${data.reason}` : ''}`,
              }),
            })
          }
        } catch (failure) {
          const raw = String(failure && failure.message ? failure.message : failure)
          // A 400 saying a name is required means the Host is an older build
          // that checks the name before honouring dryRun. Say so plainly rather
          // than repeating a validation error that reads like a real fault.
          const stale = raw.includes('name or names is required')
          setBanner({
            kind: 'error',
            text: stale
              ? t('diagStale')
              : fmt('diagFail', { message: raw }),
          })
        } finally {
          setDiagnosing(false)
        }
      }, [route])

      const confirmDelete = useCallback(async () => {
        if (!pending) return
        const target = pending
        setBusyName(target.name)
        try {
          const result = await postJson(REMOVE_PATH, { name: target.name })
          setPending(null)
          const suffix = result && typeof result.files === 'number'
            ? ` · ${result.files} files, ${result.dirs} dirs`
            : ''
          setBanner({ kind: 'ok', text: fmt('deleteDone', { name: target.name }) + suffix })
          await load()
        } catch (failure) {
          setPending(null)
          setBanner({ kind: 'error', text: fmt('deleteFailed', { message: failure.message }) })
        } finally {
          setBusyName('')
        }
      }, [pending, load])

      /* header */
      /* header — the "?" sits at the far right of the title row */
      const header = h('div', { style: styles.head },
        h('div', { style: styles.headRow },
          h('h2', { style: styles.title }, t('title')),
          h('button', {
            style: styles.helpBtn,
            title: t('help'),
            'aria-label': t('help'),
            onClick: openHelp,
          }, '?'),
        ),
        h('p', { style: styles.subtitle }, t('subtitle')),
      )

      /* toolbar: search, category filter, deletable-only, sort, refresh */
      const toolbar = h('div', { style: styles.toolbar },
        h('input', {
          style: styles.search,
          type: 'search',
          value: query,
          placeholder: t('search'),
          onChange: event => setQuery(event.target.value),
        }),
        h('select', {
          className: 'sm-select',
          style: styles.select,
          value: categoryFilter,
          title: t('sortCategory'),
          onChange: event => setCategoryFilter(event.target.value),
        },
        h('option', { value: 'all' }, t('filterAll')),
        ...categoryOptions.map(option => h('option', { key: option.key, value: option.key }, option.label)),
        ),
        h('label', {
          style: onlyDeletable ? styles.toggleOn : styles.toggle,
          title: t('filterOnlyDeletable'),
        },
        h('input', {
          type: 'checkbox',
          checked: onlyDeletable,
          onChange: event => setOnlyDeletable(event.target.checked),
          style: { margin: 0, cursor: 'pointer' },
        }),
        t('filterOnlyDeletable'),
        ),
        h('select', {
          className: 'sm-select',
          style: styles.select,
          value: `${sortKey}:${sortDir}`,
          title: t('sortLabel'),
          onChange: event => {
            const [key, direction] = event.target.value.split(':')
            setSortKey(key)
            setSortDir(direction)
          },
        },
        h('option', { value: 'category:asc' }, `${t('sortCategory')} ↑`),
        h('option', { value: 'category:desc' }, `${t('sortCategory')} ↓`),
        h('option', { value: 'name:asc' }, `${t('sortName')} A→Z`),
        h('option', { value: 'name:desc' }, `${t('sortName')} Z→A`),
        h('option', { value: 'deletable:desc' }, `${t('sortDeletable')}：${t('sortDeletableFirst')}`),
        h('option', { value: 'deletable:asc' }, `${t('sortDeletable')}：${t('sortReadOnlyFirst')}`),
        ),
        // Which model writes the Chinese summaries. Listing it explicitly beats
        // guessing "the first provider": a profile usually has several channels
        // and only some are logged in.
        h('select', {
          className: 'sm-select',
          style: styles.select,
          value: route.provider && route.model ? `${route.provider}/${route.model}` : '',
          title: t('modelHint'),
          onChange: event => {
            const value = event.target.value
            if (value === '') {
              chooseRoute({ provider: '', model: '' })
              return
            }
            const cut = value.indexOf('/')
            chooseRoute({ provider: value.slice(0, cut), model: value.slice(cut + 1) })
          },
        },
        h('option', { value: '' }, t('modelAuto')),
        ...modelGroups.flatMap(group => {
          if (group.models.length === 0) return []
          return group.models.map(model => h('option', {
            key: `${group.id}/${model.id}`,
            value: `${group.id}/${model.id}`,
          }, `${group.label} · ${model.name}`))
        }),
        ),
        h('button', {
          style: styles.btn,
          disabled: diagnosing,
          title: t('modelHint'),
          onClick: diagnosing ? undefined : diagnose,
        }, diagnosing ? t('loading') : t('diag')),
        filtering
          ? h('button', {
            style: styles.btn,
            onClick: () => { setQuery(''); setCategoryFilter('all'); setOnlyDeletable(false) },
          }, t('clearFilters'))
          : null,
        h('span', { style: styles.meta },
          filtering
            ? fmt('shown', { shown: filtered.length, total: rows.length })
            : `${fmt('total', { n: rows.length })} · ${fmt('deletableCount', { n: deletableCount })}`),
        h('button', {
          style: { ...styles.btn, ...(loading ? styles.btnDisabled : {}) },
          onClick: loading ? undefined : load,
          disabled: loading,
        }, loading ? t('loading') : t('refresh')),
        // Clearing the cache is a deliberate, rarely wanted action: keep it
        // quiet, and only offer it once there is something to clear.
        cacheCount > 0
          ? h('button', {
            style: styles.btnQuiet,
            title: t('cacheHint'),
            onClick: clearCache,
          }, fmt('cacheClear', { n: cacheCount }))
          : null,
      )

      /* banners */
      const banners = []
      if (banner) {
        banners.push(h('div', {
          key: 'banner',
          style: banner.kind === 'error' ? styles.noticeError : styles.notice,
        },
        h('span', null, banner.text),
        h('button', {
          style: { ...styles.btn, marginLeft: 10, padding: '2px 8px', fontSize: 12 },
          onClick: () => setBanner(null),
        }, t('dismiss')),
        ))
      }
      if (!complete && !loading) {
        banners.push(h('div', { key: 'incomplete', style: styles.notice }, t('incomplete')))
      }
      if (error) {
        banners.push(h('div', { key: 'error', style: styles.noticeError },
          h('span', null, fmt('loadFailed', { message: error })),
          h('button', {
            style: { ...styles.btn, marginLeft: 10, padding: '2px 8px', fontSize: 12 },
            onClick: load,
          }, t('retry')),
        ))
      }

      /* table */
      let body
      if (loading && rows.length === 0) {
        body = h('div', { style: styles.notice }, t('loading'))
      } else if (filtered.length === 0) {
        body = h('div', { style: styles.notice },
          rows.length === 0 ? t('emptyAll') : `${t('empty')} ${t('noMatchHint')}`)
      } else {
        /** A clickable header that sorts by its column and shows the current direction. */
        const sortableHead = (key, label) => h('th', { style: styles.th },
          h('button', {
            type: 'button',
            style: styles.thButton,
            onClick: () => toggleSort(key),
            title: t('sortLabel'),
          },
          label,
          sortKey === key
            ? h('span', { style: styles.sortMark }, sortDir === 'asc' ? '▲' : '▼')
            : null,
          ),
        )
        const headRow = h('tr', null,
          sortableHead('name', t('colName')),
          sortableHead('category', t('colCategory')),
          h('th', { style: styles.th }, t('colDesc')),
          sortableHead('deletable', t('colAction')),
        )
        /**
         * The description cell: Chinese one-liner, the original text under it,
         * and an expandable panel with the full SKILL.md.
         */
        const describeCell = (row) => {
          const zh = summaryFor(row)
          const original = row.description || ''
          const open = expanded === row.name
          const detail = details[row.name]
          // Show the original separately only when a Chinese line sits above it
          // and the two are not the same text.
          const showOriginal = zh !== '' && original !== '' && zh !== original
          const parts = []

          if (zh) {
            parts.push(h('div', { key: 'zh', style: styles.descZh }, zh))
          }
          if (original && (!zh || showOriginal)) {
            parts.push(h('div', { key: 'orig', style: zh ? styles.descOriginal : styles.desc },
              original.length > 300 ? `${original.slice(0, 300)}…` : original))
          }
          if (!zh && !original) {
            parts.push(h('div', { key: 'none', style: styles.desc }, t('noDesc')))
          }
          if (row.whenToUse) {
            parts.push(h('div', { key: 'when', style: styles.descOriginal }, row.whenToUse))
          }
          // A row whose summary is still missing offers the button; a row that
          // is already Chinese, or whose summary failed, does not nag.
          if (!zh && row.needsSummary) {
            parts.push(h('button', {
              key: 'gen',
              style: styles.expandBtn,
              disabled: summarizing,
              onClick: () => fillSummaries([row]),
            }, summarizing ? t('summarizing') : t('genSummary')))
          }

          parts.push(h('button', {
            key: 'toggle',
            style: styles.expandBtn,
            onClick: () => toggleDetail(row),
          }, open ? t('collapse') : t('expand')))

          if (open) {
            if (detailBusy === row.name) {
              parts.push(h('div', { key: 'busy', style: styles.detailBox }, t('loading')))
            } else if (detail && detail.ok === false) {
              parts.push(h('div', { key: 'err', style: styles.detailBox },
                fmt('loadFailed', { message: detail.note || '' })))
            } else if (detail) {
              const blocks = []
              if (detail.summaryZh) {
                blocks.push(h('div', { key: 'zh', style: { marginBottom: 10 } },
                  h('span', { style: styles.detailLabel }, t('detailSummary')),
                  h('p', { style: styles.detailBody }, detail.summaryZh)))
              }
              if (detail.description && detail.description !== detail.summaryZh) {
                blocks.push(h('div', { key: 'orig', style: { marginBottom: 10 } },
                  h('span', { style: styles.detailLabel }, t('detailOriginal')),
                  h('p', { style: styles.detailBody }, detail.description)))
              }
              if (detail.body) {
                blocks.push(h('div', { key: 'body' },
                  h('span', { style: styles.detailLabel }, t('detailBody')),
                  h('p', { style: styles.detailBody }, detail.body)))
              } else if (detail.note) {
                blocks.push(h('p', { key: 'note', style: styles.detailBody }, detail.note))
              }
              if (detail.path) {
                blocks.push(h('code', { key: 'path', style: { ...styles.path, marginTop: 8, display: 'block' } }, detail.path))
              }
              parts.push(h('div', { key: 'detail', style: styles.detailBox }, ...blocks))
            }
          }
          return parts
        }

        const bodyRows = filtered.map(row => {
          const flags = []
          if (!row.modelInvocable) flags.push(h('span', { key: 'm', style: styles.flag }, t('userOnly')))
          if (!row.userInvocable) flags.push(h('span', { key: 'u', style: styles.flag }, t('modelOnly')))
          const action = row.deletable
            ? h('button', {
              style: { ...styles.btnDanger, ...(busyName === row.name ? styles.btnDisabled : {}) },
              disabled: busyName === row.name,
              onClick: () => setPending(row),
            }, busyName === row.name ? t('deleting') : t('delete'))
            : h('span', { style: styles.tag, title: row.reason || '' }, t('readOnly'))
          return h('tr', { key: row.name },
            h('td', { style: styles.td },
              h('div', { style: styles.name }, row.name, flags),
              row.path ? h('code', { style: styles.path }, row.path) : null,
            ),
            h('td', { style: styles.td },
              h('span', { style: styles.tag }, t(CATEGORY_LABEL[row.category] || 'catUnknown'))),
            h('td', { style: { ...styles.td, maxWidth: 460 } }, describeCell(row)),
            h('td', { style: { ...styles.td, textAlign: 'right', whiteSpace: 'nowrap' } }, action),
          )
        })
        body = h('table', { style: styles.table },
          h('thead', null, headRow),
          h('tbody', null, bodyRows),
        )
      }

      /* roots footnote */
      const rootsNote = roots.length > 0
        ? h('div', { style: styles.meta }, `${t('rootsTitle')}: ${roots.join('  ·  ')}`)
        : null

      /* confirmation dialog */
      const dialog = pending
        ? h('div', { style: styles.overlay, onClick: event => { if (event.target === event.currentTarget) setPending(null) } },
          h('div', { style: styles.dialog },
            h('h3', { style: styles.dialogTitle }, fmt('confirmTitle', { name: pending.name })),
            h('p', { style: styles.dialogBody },
              fmt('confirmBody', { dir: pending.dir || pending.name })),
            h('div', { style: styles.dialogRow },
              h('button', { style: styles.btn, onClick: () => setPending(null) }, t('confirmNo')),
              h('button', {
                style: { ...styles.btnDanger, padding: '6px 12px', fontSize: 13, ...(busyName ? styles.btnDisabled : {}) },
                disabled: Boolean(busyName),
                onClick: confirmDelete,
              }, busyName ? t('deleting') : t('confirmYes')),
            ),
          ),
        )
        : null

      /* help panel — the README behind the "?" button */
      const helpPanel = helpOpen
        ? h('div', {
          style: styles.helpOverlay,
          onClick: event => { if (event.target === event.currentTarget) setHelpOpen(false) },
        },
        h('div', { style: styles.helpPanel },
          h('div', { style: styles.helpHead },
            h('h3', { style: styles.dialogTitle }, t('helpTitle')),
            h('button', { style: styles.btn, onClick: () => setHelpOpen(false) }, t('helpClose')),
          ),
          h('div', { style: styles.helpBody },
            readmeBusy
              ? h('p', { style: styles.dialogBody }, t('loading'))
              : readme !== ''
                ? renderMarkdown(readme, h)
                : h('p', { style: styles.dialogBody }, readmeNote || t('empty')),
          ),
        ))
        : null

      return h('div', { style: styles.wrap },
        header, toolbar, ...banners, body, rootsNote, dialog, helpPanel)
    }

    /**
     * Inject the few rules that inline styles cannot express.
     *
     * `<option>` elements are rendered by the OS popup, not by the page, so they
     * ignore the inline `style` on their `<select>`: without an explicit rule
     * the popup keeps the browser default (white text on white in dark themes,
     * unreadable). Setting `color-scheme` makes the native popup follow the
     * theme, and the explicit background/colour rules cover engines that still
     * paint the default.
     */
    let stylesInjected = false
    function ensureStyles() {
      if (stylesInjected) return
      stylesInjected = true
      try {
        const el = document.createElement('style')
        el.id = 'skill-manager-styles'
        el.textContent = [
          '.sm-select { color-scheme: light dark; }',
          '.sm-select option { background: #1f1f23; color: #f2f2f5; }',
          '.sm-select option:checked { background: #2f6fe0; color: #fff; }',
          '.sm-select:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fe0); outline-offset: 1px; }',
          '.sm-desc-clamp { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }',
          '.sm-detail { white-space: pre-wrap; word-break: break-word; line-height: 1.6; }',
        ].join('\n')
        document.head.appendChild(el)
      } catch {
        // A missing head only means the fallback inline styles stay in charge.
      }
    }

    /**
     * Render the small Markdown subset the README uses.
     *
     * The plugin ships no Markdown library, and the README only needs headings,
     * bullet lists, tables, fenced code and inline `code` / **bold** — so this
     * covers exactly that rather than pulling in a parser. Anything it does not
     * recognise is shown as plain text, which is the safe failure mode.
     *
     * @param markdown - the README source.
     * @returns an array of React elements.
     */
    function renderMarkdown(markdown, h) {
      const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n')
      const out = []
      let i = 0
      let key = 0
      const nextKey = () => `md-${key++}`

      /** Inline formatting: `code`, **bold**. Returns nodes, never a nested array. */
      const inline = (text) => {
        const parts = []
        const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g
        let last = 0
        let match
        let partKey = 0
        while ((match = pattern.exec(text)) !== null) {
          if (match.index > last) parts.push(text.slice(last, match.index))
          const token = match[0]
          if (token.startsWith('`')) {
            parts.push(h('code', {
              key: `c${partKey++}`,
              style: {
                padding: '1px 5px', borderRadius: 4, fontSize: '0.92em',
                background: 'var(--dsw-alias-bg-layer-2, #202024)',
                border: '1px solid var(--dsw-alias-border-l2, #3a3a40)',
              },
            }, token.slice(1, -1)))
          } else {
            parts.push(h('strong', { key: `b${partKey++}` }, token.slice(2, -2)))
          }
          last = match.index + token.length
        }
        if (last < text.length) parts.push(text.slice(last))
        return parts.length === 0 ? [text] : parts
      }

      while (i < lines.length) {
        const line = lines[i]

        // Fenced code block
        if (/^```/.test(line)) {
          const body = []
          i += 1
          while (i < lines.length && !/^```/.test(lines[i])) { body.push(lines[i]); i += 1 }
          i += 1
          out.push(h('pre', {
            key: nextKey(),
            style: {
              margin: '8px 0', padding: '10px 12px', borderRadius: 8, overflowX: 'auto',
              fontSize: 12, lineHeight: 1.55,
              background: 'var(--dsw-alias-bg-layer-2, #202024)',
              border: '1px solid var(--dsw-alias-border-l2, #3a3a40)',
            },
          }, h('code', null, body.join('\n'))))
          continue
        }

        // Table: a header row followed by a separator row
        if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
          const splitRow = row => row.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(cell => cell.trim())
          const head = splitRow(line)
          i += 2
          const bodyRows = []
          while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim() !== '') {
            bodyRows.push(splitRow(lines[i]))
            i += 1
          }
          out.push(h('div', { key: nextKey(), style: { overflowX: 'auto', margin: '8px 0' } },
            h('table', {
              style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
            },
            h('thead', null, h('tr', null, ...head.map((cell, index) => h('th', {
              key: `h${index}`,
              style: {
                textAlign: 'left', padding: '5px 8px', fontWeight: 600,
                color: 'var(--dsw-alias-label-secondary, #a0a0a8)',
                borderBottom: '1px solid var(--dsw-alias-border-l2, #3a3a40)',
              },
            }, ...inline(cell))))),
            h('tbody', null, ...bodyRows.map((cells, rowIndex) => h('tr', { key: `r${rowIndex}` },
              ...cells.map((cell, cellIndex) => h('td', {
                key: `c${cellIndex}`,
                style: {
                  padding: '5px 8px', verticalAlign: 'top',
                  borderBottom: '1px solid var(--dsw-alias-border-l2, #3a3a40)',
                },
              }, ...inline(cell)))))),
            )))
          continue
        }

        // Heading
        const heading = /^(#{1,6})\s+(.*)$/.exec(line)
        if (heading) {
          const level = heading[1].length
          const sizes = { 1: 17, 2: 15, 3: 13.5, 4: 13, 5: 12.5, 6: 12.5 }
          out.push(h(`h${Math.min(level + 1, 6)}`, {
            key: nextKey(),
            style: {
              margin: level === 1 ? '10px 0 6px' : '16px 0 6px',
              fontSize: sizes[level] || 12.5,
              fontWeight: 600,
              color: 'var(--dsw-alias-label-primary, #f2f2f5)',
            },
          }, ...inline(heading[2])))
          i += 1
          continue
        }

        // Bullet / numbered list
        if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
          const items = []
          while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''))
            i += 1
          }
          out.push(h('ul', {
            key: nextKey(),
            style: { margin: '6px 0', paddingLeft: 20 },
          }, ...items.map((item, index) => h('li', { key: `li${index}`, style: { margin: '2px 0' } }, ...inline(item)))))
          continue
        }

        // Blank line
        if (line.trim() === '') { i += 1; continue }

        // Paragraph
        out.push(h('p', {
          key: nextKey(),
          style: { margin: '6px 0' },
        }, ...inline(line)))
        i += 1
      }
      return out
    }

    function apply(ctx) {
      try {
        ctx.locale.register(NS, { zh, en }, 'skill-manager: locale')
        t = ctx.locale.bind(NS)
      } catch {
        // locale unavailable: keep the built-in zh fallback
      }
      ensureStyles()
      ctx.effect(() => {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'skill-manager',
          order: 60,
          label: () => t('nav'),
          locale: NS,
          inject: () => ({}),
        }, SkillManagerPage))
      }, 'skill-manager: settings.section')
    }

    // The pure view helpers ride along on the module value so the offline suite
    // can exercise the exact code the page runs, not a copy of it. The component
    // itself is exported too, so a smoke test can render it and catch a runtime
    // error (a missing hook, an undefined helper) that a static load would miss.
    return {
      apply,
      inject: ['slots', 'locale'],
      SkillManagerPage,
      renderMarkdown,
      selectRows,
      presentCategories,
      isFiltering,
      compareRows,
      matchesQuery,
      CATEGORY_RANK,
    }
  },
})
