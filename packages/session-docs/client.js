/**
 * @local/session-docs — browser half.
 *
 * Registers a `conversation.chat.turnTail` entry that renders the current
 * session's cumulative delivered-file list beside the official delivery
 * cards. Data comes from the authenticated Host route /session-docs/list.
 * Native opening uses the official api/present.host + api/present.open
 * protocol (no leading slash, no action=open parameter), falling back to the
 * slot's openFile preview when the desktop host is unavailable.
 */
window.__ModuleLoader__.load({
  id: '@local/session-docs',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React
    const h = React.createElement

    const LIST_PATH = '/session-docs/list'
    const HOST_ROUTE = 'api/present.host'
    const OPEN_ROUTE = 'api/present.open'

    const zh = {
      title: '本次会话累计文档',
      preview: '在右侧栏预览',
      opening: '正在打开…',
      missing: '文件缺失',
      inaccessible: '无法读取修改时间',
      noDesc: '未描述',
      hostFallback: '当前环境不能调用系统默认应用，已改为侧栏预览',
      openFailed: '打开失败，请重试',
      loadFailed: '清单加载失败',
      stale: '文件已恢复，正在刷新',
      viewAll: '查看所有产物（{n}）',
      collapse: '收起',
      changed: '改动',
      both: '交付·改动',
    }
    const en = {
      title: 'Session delivered files',
      preview: 'Preview in sidebar',
      opening: 'Opening…',
      missing: 'File missing',
      inaccessible: 'Cannot read modification time',
      noDesc: 'No description',
      hostFallback: 'System default application is unavailable here; opened in the sidebar instead',
      openFailed: 'Open failed, please retry',
      loadFailed: 'Failed to load the list',
      stale: 'File recovered, refreshing',
      viewAll: 'View all deliverables ({n})',
      collapse: 'Collapse',
      changed: 'Changed',
      both: 'Delivered · Changed',
    }

    function useLocale(props) {
      // Turn-tail props carry no `locale` field; the user is Chinese and the
      // reference screenshot uses Chinese copy. Default to zh unless the
      // locale service explicitly reports a non-zh language.
      let locale = ''
      try {
        if (props && typeof props.useLocale === 'function') {
          const snap = props.useLocale((s) => s)
          const value = snap && typeof snap.getSnapshot === 'function' ? snap.getSnapshot() : snap
          locale = (value && (value.locale || value.id)) || ''
        }
      } catch { locale = '' }
      if (typeof locale === 'string' && /^(en|fr|de|ja|ko|es)/i.test(locale)) return en
      return zh
    }

    function formatTime(ms) {
      if (ms === null || ms === undefined || !Number.isFinite(ms)) return ''
      const d = new Date(ms)
      const pad = (n) => String(n).padStart(2, '0')
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
        + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    }

    /** Human-readable file size, e.g. 8.1 MB, matching the official card copy. */
    function formatSize(bytes) {
      if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return ''
      if (bytes < 1024) return bytes + ' B'
      const units = ['KB', 'MB', 'GB', 'TB']
      let n = bytes / 1024
      let i = 0
      while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1 }
      return n.toFixed(1) + ' ' + units[i]
    }

    /** Build the official default-open URL: relative, no leading slash, no action. */
    function buildOpenUrl(sessionId, seq, index) {
      return OPEN_ROUTE + '?sessionId=' + encodeURIComponent(sessionId)
        + '&seq=' + encodeURIComponent(seq)
        + '&index=' + encodeURIComponent(index)
    }

    /** Pure latest-turn check from a Chat snapshot's navigation index. */
    function isLastTurn(snapshot, ownerTurn) {
      const nav = snapshot && snapshot.navigation
      if (!nav || typeof nav.items !== 'function') return true
      let items
      try { items = nav.items() } catch { return true }
      if (!items || !items.length || ownerTurn === null || ownerTurn === undefined) return true
      return items[items.length - 1].turn === ownerTurn
    }

    function SessionDocsTail(props) {
      const t = useLocale(props)
      const sessionId = props.sessionId
      // Call the selector hook unconditionally at the top level (React rule).
      // isLastTurn is a pure helper; the hook call itself stays here.
      const chatSnapshot = typeof props.useChat === 'function' ? props.useChat((s) => s) : null
      const ownerTurn = props.turn && typeof props.turn.turn === 'number' ? props.turn.turn : null
      const isLatest = isLastTurn(chatSnapshot, ownerTurn)
      // Shared file context menu: right-click + keyboard on each file card.
      const ctxMenu = typeof props.useContextMenu === 'function' ? props.useContextMenu() : null
      const [expanded, setExpanded] = useState(false)
      const [items, setItems] = useState([])
      const [phase, setPhase] = useState('loading') // loading | ready | error
      const [notice, setNotice] = useState('')
      const [opening, setOpening] = useState({})
      const [hostAvailable, setHostAvailable] = useState(null) // null unknown | true | false
      const requestSeq = useRef(0)
      const inFlight = useRef(new Set())
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false }
      }, [])

      // Load (or reload) when mounted, the session changes, or a new closing
      // sequence arrives. Stale responses are discarded by request token.
      useEffect(() => {
        if (!isLatest) return
        if (!sessionId) { setPhase('error'); return }
        const seq = ++requestSeq.current
        setPhase('loading')
        fetch(LIST_PATH, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        })
          .then((r) => {
            if (!r.ok) throw new Error('HTTP ' + r.status)
            return r.json()
          })
          .then((data) => {
            if (seq !== requestSeq.current || !mounted.current) return
            setItems(Array.isArray(data.items) ? data.items : [])
            setPhase('ready')
          })
          .catch(() => {
            if (seq !== requestSeq.current || !mounted.current) return
            setPhase('error')
          })
      }, [sessionId, props.seq, isLatest])

      // Read desktop host capability once; allow retry after connection changes.
      const loadHost = useCallback(() => {
        fetch(HOST_ROUTE)
          .then((r) => r.ok ? r.json() : null)
          .then((info) => {
            if (!mounted.current) return
            setHostAvailable(info && typeof info.available === 'boolean' ? info.available : false)
          })
          .catch(() => { if (mounted.current) setHostAvailable(false) })
      }, [])
      useEffect(() => { loadHost() }, [loadHost])

      const preview = useCallback((path) => {
        if (props.openFile) props.openFile(path)
      }, [props.openFile])

      const openNative = useCallback(async (item) => {
        const key = (item.lastPresentedSeq !== undefined
          ? item.lastPresentedSeq + ':' + item.lastPresentedIndex
          : 'path:' + item.path)
        if (inFlight.current.has(key)) return
        // Changed-only files have no present.open coordinates; open them via
        // the slot's sidebar file opener instead.
        if (item.lastPresentedSeq === undefined) {
          preview(item.path)
          return
        }
        if (hostAvailable === false) {
          setNotice(t.hostFallback)
          preview(item.path)
          return
        }
        inFlight.current.add(key)
        setOpening((s) => ({ ...s, [key]: true }))
        setNotice('')
        const url = buildOpenUrl(sessionId, item.lastPresentedSeq, item.lastPresentedIndex)
        try {
          const res = await fetch(url, { method: 'POST' })
          if (res.ok) {
            // File may have been restored; refresh the stat data.
            if (item.status !== 'ok') {
              setNotice(t.stale)
              requestSeq.current += 1
            }
          } else if (res.status === 422) {
            setNotice(t.hostFallback)
            preview(item.path)
          } else {
            setNotice(t.openFailed)
          }
        } catch {
          setNotice(t.openFailed)
        } finally {
          inFlight.current.delete(key)
          if (mounted.current) setOpening((s) => ({ ...s, [key]: false }))
        }
      }, [sessionId, hostAvailable, preview, t])

      if (!isLatest) return null
      // hideWhenEmpty (default true): no present declarations in this session
      // means no block at all, matching the plan and the reference screenshot.
      if (phase === 'ready' && items.length === 0) return null

      const metaStyle = { fontSize: 11, opacity: 0.75 }
      const wrapStyle = { marginTop: 8 }
      const titleStyle = { fontWeight: 600, fontSize: 13, marginBottom: 6 }
      // Exactly two cards per row (the user's requested layout).
      const gridStyle = {
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: 6,
        marginBottom: 6,
      }
      const fileCardStyle = {
        display: 'flex', alignItems: 'center', gap: 6, minWidth: 0,
        border: '1px solid var(--dsw-alias-border-secondary, rgba(136,136,136,0.4))',
        borderRadius: 8, padding: '6px 8px',
        background: 'var(--dsw-alias-bg-secondary, transparent)',
      }
      const iconStyle = {
        width: 26, height: 26, flex: '0 0 26px', borderRadius: 5,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--dsw-alias-bg-tertiary, rgba(136,136,136,0.15))',
        fontSize: 14,
      }
      const infoStyle = { flex: 1, minWidth: 0, cursor: 'pointer' }
      const nameStyle = {
        fontSize: 12, fontWeight: 500, color: 'var(--dsw-alias-fg-primary, inherit)',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }
      const metaOneLine = { ...metaStyle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
      const actionBtn = {
        cursor: 'pointer', fontSize: 12, border: 'none', background: 'transparent',
        color: 'var(--dsw-alias-fg-secondary, inherit)', padding: '3px 4px', borderRadius: 4,
        flex: '0 0 auto',
      }
      const moreBtn = { ...actionBtn, fontSize: 14 }

      // File-type glyph: mirrors the "document icon + filename + size" card
      // shown in the reference screenshot.
      function fileGlyph(name) {
        const ext = (name || '').split('.').pop().toLowerCase()
        if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].indexOf(ext) !== -1) return '🖼'
        if (['doc', 'docx', 'md', 'txt', 'pdf'].indexOf(ext) !== -1) return '📄'
        if (['xls', 'xlsx', 'csv'].indexOf(ext) !== -1) return '📊'
        if (['ppt', 'pptx'].indexOf(ext) !== -1) return '📽'
        return '📄'
      }

      const COLLAPSED = 4
      const shown = expanded ? items : items.slice(0, COLLAPSED)

      return h('div', { style: wrapStyle, 'data-session-docs': '1' },
        h('div', { style: titleStyle }, t.title + '（' + items.length + '）'),
        phase === 'error' ? h('div', { style: metaStyle }, t.loadFailed) : null,
        phase === 'loading' ? h('div', { style: metaStyle }, '…') : null,
        notice ? h('div', { style: { ...metaStyle, color: 'var(--dsw-alias-fg-warning, #e8751a)' } }, notice) : null,
        h('div', { style: gridStyle }, ...shown.map((item) => {
          const key = (item.lastPresentedSeq !== undefined
            ? item.lastPresentedSeq + ':' + item.lastPresentedIndex
            : 'path:' + item.path)
          const sizeText = item.status === 'ok' && item.size !== null ? formatSize(item.size)
            : item.status === 'missing' ? t.missing
            : item.status === 'inaccessible' ? t.inaccessible : ''
          const sourceTag = item.source === 'changed' ? ' · ' + t.changed
            : item.source === 'both' ? ' · ' + t.both : ''
          // Shared file context menu target — the same one official delivery
          // cards use, so right-click offers Open / Reveal / Preview etc.
          const target = { kind: 'file', value: { sessionId, path: item.path } }
          const opener = 'session-docs:' + key
          const triggerProps = ctxMenu ? ctxMenu.getTriggerProps(target, {}, opener) : {}
          // The official ellipsis button opens the same menu on left click.
          const menuButton = typeof props.renderFactorySlot === 'function'
            ? props.renderFactorySlot('contextMenu.button', { target, label: t.title + ' ' + item.displayName, size: 'row', opener })
            : null
          return h('div', { key, style: fileCardStyle, ...triggerProps },
            h('div', { style: iconStyle }, fileGlyph(item.displayName)),
            h('div', {
              style: infoStyle, title: item.path,
              onClick: () => preview(item.path),
            },
              h('div', { style: nameStyle }, item.displayName),
              h('div', { style: metaOneLine, title: item.description || '' },
                (item.description || t.noDesc) + sourceTag
                + (sizeText ? ' · ' + sizeText : '')
                + (item.mtimeMs !== null ? ' · ' + formatTime(item.mtimeMs) : ''))),
            h('button', {
              style: actionBtn, title: t.preview,
              'aria-label': t.preview + ' ' + item.displayName,
              onClick: () => preview(item.path),
            }, '↗'),
            menuButton || h('button', {
              style: moreBtn, title: t.title + ' ' + item.displayName,
              'aria-label': t.title + ' ' + item.displayName,
              disabled: !!opening[key],
              ...triggerProps,
              // Fallback when the shared ellipsis factory is unavailable:
              // turn a left click into the contextmenu gesture that the
              // trigger above already binds, so "⋯" still opens the menu.
              onClick: (e) => {
                if (!ctxMenu) { openNative(item); return }
                const rect = e.currentTarget.getBoundingClientRect()
                e.currentTarget.dispatchEvent(new MouseEvent('contextmenu', {
                  bubbles: true, cancelable: true,
                  clientX: rect.left, clientY: rect.bottom,
                }))
              },
            }, '⋯'),
          )
        })),
        items.length > COLLAPSED
          ? h('button', {
              style: { ...actionBtn, marginTop: 2 },
              onClick: () => setExpanded((v) => !v),
            }, expanded ? t.collapse : t.viewAll.replace('{n}', String(items.length)))
          : null,
      )
    }

    return {
      formatTime,
      formatSize,
      useLocale,
      buildOpenUrl,
      isLastTurn,
      LIST_PATH,
      HOST_ROUTE,
      OPEN_ROUTE,
      inject: ['slots'],
      apply(ctx) {
        return ctx.slots.inject('conversation.chat.turnTail', () =>
          ctx.slots.register({
            name: 'conversation.chat.turnTail',
            id: 'session-docs',
            order: 10,
          }, SessionDocsTail))
      },
    }
  },
})
