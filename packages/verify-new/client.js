/**
 * @local/verify-new — browser half.
 *
 * Registers a **验新** tab on the Plugins page (settings.plugins.tab list
 * slot, same mechanism as the plugin market's Discover tab). The tab renders
 * the full panel: scan toolbar, AI-analysis model center, plugin selector,
 * results table, and report card. All data comes from the Host routes in
 * index.js through same-origin fetch; nothing is computed locally.
 */
window.__ModuleLoader__.load({
  id: '@local/verify-new',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    const NS = 'verifyNew'
    const PLUGINS_PATH = '/verify-new/plugins'
    const SCAN_PATH = '/verify-new/scan'
    const MODELS_PATH = '/verify-new/models'
    const ANALYZE_PATH = '/verify-new/analyze'
    const REPORT_PATH = '/verify-new/report'
    const OPEN_PATH = '/verify-new/open'
    const UPDATE_PATH = '/verify-new/update'
    const UPDATABLE_PATH = '/verify-new/updatable'

    const SELECTED_KEY = 'verify-new:selected-plugins:v1'
    const MODEL_KEY = 'verify-new:analysis-model:v1'
    const AUTO_KEY = 'verify-new:auto-analyze:v1'
    // The last finished scan, so leaving the tab and coming back shows the same
    // result instead of an empty panel.
    const SESSION_KEY = 'verify-new:last-run:v1'

    const zh = {
      nav: '验新',
      title: '插件验新',
      lastCheck: '上次检查：{time}',
      never: '尚未检查',
      scanning: '检查中 {done}/{total} · {name}',
      scanDone: '检查完成 · {time}',
      scanStopped: '已停止（已完成部分保留）',
      start: '开始检查',
      stop: '停止',
      modelsTitle: 'AI 分析模型',
      modelsHint: '深度分析 CHANGELOG 差异时使用',
      channel: '渠道',
      model: '模型',
      sessionDefault: '跟随会话当前选择',
      autoAnalyze: '检查后自动分析有新版本的插件',
      analyzeBatch: '对新版本项批量 AI 分析',
      costNote: 'AI 分析消耗所选模型的积分；规则检查本身零消耗。',
      selectionTitle: '参与验新的插件',
      selectionHint: '不必全选；选择会自动记住',
      filter: '搜索插件名…',
      all: '全选',
      none: '清空',
      selectedCount: '已选 {n} / {total}',
      resultsTitle: '检查结果',
      total: '扫描',
      upd: '有新版',
      sug: '建议升级',
      opt: '可选',
      hold: '暂缓',
      fail: '失败/跳过',
      colPlugin: '插件',
      colCurrent: '当前',
      colLatest: '最新',
      colVerdict: '结论',
      colEngine: '兼容性',
      expandHint: '点击任意行展开 CHANGELOG 摘要与 AI 结论。',
      verdictSug: '建议升级',
      verdictOpt: '可选升级',
      verdictHold: '暂缓',
      verdictNone: '无需升级',
      verdictFail: '查询失败',
      engineOk: '通过',
      engineBad: '不兼容',
      engineUnknown: '未知',
      aiAnalyze: 'AI 分析此插件',
      aiAnalyzing: 'AI 分析中…',
      aiFailed: 'AI 分析未完成：{message}',
      update: '更新',
      updating: '更新中…',
      updateDone: '已更新到 {version}',
      updateFailed: '更新失败：{message}',
      updateRestart: '已更新，需重启 DSH 生效',
      updateConfirm: '把 {name} 从 {from} 更新到 {to}？更新会替换该插件，失败时自动回滚。',
      updateNotAllowed: '不能一键更新：{reason}',
      updateNone: '没有可更新的版本',
      reportTitle: '验新报告',
      reportNone: '尚未生成——首次检查后自动落盘',
      openDir: '打开目录',
      openFile: '打开文件',
      descTitle: '主要功能',
      modifiedTitle: '本机修改',
      modifiedYes: '已修改',
      modifiedNo: '未修改',
      modifiedUnknown: '未知',
      changelogTitle: '升级日志总结',
      noUpdateDetail: '当前已是最新版本，无需升级，不做详细分析。',
      aiNote: '模型未返回合法 JSON，仅保留原文',
      loadFailed: '读取失败：{message}',
      noPlugins: '没有可检查的插件。',
      selectHint: '请至少选择一个插件。',
    }
    const en = {
      nav: 'Verify-new',
      title: 'Plugin verify-new',
      lastCheck: 'Last check: {time}',
      never: 'Not checked yet',
      scanning: 'Checking {done}/{total} · {name}',
      scanDone: 'Check complete · {time}',
      scanStopped: 'Stopped (partial results kept)',
      start: 'Start check',
      stop: 'Stop',
      modelsTitle: 'AI analysis model',
      modelsHint: 'Used when deep-analyzing changelog diffs',
      channel: 'Channel',
      model: 'Model',
      sessionDefault: 'Follow current session choice',
      autoAnalyze: 'Auto-analyze plugins with updates after check',
      analyzeBatch: 'Batch AI-analyze plugins with updates',
      costNote: "AI analysis uses the chosen model's credits; the rule check is free.",
      selectionTitle: 'Plugins to verify',
      selectionHint: 'Not every plugin is required; the choice is remembered',
      filter: 'Search plugin name…',
      all: 'Select all',
      none: 'Clear',
      selectedCount: '{n} / {total} selected',
      resultsTitle: 'Check results',
      total: 'Scanned',
      upd: 'Newer',
      sug: 'Suggested',
      opt: 'Optional',
      hold: 'Hold',
      fail: 'Failed/skipped',
      colPlugin: 'Plugin',
      colCurrent: 'Current',
      colLatest: 'Latest',
      colVerdict: 'Verdict',
      colEngine: 'Compat',
      expandHint: 'Click a row to expand its changelog summary and AI verdict.',
      verdictSug: 'Suggest upgrade',
      verdictOpt: 'Optional upgrade',
      verdictHold: 'Hold',
      verdictNone: 'Up to date',
      verdictFail: 'Query failed',
      engineOk: 'OK',
      engineBad: 'Incompatible',
      engineUnknown: 'Unknown',
      aiAnalyze: 'AI-analyze this plugin',
      aiAnalyzing: 'AI analyzing…',
      aiFailed: 'AI analysis unavailable: {message}',
      update: 'Update',
      updating: 'Updating…',
      updateDone: 'Updated to {version}',
      updateFailed: 'Update failed: {message}',
      updateRestart: 'Updated — restart DSH to apply',
      updateConfirm: 'Update {name} from {from} to {to}? The plugin is replaced, and a failure rolls back automatically.',
      updateNotAllowed: 'Cannot update from here: {reason}',
      updateNone: 'No version to update to',
      reportTitle: 'Verification report',
      reportNone: 'Not generated yet — written automatically after the first check',
      openDir: 'Open folder',
      openFile: 'Open file',
      descTitle: 'Primary purpose',
      modifiedTitle: 'Locally modified',
      modifiedYes: 'Modified',
      modifiedNo: 'Unmodified',
      modifiedUnknown: 'Unknown',
      changelogTitle: 'Changelog summary',
      noUpdateDetail: 'Already up to date; no detailed analysis needed.',
      aiNote: 'Model returned no valid JSON; raw text kept',
      loadFailed: 'Load failed: {message}',
      noPlugins: 'No plugins to verify.',
      selectHint: 'Select at least one plugin.',
    }
    const dictionaries = { zh, en }

    /**
     * Translation helper. `apply` rebinds this to the host locale service
     * (`ctx.locale.bind(NS)`); this fallback keeps the panel usable when the
     * locale service is unavailable (always resolves the Chinese dictionary).
     */
    let t = (key, vars) => {
      let text = zh[key] ?? key
      if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v))
      return text
    }

    /* ---- styles (host theme tokens only) ---- */
    function ensureStyles() {
      const el = document.createElement('style')
      el.textContent = [
        '.vn-root { display:flex; flex-direction:column; gap:14px; }',
        '.vn-card { border:.5px solid var(--dsw-alias-border-l2); border-radius:10px; background:var(--dsw-alias-bg-layer-3, rgba(128,128,128,.06)); padding:14px 16px; }',
        '.vn-card > h2 { font-size:14px; font-weight:600; margin:0 0 10px; display:flex; align-items:center; gap:8px; }',
        '.vn-card > h2 .vn-hint { font-weight:400; font-size:12px; color:var(--dsw-alias-label-secondary); }',
        '.vn-row { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }',
        '.vn-btn { padding:6px 16px; border-radius:7px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2, #202024); color:var(--dsw-alias-label-primary); cursor:pointer; font-size:13px; }',
        '.vn-btn.primary { background:var(--dsw-alias-interactive-bg, #2f6fe0); border-color:transparent; color:#fff; }',
        '.vn-btn:disabled { opacity:.45; cursor:not-allowed; }',
        '.vn-btn.small { padding:3px 10px; font-size:12px; }',
        '.vn-progress { flex:1; min-width:120px; height:6px; background:var(--dsw-alias-bg-layer-2, #202024); border-radius:4px; overflow:hidden; }',
        '.vn-progress > i { display:block; height:100%; width:0; background:var(--dsw-alias-interactive-bg, #2f6fe0); transition:width .2s; }',
        '.vn-meta { font-size:12px; color:var(--dsw-alias-label-secondary); }',
        '.vn-select { background:var(--dsw-alias-bg-layer-2, #202024); color:var(--dsw-alias-label-primary); border:1px solid var(--dsw-alias-border-l2); border-radius:7px; padding:5px 10px; font-size:13px; min-width:150px; }',
        '.vn-tools { display:flex; gap:8px; align-items:center; margin-bottom:8px; }',
        '.vn-tools input[type=text] { flex:1; background:var(--dsw-alias-bg-layer-2, #202024); border:1px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-label-primary); border-radius:7px; padding:5px 10px; font-size:13px; }',
        '.vn-list { max-height:220px; overflow-y:auto; border:1px solid var(--dsw-alias-border-l2); border-radius:8px; }',
        '.vn-item { display:flex; align-items:center; gap:8px; padding:5px 10px; border-bottom:1px solid var(--dsw-alias-border-l2); }',
        '.vn-item:last-child { border-bottom:none; }',
        '.vn-item:hover { background:var(--dsw-alias-bg-layer-2, #202024); }',
        '.vn-item .vn-name { flex:1; font-size:12.5px; color:var(--dsw-alias-label-primary); }',
        '.vn-item .vn-ver { font-size:12px; color:var(--dsw-alias-label-secondary); }',
        '.vn-tag { font-size:10px; color:#fff; border-radius:4px; padding:1px 6px; }',
        '.vn-tag.npm { background:#3f6fb9; } .vn-tag.git { background:#7a5fb9; } .vn-tag.local { background:#6b7280; } .vn-tag.official { background:#2e8f7a; } .vn-tag.own { background:#b45309; }',
        '.vn-stats { display:flex; gap:14px; flex-wrap:wrap; margin-bottom:10px; }',
        '.vn-stat { background:var(--dsw-alias-bg-layer-2, #202024); border-radius:8px; padding:6px 14px; font-size:12px; color:var(--dsw-alias-label-secondary); }',
        '.vn-stat b { display:block; font-size:18px; color:var(--dsw-alias-label-primary); }',
        '.vn-stat.upd b { color:var(--dsw-alias-state-warning-primary, #e8a13c); }',
        '.vn-stat.sug b { color:var(--dsw-alias-state-error-primary); }',
        '.vn-table { width:100%; border-collapse:collapse; font-size:12.5px; }',
        '.vn-table th { text-align:left; color:var(--dsw-alias-label-secondary); font-weight:500; padding:6px 8px; border-bottom:1px solid var(--dsw-alias-border-l2); }',
        '.vn-table td { padding:6px 8px; border-bottom:1px solid var(--dsw-alias-border-l2); }',
        '.vn-rowmain:hover { background:var(--dsw-alias-bg-layer-2, #202024); cursor:pointer; }',
        '.vn-v.sug { color:var(--dsw-alias-state-error-primary); font-weight:600; }',
        '.vn-v.opt { color:var(--dsw-alias-state-warning-primary, #e8a13c); font-weight:600; }',
        '.vn-v.hold { color:var(--dsw-alias-label-secondary); font-weight:600; }',
        '.vn-v.none { color:var(--dsw-alias-state-success-primary, #3fb96f); font-weight:600; }',
        '.vn-detail > td { background:var(--dsw-alias-bg-layer-2, #202024); padding:10px 14px; }',
        '.vn-detailbody { display:none; }',
        '.vn-detailbody.open { display:block; }',
        '.vn-detailbody h4 { font-size:12px; color:var(--dsw-alias-label-secondary); margin:6px 0 3px; }',
        '.vn-detailbody pre { white-space:pre-wrap; font:12px/1.6 Consolas, monospace; color:var(--dsw-alias-label-secondary); margin:0; }',
        '.vn-ai { margin-top:8px; padding:8px 12px; border-left:3px solid var(--dsw-alias-interactive-bg, #2f6fe0); background:var(--dsw-alias-interactive-bg-soft, rgba(47,111,224,.1)); border-radius:4px; font-size:12.5px; color:var(--dsw-alias-label-primary); }',
        '.vn-path { font:12px/1.6 Consolas, monospace; background:var(--dsw-alias-bg-layer-2, #202024); border:1px solid var(--dsw-alias-border-l2); border-radius:6px; padding:5px 10px; word-break:break-all; }',
      ].join('\n')
      document.head.appendChild(el)
      return () => { try { el.remove() } catch { /* gone */ } }
    }

    async function postJson(path, body) {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.message || `HTTP ${res.status}`)
      }
      return res.json()
    }

    /** Strip the trailing file name from a path, returning its directory. */
    function dirnameOf(target) {
      if (!target) return ''
      const norm = String(target).replace(/\/+$/, '')
      const idx = norm.lastIndexOf('\\') >= 0 ? norm.lastIndexOf('\\') : norm.lastIndexOf('/')
      return idx >= 0 ? norm.slice(0, idx) : norm
    }

    /**
     * Hand a report path to the Host's native opener. The renderer cannot
     * reach `file://` under the webview security policy, so opening is done
     * by the Host route, which spawns the OS default opener.
     */
    async function openPath(target) {
      if (!target) return
      try {
        const data = await postJson(OPEN_PATH, { path: target })
        if (!data.ok) throw new Error(data.error || 'open failed')
      } catch (e) {
        setOpenError(String(e.message || e))
      }
    }

    function readSelected() {
      try {
        const raw = localStorage.getItem(SELECTED_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        if (parsed && typeof parsed === 'object') return parsed
      } catch { /* ignore */ }
      return null
    }
    function writeSelected(map) {
      try { localStorage.setItem(SELECTED_KEY, JSON.stringify(map)) } catch { /* private mode */ }
    }
    function readModel() {
      try {
        const raw = localStorage.getItem(MODEL_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        if (parsed && typeof parsed === 'object' && parsed.provider && parsed.model) return parsed
      } catch { /* ignore */ }
      return null
    }
    function writeModel(route) {
      try { localStorage.setItem(MODEL_KEY, JSON.stringify(route)) } catch { /* private mode */ }
    }
    /** Auto-analysis defaults to ON; only an explicit "off" is remembered. */
    function readAutoAnalyze() {
      try {
        return localStorage.getItem(AUTO_KEY) !== '0'
      } catch { return true }
    }
    function writeAutoAnalyze(value) {
      try { localStorage.setItem(AUTO_KEY, value ? '1' : '0') } catch { /* private mode */ }
    }
    /** The last finished scan: rows, summary, AI verdicts and report path. */
    function readSession() {
      try {
        const raw = localStorage.getItem(SESSION_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        if (parsed && Array.isArray(parsed.rows)) return parsed
      } catch { /* ignore */ }
      return null
    }
    function writeSession(session) {
      try {
        // A large scan can exceed the quota; the panel then simply starts empty
        // instead of throwing inside an async stream callback.
        localStorage.setItem(SESSION_KEY, JSON.stringify(session))
      } catch { /* private mode or quota exceeded */ }
    }
    function clearSession() {
      try { localStorage.removeItem(SESSION_KEY) } catch { /* ignore */ }
    }

    const TAG_LABEL = { npm: 'npm', git: 'GitHub', local: '本地', official: '官方', own: '自有' }

    function VerdictCell({ verdict }) {
      const cls = { sug: 'vn-v sug', opt: 'vn-v opt', hold: 'vn-v hold', none: 'vn-v none', fail: 'vn-v fail' }[verdict] || 'vn-v'
      return h('span', { className: cls }, t(`verdict${verdict.charAt(0).toUpperCase()}${verdict.slice(1)}`))
    }

    function EngineCell({ engine }) {
      if (!engine) return h('span', null, '—')
      if (engine.ok === false) return h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, t('engineBad'))
      if (engine.ok === null) return h('span', { className: 'vn-meta' }, t('engineUnknown'))
      return h('span', { className: 'vn-meta' }, t('engineOk'))
    }

    function VerifyNewSection() {
      useEffect(() => { return ensureStyles() }, [])

      const [plugins, setPlugins] = useState([])
      const [selected, setSelected] = useState({})
      const [rows, setRows] = useState([])
      const [summary, setSummary] = useState(null)
      const [scanning, setScanning] = useState(false)
      const [progText, setProgText] = useState('')
      const [progPct, setProgPct] = useState(0)
      const [lastCheck, setLastCheck] = useState(null)
      const [groups, setGroups] = useState([])
      const [modelRoute, setModelRoute] = useState(null)
      const [autoAnalyze, setAutoAnalyze] = useState(readAutoAnalyze)
      const [aiMap, setAiMap] = useState({})
      const [reportPath, setReportPath] = useState('')
      const [error, setError] = useState('')
      const [openError, setOpenError] = useState('')
      const [filterText, setFilterText] = useState('')
      const stopRef = useRef(false)
      // Ref keeps the latest rows (including AI verdicts) reachable from async
      // callbacks so the report can be regenerated after an analysis finishes.
      const rowsRef = useRef([])
      useEffect(() => { rowsRef.current = rows }, [rows])
      const generatedAtRef = useRef('')
      const reportRowsRef = useRef([])
      // Live mirrors of the state that `persistSession` needs from async
      // callbacks, which close over stale render values.
      const aiMapRef = useRef({})
      const summaryRef = useRef(null)
      const reportPathRef = useRef('')
      useEffect(() => { aiMapRef.current = aiMap }, [aiMap])
      useEffect(() => { summaryRef.current = summary }, [summary])
      useEffect(() => { reportPathRef.current = reportPath }, [reportPath])

      /* ---- load local plugin inventory + model catalog on mount ---- */
      useEffect(() => {
        let alive = true
        // Restore the previous run before anything else so the panel never
        // flashes empty when the user comes back to this tab.
        const session = readSession()
        if (session) {
          setRows(session.rows)
          rowsRef.current = session.rows
          if (session.summary) setSummary(session.summary)
          if (session.aiMap && typeof session.aiMap === 'object') setAiMap(session.aiMap)
          if (typeof session.reportPath === 'string' && session.reportPath) setReportPath(session.reportPath)
          if (session.generatedAt) generatedAtRef.current = session.generatedAt
          if (session.checkedAt) setLastCheck(new Date(session.checkedAt))
          if (typeof session.progText === 'string' && session.progText) setProgText(session.progText)
        }
        postJson(PLUGINS_PATH, {}).then(data => {
          if (!alive) return
          setPlugins(data.rows || [])
          // merge persisted selection; default local plugins off
          const persisted = readSelected()
          const next = {}
          for (const p of data.rows || []) {
            const key = p.name
            next[key] = persisted && persisted[key] === true ? true : (p.source !== 'local')
          }
          setSelected(next)
          writeSelected(next)
        }).catch(e => { if (alive) setError(t('loadFailed', { message: String(e.message || e) })) })
        postJson(MODELS_PATH, {}).then(data => {
          if (!alive) return
          setGroups(data.groups || [])
          const persisted = readModel()
          if (persisted) setModelRoute(persisted)
          else if (data.groups && data.groups[0] && data.groups[0].models && data.groups[0].models[0]) {
            setModelRoute({ provider: data.groups[0].id, model: data.groups[0].models[0].id })
          }
        }).catch(() => { /* model catalog optional */ })
        return () => { alive = false }
      }, [])

      const updateSelected = useCallback((key, value) => {
        setSelected(prev => {
          const next = { ...prev, [key]: value }
          writeSelected(next)
          return next
        })
      }, [])
      const selectAll = useCallback((value) => {
        const next = {}
        for (const p of plugins) next[p.name] = value
        setSelected(next)
        writeSelected(next)
      }, [plugins])

      const startedAt = useRef(0)
      /**
       * Persist the current run so it survives leaving the tab.
       * Called after the scan settles and after every analysis, so the restored
       * panel shows the AI verdicts too, not just the raw scan.
       */
      const persistSession = useCallback((next) => {
        writeSession({
          rows: next.rows,
          summary: next.summary ?? null,
          aiMap: next.aiMap ?? {},
          reportPath: next.reportPath ?? '',
          generatedAt: next.generatedAt ?? '',
          checkedAt: next.checkedAt ?? Date.now(),
          progText: next.progText ?? '',
        })
      }, [])
      const startScan = useCallback(async () => {
        const included = plugins.filter(p => selected[p.name]).map(p => p.name)
        if (included.length === 0) { setError(t('selectHint')); return }
        stopRef.current = false
        setScanning(true)
        setError('')
        setRows([])
        setAiMap({})
        setReportPath('')
        setOpenError('')
        setSummary(null)
        startedAt.current = Date.now()
        const res = await fetch(SCAN_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ include: included }),
        })
        if (!res.ok || !res.body) {
          const err = await res.json().catch(() => ({}))
          setScanning(false)
          setError(t('loadFailed', { message: err.message || `HTTP ${res.status}` }))
          return
        }
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let done = 0
        // Local accumulator: the report and auto-analysis must see every row the
        // stream produced. `rows` state updates are async, so reading it back
        // through a ref would race the stream; this array is pushed in lockstep.
        const collected = []
        try {
          while (true) {
            const { value, done: streamDone } = await reader.read()
            if (streamDone) break
            buffer += decoder.decode(value, { stream: true })
            let nl
            while ((nl = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, nl)
              buffer = buffer.slice(nl + 1)
              if (!line.trim()) continue
              const obj = JSON.parse(line)
              if (obj.type === 'summary') {
                setSummary(obj)
                setScanning(false)
                setProgPct(100)
                setProgText(t('scanDone', { time: new Date().toLocaleTimeString('zh-CN') }))
                setLastCheck(new Date())
                // write report from the locally accumulated rows
                const genAt = new Date().toISOString()
                generatedAtRef.current = genAt
                reportRowsRef.current = collected
                rowsRef.current = collected
                let savedPath = ''
                try {
                  const rep = await postJson(REPORT_PATH, { rows: collected, generatedAt: genAt })
                  if (rep.ok) { savedPath = rep.path; setReportPath(rep.path); setOpenError('') }
                } catch { /* report optional */ }
                // Persist before the (slow) auto-analysis so an interrupted run
                // still leaves the scan result on screen next time.
                persistSession({
                  rows: collected, summary: obj, reportPath: savedPath, generatedAt: genAt,
                  progText: t('scanDone', { time: new Date().toLocaleTimeString('zh-CN') }),
                })
                // auto-analyze only plugins with a newer version
                if (autoAnalyzeRef.current && modelRouteRef.current) {
                  const targets = collected.filter(r => ['sug', 'opt', 'hold'].includes(r.verdict))
                  for (const r of targets) {
                    await analyzeOne(r, modelRouteRef.current)
                  }
                }
                return
              }
              done += 1
              collected.push(obj)
              setRows(prev => [...prev, obj])
              setProgPct(Math.round((done / Math.max(1, included.length)) * 100))
              setProgText(t('scanning', { done, total: included.length, name: obj.name }))
              if (stopRef.current) {
                try { await reader.cancel() } catch { /* ignore */ }
                setScanning(false)
                setProgText(t('scanStopped'))
                return
              }
            }
          }
          setScanning(false)
          setSummary({ total: done, elapsedMs: Date.now() - startedAt.current })
          setProgText(t('scanDone', { time: new Date().toLocaleTimeString('zh-CN') }))
          setLastCheck(new Date())
          const genAt = new Date().toISOString()
          generatedAtRef.current = genAt
          reportRowsRef.current = collected
          rowsRef.current = collected
          let savedPath = ''
          try {
            const rep = await postJson(REPORT_PATH, { rows: collected, generatedAt: genAt })
            if (rep.ok) { savedPath = rep.path; setReportPath(rep.path); setOpenError('') }
          } catch { /* report optional */ }
          persistSession({
            rows: collected, summary: { total: done, elapsedMs: Date.now() - startedAt.current },
            reportPath: savedPath, generatedAt: genAt,
            progText: t('scanDone', { time: new Date().toLocaleTimeString('zh-CN') }),
          })
        } catch (e) {
          setScanning(false)
          setError(t('loadFailed', { message: String(e.message || e) }))
        }
      }, [plugins, selected, persistSession])

      // refs so the stream callback sees live values without re-creating the fetch
      const autoAnalyzeRef = useRef(false)
      const modelRouteRef = useRef(null)
      useEffect(() => { autoAnalyzeRef.current = autoAnalyze }, [autoAnalyze])
      useEffect(() => { modelRouteRef.current = modelRoute }, [modelRoute])

      const stopScan = useCallback(() => { stopRef.current = true }, [])

      /** Regenerate the Markdown report from the current rows. */
      const regenerateReport = useCallback(async () => {
        try {
          const rep = await postJson(REPORT_PATH, {
            rows: rowsRef.current,
            generatedAt: generatedAtRef.current || new Date().toISOString(),
          })
          if (rep.ok) { setReportPath(rep.path); setOpenError('') }
        } catch { /* report optional */ }
      }, [])

      const analyzeOne = useCallback(async (row, route) => {
        setAiMap(prev => ({ ...prev, [row.name]: { loading: true } }))
        let ai
        try {
          const data = await postJson(ANALYZE_PATH, { route, plugin: row })
          ai = { parsed: data.parsed, raw: data.raw, note: data.note, ok: data.ok }
          if (!data.ok && data.code) ai.error = `${data.code}: ${data.message || ''}`
        } catch (e) {
          // Keep the concrete failure visible, both in the UI and in the report.
          ai = { error: String(e.message || e) }
        }
        setAiMap(prev => ({ ...prev, [row.name]: ai }))
        // Write back into rows (including failures) so the report shows why an
        // analysis did not complete, then regenerate the report.
        const next = rowsRef.current.map(r => r.name === row.name ? { ...r, ai } : r)
        rowsRef.current = next
        setRows(next)
        // Keep the AI verdicts with the stored run, so returning to the tab
        // shows the analysed state rather than reverting to "未分析".
        persistSession({
          rows: next,
          aiMap: { ...aiMapRef.current, [row.name]: ai },
          summary: summaryRef.current,
          reportPath: reportPathRef.current,
          generatedAt: generatedAtRef.current,
        })
        await regenerateReport()
      }, [regenerateReport, persistSession])

      const analyzeBatch = useCallback(async () => {
        // Only plugins with a newer version need AI analysis; up-to-date ones
        // are listed in the report summary without a detailed write-up.
        const targets = rows.filter(r => ['sug', 'opt', 'hold'].includes(r.verdict))
        if (targets.length === 0) { setError(t('noPlugins')); return }
        if (!modelRoute) { setError(t('selectHint')); return }
        for (const r of targets) { await analyzeOne(r, modelRoute) }
      }, [rows, modelRoute, analyzeOne])

      const toggleDetail = useCallback((idx) => {
        // toggle by scanning the DOM is fragile; use a state map instead
        setDetailOpen(prev => { const next = { ...prev }; next[idx] = !next[idx]; return next })
      }, [])
      const [detailOpen, setDetailOpen] = useState({})
      // Update state per plugin: { loading, message, error, ok }
      const [updMap, setUpdMap] = useState({})
      // What the Host can actually upgrade, keyed by plugin name.
      const [canUpdate, setCanUpdate] = useState({})
      const updRef = useRef({})
      useEffect(() => { updRef.current = updMap }, [updMap])

      /** Ask the Host which scanned plugins it can upgrade in place. */
      useEffect(() => {
        const names = rows.map(r => r.name)
        if (names.length === 0) { setCanUpdate({}); return }
        let alive = true
        postJson(UPDATABLE_PATH, { names }).then(data => {
          if (!alive) return
          setCanUpdate(data.available === false ? {} : (data.plugins || {}))
        }).catch(() => { if (alive) setCanUpdate({}) })
        return () => { alive = false }
      }, [rows])

      /**
       * Update one plugin to the version the scan found.
       * The Host runs the platform's own update path, which replaces the
       * plugin and rolls back on failure.
       */
      const updateOne = useCallback(async (row) => {
        const target = row.latest
        if (!target) return
        const ok = typeof window === 'undefined' ? true : window.confirm(
          t('updateConfirm', { name: row.name, from: row.current || '?', to: target }),
        )
        if (!ok) return
        setUpdMap(prev => ({ ...prev, [row.name]: { loading: true } }))
        try {
          const data = await postJson(UPDATE_PATH, { name: row.name, version: target })
          if (data.ok) {
            const application = data.result?.result?.application
            const msg = application === 'restart-required' ? t('updateRestart') : t('updateDone', { version: target })
            setUpdMap(prev => ({ ...prev, [row.name]: { ok: true, message: msg } }))
            // The installed version changed: reflect it without a full rescan.
            const next = rowsRef.current.map(r => r.name === row.name ? { ...r, current: target, verdict: 'none', latest: target } : r)
            rowsRef.current = next
            setRows(next)
            persistSession({
              rows: next, aiMap: aiMapRef.current, summary: summaryRef.current,
              reportPath: reportPathRef.current, generatedAt: generatedAtRef.current,
            })
          } else {
            const msg = data.message || data.code || 'unknown error'
            setUpdMap(prev => ({ ...prev, [row.name]: { error: msg } }))
          }
        } catch (e) {
          setUpdMap(prev => ({ ...prev, [row.name]: { error: String(e.message || e) } }))
        }
      }, [persistSession])

      const stats = useMemo(() => {
        const s = { total: rows.length, upd: 0, sug: 0, opt: 0, hold: 0, fail: 0 }
        for (const r of rows) {
          if (['sug', 'opt', 'hold'].includes(r.verdict)) s.upd += 1
          if (s[r.verdict] !== undefined) s[r.verdict] += 1
        }
        return s
      }, [rows])

      return h('div', { className: 'vn-root' },
        /* ① scan toolbar */
        h('div', { className: 'vn-card' },
          h('h2', null, t('title'), h('span', { className: 'vn-hint' }, t('lastCheck', { time: lastCheck ? lastCheck.toLocaleString('zh-CN') : t('never') }))),
          h('div', { className: 'vn-row' },
            h('button', { className: 'vn-btn primary', onClick: startScan, disabled: scanning }, t('start')),
            h('button', { className: 'vn-btn', onClick: stopScan, disabled: !scanning }, t('stop')),
            h('div', { className: 'vn-progress' }, h('i', { style: { width: progPct + '%' } })),
            h('span', { className: 'vn-meta' }, progText),
          ),
          error ? h('div', { className: 'vn-meta', style: { color: 'var(--dsw-alias-state-error-primary)', marginTop: 8 } }, error) : null,
        ),

        /* ② model center */
        h('div', { className: 'vn-card' },
          h('h2', null, t('modelsTitle'), h('span', { className: 'vn-hint' }, t('modelsHint'))),
          h('div', { className: 'vn-row' },
            h('span', { className: 'vn-meta' }, t('channel')),
            h('select', {
              className: 'vn-select',
              value: modelRoute?.provider || '',
              onChange: e => {
                const pid = e.target.value
                const grp = groups.find(g => g.id === pid)
                const first = grp && grp.models && grp.models[0]
                const next = { provider: pid, model: first ? first.id : '' }
                setModelRoute(next); writeModel(next)
              },
            },
              h('option', { value: '' }, t('sessionDefault')),
              ...groups.map(g => h('option', { key: g.id, value: g.id }, g.label || g.id)),
            ),
            h('span', { className: 'vn-meta' }, t('model')),
            h('select', {
              className: 'vn-select',
              value: modelRoute?.model || '',
              onChange: e => {
                const mid = e.target.value
                const next = { provider: modelRoute?.provider || '', model: mid }
                setModelRoute(next); writeModel(next)
              },
            },
              h('option', { value: '' }, t('sessionDefault')),
              ...((groups.find(g => g.id === modelRoute?.provider)?.models) || []).map(m => h('option', { key: m.id, value: m.id }, m.name || m.id)),
            ),
            h('label', { style: { fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 } },
              h('input', {
                type: 'checkbox',
                checked: autoAnalyze,
                onChange: e => { const v = e.target.checked; setAutoAnalyze(v); writeAutoAnalyze(v) },
              }),
              t('autoAnalyze'),
            ),
            h('button', { className: 'vn-btn small', onClick: analyzeBatch, disabled: !modelRoute || !rows.some(r => ['sug', 'opt', 'hold'].includes(r.verdict)) }, t('analyzeBatch')),
          ),
          h('div', { className: 'vn-meta', style: { marginTop: 8 } }, t('costNote')),
        ),

        /* ③ plugin selection */
        h('div', { className: 'vn-card' },
          h('h2', null, t('selectionTitle'), h('span', { className: 'vn-hint' }, t('selectionHint'))),
          h('div', { className: 'vn-tools' },
            h('input', { type: 'text', placeholder: t('filter'), value: filterText, onChange: e => setFilterText(e.target.value) }),
            h('button', { className: 'vn-btn small', onClick: () => selectAll(true) }, t('all')),
            h('button', { className: 'vn-btn small', onClick: () => selectAll(false) }, t('none')),
            h('span', { className: 'vn-meta' }, t('selectedCount', { n: Object.values(selected).filter(Boolean).length, total: plugins.length })),
          ),
          h('div', { className: 'vn-list' },
            ...plugins.filter(p => !filterText || p.name.toLowerCase().includes(filterText.toLowerCase())).map(p =>
              h('div', { key: p.name, className: 'vn-item' },
                h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, flex: 1 } },
                  h('input', { type: 'checkbox', checked: !!selected[p.name], onChange: e => updateSelected(p.name, e.target.checked) }),
                  h('span', { className: 'vn-name' }, p.name),
                  h('span', { className: 'vn-tag ' + (p.source || 'npm') }, TAG_LABEL[p.source] || p.source),
                ),
                h('span', { className: 'vn-ver' }, p.installed),
              ),
            ),
          ),
          plugins.length === 0 ? h('div', { className: 'vn-meta' }, t('noPlugins')) : null,
        ),

        /* ④ results */
        h('div', { className: 'vn-card' },
          h('h2', null, t('resultsTitle'), summary ? h('span', { className: 'vn-hint' }, `${summary.hostVersion || '—'} · ${summary.total ?? ''} 个 · ${summary.elapsedMs ?? ''}ms`) : null),
          h('div', { className: 'vn-stats' },
            h('div', { className: 'vn-stat' }, h('b', null, stats.total), t('total')),
            h('div', { className: 'vn-stat upd' }, h('b', null, stats.upd), t('upd')),
            h('div', { className: 'vn-stat sug' }, h('b', null, stats.sug), t('sug')),
            h('div', { className: 'vn-stat' }, h('b', null, stats.opt), t('opt')),
            h('div', { className: 'vn-stat' }, h('b', null, stats.hold), t('hold')),
            h('div', { className: 'vn-stat' }, h('b', null, stats.fail), t('fail')),
          ),
          rows.length === 0 ? null : h('table', { className: 'vn-table' },
            h('thead', null, h('tr', null,
              h('th', null, t('colPlugin')), h('th', null, t('colCurrent')), h('th', null, t('colLatest')),
              h('th', null, t('colVerdict')), h('th', null, t('colEngine')),
            )),
            h('tbody', null,
              ...rows.map((r, i) => {
                const hasNew = ['sug', 'opt', 'hold'].includes(r.verdict)
                const ai = aiMap[r.name] || (r.ai && !r.ai.loading ? r.ai : null)
                const parsed = ai && ai.parsed
                return h(React.Fragment, { key: r.name },
                  h('tr', { className: 'vn-rowmain', onClick: () => toggleDetail(i) },
                    h('td', null, r.name),
                    h('td', null, r.current || '—'),
                    h('td', null, r.latest || '—'),
                    h('td', null, h(VerdictCell, { verdict: r.verdict })),
                    h('td', null, h(EngineCell, { engine: r.engine })),
                  ),
                  h('tr', { className: 'vn-detail', style: { display: detailOpen[i] ? '' : 'none' } },
                    h('td', { colSpan: 5 },
                      h('div', { className: 'vn-detailbody' + (detailOpen[i] ? ' open' : '') },
                        // AI-generated Chinese feature (fall back to raw description)
                        (parsed && parsed.feature) || r.description
                          ? h('div', null, h('h4', null, t('descTitle')), h('pre', null, (parsed && parsed.feature) || r.description))
                          : null,
                        r.modified ? h('div', null, h('h4', null, t('modifiedTitle')), h('pre', null,
                          (r.modified.modified === true ? t('modifiedYes') : r.modified.modified === false ? t('modifiedNo') : t('modifiedUnknown'))
                          + (r.modified.note ? '（' + r.modified.note + '）' : ''))) : null,
                        // Only plugins with a newer version get AI analysis + changelog breakdown
                        hasNew ? h('div', null,
                          h('h4', null, t('changelogTitle')),
                          parsed && parsed.changelogSummary
                            ? h('pre', null, parsed.changelogSummary)
                            : r.changelog ? h('pre', null, r.changelog) : h('pre', null, '（未取到升级日志）'),
                        ) : h('div', { className: 'vn-meta' }, t('noUpdateDetail')),
                        hasNew ? h('div', { className: 'vn-row', style: { marginTop: 8 } },
                          h('button', { className: 'vn-btn small', onClick: e => { e.stopPropagation(); analyzeOne(r, modelRoute) }, disabled: !modelRoute || ai?.loading }, t('aiAnalyze')),
                          // One-click update: only offered when the Host can
                          // actually replace this plugin, and the reason is
                          // shown when it cannot.
                          (() => {
                            const upd = updMap[r.name]
                            const cap = canUpdate[r.name]
                            const blocked = cap && cap.ok === false
                            const label = upd?.loading ? t('updating') : t('update')
                            return h('button', {
                              className: 'vn-btn small' + (blocked ? '' : ' primary'),
                              style: { marginLeft: 8 },
                              title: blocked ? t('updateNotAllowed', { reason: cap.reason }) : '',
                              disabled: !!upd?.loading || blocked || !r.latest || r.current === r.latest,
                              onClick: e => { e.stopPropagation(); updateOne(r) },
                            }, label)
                          })(),
                          updMap[r.name]?.ok
                            ? h('span', { className: 'vn-meta', style: { marginLeft: 8, color: 'var(--dsw-alias-state-success-primary, #3aa76d)' } }, updMap[r.name].message)
                            : null,
                          updMap[r.name]?.error
                            ? h('span', { className: 'vn-meta', style: { marginLeft: 8, color: 'var(--dsw-alias-state-error-primary)' } }, t('updateFailed', { message: updMap[r.name].error }))
                            : null,
                          canUpdate[r.name] && canUpdate[r.name].ok === false
                            ? h('span', { className: 'vn-meta', style: { marginLeft: 8 } }, t('updateNotAllowed', { reason: canUpdate[r.name].reason }))
                            : null,
                        ) : null,
                        hasNew && ai ? (
                          ai.loading ? h('div', { className: 'vn-ai' }, t('aiAnalyzing'))
                            : ai.error ? h('div', { className: 'vn-ai', style: { color: 'var(--dsw-alias-state-error-primary)' } }, t('aiFailed', { message: ai.error }))
                            : h('div', { className: 'vn-ai' },
                              // A missing/unrecognized AI verdict falls back to the
                              // rule engine's label rather than an empty dash.
                              h('b', null, parsed?.verdict || t(`verdict${r.verdict.charAt(0).toUpperCase()}${r.verdict.slice(1)}`)),
                              parsed && Array.isArray(parsed.reasons) && parsed.reasons.length ? h('div', { style: { marginTop: 4 } }, parsed.reasons.join('；')) : null,
                              parsed && Array.isArray(parsed.risks) && parsed.risks.length ? h('div', { style: { marginTop: 4, color: 'var(--dsw-alias-state-warning-primary, #e8a13c)' } }, parsed.risks.join('；')) : null,
                              parsed && parsed.summary ? h('div', { style: { marginTop: 4 } }, parsed.summary) : null,
                              ai.note ? h('div', { className: 'vn-meta', style: { marginTop: 4 } }, t('aiNote')) : null,
                              ai.raw ? h('pre', { style: { marginTop: 6, whiteSpace: 'pre-wrap' } }, ai.raw) : null,
                            )
                        ) : null,
                      ),
                    ),
                  ),
                )
              }),
            ),
          ),
          rows.length > 0 ? h('div', { className: 'vn-meta', style: { marginTop: 8 } }, t('expandHint')) : null,
        ),

        /* ⑤ report */
        h('div', { className: 'vn-card' },
          h('h2', null, t('reportTitle')),
          h('div', { className: 'vn-row' },
            h('span', { className: 'vn-path' }, reportPath || t('reportNone')),
            reportPath ? h('button', { className: 'vn-btn small', onClick: () => openPath(reportPath) }, t('openFile')) : null,
            reportPath ? h('button', { className: 'vn-btn small', onClick: () => openPath(dirnameOf(reportPath)) }, t('openDir')) : null,
            openError ? h('span', { className: 'vn-meta', style: { color: 'var(--dsw-alias-state-error-primary)' } }, openError) : null,
          ),
        ),
      )
    }

    function apply(ctx) {
      try {
        ctx.locale.register(NS, dictionaries, 'verify-new: locale')
        t = ctx.locale.bind(NS)
      } catch {
        // locale unavailable: keep the built-in zh fallback
      }
      ctx.effect(() => {
        ctx.slots.inject('plugins.tab', () => ctx.slots.register({
          name: 'plugins.tab',
          id: 'verify-new',
          label: () => t('nav'),
          locale: NS,
          inject: () => ({}),
        }, VerifyNewSection))
      }, 'verify-new: plugins.tab')
    }

    return { apply, inject: ['slots', 'locale'] }
  },
})
