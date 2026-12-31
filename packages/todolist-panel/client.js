/**
 * @local/todolist-panel — browser half.
 *
 * One React component rendered in two seats:
 *   - shell.overlay + sidebar.footer.action -> centered, draggable & resizable
 *     floating window (table list)
 *   - sidebarRightTabs guide card + sidebar.right.pane.tab -> right sidebar tab
 *     (card list), matching DSH's sidebar layout
 * Container width (>= 480px) selects table vs card form; all data, views and
 * actions are shared. No Harness Client package imports; React comes from the
 * browser module table.
 */
window.__ModuleLoader__.load({
  id: 'dsh-todolist-panel',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useMemo, useRef, useCallback } = React
    const h = React.createElement

    const NS = 'todolistPanel'
    const PANEL_ID = 'todolist-panel'
    const SIDEBAR_KIND = 'todolist'
    const SIDEBAR_ID = 'dsh-todolist-panel'
    const SETTINGS_KEY = 'todolist-panel:settings:v1'
    const GEOM_KEY = 'todolist-panel:geom:v1'
    const BASE = '/plugins/todolist-panel'

    const DEFAULTS = {
      filePath: 'D:\\BD_work\\TODOLIST\\todolist.md',
      reportDir: 'D:\\BD_work\\TODOLIST\\reports',
      backupDir: 'D:\\BD_work\\TODOLIST\\.dsh\\backup',
      backupWeekly: true,
      backupWeekday: 1,
      backupHour: 9,
      backupMinute: 0,
      backupKeep: 0,
      backupBeforeWrite: false,
      mode: 'overlay',
      provider: '',
      model: '',
      followSessionModel: true,
      showClosed: false,
      showCreated: true,
      defaultListLimit: 50,
    }

    const LOCALE = {
      zh: {
        entry: '待办', nav: '待办', title: '待办', refresh: '刷新', report: '报告', settings: '设置',
        close: '关闭', back: '返回列表', backToChat: '返回会话', model: '模型', change: '更换',
        sortHint: '按截止时间紧急度排序', urgent: '紧急度 ↓', overdue: '逾期', today: '今天到期',
        week: '本周到期', later: '之后', none: '无截止', showAll: '显示全部 {n} 条', hideAll: '只看未完成',
        overdueDays: '逾期 {n} 天', missingDeadline: '缺截止时间', noDeadline: '—',
        colTask: '任务', colProject: '项目名称', colCreated: '创建时间', colDue: '截止时间', colStatus: '状态',
        openFile: '打开文件', readInChat: '在会话里读', backupNow: '立即备份', backupWeek: '本周备份',
        weeklyBackup: '每周自动生成一版', retention: '保留', unlimited: '不限制', weeks: '{n} 周',
        beforeWrite: '写入前另存临时备份', lastBackup: '最近一版：{t}', backupHint: '写入前自动备份 · 本周备份 {t}',
        history: '历史版本', displayMode: '显示模式', overlay: '浮窗', sidebar: '侧栏',
        overwriteTop: '逾期置顶', showClosedOpt: '显示已关闭', showCreatedOpt: '显示创建时间',
        followSession: '跟随当前会话模型', chooseModel: '选择模型', searchModel: '搜索渠道或模型…',
        confirm: '确定', cancel: '取消', save: '保存', reset: '恢复默认', file: '待办文件',
        taskId: '任务ID', description: '任务描述', createdAt: '生成时间', plannedAt: '计划完成时间',
        deadline: '截止时间', project: '项目归属客户', status: '状态', completedAt: '完成时间',
        method: '完成方法', note: '备注', notDone: '—（未完成）',
        changeStatus: '改状态', changeDeadline: '改截止时间', closeTask: '关闭任务',
        changeNote: '改备注', noteEditable: '可手工修正', notePlaceholder: '填写备注（保存时自动规范为单行）',
        noteAppendMode: '按「追加」写入（不勾选则覆盖原备注）', saveNote: '保存备注（覆盖）', appendNoteBtn: '追加到原备注',
        smartAnalyze: '智能分析', reanalyzeFailed: '智能分析失败：{e}（原草稿保留，可稍后重试）',
        reanalyzeNoInput: '没有找到可重新分析的原录入内容。',
        openInChat: '在会话中打开', copied: '已复制，可在会话中粘贴',
        chatPlaceholder: '一句话说要做什么，Ctrl+Enter 提交',
        quickHint: '继续说就行，比如「T106 已完成」「把 T084 截止改到明年 3 月」',
        confirmWrite: '确认写入', wrote: '✓ 已写入 {id}，文件已更新并备份。列表已刷新。',
        writeFailed: '写入失败：{e}（已回滚，对话内容保留）',
        reportTitle: '任务报告', range: '统计区间', thisWeek: '本周', lastWeek: '上周',
        thisMonth: '本月', last30: '近 30 天', custom: '自定义', generate: '生成报告',
        summarizing: '正在汇总任务变化…', generated: '✓ 已生成 {path}',
        savedLocal: '设置已保存（本机）', browse: '浏览', noneGroup: '（空）',
        activeStat: '未完成 {n} · 逾期 {m}', loading: '读取中…', error: '读取失败：{e}',
        noModel: '未选择模型', tempBackupHint: '临时文件 24 小时后清理，不占用周版本',
        backupNaming: '命名 backup_YYYY-Www.md',
        chatEntry: '对话补录', newTask: '新增任务', modifyTask: '修改 {id}', me: '我',
        newPrefix: '新增', deadlineLabel: '截止：', statusLabel: '状态：', statusPending: '待处理',
        chatHintFoot: '对话式补录 · 不出现表单', collapse: '收起', chatIcon: '对话补录',
        backupDir: '备份目录', reportDir: '报告目录', modeHint: '记住上次使用的方式',
        both: '同时显示', nextBackup: '下次备份：{t}',
        listLabel: '列表', done: '完成', copyToChat: '复制内容到会话',
        fileReadHint: '读取 todolist.md · 调用模型归纳',
        guideDesc: '管理 todolist.md：紧急度排序、详情、对话补录与周报',
        modelCalling: '正在调用模型…（最多 30 秒，超时会自动按规则解析）',
        resize: '拖动调整大小', drag: '拖动移动窗口',
        appendNote: '追加备注：', appendDesc: '追加描述：',
        batchLabel: '批量处理 {n} 项',
        docsTab: '在线文档', docsHint: '数据源：todolist.md → ## 工作量在线表；新增行自动显示，状态与备注写回表格',
        missingTitle: '找不到待办文件', missingHint: '填一个目录，点「生成模板文件」就会自动建好一份带完整表头、暂无待办任务的 todolist.md，不用从零手写。',
        dirLabel: '目录', dirPlaceholder: '例如 D:\\BD_work\\TODOLIST', genTemplate: '生成模板文件',
        genOk: '已生成：{p}', willCreate: '将创建：{p}', browseDir: '看看这个目录',
        dirEmpty: '该目录下还没有 Markdown 文件', useThis: '用它', goSettings: '去设置改路径',
        initFailed: '生成失败：{e}',
        docTrack: '持续跟踪中', docDone: '已完结', docIdle: '待启动', docPause: '暂停',
        docAll: '全部', docCount: '在线文档 {n}', openDoc: '打开文档',
        editInFile: '在 todolist.md 中编辑', docNote: '备注', docUpdated: '已更新 {project} · {status}',
        addDoc: '添加在线文档', docProject: '项目名称', docUrl: '文档链接', docDesc: '说明',
        docStatus: '状态', delete: '删除', confirmDelete: '确认删除',
        docAdded: '已添加 {project}', docDeleted: '已删除 {project}',
      },
      en: {
        entry: 'Todos', nav: 'Todos', title: 'Todos', refresh: 'Refresh', report: 'Report', settings: 'Settings',
        close: 'Close', back: 'Back to list', backToChat: 'Back to chat', model: 'Model', change: 'Change',
        sortHint: 'Sorted by urgency', urgent: 'Urgency ↓', overdue: 'Overdue', today: 'Due today',
        week: 'This week', later: 'Later', none: 'No deadline', showAll: 'Show all {n}', hideAll: 'Active only',
        overdueDays: '{n}d overdue', missingDeadline: 'Missing deadline', noDeadline: '—',
        colTask: 'Task', colProject: 'Project', colCreated: 'Created', colDue: 'Deadline', colStatus: 'Status',
        openFile: 'Open file', readInChat: 'Read in chat', backupNow: 'Backup now', backupWeek: 'Weekly backup',
        weeklyBackup: 'Weekly automatic backup', retention: 'Keep', unlimited: 'Unlimited', weeks: '{n} weeks',
        beforeWrite: 'Temporary backup before write', lastBackup: 'Last: {t}', backupHint: 'Backup before write · weekly {t}',
        history: 'History', displayMode: 'Display mode', overlay: 'Floating', sidebar: 'Sidebar',
        overwriteTop: 'Overdue first', showClosedOpt: 'Show closed', showCreatedOpt: 'Show created time',
        followSession: 'Follow session model', chooseModel: 'Choose model', searchModel: 'Search provider or model…',
        confirm: 'OK', cancel: 'Cancel', save: 'Save', reset: 'Reset', file: 'Todo file',
        taskId: 'Task ID', description: 'Description', createdAt: 'Created', plannedAt: 'Planned',
        deadline: 'Deadline', project: 'Project / client', status: 'Status', completedAt: 'Completed',
        method: 'Method', note: 'Notes', notDone: '— (not done)',
        changeStatus: 'Change status', changeDeadline: 'Change deadline', closeTask: 'Close task',
        changeNote: 'Edit note', noteEditable: 'editable', notePlaceholder: 'Enter a note (saved as a single line)',
        noteAppendMode: 'Append instead of replacing existing note', saveNote: 'Save note (replace)', appendNoteBtn: 'Append to note',
        smartAnalyze: 'Re-analyze', reanalyzeFailed: 'Re-analysis failed: {e} (original draft kept; try again)',
        reanalyzeNoInput: 'No original input found to re-analyze.',
        openInChat: 'Open in chat', copied: 'Copied — paste into chat',
        chatPlaceholder: 'Describe a task or change; Ctrl+Enter to submit',
        quickHint: 'Keep typing, e.g. "T106 done" or "move T084 deadline to March"',
        confirmWrite: 'Confirm write', wrote: '✓ Wrote {id}, file updated and backed up.',
        writeFailed: 'Write failed: {e} (rolled back; conversation kept)',
        reportTitle: 'Task report', range: 'Range', thisWeek: 'This week', lastWeek: 'Last week',
        thisMonth: 'This month', last30: 'Last 30 days', custom: 'Custom', generate: 'Generate',
        summarizing: 'Summarizing task changes…', generated: '✓ Generated {path}',
        savedLocal: 'Settings saved locally', browse: 'Browse', noneGroup: '(none)',
        activeStat: 'Active {n} · Overdue {m}', loading: 'Loading…', error: 'Failed: {e}',
        noModel: 'No model selected', tempBackupHint: 'Temporary files clean up after 24h',
        backupNaming: 'Name backup_YYYY-Www.md',
        chatEntry: 'Conversational entry', newTask: 'New task', modifyTask: 'Edit {id}', me: 'Me',
        newPrefix: 'New', deadlineLabel: 'Due: ', statusLabel: 'Status: ', statusPending: 'To do',
        chatHintFoot: 'Conversational entry · no forms', collapse: 'Collapse', chatIcon: 'Conversational entry',
        backupDir: 'Backup folder', reportDir: 'Report folder', modeHint: 'Remembers the last mode used',
        both: 'Both', nextBackup: 'Next backup: {t}',
        listLabel: 'List', done: 'Done', copyToChat: 'Copy for chat',
        fileReadHint: 'Reading todolist.md · summarizing with the model',
        guideDesc: 'Manage todolist.md: urgency sorting, details, conversational entry and reports',
        modelCalling: 'Calling the model… (up to 30s; falls back to rules on timeout)',
        resize: 'Drag to resize', drag: 'Drag to move',
        appendNote: 'Append note: ', appendDesc: 'Append description: ',
        batchLabel: 'Process {n} tasks',
        docsTab: 'Online docs', docsHint: 'Source: todolist.md → ## 工作量在线表; new rows appear automatically',
        missingTitle: 'Ledger file not found', missingHint: 'Enter a folder and press "Generate template" — a todolist.md with the full header and no tasks is created for you.',
        dirLabel: 'Folder', dirPlaceholder: 'e.g. D:\\BD_work\\TODOLIST', genTemplate: 'Generate template',
        genOk: 'Created: {p}', willCreate: 'Will create: {p}', browseDir: 'Inspect this folder',
        dirEmpty: 'No Markdown files in this folder yet', useThis: 'Use it', goSettings: 'Change path in settings',
        initFailed: 'Failed to create: {e}',
        docTrack: 'Tracking', docDone: 'Finished', docIdle: 'Not started', docPause: 'Paused',
        docAll: 'All', docCount: 'Online docs {n}', openDoc: 'Open doc',
        editInFile: 'Edit todolist.md', docNote: 'Note', docUpdated: 'Updated {project} · {status}',
        addDoc: 'Add online doc', docProject: 'Project', docUrl: 'Document URL', docDesc: 'Description',
        docStatus: 'Status', delete: 'Delete', confirmDelete: 'Confirm delete',
        docAdded: 'Added {project}', docDeleted: 'Deleted {project}',
      },
    }
    const STATUS = ['待处理', '进行中', '已完成', '暂停', '已暂停', '已关闭']
    const GROUPS = [
      ['overdue', 'overdue'], ['today', 'today'], ['week', 'week'], ['later', 'later'], ['none', 'none'],
    ]
    const C = {
      bg: 'var(--dsw-alias-bg-base, #141518)',
      panel: 'var(--dsw-alias-bg-layer-1, #1e2024)',
      panel2: 'var(--dsw-alias-bg-layer-2, #26282d)',
      panel3: 'var(--dsw-alias-bg-overlay, #2d3036)',
      border: 'var(--dsw-alias-border-l1, #383b42)',
      border2: 'var(--dsw-alias-border-l2, #454952)',
      // Fixed plugin accent from DESIGN.md v0.2: the host's brand-primary
      // token resolves to near-white in this theme, which hides white text.
      brand: '#4d7cfe',
      text: 'var(--dsw-alias-label-primary, #e7e8eb)',
      muted: 'var(--dsw-alias-label-secondary, #9aa0a9)',
      ok: 'var(--dsw-alias-state-success-primary, #3fb950)',
      warn: 'var(--dsw-alias-state-warn-primary, #d29922)',
      danger: 'var(--dsw-alias-state-error-primary, #f85149)',
      idle: 'var(--dsw-alias-state-idle-primary, #6f757e)',
      font: '13px/1.55 "Segoe UI","Microsoft YaHei",system-ui,sans-serif',
      mono: 'Consolas,"Microsoft YaHei",monospace',
    }

    // ------------------------------------------------------------ shared store
    let translate = (k, p) => LOCALE.zh[k] ?? k
    const boot = () => {
      try {
        const raw = localStorage.getItem(SETTINGS_KEY)
        return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS }
      } catch { return { ...DEFAULTS } }
    }
    const store = {
      settings: boot(),
      state: null,
      loading: false,
      error: '',
      view: 'list',
      overlayOpen: false,
      missing: false,
      missingPath: '',
      selected: null,
      showAll: false,
      chat: { messages: [], draft: null, drafts: null, quick: [], busy: false, initialText: '' },
      report: { range: 'week', customFrom: '', customTo: '', busy: false, markdown: '', path: '' },
      modelOpen: false,
      modelSearch: '',
      modelCatalog: { groups: [], current: null, route: null },
      notice: '',
      listeners: new Set(),
    }
    const emit = () => { for (const fn of store.listeners) fn() }
    const patch = (values) => { Object.assign(store, values); emit() }
    const patchChat = (values) => { store.chat = { ...store.chat, ...values }; emit() }
    const patchReport = (values) => { store.report = { ...store.report, ...values }; emit() }
    function saveSettings(next) {
      store.settings = { ...store.settings, ...next }
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(store.settings)) } catch { /* private mode */ }
      emit()
    }
    function useStore() {
      const [, force] = useState(0)
      useEffect(() => {
        const fn = () => force(n => n + 1)
        store.listeners.add(fn)
        return () => { store.listeners.delete(fn) }
      }, [])
      return store
    }
    function umcPrefs() {
      try {
        const disabled = JSON.parse(localStorage.getItem('umc:disabled-providers:v1') || '[]')
        const p = JSON.parse(localStorage.getItem('umc:prefs:v1') || '{}')
        return { disabledProviders: Array.isArray(disabled) ? disabled : [], hidden: Array.isArray(p.hidden) ? p.hidden : [] }
      } catch { return { disabledProviders: [], hidden: [] } }
    }
    function request(path, body = {}) {
      return fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, settings: store.settings, umc: umcPrefs() }),
      }).then(async (res) => {
        const json = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
        if (!res.ok || json.ok === false) {
          // Keep the payload: the empty-ledger state needs `missing` and `filePath`
          // to offer "generate a template" instead of only reporting the failure.
          const error = new Error(json.error || `HTTP ${res.status}`)
          error.payload = json
          throw error
        }
        return json
      })
    }
    async function refresh() {
      patch({ loading: true, error: '' })
      try {
        const next = await request('/state')
        patch({ state: next, loading: false, missing: false, modelCatalog: next.catalog || store.modelCatalog })
        return next
      } catch (error) {
        const payload = error.payload || {}
        patch({
          loading: false,
          error: String(error.message || error),
          missing: !!payload.missing,
          missingPath: payload.filePath || store.settings.filePath,
        })
        return null
      }
    }
    function notify(text) {
      patch({ notice: text })
      setTimeout(() => { if (store.notice === text) patch({ notice: '' }) }, 4000)
    }
    function copyText(text) {
      try { navigator.clipboard?.writeText(String(text)) } catch { /* ignore */ }
    }

    // ------------------------------------------------------------ atoms
    const S = {
      win: {
        background: C.panel, color: C.text, font: C.font, border: `1px solid ${C.border2}`,
        borderRadius: 12, overflow: 'hidden', boxShadow: '0 18px 48px rgba(0,0,0,.45)',
        display: 'flex', flexDirection: 'column',
      },
      hd: {
        display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
        borderBottom: `1px solid ${C.border}`, background: C.panel2, minHeight: 44,
      },
      title: { fontSize: 15, fontWeight: 600, letterSpacing: '.2px' },
      stat: { fontSize: 12, color: C.muted, background: C.panel3, padding: '2px 8px', borderRadius: 20 },
      sp: { flex: 1 },
      ico: {
        width: 26, height: 26, borderRadius: 7, display: 'grid', placeItems: 'center',
        background: C.panel3, color: C.muted, fontSize: 13, border: 'none', cursor: 'pointer', padding: 0,
      },
      modelbar: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '6px 14px',
        borderBottom: `1px solid ${C.border}`, background: C.bg, fontSize: 11.5, color: C.muted,
      },
      chip: {
        display: 'inline-flex', alignItems: 'center', gap: 6, background: C.panel3,
        border: `1px solid ${C.border}`, borderRadius: 6, padding: '2px 8px', color: C.text, fontSize: 11.5,
      },
      link: { color: C.brand, cursor: 'pointer', background: 'none', border: 'none', padding: 0, fontSize: 'inherit' },
      btn: {
        border: `1px solid ${C.border2}`, background: C.panel3, color: C.text,
        borderRadius: 7, padding: '5px 12px', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
      },
      pri: { background: C.brand, borderColor: C.brand, color: '#fff', fontWeight: 500 },
      ghost: { background: 'transparent' },
      sm: { padding: '3px 9px', fontSize: 11.5 },
      foot: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '7px 14px',
        borderTop: `1px solid ${C.border}`, fontSize: 11, color: C.idle, background: C.bg,
      },
      path: { fontFamily: C.mono, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 },
      grp: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px 4px',
        fontSize: 11, letterSpacing: '.6px', color: C.idle,
      },
      grpN: { background: C.panel3, borderRadius: 20, padding: '0 6px', color: C.muted },
      tbl: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
      th: {
        position: 'sticky', top: 0, background: C.bg, color: C.idle, fontWeight: 500,
        fontSize: 11, textAlign: 'left', padding: '7px 10px', borderBottom: `1px solid ${C.border}`,
      },
      td: { padding: '8px 10px', borderBottom: `1px solid ${C.border}`, verticalAlign: 'middle' },
      tid: { fontFamily: C.mono, color: C.muted, fontSize: 11.5 },
      desc: { color: C.text, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1 },
      sub: { fontSize: 11, color: C.idle },
      mono: { fontFamily: C.mono, fontSize: 11.5, color: C.muted },
      late: { color: 'var(--dsw-alias-state-error-primary, #ff9d95)' },
      st: { fontSize: 11, padding: '1px 7px', borderRadius: 20, border: `1px solid ${C.border2}`, color: C.muted, whiteSpace: 'nowrap' },
      more: { padding: '9px 12px', fontSize: 11.5, color: C.muted, borderTop: `1px solid ${C.border}` },
      card: { padding: '9px 12px', borderBottom: `1px solid ${C.border}`, cursor: 'pointer' },
      cardMeta: { display: 'flex', flexWrap: 'wrap', gap: '4px 10px', marginTop: 4, fontSize: 11, color: C.idle },
      flag: {
        fontSize: 10.5, padding: '0 5px', borderRadius: 4, border: `1px solid ${C.danger}`,
        color: C.danger, background: 'rgba(248,81,73,.12)',
      },
      input: {
        background: C.panel3, border: `1px solid ${C.border2}`, borderRadius: 7,
        color: C.text, padding: '6px 10px', font: C.font, outline: 'none', width: '100%', boxSizing: 'border-box',
      },
      scroll: { overflowY: 'auto', overflowX: 'hidden', flex: 1, minHeight: 0, scrollbarWidth: 'thin' },
      section: { padding: '11px 14px', borderBottom: `1px solid ${C.border}` },
      row: {
        display: 'grid', gridTemplateColumns: '88px 1fr', gap: 12, padding: '10px 14px',
        borderBottom: `1px solid ${C.border}`, alignItems: 'start', fontSize: 12.5,
      },
      msg: { maxWidth: '88%', padding: '8px 11px', borderRadius: 10, fontSize: 12.5, lineHeight: 1.6 },
      overlay: {
        position: 'fixed', zIndex: 1200, pointerEvents: 'auto',
        maxWidth: 'calc(100vw - 16px)', maxHeight: 'calc(100vh - 16px)',
      },
      sidebarWrap: {
        display: 'flex', width: '100%', height: '100%', boxSizing: 'border-box',
      },
      sidebarCard: { width: '100%', height: '100%', display: 'flex', flexDirection: 'column', borderRadius: 0, border: 'none' },
      resizeHandle: {
        position: 'absolute', right: 0, bottom: 0, width: 18, height: 18, cursor: 'nwse-resize',
        background: 'linear-gradient(135deg, transparent 50%, var(--dsw-alias-border-l2, #6f757e) 50%)',
        opacity: .7,
      },
      backdrop: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.16)', zIndex: 1199, pointerEvents: 'auto' },
      pickerBackdrop: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.16)', zIndex: 1400, pointerEvents: 'auto' },
    }

    const SCROLL_CSS = `.tdp-scroll::-webkit-scrollbar{width:8px;height:8px}
.tdp-scroll::-webkit-scrollbar-track{background:transparent}
.tdp-scroll::-webkit-scrollbar-thumb{background:rgba(140,148,160,.42);border-radius:4px}
.tdp-scroll::-webkit-scrollbar-thumb:hover{background:rgba(140,148,160,.7)}
@keyframes tdp-pulse{0%{opacity:.45}50%{opacity:1}100%{opacity:.45}}`

    const GLYPHS = {
      refresh: 'M20 11a8 8 0 1 1-2.3-5.7M20 4v5h-5',
      chat: 'M4 5h16v11H9l-5 4V5z',
      report: 'M6 3h8l4 4v14H6V3zM14 3v4h4M9 12h6M9 16h6',
      settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12a7 7 0 0 0-.1-1.1l2-1.6-2-3.4-2.4 1a7 7 0 0 0-1.9-1.1L14.3 3H9.7l-.3 1.8a7 7 0 0 0-1.9 1.1l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .7.1 1.1l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 1.9 1.1l.3 1.8h4.6l.3-1.8a7 7 0 0 0 1.9-1.1l2.4 1 2-3.4-2-1.6c.1-.4.1-.7.1-1.1z',
      sidebar: 'M4 4h16v16H4V4zM9 4v16',
      back: 'M15 5l-7 7 7 7',
      close: 'M6 6l12 12M18 6L6 18',
      overlay: 'M14 4h6v6M20 4l-8 8M10 6H4v14h14v-6',
      link: 'M10 14a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
    }
    const Glyph = ({ name, size = 14 }) => h('svg', {
      width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    }, h('path', { d: GLYPHS[name] || '' }))

    const IconBtn = ({ title, onClick, children, active }) => h('button', {
      type: 'button', title, 'aria-label': title, onClick,
      style: { ...S.ico, ...(active ? { background: C.brand, color: '#fff' } : {}) },
    }, children)

    const Btn = ({ children, onClick, kind, small, ghost, disabled, title, style }) => h('button', {
      type: 'button', onClick, disabled, title,
      style: {
        ...S.btn, ...(kind === 'pri' ? S.pri : {}), ...(ghost ? S.ghost : {}),
        ...(small ? S.sm : {}), ...(disabled ? { opacity: .5, cursor: 'default' } : {}), ...style,
      },
    }, children)

    const StatusBadge = ({ status }) => {
      const late = status === '逾期'
      const color = status === '已完成' || status === '已关闭' ? C.ok
        : status === '待处理' ? C.brand : status === '进行中' ? C.warn : C.muted
      return h('span', {
        style: {
          ...S.st, color: late ? C.danger : color,
          borderColor: late ? C.danger : color,
          background: late ? 'rgba(248,81,73,.12)' : 'transparent',
        },
      }, status)
    }

    const Chip = ({ text, hot, onClick }) => h('button', {
      type: 'button', onClick,
      style: {
        fontSize: 11, padding: '2px 8px', borderRadius: 20, border: `1px solid ${hot ? C.warn : C.border2}`,
        color: hot ? C.warn : C.muted, background: C.panel3, cursor: 'pointer',
      },
    }, text)

    // ------------------------------------------------------------ list view
    const ListView = ({ wide, t, state }) => {
      const [quick, setQuick] = useState('')
      const settings = store.settings
      const startChat = (text) => {
        const say = String(text || '').trim()
        patchChat({ initialText: say })
        patch({ view: 'chat' })
      }
      const tasks = (state?.tasks || []).filter(item => {
        if (store.showAll) return true
        if (item.status === '已完成') return false
        if (item.status === '已关闭' && !settings.showClosed) return false
        return true
      })
      const byGroup = useMemo(() => {
        const map = { overdue: [], today: [], week: [], later: [], none: [] }
        for (const item of tasks) map[item.group]?.push(item)
        return map
      }, [tasks])
      const summary = state?.summary || { total: 0, active: 0, overdue: 0 }

      const rowClick = (item) => patch({ selected: item.id, view: 'detail' })
      const isOverdue = (item) => item.group === 'overdue' && !['已完成', '已关闭'].includes(item.status)
      const isMissing = (item) => item.group === 'none' && !['已完成', '已关闭'].includes(item.status)
      const tableRow = (item) => h('tr', { key: item.id, onClick: () => rowClick(item), style: { cursor: 'pointer' } },
        h('td', { style: { ...S.td, width: '44%' } },
          h('span', { style: S.tid }, item.id),
          h('span', { ...S.desc, title: item.description }, item.description),
        ),
        h('td', { style: { ...S.td, width: '15%' } }, h('span', { style: S.mono, title: item.project }, item.project || '—')),
        h('td', { style: { ...S.td, width: '14%' } }, settings.showCreated
          ? h('span', { style: S.mono }, (item.createdAt || '').slice(5, 10) || '—')
          : null),
        h('td', { style: { ...S.td, width: '15%' } },
          h('span', { style: { ...S.mono, ...(isOverdue(item) ? S.late : {}) } },
            item.deadline && item.deadline !== '-' ? item.deadline.slice(5, 16) : '—'),
          isOverdue(item)
            ? h('div', { ...S.sub, ...S.late }, t('overdueDays', { n: String(item.overdueDays) }))
            : isMissing(item) ? h('div', { ...S.sub, ...S.late }, t('missingDeadline')) : null,
        ),
        h('td', { style: { ...S.td, width: '12%', textAlign: 'right' } }, h(StatusBadge, { status: item.status })),
      )
      const cardRow = (item) => h('div', { key: item.id, style: S.card, onClick: () => rowClick(item) },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8 } },
          h('span', { style: S.tid }, item.id),
          h('span', { ...S.desc, title: item.description }, item.description),
        ),
        h('div', { style: S.cardMeta },
          h('span', null, t('colProject'), ' ', h('b', { style: { fontWeight: 500, color: C.muted } }, item.project || '—')),
          settings.showCreated ? h('span', null, t('colCreated'), ' ', h('b', { style: S.mono }, (item.createdAt || '').slice(5, 10) || '—')) : null,
          h('span', null, t('colDue'), ' ', h('b', { style: { ...S.mono, ...(isOverdue(item) ? S.late : {}) } },
            (item.deadline && item.deadline !== '-' ? item.deadline.slice(5, 10) : '—'))),
          isOverdue(item) ? h('span', { style: S.flag }, t('overdueDays', { n: String(item.overdueDays) })) : null,
          isMissing(item) ? h('span', { style: S.flag }, t('missingDeadline')) : null,
        ),
      )

      return h(React.Fragment, null,
        h('div', { style: S.modelbar },
          h('span', null, t('model')),
          h('span', { style: S.chip },
            h('i', { style: { width: 6, height: 6, borderRadius: '50%', background: C.ok, display: 'inline-block' } }),
            state?.catalog?.route ? `${state.catalog.route.model} · ${state.catalog.route.provider}` : t('noModel'),
          ),
          h('button', { type: 'button', style: S.link, onClick: () => patch({ modelOpen: true }) }, t('change')),
          h('span', { style: S.sp }),
          h('span', { style: { color: C.idle } }, wide ? t('sortHint') : t('urgent')),
        ),
        h('div', { className: 'tdp-scroll', style: S.scroll },
          GROUPS.map(([key, labelKey]) => {
            const rows = byGroup[key]
            if (!rows.length) return null
            return h('div', { key },
              h('div', { style: S.grp }, t(labelKey), h('span', { style: S.grpN }, String(rows.length))),
              wide ? h('table', { style: S.tbl },
                key === 'overdue' || key === 'today' || key === 'week' ? h('thead', null, h('tr', null,
                  h('th', { style: { ...S.th, width: '44%' } }, t('colTask')),
                  h('th', { style: { ...S.th, width: '15%' } }, t('colProject')),
                  settings.showCreated ? h('th', { style: { ...S.th, width: '14%' } }, t('colCreated')) : null,
                  h('th', { style: { ...S.th, width: '15%' } }, t('colDue')),
                  h('th', { style: { ...S.th, width: '12%', textAlign: 'right' } }, t('colStatus')),
                )) : null,
                h('tbody', null, rows.map(tableRow)),
              ) : h('div', null, rows.map(cardRow)),
            )
          }),
          tasks.length === 0 ? h('div', { style: { padding: 24, textAlign: 'center', color: C.idle } },
            store.showAll ? t('noneGroup') : t('loading')) : null,
          h('div', { style: S.more },
            h('button', {
              type: 'button', style: S.link,
              onClick: () => patch({ showAll: !store.showAll }),
            }, store.showAll ? t('hideAll') : t('showAll', { n: String(state?.summary?.total || 0) })),
          ),
        ),
        h('div', { style: { display: 'flex', gap: 8, padding: '8px 12px', borderTop: `1px solid ${C.border}`, background: C.bg } },
          h('input', {
            style: S.input, value: quick, placeholder: t('chatPlaceholder'),
            onChange: e => setQuick(e.target.value),
            onKeyDown: e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); startChat(quick) } },
          }),
          h(Btn, { small: true, kind: 'pri', disabled: !quick.trim(), onClick: () => startChat(quick) }, '↵'),
        ),
        h('div', { style: S.foot },
          h('span', { style: S.path, title: state?.filePath || '' }, state?.filePath || store.settings.filePath),
          wide ? h('span', null, t('backupWeek'), state?.backup?.lastBackup?.slice(0, 15) || '') : null,
          h('button', { type: 'button', style: S.link, onClick: async (e) => {
            e.stopPropagation()
            try { await request('/backup'); notify(t('backupNow')); await refresh() } catch (err) { notify(String(err.message)) }
          } }, t('backupNow')),
        ),
      )
    }

    // ---------------------------------------------------------- detail view
    const DetailView = ({ t, state }) => {
      const item = (state?.tasks || []).find(x => x.id === store.selected)
      const [editing, setEditing] = useState('')
      const [value, setValue] = useState('')
      const [noteText, setNoteText] = useState('')
      const [noteAppend, setNoteAppend] = useState(false)
      if (!item) return h('div', { style: { padding: 20, color: C.muted } }, t('back'))
      const normalizeNote = (s) => String(s ?? '').replace(/\s*\r?\n\s*/g, '；').trim()
      const beginEdit = (mode) => {
        setNoteText(item.note || '')
        setNoteAppend(false)
        setValue(mode === 'deadline' ? (item.deadline || '') : '')
        setEditing(mode)
      }
      const cancelEdit = () => {
        setEditing('')
        setNoteText('')
        setNoteAppend(false)
        setValue('')
      }
      // Shared note draft: status / deadline / close / note all write the same
      // manual correction in one /write call (one backup, one atomic replace).
      const noteFields = () => {
        if (!editing) return {}
        const raw = normalizeNote(noteText)
        if (noteAppend && raw) return { noteAppend: raw }
        if (raw !== (item.note || '')) return { note: raw }
        return {}
      }
      const fields = [
        [t('taskId'), item.id], [t('description'), item.description],
        [t('project'), item.project || '—'], [t('createdAt'), item.createdAt || '—'],
        [t('plannedAt'), item.plannedAt || '—'], [t('deadline'), item.deadline || '—'],
        [t('status'), item.status], [t('completedAt'), item.completedAt || t('notDone')],
        [t('method'), item.method || '—'],
      ]
      const write = async (action, patchFields) => {
        try {
          const res = await request('/write', { action, fields: { id: item.id, ...patchFields } })
          patch({ state: res.state, selected: res.affectedId, view: 'detail' })
          notify(t('wrote', { id: res.affectedId }))
          cancelEdit()
        } catch (error) { notify(t('writeFailed', { e: error.message })) }
      }
      return h(React.Fragment, null,
        h('div', { style: S.hd },
          h(IconBtn, { title: t('back'), onClick: () => patch({ view: 'list', selected: null }) }, '←'),
          h('span', { style: { ...S.tid, fontSize: 12.5 } }, item.id),
          h(StatusBadge, { status: item.status }),
          h('span', { style: S.sp }),
          h('button', {
            type: 'button', style: S.link, fontSize: 11.5,
            onClick: () => {
              copyText(`${item.id} ${item.description}｜截止 ${item.deadline || '无'}｜状态 ${item.status}`)
              notify(t('copied'))
              try { ctxLayout()?.selectPanel?.(null) } catch { /* ignore */ }
            },
          }, t('openInChat')),
          h(IconBtn, { title: t('close'), onClick: () => patch({ overlayOpen: false, view: 'list' }) }, '×'),
        ),
        h('div', { className: 'tdp-scroll', style: S.scroll },
          h('div', { style: S.section },
            h('div', { style: { fontSize: 14.5, fontWeight: 600, lineHeight: 1.45, marginBottom: 10 } }, item.description),
            h('div', { style: { display: 'grid', gridTemplateColumns: '92px 1fr', gap: '6px 12px', fontSize: 12 } },
              fields.flatMap(([k, v]) => [
                h('div', { key: `${k}-k`, style: { color: C.idle, textAlign: 'right' } }, k),
                h('div', { key: `${k}-v`, style: { color: item.group === 'overdue' && !['已完成', '已关闭'].includes(item.status) && k === t('deadline') ? C.danger : C.text } },
                  v,
                  k === t('deadline') && item.group === 'overdue' && !['已完成', '已关闭'].includes(item.status)
                    ? h('span', { ...S.sub, ...S.late }, ` ${t('overdueDays', { n: String(item.overdueDays) })}`) : null,
                ),
              ]),
            ),
            h('div', { style: { marginTop: 10, background: C.panel3, border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 10px', fontSize: 11.5, color: C.muted, lineHeight: 1.65 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 } },
                h('span', { style: { fontSize: 10.5, color: C.idle } }, t('note')),
                editing ? h('span', { style: { fontSize: 10, color: C.brand } }, t('noteEditable')) : null,
              ),
              editing
                ? h('textarea', {
                    style: { ...S.input, minHeight: 56, resize: 'vertical', color: C.text, lineHeight: 1.55 },
                    value: noteText, placeholder: t('notePlaceholder'),
                    onChange: e => setNoteText(e.target.value),
                  })
                : (item.note || '—'),
              editing && editing !== 'note'
                ? h('label', { style: { display: 'flex', alignItems: 'center', gap: 5, marginTop: 6, fontSize: 10.5, color: C.muted, cursor: 'pointer' } },
                    h('input', { type: 'checkbox', checked: noteAppend, onChange: e => setNoteAppend(e.target.checked) }),
                    t('noteAppendMode'),
                  )
                : null,
            ),
            editing ? h('div', { style: { marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
              editing === 'status'
                ? STATUS.map(s => h(Chip, { key: s, text: s, hot: s === item.status, onClick: () => write('update', { status: s, ...noteFields() }) }))
                : editing === 'deadline'
                  ? h(React.Fragment, null,
                  h('input', {
                    style: { ...S.input, width: 180 }, value, placeholder: '2026-12-31 23:59',
                    onChange: e => setValue(e.target.value),
                    onKeyDown: e => { if (e.key === 'Enter') write('update', { deadline: value, ...noteFields() }) },
                  }),
                  h(Btn, { small: true, kind: 'pri', onClick: () => write('update', { deadline: value, ...noteFields() }) }, t('save')),
                )
                  : editing === 'note'
                    ? h(React.Fragment, null,
                      h(Btn, { small: true, kind: 'pri', onClick: () => write('update', { note: normalizeNote(noteText) }) }, t('saveNote')),
                      h(Btn, { small: true, disabled: !normalizeNote(noteText), onClick: () => write('update', { noteAppend: normalizeNote(noteText) }) }, t('appendNoteBtn')),
                    )
                    : null,
              h(Btn, { small: true, ghost: true, onClick: cancelEdit }, t('cancel')),
            ) : null,
          ),
        ),
        h('div', { style: { ...S.foot, flexWrap: 'wrap' } },
          h(Btn, { small: true, onClick: () => beginEdit('status') }, t('changeStatus')),
          h(Btn, { small: true, onClick: () => beginEdit('deadline') }, t('changeDeadline')),
          h(Btn, { small: true, onClick: () => beginEdit('note') }, t('changeNote')),
          h(Btn, { small: true, onClick: () => write('close', noteFields()) }, t('closeTask')),
          h('span', { style: S.sp }),
          h(Btn, { small: true, ghost: true, onClick: () => patch({ view: 'list', selected: null }) }, t('back')),
        ),
        h('div', { style: S.foot },
          h('span', { style: S.path }, t('backupHint', { t: state?.backup?.lastBackup?.slice(0, 15) || '' })),
          h('button', {
            type: 'button', style: S.link,
            onClick: async () => {
              try { await request('/open', { path: store.settings.backupDir }) } catch (err) { notify(String(err.message)) }
            },
          }, t('history')),
        ),
      )
    }

    // ------------------------------------------------------------ chat view
    const closeChat = () => patchChat({
      messages: [], draft: null, drafts: null, quick: [], busy: false, initialText: '',
    })
    const ChatView = ({ t }) => {
      const [text, setText] = useState('')
      const chat = store.chat
      const reanalyze = async () => {
        if (chat.busy) return
        const lastUser = [...chat.messages].reverse().find(m => m.role === 'user')
        const original = String(lastUser?.content || '').trim()
        if (!original) { notify(t('reanalyzeNoInput')); return }
        patchChat({ busy: true, quick: [] })
        try {
          const res = await request('/reanalyze', {
            text: original, history: chat.messages,
            draft: chat.draft, drafts: chat.drafts,
          })
          patchChat({
            busy: false,
            draft: res.draft || null,
            drafts: res.drafts || null,
            quick: res.quickOptions || [],
            messages: [...chat.messages, { role: 'assistant', content: res.reply || '', draft: res.draft || null, drafts: res.drafts || null }],
          })
        } catch (error) {
          patchChat({
            busy: false,
            messages: [...chat.messages, { role: 'assistant', content: t('reanalyzeFailed', { e: error.message }) }],
          })
        }
      }
      const submit = async (override) => {
        if (override === t('smartAnalyze')) { void reanalyze(); return }
        const say = String(override ?? text).trim()
        if (!say || chat.busy) return
        setText('')
        const history = [...chat.messages, { role: 'user', content: say }]
        patchChat({ messages: history, busy: true, quick: [] })
        try {
          const res = await request('/chat', { text: say, history, draft: chat.draft, drafts: chat.drafts })
          if (res.intent === 'cancel') {
            patchChat({ busy: false, draft: null, drafts: null, quick: [] })
            return
          }
          const pending = res.drafts || (res.draft ? [res.draft] : [])
          if (res.intent === 'write' && pending.length > 0) {
            const written = await request('/write', {
              items: pending.map(d => ({ action: d.action, fields: d.fields })),
            })
            const ids = (written.affectedIds || [written.affectedId]).join('、')
            patchChat({
              busy: false, draft: null, drafts: null, quick: [],
              messages: [...history, { role: 'assistant', content: t('wrote', { id: ids }) }],
            })
            patch({ state: written.state, selected: written.affectedId, view: 'detail' })
            closeChat()
            await refresh()
            return
          }
          patchChat({
            busy: false,
            draft: res.draft || null,
            drafts: res.drafts || null,
            quick: res.quickOptions || [],
            messages: [...history, { role: 'assistant', content: res.reply || '', draft: res.draft || null, drafts: res.drafts || null }],
          })
        } catch (error) {
          patchChat({
            busy: false,
            messages: [...history, { role: 'assistant', content: t('writeFailed', { e: error.message }) }],
          })
        }
      }
      useEffect(() => {
        const initial = store.chat.initialText
        if (initial) {
          patchChat({ initialText: '' })
          void submit(initial)
        }
      }, [])
      return h(React.Fragment, null,
        h('div', { style: S.hd },
          h('div', { style: S.title }, t('title')),
          h('span', { style: S.stat }, chat.drafts?.length > 1
            ? t('batchLabel', { n: String(chat.drafts.length) })
            : chat.draft
              ? (chat.draft.action === 'create' ? t('newTask') : t('modifyTask', { id: chat.draft.taskId }))
              : t('chatEntry')),
          h('span', { style: S.sp }),
          h(IconBtn, { title: t('back'), onClick: () => { closeChat(); patch({ view: 'list' }) } }, h(Glyph, { name: 'back' })),
        ),
        h('div', { className: 'tdp-scroll', style: { ...S.scroll, background: C.bg, padding: '12px 12px 6px', display: 'flex', flexDirection: 'column', gap: 9 } },
          chat.messages.length === 0
            ? h('div', { style: { color: C.idle, fontSize: 12, padding: '12px 4px' } }, t('quickHint'))
            : chat.messages.map((m, i) => h('div', {
              key: i, style: { ...S.msg, ...(m.role === 'user' ? { alignSelf: 'flex-end', background: C.panel3, border: `1px solid ${C.border2}` } : { alignSelf: 'flex-start', background: C.panel2, border: `1px solid ${C.border}` }) },
            },
              h('span', { style: { display: 'block', fontSize: 10, color: C.idle, marginBottom: 2 } }, m.role === 'user' ? t('me') : t('model')),
              m.content,
              m.role === 'assistant' && (m.drafts?.length || (m.draft ? 1 : 0)) > 0
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 } },
                  (m.drafts || [m.draft]).map((d, j) => h('div', {
                    key: j,
                    style: { padding: '7px 9px', borderRadius: 8, background: C.bg, border: `1px solid ${C.border}`, fontSize: 11.5, lineHeight: 1.7 },
                  },
                    h('span', { style: S.tid }, d.action === 'create' ? t('newPrefix') : d.taskId), '　', d.fields.description || '',
                    h('br'),
                    t('deadlineLabel'), d.fields.deadline || '—', '　·　', t('statusLabel'), d.fields.status || t('statusPending'),
                    d.fields.project ? h('div', null, t('project'), '：', d.fields.project) : null,
                    d.fields.note ? h('div', { style: { marginTop: 3 } }, t('note'), '：', d.fields.note) : null,
                    d.fields.noteAppend ? h('div', null, t('appendNote'), d.fields.noteAppend) : null,
                    d.fields.descriptionAppend ? h('div', null, t('appendDesc'), d.fields.descriptionAppend) : null,
                  )),
                ) : null,
            )),
          chat.quick.length > 0
            ? h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', paddingLeft: 4 } },
              chat.quick.map((q, i) => h(Chip, {
                key: q + i, text: q,
                hot: q === t('confirmWrite') || q === t('smartAnalyze'),
                onClick: () => submit(q),
              })))
            : null,
          chat.busy ? h('div', { style: { padding: '4px 4px 6px' } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: C.muted } },
              h('span', null, t('modelCalling')), h('span', null, '…')),
            h('div', { style: { height: 5, background: C.panel3, borderRadius: 4, overflow: 'hidden', marginTop: 7 } },
              h('i', { style: { display: 'block', height: '100%', width: '48%', background: C.brand, animation: 'tdp-pulse 1.2s ease-in-out infinite' } })),
          ) : null,
        ),
        h('div', { style: { padding: '9px 12px', borderTop: `1px solid ${C.border}`, display: 'flex', gap: 8 } },
          h('input', {
            style: S.input, value: text, placeholder: t('chatPlaceholder'),
            onChange: e => setText(e.target.value),
            onKeyDown: e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit() } },
          }),
          h(Btn, { kind: 'pri', small: true, disabled: chat.busy || !text.trim(), onClick: () => submit() }, '↵'),
        ),
        h('div', { style: S.foot },
          h('span', { style: S.path }, t('chatHintFoot')),
          h('span', { style: S.sp }),
          h('button', { type: 'button', style: S.link, onClick: () => { closeChat(); patch({ view: 'list' }) } }, t('collapse')),
        ),
      )
    }

    // --------------------------------------------------------- settings view
    const SettingsView = ({ t, surface }) => {
      const s = store.settings
      const set = (obj) => saveSettings(obj)
      const state = store.state
      const [settingsBusy, setSettingsBusy] = useState(false)
      const [settingsError, setSettingsError] = useState('')
      const switchMode = (mode) => {
        if (mode === s.mode) return
        saveSettings({ mode })
        if (mode === 'overlay') {
          patch({ overlayOpen: true, view: 'list' })
          try { ctxSidebarRight?.openTab?.('guide', { replaceTab: true }) } catch { /* ignore */ }
        } else if (mode === 'sidebar') {
          patch({ overlayOpen: false })
          openSidebarTodo()
        } else {
          patch({ overlayOpen: true, view: 'list' })
          openSidebarTodo()
        }
      }
      return h(React.Fragment, null,
        h('div', { style: S.hd },
          h('div', { style: S.title }, t('settings')),
          h('span', { style: S.sp }),
          h(IconBtn, { title: t('back'), onClick: () => patch({ view: 'list' }) }, h(Glyph, { name: 'back' })),
        ),
        h('div', { className: 'tdp-scroll', style: S.scroll },
          h('div', { style: S.row },
            h('div', { style: { color: C.muted, paddingTop: 2 } }, t('file')),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, flex: 1 } },
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('input', {
                  style: { ...S.input, flex: 1, minWidth: 180, fontFamily: C.mono, fontSize: 12 },
                  value: s.filePath, onChange: e => set({ filePath: e.target.value }),
                }),
                h(Btn, { small: true, ghost: true, onClick: () => set({ filePath: DEFAULTS.filePath, reportDir: DEFAULTS.reportDir, backupDir: DEFAULTS.backupDir }) }, t('reset')),
              ),
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h(Btn, {
                  small: true, ghost: true, disabled: settingsBusy,
                  onClick: async () => {
                    setSettingsBusy(true)
                    setSettingsError('')
                    try {
                      const res = await request('/init', { path: s.filePath })
                      set({ filePath: res.created })
                      patch({ missing: false })
                      await refresh()
                      notify(t('genOk', { p: res.created }))
                    } catch (e) { setSettingsError(String(e.message || e)) }
                    finally { setSettingsBusy(false) }
                  },
                }, `＋ ${t('genTemplate')}`),
                h('span', { style: { ...S.sub, fontSize: 11 } }, t('missingHint')),
              ),
              settingsError ? h('div', { style: { fontSize: 11.5, color: C.danger } }, settingsError) : null,
            ),
          ),
          h('div', { style: S.row },
            h('div', { style: { color: C.muted, paddingTop: 2 } }, '备份'),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('span', null, t('backupDir')),
                h('input', {
                  style: { ...S.input, flex: 1, minWidth: 180, fontFamily: C.mono, fontSize: 11.5 },
                  value: s.backupDir, onChange: e => set({ backupDir: e.target.value }),
                }),
              ),
              h('label', { style: { display: 'flex', gap: 7, alignItems: 'center' } },
                h('input', { type: 'checkbox', checked: !!s.backupWeekly, onChange: e => set({ backupWeekly: e.target.checked }) }),
                t('weeklyBackup'),
              ),
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('select', {
                  style: { ...S.input, width: 74, padding: '3px 6px' },
                  value: String(s.backupWeekday || 1),
                  onChange: e => set({ backupWeekday: Number(e.target.value) }),
                }, ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((label, i) =>
                  h('option', { key: i + 1, value: String(i + 1) }, label),
                )),
                h('input', {
                  type: 'time', style: { ...S.input, width: 98, padding: '3px 6px' },
                  value: `${String(s.backupHour ?? 9).padStart(2, '0')}:${String(s.backupMinute ?? 0).padStart(2, '0')}`,
                  onChange: e => {
                    const [hh, mm] = String(e.target.value || '09:00').split(':').map(Number)
                    set({ backupHour: Number.isFinite(hh) ? hh : 9, backupMinute: Number.isFinite(mm) ? mm : 0 })
                  },
                }),
                h('span', null, t('retention')),
                h('select', {
                  style: { ...S.input, width: 90, padding: '3px 6px' },
                  value: String(s.backupKeep),
                  onChange: e => set({ backupKeep: Number(e.target.value) }),
                },
                  h('option', { value: '0' }, t('unlimited')),
                  h('option', { value: '52' }, t('weeks', { n: '52' })),
                  h('option', { value: '26' }, t('weeks', { n: '26' })),
                  h('option', { value: '12' }, t('weeks', { n: '12' })),
                ),
              ),
              h('div', { ...S.sub }, t('backupNaming'), ' · ', state?.backup?.lastBackup ? t('lastBackup', { t: state.backup.lastBackup.slice(0, 15) }) : '',
                state?.backup?.nextAt ? ` · ${t('nextBackup', { t: new Date(state.backup.nextAt).toLocaleString('zh-CN', { hour12: false }) })}` : ''),
              h('label', { style: { display: 'flex', gap: 7, alignItems: 'center' } },
                h('input', { type: 'checkbox', checked: !!s.backupBeforeWrite, onChange: e => set({ backupBeforeWrite: e.target.checked }) }),
                t('beforeWrite'),
              ),
              h('div', { ...S.sub }, t('tempBackupHint')),
            ),
          ),
          h('div', { style: S.row },
            h('div', { style: { color: C.muted, paddingTop: 2 } }, t('reportDir')),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
              h('input', {
                style: { ...S.input, flex: 1, minWidth: 180, fontFamily: C.mono, fontSize: 11.5 },
                value: s.reportDir, onChange: e => set({ reportDir: e.target.value }),
              }),
            ),
          ),
          h('div', { style: S.row },
            h('div', { style: { color: C.muted, paddingTop: 2 } }, t('displayMode')),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
              ['overlay', 'sidebar', 'both'].map(mode => h('button', {
                key: mode, type: 'button',
                style: { ...S.btn, ...S.sm, ...(s.mode === mode ? { background: C.brand, borderColor: C.brand, color: '#fff' } : {}) },
                onClick: () => switchMode(mode),
              }, t(mode))),
              h('span', { ...S.sub }, t('modeHint')),
            ),
          ),
          h('div', { style: S.row },
            h('div', { style: { color: C.muted, paddingTop: 2 } }, t('model')),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('span', { style: S.chip }, store.modelCatalog?.route ? `${store.modelCatalog.route.model} · ${store.modelCatalog.route.provider}` : t('noModel')),
                h(Btn, { small: true, onClick: () => patch({ modelOpen: true }) }, `${t('change')}…`),
              ),
              h('label', { style: { display: 'flex', gap: 7, alignItems: 'center', ...S.sub } },
                h('input', { type: 'checkbox', checked: !!s.followSessionModel, onChange: e => set({ followSessionModel: e.target.checked }) }),
                t('followSession'),
              ),
            ),
          ),
          h('div', { style: { ...S.row, borderBottom: 'none' } },
            h('div', { style: { color: C.muted, paddingTop: 2 } }, t('listLabel')),
            h('div', { style: { display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5 } },
              h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                h('input', { type: 'checkbox', checked: true, disabled: true }), t('overwriteTop')),
              h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                h('input', { type: 'checkbox', checked: !!s.showClosed, onChange: e => set({ showClosed: e.target.checked }) }), t('showClosedOpt')),
              h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                h('input', { type: 'checkbox', checked: s.showCreated !== false, onChange: e => set({ showCreated: e.target.checked }) }), t('showCreatedOpt')),
            ),
          ),
        ),
        h('div', { style: S.foot },
          h('span', { style: S.path }, t('savedLocal')),
          h(Btn, { small: true, kind: 'pri', onClick: async () => { await refresh(); patch({ view: 'list' }) } }, t('done')),
        ),
      )
    }

    // ---------------------------------------------------------- report view
    const ReportView = ({ t }) => {
      const r = store.report
      const set = (v) => patchReport(v)
      const generate = async () => {
        patchReport({ busy: true, markdown: '', path: '' })
        try {
          const res = await request('/report', {
            range: r.range,
            custom: { from: r.customFrom, to: r.customTo },
          })
          patchReport({ busy: false, markdown: res.markdown, path: res.path })
          patch({ state: res.state })
        } catch (error) {
          patchReport({ busy: false })
          notify(String(error.message))
        }
      }
      return h(React.Fragment, null,
        h('div', { style: S.hd },
          h('div', { style: S.title }, t('reportTitle')),
          h('span', { style: S.sp }),
          h(IconBtn, { title: t('back'), onClick: () => patch({ view: 'list' }) }, h(Glyph, { name: 'back' })),
        ),
        h('div', { className: 'tdp-scroll', style: S.scroll },
          h('div', { style: S.section },
            h('div', { style: { color: C.muted, marginBottom: 8 } }, t('range')),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
              h('select', {
                style: { ...S.input, width: 150 }, value: r.range,
                onChange: e => set({ range: e.target.value }),
              },
                ['week', 'lastWeek', 'month', 'last30', 'custom'].map(k => h('option', { key: k, value: k }, t(k))),
              ),
              r.range === 'custom' ? h(React.Fragment, null,
                h('input', { style: { ...S.input, width: 130 }, placeholder: '2026-12-01', value: r.customFrom, onChange: e => set({ customFrom: e.target.value }) }),
                h('span', null, '~'),
                h('input', { style: { ...S.input, width: 130 }, placeholder: '2026-12-26', value: r.customTo, onChange: e => set({ customTo: e.target.value }) }),
              ) : null,
              h('span', { style: S.sp }),
              h(Btn, { kind: 'pri', disabled: r.busy, onClick: generate }, t('generate')),
            ),
          ),
          r.busy ? h('div', { style: S.section },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 12, color: C.muted } },
              h('span', null, t('summarizing')), h('span', { style: S.sub }, t('fileReadHint'))),
            h('div', { style: { height: 6, background: C.panel3, borderRadius: 4, overflow: 'hidden', marginTop: 9 } },
              h('i', { style: { display: 'block', height: '100%', width: '64%', background: C.brand } })),
          ) : null,
          r.path ? h('div', { style: S.section },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
              h('span', { style: { color: C.ok } }, t('generated', { path: r.path })),
              h('span', null,
                h('button', { type: 'button', style: S.link, onClick: () => request('/open', { path: r.path }).catch(e => notify(e.message)) }, t('openFile')),
                ' · ',
                h('button', { type: 'button', style: S.link, onClick: () => { copyText(r.markdown); notify(t('copied')) } }, t('copyToChat')),
              ),
            ),
            h('pre', { style: { margin: 0, background: C.bg, border: `1px solid ${C.border}`, borderRadius: 8, padding: '9px 11px', fontFamily: C.mono, fontSize: 11.5, color: C.muted, lineHeight: 1.7, whiteSpace: 'pre-wrap' } }, r.markdown),
          ) : null,
        ),
      )
    }

    // ------------------------------------------------------ model picker
    // Mirrors the Unified Model Center's picker: horizontal provider tabs with
    // counts, cross-provider search and compact model rows; catalog is already
    // filtered by UMC's hidden/disabled settings on the Host side.
    const ModelPicker = ({ t }) => {
      const [q, setQ] = useState('')
      const catalog = store.modelCatalog || { groups: [] }
      const [activeTab, setActiveTab] = useState(() => {
        const r = catalog.route
        return (r && catalog.groups.find(g => g.id === r.provider)?.id) || catalog.groups[0]?.id || ''
      })
      const route = catalog.route
      const pick = (provider, model) => saveSettings({ provider, model, followSessionModel: false })
      const query = q.trim().toLowerCase()
      const hits = useMemo(() => {
        if (!query) return []
        const out = []
        for (const g of catalog.groups) for (const m of g.models) {
          if (`${g.label} ${m.id} ${m.name}`.toLowerCase().includes(query)) out.push([g, m])
        }
        return out
      }, [catalog.groups, query])
      const activeGroup = catalog.groups.find(g => g.id === activeTab) || catalog.groups[0]
      const Row = ({ g, m }) => {
        const active = route && route.provider === g.id && route.model === m.id
        return h('div', {
          onClick: () => pick(g.id, m.id),
          style: {
            display: 'flex', alignItems: 'center', gap: 8, padding: '7px 14px', fontSize: 12.5, cursor: 'pointer',
            background: active ? 'rgba(77,124,254,.16)' : 'transparent',
            borderBottom: `1px solid ${C.border}`,
          },
        },
          h('span', { style: { width: 14, color: C.brand } }, active ? '✓' : ''),
          h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, m.name || m.id),
          query ? h('span', { style: { fontSize: 10.5, color: C.idle } }, g.label) : null,
          m.context ? h('span', { style: { fontSize: 11, color: C.idle, fontFamily: C.mono } }, m.context >= 1024 ? `${Math.round(m.context / 1024)}k` : String(m.context)) : null,
        )
      }
      return h('div', { style: { ...S.pickerBackdrop, display: 'grid', placeItems: 'center' }, onClick: () => patch({ modelOpen: false }) },
        h('div', { style: { ...S.win, position: 'relative', zIndex: 1401, width: 660, maxWidth: 'calc(100vw - 32px)', height: 460, maxHeight: '82vh', pointerEvents: 'auto' }, onClick: e => e.stopPropagation() },
          h('div', { style: S.hd },
            h('div', { style: S.title }, t('chooseModel')),
            h('span', { style: S.sp }),
            h(IconBtn, { title: t('close'), onClick: () => patch({ modelOpen: false }) }, h(Glyph, { name: 'close' })),
          ),
          h('div', { style: { padding: '9px 12px', borderBottom: `1px solid ${C.border}` } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, background: C.panel3, border: `1px solid ${C.border2}`, borderRadius: 8, padding: '5px 10px' } },
              h('span', { style: { color: C.idle } }, '⌕'),
              h('input', {
                style: { flex: 1, background: 'transparent', border: 'none', outline: 'none', color: C.text, font: C.font },
                placeholder: t('searchModel'), value: q, onChange: e => setQ(e.target.value),
              }),
            ),
          ),
          h('div', { className: 'tdp-scroll', style: { display: 'flex', gap: 4, overflowX: 'auto', padding: '6px 12px', borderBottom: `1px solid ${C.border}`, flexShrink: 0 } },
            catalog.groups.map(g => h('div', {
              key: g.id,
              onMouseEnter: () => { setActiveTab(g.id); setQ('') },
              onClick: () => { setActiveTab(g.id); setQ('') },
              style: {
                display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 16, cursor: 'pointer',
                whiteSpace: 'nowrap', fontSize: 12,
                background: activeGroup?.id === g.id && !query ? C.panel3 : 'transparent',
                color: activeGroup?.id === g.id && !query ? C.text : C.muted,
                border: `1px solid ${activeGroup?.id === g.id && !query ? C.brand : C.border}`,
              },
            },
              h('i', { style: { width: 6, height: 6, borderRadius: '50%', background: C.ok } }),
              g.label,
              h('span', { style: { color: C.idle, fontSize: 11 } }, String(g.models.length)),
            )),
          ),
          h('div', { className: 'tdp-scroll', style: S.scroll },
            query
              ? h('div', null,
                h('div', { style: { padding: '6px 14px', fontSize: 11, color: C.idle } }, `${t('searchModel')} · ${hits.length}`),
                hits.map(([g, m], i) => h(Row, { key: `${g.id}:${m.id}:${i}`, g, m })),
                hits.length === 0 ? h('div', { style: { padding: 18, textAlign: 'center', color: C.idle } }, t('noneGroup')) : null,
              )
              : activeGroup
                ? h('div', null,
                  h('div', { style: { padding: '6px 14px', fontSize: 11, color: C.idle } }, `${activeGroup.label} · ${activeGroup.models.length}`),
                  activeGroup.models.map(m => h(Row, { key: m.id, g: activeGroup, m })),
                  activeGroup.models.length === 0 ? h('div', { style: { padding: 18, textAlign: 'center', color: C.idle } }, t('noneGroup')) : null,
                )
                : h('div', { style: { padding: 18, textAlign: 'center', color: C.idle } }, t('noneGroup')),
          ),
          h('div', { style: { ...S.foot, padding: '9px 14px' } },
            h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5 } },
              h('input', {
                type: 'checkbox', checked: !!store.settings.followSessionModel,
                onChange: e => saveSettings({ followSessionModel: e.target.checked, provider: '', model: '' }),
              }),
              t('followSession'),
            ),
            h('span', { style: S.sp }),
            h(Btn, { small: true, kind: 'pri', onClick: async () => { patch({ modelOpen: false }); await refresh() } }, t('done')),
          ),
        ),
      )
    }

    // ----------------------------------------------------- online docs view
    const DOC_STATUSES = ['待启动', '持续跟踪中', '已完结', '暂停']
    const DOC_COLORS = {
      '持续跟踪中': { color: '#9ecbff', border: '#2b4a7a', bg: 'rgba(77,124,254,.10)' },
      '已完结': { color: C.ok, border: '#235c2c', bg: 'rgba(63,185,80,.10)' },
      '待启动': { color: '#ffd479', border: '#6d5320', bg: 'rgba(210,153,34,.10)' },
      '暂停': { color: C.muted, border: C.border2, bg: 'transparent' },
    }
    const DocStatusChip = ({ status, onClick, active }) => {
      const c = DOC_COLORS[status] || DOC_COLORS['持续跟踪中']
      return h('button', {
        type: 'button', onClick, 'data-doc-menu': '1',
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, padding: '2px 8px',
          borderRadius: 20, border: `1px solid ${active ? C.brand : c.border}`, color: c.color,
          background: c.bg, cursor: 'pointer', whiteSpace: 'nowrap',
        },
      },
        h('i', { style: { width: 6, height: 6, borderRadius: '50%', background: 'currentColor' } }),
        status,
      )
    }

    const OnlineDocsView = ({ wide, t, state }) => {
      const docs = state?.onlineDocs || []
      const [filter, setFilter] = useState('all')
      const [menuPos, setMenuPos] = useState(null)
      const [noteUrl, setNoteUrl] = useState('')
      const [noteValue, setNoteValue] = useState('')
      const [busy, setBusy] = useState(false)
      const [adding, setAdding] = useState(false)
      const [form, setForm] = useState({ project: '', url: '', desc: '', status: '持续跟踪中', note: '' })
      const [confirmDeleteUrl, setConfirmDeleteUrl] = useState('')
      const counts = useMemo(() => {
        const c = { all: docs.length }
        for (const s of DOC_STATUSES) c[s] = docs.filter(d => d.status === s).length
        return c
      }, [docs])
      const visible = docs.filter(d => filter === 'all' || d.status === filter)
      const save = async (doc, changes) => {
        setBusy(true)
        try {
          const res = await request('/online-docs', { url: doc.url, ...changes })
          patch({ state: res.state })
          notify(t('docUpdated', { project: doc.project || doc.url, status: res.affected.status }))
          setMenuPos(null)
          setNoteUrl('')
        } catch (error) { notify(String(error.message || error)) }
        finally { setBusy(false) }
      }
      useEffect(() => {
        if (!menuPos) return undefined
        const onDown = (e) => {
          if (!e.target?.closest?.('[data-doc-menu]')) setMenuPos(null)
        }
        window.addEventListener('mousedown', onDown)
        return () => window.removeEventListener('mousedown', onDown)
      }, [menuPos])
      const openLink = (url) => {
        try { window.open(url, '_blank', 'noopener,noreferrer') } catch { /* popup blocked */ }
      }
      const addDoc = async () => {
        setBusy(true)
        try {
          const res = await request('/online-docs', { op: 'add', doc: form })
          patch({ state: res.state })
          notify(t('docAdded', { project: res.affected.project }))
          setAdding(false)
          setForm({ project: '', url: '', desc: '', status: '持续跟踪中', note: '' })
        } catch (error) { notify(String(error.message || error)) }
        finally { setBusy(false) }
      }
      const deleteDoc = async (doc) => {
        setBusy(true)
        try {
          const res = await request('/online-docs', { op: 'delete', url: doc.url })
          patch({ state: res.state })
          notify(t('docDeleted', { project: doc.project }))
          setConfirmDeleteUrl('')
        } catch (error) { notify(String(error.message || error)) }
        finally { setBusy(false) }
      }
      const addForm = adding
        ? h('div', { style: { padding: '10px 12px', borderBottom: `1px solid ${C.border}`, background: C.panel2, display: 'flex', flexDirection: 'column', gap: 7 } },
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            [['project', t('docProject'), '180px'], ['url', t('docUrl'), '240px']].map(([key, label, width]) =>
              h('label', { key, style: { display: 'flex', flexDirection: 'column', gap: 3, flex: 1, minWidth: width } },
                h('span', { style: { fontSize: 11, color: C.idle } }, label),
                h('input', { style: S.input, value: form[key], placeholder: key === 'url' ? 'https://docs.qq.com/sheet/…' : '', onChange: e => setForm({ ...form, [key]: e.target.value }) }),
              ),
            ),
          ),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            [['desc', t('docDesc')], ['note', t('docNote')]].map(([key, label]) =>
              h('label', { key, style: { display: 'flex', flexDirection: 'column', gap: 3, flex: 1, minWidth: 140 } },
                h('span', { style: { fontSize: 11, color: C.idle } }, label),
                h('input', { style: S.input, value: form[key], onChange: e => setForm({ ...form, [key]: e.target.value }) }),
              ),
            ),
            h('label', { style: { display: 'flex', flexDirection: 'column', gap: 3, width: 110 } },
              h('span', { style: { fontSize: 11, color: C.idle } }, t('docStatus')),
              h('select', { style: S.input, value: form.status, onChange: e => setForm({ ...form, status: e.target.value }) },
                DOC_STATUSES.map(s => h('option', { key: s, value: s }, s)),
              ),
            ),
          ),
          h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
            h(Btn, { small: true, ghost: true, onClick: () => setAdding(false) }, t('cancel')),
            h(Btn, { small: true, kind: 'pri', disabled: busy || !form.project.trim() || !form.url.trim(), onClick: addDoc }, t('save')),
          ),
        )
        : null
      const filterRow = h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, padding: '9px 12px', borderBottom: `1px solid ${C.border}`, flexWrap: 'wrap' } },
        [['all', t('docAll')], ...DOC_STATUSES.map(s => [s, s])].map(([key, label]) => h('button', {
          key, type: 'button', onClick: () => setFilter(key),
          style: {
            padding: '2px 9px', borderRadius: 20, fontSize: 11.5, cursor: 'pointer',
            border: `1px solid ${filter === key ? C.brand : C.border2}`,
            color: filter === key ? C.text : C.muted,
            background: filter === key ? 'rgba(77,124,254,.14)' : C.panel3,
          },
        }, `${label} ${counts[key] || 0}`)),
        h('span', { style: S.sp }),
        h('button', { type: 'button', style: S.link, fontSize: 11.5, onClick: () => setAdding(a => !a) }, adding ? t('cancel') : `＋ ${t('addDoc')}`),
        h('span', { style: { color: C.idle } }, ' · '),
        h('button', {
          type: 'button', style: S.link, fontSize: 11.5,
          onClick: () => request('/open', { path: store.settings.filePath }).catch(e => notify(e.message)),
        }, t('editInFile')),
      )
      const noteCell = (doc) => noteUrl === doc.url
        ? h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
          h('input', {
            style: { ...S.input, padding: '3px 7px', fontSize: 11.5 }, value: noteValue,
            placeholder: t('docNote'), onChange: e => setNoteValue(e.target.value),
            onKeyDown: e => { if (e.key === 'Enter') save(doc, { note: noteValue }) },
          }),
          h(Btn, { small: true, kind: 'pri', disabled: busy, onClick: () => save(doc, { note: noteValue }) }, t('save')),
          h(Btn, { small: true, ghost: true, onClick: () => setNoteUrl('') }, t('cancel')),
        )
        : h('span', {
          style: { color: doc.note ? C.muted : C.idle, cursor: 'pointer' },
          title: `${t('docNote')} · 点击编辑`,
          onClick: () => { setNoteUrl(doc.url); setNoteValue(doc.note || '') },
        }, doc.note || '+ 备注')
      const statusCell = (doc) => h('span', { style: { position: 'relative', display: 'inline-block' } },
        h(DocStatusChip, {
          status: doc.status, active: menuPos?.url === doc.url,
          onClick: (e) => {
            if (menuPos?.url === doc.url) { setMenuPos(null); return }
            const r = e.currentTarget.getBoundingClientRect()
            setMenuPos({ url: doc.url, top: r.bottom + 4, left: Math.max(8, Math.min(window.innerWidth - 132, r.left - 40)) })
          },
        }),
        menuPos?.url === doc.url ? h('div', {
          'data-doc-menu': '1',
          style: {
            position: 'fixed', zIndex: 1500, top: menuPos.top, left: menuPos.left,
            background: C.panel3, border: `1px solid ${C.border2}`,
            borderRadius: 8, padding: 4, boxShadow: '0 10px 28px rgba(0,0,0,.5)', minWidth: 120,
          },
        }, DOC_STATUSES.map(s => h('div', {
          key: s,
          onClick: () => save(doc, { status: s }),
          style: {
            padding: '5px 9px', borderRadius: 5, fontSize: 11.5, cursor: 'pointer',
            color: s === doc.status ? C.text : C.muted,
            background: s === doc.status ? 'rgba(77,124,254,.18)' : 'transparent',
          },
        }, s))) : null,
      )
      return h(React.Fragment, null,
        filterRow,
        addForm,
        h('div', { className: 'tdp-scroll', style: S.scroll },
          wide
            ? h('table', { style: S.tbl },
              h('thead', null, h('tr', null,
                h('th', { style: { width: '25%' } }, t('project')),
                h('th', { style: { width: '26%' } }, t('description')),
                h('th', { style: { width: '18%' } }, t('status')),
                h('th', { style: { width: '31%' } }, t('docNote'), ' / ', t('openDoc'), ' / ', t('delete')),
              )),
              h('tbody', null, visible.map(doc => h('tr', { key: doc.url },
                h('td', { style: S.td }, h('span', { style: { fontWeight: 500 } }, doc.project || '—')),
                h('td', { style: { ...S.td, ...S.mono, fontSize: 11.5 } }, doc.desc || '—'),
                h('td', { style: S.td }, statusCell(doc)),
                h('td', { style: S.td },
                  noteCell(doc), ' · ',
                  h('button', { type: 'button', style: S.link, onClick: () => openLink(doc.url) }, t('openDoc'), ' ↗'),
                  ' · ',
                  confirmDeleteUrl === doc.url
                    ? h('span', null,
                      h('button', { type: 'button', style: { ...S.link, color: C.danger }, disabled: busy, onClick: () => deleteDoc(doc) }, t('confirmDelete')),
                      ' ',
                      h('button', { type: 'button', style: S.link, onClick: () => setConfirmDeleteUrl('') }, t('cancel')),
                    )
                    : h('button', { type: 'button', style: { ...S.link, color: C.idle }, onClick: () => setConfirmDeleteUrl(doc.url) }, t('delete')),
                ),
              ))),
            )
            : h('div', null, visible.map(doc => h('div', { key: doc.url, style: S.card },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                h('span', { style: { flex: 1, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, doc.project || '—'),
                statusCell(doc),
              ),
              h('div', { ...S.cardMeta, alignItems: 'center' },
                h('span', null, doc.desc || '—'),
                h('span', { style: { flex: 1 } }),
                h('button', { type: 'button', style: S.link, onClick: () => openLink(doc.url) }, t('openDoc'), ' ↗'),
              ),
              h('div', { style: { marginTop: 5 } }, noteCell(doc)),
              h('div', { style: { marginTop: 5, fontSize: 11 } },
                confirmDeleteUrl === doc.url
                  ? h('span', null,
                    h('button', { type: 'button', style: { ...S.link, color: C.danger }, disabled: busy, onClick: () => deleteDoc(doc) }, t('confirmDelete')),
                    ' ',
                    h('button', { type: 'button', style: S.link, onClick: () => setConfirmDeleteUrl('') }, t('cancel')),
                  )
                  : h('button', { type: 'button', style: { ...S.link, color: C.idle }, onClick: () => setConfirmDeleteUrl(doc.url) }, t('delete')),
              ),
            ))),
          visible.length === 0 ? h('div', { style: { padding: 20, textAlign: 'center', color: C.idle } }, t('noneGroup')) : null,
        ),
        h('div', { style: { ...S.hint, padding: '8px 12px', borderTop: `1px solid ${C.border}`, color: C.idle, fontSize: 11 } }, t('docsHint')),
      )
    }

    // ----------------------------------------------------- main panel comp
    let ctxLayout = null
    let ctxSidebarRight = null
    const defaultGeom = () => {
      const w = 620, h = 600
      return {
        w, h,
        x: Math.max(8, Math.round((window.innerWidth - w) / 2)),
        y: Math.max(8, Math.round((window.innerHeight - h) / 2) - 40),
      }
    }
    const loadGeom = () => {
      try {
        const raw = localStorage.getItem(GEOM_KEY)
        if (raw) {
          const g = JSON.parse(raw)
          if (['x', 'y', 'w', 'h'].every(k => Number.isFinite(Number(g[k])))) {
            return { x: +g.x, y: +g.y, w: +g.w, h: +g.h }
          }
        }
      } catch { /* ignore */ }
      return defaultGeom()
    }
    const saveGeom = (g) => { try { localStorage.setItem(GEOM_KEY, JSON.stringify(g)) } catch { /* ignore */ } }
    const openSidebarTodo = () => {
      if (store.settings.mode === 'sidebar') patch({ overlayOpen: false })
      patch({ view: 'list' })
      try {
        if (ctxSidebarRight?.openTab) ctxSidebarRight.openTab(SIDEBAR_KIND, {})
        else ctxLayout?.selectPanel?.(PANEL_ID)
      } catch { /* sidebar unavailable */ }
      void refresh()
    }

    /**
     * Empty-ledger state: the configured file is absent. Offer the two ways out —
     * generate a valid template at a folder the user names, or change the path.
     */
    function MissingLedgerView({ t }) {
      const s = useStore()
      const [dir, setDir] = useState(() => {
        const p = String(s.missingPath || s.settings.filePath || '')
        // Only strip a trailing file name; a path that is not a .md file is
        // already the folder the user meant.
        return /\.md$/i.test(p) ? p.replace(/[\\/][^\\/]*$/, '') : p
      })
      const [busy, setBusy] = useState(false)
      const [probe, setProbe] = useState(null)
      const [error, setError] = useState('')
      const target = probe?.target || (dir ? `${dir.replace(/[\\/]+$/, '')}\\todolist.md` : '')
      const generate = async () => {
        setBusy(true)
        setError('')
        try {
          const res = await request('/init', { dir })
          saveSettings({ filePath: res.created })
          patch({ missing: false, missingPath: '' })
          await refresh()
          notify(t('genOk', { p: res.created }))
        } catch (e) { setError(t('initFailed', { e: e.message })) }
        finally { setBusy(false) }
      }
      const inspect = async () => {
        setBusy(true)
        setError('')
        try {
          const res = await request('/browse', { dir })
          setProbe(res)
        } catch (e) { setError(String(e.message || e)); setProbe(null) }
        finally { setBusy(false) }
      }
      return h('div', { style: { padding: '16px 16px 20px', display: 'flex', flexDirection: 'column', gap: 10 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 7 } },
          h('span', { style: { width: 8, height: 8, borderRadius: '50%', background: C.danger, flex: '0 0 auto' } }),
          h('span', { style: { fontWeight: 600, fontSize: 13 } }, t('missingTitle')),
        ),
        h('div', { style: { ...S.mono, fontSize: 11.5, color: C.muted, wordBreak: 'break-all' } }, s.missingPath || s.settings.filePath),
        h('div', { style: { ...S.sub, fontSize: 12, lineHeight: 1.6 } }, t('missingHint')),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          h('span', { style: { color: C.muted, fontSize: 12 } }, t('dirLabel')),
          h('input', {
            style: { ...S.input, flex: 1, minWidth: 200, fontFamily: C.mono, fontSize: 12 },
            value: dir, placeholder: t('dirPlaceholder'),
            onChange: e => { setDir(e.target.value); setProbe(null) },
            onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); void inspect() } },
          }),
          h(Btn, { small: true, ghost: true, disabled: busy || !dir.trim(), onClick: inspect }, t('browseDir')),
        ),
        probe && !probe.exists
          ? h('div', { style: { ...S.sub, fontSize: 11.5, color: C.danger } }, `目录不存在：${probe.dir}`)
          : null,
        probe && probe.exists && probe.mdFiles.length > 0
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            h('div', { style: { fontSize: 11.5, color: C.idle } }, `${t('dirLabel')}：${probe.dir}`),
            ...probe.mdFiles.map(name => h('div', {
              key: name, style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 },
            },
              h('span', { style: { ...S.mono, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, name),
              name === 'todolist.md'
                ? h('span', { style: { ...S.sub, fontSize: 11 } }, '✓')
                : h(Btn, {
                  small: true, ghost: true,
                  onClick: () => {
                    const full = `${probe.dir.replace(/[\\/]+$/, '')}\\${name}`
                    saveSettings({ filePath: full })
                    patch({ missing: false })
                    void refresh()
                  },
                }, t('useThis')),
            )),
          )
          : probe && probe.exists ? h('div', { style: { ...S.sub, fontSize: 11.5 } }, t('dirEmpty')) : null,
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          h(Btn, { small: true, kind: 'pri', disabled: busy || !target, onClick: generate }, `＋ ${t('genTemplate')}`),
          h(Btn, { small: true, ghost: true, onClick: () => patch({ view: 'settings' }) }, t('goSettings')),
        ),
        target ? h('div', { style: { ...S.sub, fontSize: 11, wordBreak: 'break-all' } }, t('willCreate', { p: target })) : null,
        error ? h('div', { style: { fontSize: 12, color: C.danger } }, error) : null,
      )
    }

    function TodolistPanel({ surface }) {
      const t = translate
      const container = useRef(null)
      const [wide, setWide] = useState(surface === 'overlay')
      const [geom, setGeom] = useState(loadGeom)
      const cleanupRef = useRef(null)
      const geomRef = useRef(geom)
      geomRef.current = geom
      const s = useStore()
      const state = s.state
      const summary = state?.summary || { total: 0, active: 0, overdue: 0 }

      useEffect(() => () => { cleanupRef.current?.() }, [])

      const startDrag = (mode) => (e) => {
        if (surface !== 'overlay' || e.button !== 0) return
        if (mode === 'move' && e.target?.closest?.('button,input,select')) return
        e.preventDefault()
        const startX = e.clientX, startY = e.clientY
        const base = { ...geomRef.current }
        const onMove = (ev) => {
          const dx = ev.clientX - startX, dy = ev.clientY - startY
          let next
          if (mode === 'move') {
            const x = Math.max(0, Math.min(window.innerWidth - 80, base.x + dx))
            const y = Math.max(0, Math.min(window.innerHeight - 48, base.y + dy))
            next = { ...base, x, y }
          } else {
            const w = Math.max(380, Math.min(window.innerWidth - base.x - 8, base.w + dx))
            const h = Math.max(320, Math.min(window.innerHeight - base.y - 8, base.h + dy))
            next = { ...base, w, h }
          }
          geomRef.current = next
          setGeom(next)
        }
        const onUp = () => {
          cleanupRef.current?.()
          cleanupRef.current = null
        }
        cleanupRef.current = () => {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
          saveGeom(geomRef.current)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
      }

      useEffect(() => {
        const el = container.current
        if (!el || typeof ResizeObserver === 'undefined') return undefined
        const ro = new ResizeObserver((entries) => {
          const width = entries[0]?.contentRect?.width || 0
          if (width > 0) setWide(width >= 480)
        })
        ro.observe(el)
        return () => ro.disconnect()
      }, [])

      useEffect(() => {
        if (!state) void refresh()
      }, [state])

      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') {
            if (store.modelOpen) patch({ modelOpen: false })
            else if (surface === 'overlay' && store.overlayOpen) patch({ overlayOpen: false })
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [surface])

      const header = h('div', {
        style: { ...S.hd, cursor: surface === 'overlay' ? 'move' : 'default' },
        title: surface === 'overlay' ? t('drag') : undefined,
        onMouseDown: startDrag('move'),
      },
        h('div', { style: S.title }, t('title')),
        h('span', { style: S.stat }, t('activeStat', { n: String(summary.active), m: String(summary.overdue) })
          + ` · ${t('docCount', { n: String((state?.onlineDocs || []).length) })}`),
        h('span', { style: S.sp }),
        h(IconBtn, { title: t('refresh'), onClick: () => refresh() }, h(Glyph, { name: 'refresh' })),
        surface === 'overlay' ? h(IconBtn, {
          title: t('sidebar'),
          onClick: () => {
            if (store.settings.mode === 'both') { openSidebarTodo(); return }
            saveSettings({ mode: 'sidebar' })
            patch({ overlayOpen: false })
            openSidebarTodo()
          },
        }, h(Glyph, { name: 'sidebar' })) : h(IconBtn, {
          title: t('overlay'),
          onClick: () => {
            saveSettings({ mode: 'overlay' })
            patch({ overlayOpen: true, view: 'list' })
            try { ctxSidebarRight?.openTab?.('guide', { replaceTab: true }) } catch { /* ignore */ }
          },
        }, h(Glyph, { name: 'overlay' })),
        surface === 'overlay' ? h(IconBtn, { title: t('close'), onClick: () => patch({ overlayOpen: false }) }, h(Glyph, { name: 'close' })) : null,
      )
      const tabBar = h('div', { style: { display: 'flex', gap: 4, padding: '5px 12px', borderBottom: `1px solid ${C.border}`, background: C.bg } },
        [['list', t('listLabel')], ['chat', t('chatEntry')], ['docs', t('docsTab')], ['report', t('report')], ['settings', t('settings')]].map(([key, label]) =>
          h('button', {
            key, type: 'button', onClick: () => patch({ view: key }),
            style: {
              padding: '3px 10px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12,
              color: s.view === key ? C.text : C.muted,
              background: s.view === key ? C.panel3 : 'transparent',
              fontWeight: s.view === key ? 500 : 400,
            },
          }, label),
        ),
      )

      let body
      if (s.error && s.missing) body = h(MissingLedgerView, { t })
      else if (s.error) body = h('div', { style: { padding: 20, color: C.danger } }, t('error', { e: s.error }))
      else if (s.view === 'detail') body = h(DetailView, { t, state })
      else if (s.view === 'chat') body = h(ChatView, { t })
      else if (s.view === 'docs') body = h(OnlineDocsView, { wide: surface === 'overlay' ? wide : false, t, state })
      else if (s.view === 'settings') body = h(SettingsView, { t, surface })
      else if (s.view === 'report') body = h(ReportView, { t })
      else body = h(ListView, { wide: surface === 'overlay' ? wide : false, t, state })

      const content = h('div', {
        ref: container,
        style: {
          ...S.win,
          ...(surface === 'overlay'
            ? { ...S.overlay, left: geom.x, top: geom.y, width: geom.w, height: geom.h }
            : S.sidebarCard),
        },
      },
        h('style', null, SCROLL_CSS),
        s.view === 'detail' ? null : h(React.Fragment, null, header, tabBar),
        s.loading && !state ? h('div', { style: { padding: 24, color: C.idle } }, t('loading')) : body,
        s.notice ? h('div', {
          style: { padding: '6px 14px', background: C.panel3, color: C.ok, fontSize: 11.5, borderTop: `1px solid ${C.border}` },
        }, s.notice) : null,
        surface === 'overlay'
          ? h('div', { title: t('resize'), onMouseDown: startDrag('resize'), style: S.resizeHandle })
          : null,
      )
      return h(React.Fragment, null,
        surface === 'sidebar'
          ? h('div', { style: S.sidebarWrap }, h('div', { style: S.sidebarCard }, content))
          : content,
        s.modelOpen ? h(ModelPicker, { t }) : null,
      )
    }

    function FooterButton({ wide }) {
      const s = useStore()
      const overdue = s.state?.summary?.overdue || 0
      return h('button', {
        type: 'button',
        title: translate('entry'),
        onClick: () => {
          const next = !s.overlayOpen
          patch({ overlayOpen: next })
          if (next) void refresh()
        },
        style: {
          display: 'flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent',
          color: s.overlayOpen ? C.brand : C.muted, cursor: 'pointer', padding: '6px 8px',
          fontSize: wide ? 12 : 10, whiteSpace: 'nowrap',
        },
      },
        h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 },
          h('rect', { x: 3, y: 4, width: 18, height: 17, rx: 3 }),
          h('path', { d: 'M8 10l2 2 3-3M15 10h3M8 17l2 2 3-3M15 17h3' }),
        ),
        wide ? h('span', null, translate('entry')) : null,
        overdue > 0 ? h('span', {
          style: { background: C.danger, color: '#fff', borderRadius: 10, fontSize: 10, padding: '0 5px', lineHeight: '16px' },
        }, String(overdue)) : null,
      )
    }

    function GuideIcon({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 16
      return h('svg', { width: edge, height: edge, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'aria-hidden': 'true' },
        h('rect', { x: 3, y: 4, width: 18, height: 17, rx: 3 }),
        h('path', { d: 'M8 10l2 2 3-3M15 10h3M8 17l2 2 3-3M15 17h3' }),
      )
    }

    function OverlaySlot() {
      const s = useStore()
      return s.overlayOpen ? h(TodolistPanel, { surface: 'overlay' }) : null
    }

    return {
      inject: ['slots', 'locale', 'configForms', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        ctxLayout = ctx.get('layout') || null
        ctxSidebarRight = ctx.sidebarRight || null
        ctx.effect(() => ctx.locale.register(NS, LOCALE), 'todolist-panel: locale')
        translate = ctx.locale.bind(NS)
        try {
          const form = ctx.get('configForms')?.get?.(PANEL_ID)
          const hostValue = form?.getSnapshot?.()?.value
          if (hostValue) {
            const merged = { ...DEFAULTS }
            for (const key of Object.keys(DEFAULTS)) {
              if (hostValue[key] !== undefined && hostValue[key] !== null && hostValue[key] !== '') merged[key] = hostValue[key]
            }
            store.settings = { ...merged, ...store.settings }
          }
        } catch { /* configForms optional */ }

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register(
          { name: 'sidebar.footer.action', id: PANEL_ID, order: 5, label: () => translate('entry'), locale: NS },
          FooterButton,
        ))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register(
          { name: 'shell.overlay', id: `${PANEL_ID}-overlay`, order: 105, label: () => translate('entry'), locale: NS },
          OverlaySlot,
        ))
        // Right-sidebar guide card + tab body: this is where DSH (and
        // dsh-better-sidebar's start page) shows sidebar panels, so the todo
        // list docks in the sidebar instead of the centre column.
        ctx.effect(() => ctx.sidebarRightTabs?.register?.({
            id: SIDEBAR_ID,
            kind: SIDEBAR_KIND,
            priority: 'extension',
            title: () => translate('nav'),
            guide: [{
              id: 'todos',
              title: () => translate('nav'),
              description: () => translate('guideDesc'),
              icon: GuideIcon,
              order: 5,
            }],
          }), 'todolist-panel: right sidebar guide card')
        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: SIDEBAR_ID, locale: NS },
          () => h(TodolistPanel, { surface: 'sidebar' }),
        ))
        ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab.title', key: SIDEBAR_ID, locale: NS },
          () => h('span', null, translate('nav')),
        ))
      },
    }
  },
})
