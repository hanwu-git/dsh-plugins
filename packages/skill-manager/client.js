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
    const { useCallback, useEffect, useMemo, useState } = React
    const h = React.createElement

    const NS = 'skillManager'
    const LIST_PATH = '/skill-manager/list'
    const REMOVE_PATH = '/skill-manager/remove'

    const zh = {
      nav: '技能管理',
      title: '技能管理',
      subtitle: '这里列出当前 DSH 能调用的全部技能。用户安装的技能可以直接删除。',
      loading: '正在读取技能列表…',
      loadFailed: '读取失败：{message}',
      retry: '重试',
      refresh: '刷新',
      search: '搜索技能名或说明…',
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

    const styles = {
      wrap: { padding: '4px 2px 24px', display: 'flex', flexDirection: 'column', gap: 14 },
      head: { display: 'flex', flexDirection: 'column', gap: 4 },
      title: { margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--dsw-alias-text-primary)' },
      subtitle: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-text-secondary)', lineHeight: 1.6 },
      toolbar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      search: {
        flex: '1 1 220px', minWidth: 180, padding: '6px 10px', fontSize: 13,
        color: 'var(--dsw-alias-text-primary)', background: 'var(--dsw-alias-bg-secondary)',
        border: '1px solid var(--dsw-alias-border-secondary)', borderRadius: 6, outline: 'none',
      },
      btn: {
        padding: '6px 12px', fontSize: 13, cursor: 'pointer', borderRadius: 6,
        color: 'var(--dsw-alias-text-primary)', background: 'var(--dsw-alias-bg-secondary)',
        border: '1px solid var(--dsw-alias-border-secondary)',
      },
      btnDanger: {
        padding: '4px 10px', fontSize: 12, cursor: 'pointer', borderRadius: 6,
        color: 'var(--dsw-alias-state-error-primary)',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-state-error-primary)',
      },
      btnDisabled: { opacity: 0.5, cursor: 'not-allowed' },
      meta: { fontSize: 12, color: 'var(--dsw-alias-text-secondary)' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
      th: {
        textAlign: 'left', padding: '8px 10px', fontWeight: 600, fontSize: 12,
        color: 'var(--dsw-alias-text-secondary)',
        borderBottom: '1px solid var(--dsw-alias-border-secondary)',
        whiteSpace: 'nowrap',
      },
      td: {
        padding: '8px 10px', verticalAlign: 'top',
        borderBottom: '1px solid var(--dsw-alias-border-secondary)',
        color: 'var(--dsw-alias-text-primary)',
      },
      name: { fontWeight: 600, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5 },
      tag: {
        display: 'inline-block', padding: '1px 7px', fontSize: 11, borderRadius: 999,
        background: 'var(--dsw-alias-bg-secondary)',
        border: '1px solid var(--dsw-alias-border-secondary)',
        color: 'var(--dsw-alias-text-secondary)', whiteSpace: 'nowrap',
      },
      flag: { fontSize: 11, color: 'var(--dsw-alias-text-secondary)', marginLeft: 6 },
      desc: { fontSize: 12.5, lineHeight: 1.55, color: 'var(--dsw-alias-text-primary)' },
      path: {
        display: 'block', marginTop: 3, fontSize: 11,
        color: 'var(--dsw-alias-text-secondary)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        wordBreak: 'break-all',
      },
      notice: {
        padding: '8px 12px', fontSize: 12.5, borderRadius: 6,
        background: 'var(--dsw-alias-bg-secondary)',
        border: '1px solid var(--dsw-alias-border-secondary)',
        color: 'var(--dsw-alias-text-secondary)', lineHeight: 1.6,
      },
      noticeError: {
        padding: '8px 12px', fontSize: 12.5, borderRadius: 6,
        background: 'var(--dsw-alias-bg-secondary)',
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
        border: '1px solid var(--dsw-alias-border-secondary)',
        boxShadow: '0 12px 40px rgba(0,0,0,0.28)',
        display: 'flex', flexDirection: 'column', gap: 12,
      },
      dialogTitle: { margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--dsw-alias-text-primary)' },
      dialogBody: { fontSize: 13, lineHeight: 1.65, color: 'var(--dsw-alias-text-secondary)', wordBreak: 'break-word' },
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

    function SkillManagerPage() {
      const [rows, setRows] = useState([])
      const [roots, setRoots] = useState([])
      const [complete, setComplete] = useState(true)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [query, setQuery] = useState('')
      const [pending, setPending] = useState(null)
      const [busyName, setBusyName] = useState('')
      const [banner, setBanner] = useState(null)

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
      }, [])

      useEffect(() => { load() }, [load])

      const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase()
        if (!needle) return rows
        return rows.filter(row =>
          row.name.toLowerCase().includes(needle) ||
          (row.description || '').toLowerCase().includes(needle) ||
          (row.whenToUse || '').toLowerCase().includes(needle))
      }, [rows, query])

      const deletableCount = useMemo(() => rows.filter(row => row.deletable).length, [rows])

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
      const header = h('div', { style: styles.head },
        h('h2', { style: styles.title }, t('title')),
        h('p', { style: styles.subtitle }, t('subtitle')),
      )

      /* toolbar */
      const toolbar = h('div', { style: styles.toolbar },
        h('input', {
          style: styles.search,
          type: 'search',
          value: query,
          placeholder: t('search'),
          onChange: event => setQuery(event.target.value),
        }),
        h('span', { style: styles.meta },
          `${fmt('total', { n: rows.length })} · ${fmt('deletableCount', { n: deletableCount })}`),
        h('button', {
          style: { ...styles.btn, ...(loading ? styles.btnDisabled : {}) },
          onClick: loading ? undefined : load,
          disabled: loading,
        }, loading ? t('loading') : t('refresh')),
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
        body = h('div', { style: styles.notice }, rows.length === 0 ? t('emptyAll') : t('empty'))
      } else {
        const headRow = h('tr', null,
          h('th', { style: styles.th }, t('colName')),
          h('th', { style: styles.th }, t('colCategory')),
          h('th', { style: styles.th }, t('colDesc')),
          h('th', { style: { ...styles.th, textAlign: 'right' } }, t('colAction')),
        )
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
            h('td', { style: { ...styles.td, maxWidth: 460 } },
              h('div', { style: styles.desc }, row.description || t('noDesc')),
              row.whenToUse
                ? h('div', { style: { ...styles.desc, color: 'var(--dsw-alias-text-secondary)', marginTop: 3 } }, row.whenToUse)
                : null,
            ),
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

      return h('div', { style: styles.wrap },
        header, toolbar, ...banners, body, rootsNote, dialog)
    }

    function apply(ctx) {
      try {
        ctx.locale.register(NS, { zh, en }, 'skill-manager: locale')
        t = ctx.locale.bind(NS)
      } catch {
        // locale unavailable: keep the built-in zh fallback
      }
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

    return { apply, inject: ['slots', 'locale'] }
  },
})
