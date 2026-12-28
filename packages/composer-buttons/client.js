/**
 * @local/composer-buttons — browser half.
 *
 * ONE row in the composer dock holding every enabled button side by side:
 * polish (single/double click), refresh, restart. The row reuses the
 * prompt-polish width formula so its left edge lands on the composer card's
 * edge; because it is the ONLY plugin rendering into this row position, the
 * buttons sit horizontally on one line.
 *
 * The settings surfaces (Plugins-page row config + own settings nav page)
 * show each button with:
 * - a visibility switch (writes `buttons.<id>.visible` through configForms)
 * - the button's description, plus an editable note appended to its tooltip.
 *
 * Migrated capability, unchanged behavior:
 * - polish: prompt-polish's rewrite call (single = light, double = restructure,
 *   Undo affordance, keyed modelSelection projection read).
 * - refresh: `location.reload()` — the shipped release prompt's own call.
 * - restart: confirmed POST to the Host's detached-helper route.
 */
window.__ModuleLoader__.load({
  id: 'dsh-composer-buttons',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'composerButtons'
    // configForms namespaces are keyed by the PATCH ROW's `id` field (verified
    // in the Host settings provider: `ns: entry.options.id`), so this must
    // equal the id in cordis.patch.yml — NOT an invented name.
    const SETTINGS_NS = 'composer-buttons-host'
    const REWRITE_PATH = '/composer-buttons/rewrite'
    const MODELS_PATH = '/composer-buttons/models'
    const RESTART_PATH = '/composer-buttons/restart'
    const DOUBAO_CHECK_PATH = '/composer-buttons/doubao-check'
    const DOUBAO_FIX_PATH = '/composer-buttons/doubao-fix'
    const REPORT_PATH = '/composer-buttons/report'
    const ATTACHMENT_PATH = '/composer-buttons/attachment-bytes'

    const MAX_PROMPT_CHARS = 12000
    const UNDO_MS = 8000
    const DOUBLE_CLICK_MS = 250
    /** Text the Continue button sends (user decision 2026-12-08). */
    const CONTINUE_TEXT = '继续执行'

    const dictionaries = {
      zh: {
        light: '润色',
        busyLight: '润色中…',
        busyRewrite: '重写中…',
        undo: '撤销',
        hintLight: '单击：轻修语病与歧义；双击：重写为结构化提示词',
        refresh: '刷新', refreshHint: '刷新 DSH 页面（相当于浏览器 F5，会话历史不丢）',
        restart: '重启', restartHint: '完全重启 DSH 应用：DSH 0.4 及以上优先让应用正常退出后重开（约 6 秒），失败自动改为强制重启（进行中的回复会中断，会话历史不丢）',
        doubaoCheck: '检查', doubaoCheckHint: '豆包插件只读检查：读取 state.json 的锁状态与 CDP 生成状态，不修改任何文件',
        doubaoFix: '修复', doubaoFixHint: '豆包插件一键修复：清理 GENERATION_UNCONFIRMED 锁并自动重启 DSH（约 30 秒）；豆包未开调试端口时自动带端口重启豆包',
        goOn: '继续', goOnHint: '在输入框填入「继续执行」并立即发送，作为一条新消息（不会重跑上一轮）',
        retry: '重试', retryHint: '把本会话最后一次发送的用户消息（含图片/附件）放回输入框（仅填入，不自动发送）',
        hintDraftNotEmpty: '输入框已有内容，未覆盖',
        hintBusy: '正在发送或处理中，稍后再试',
        hintRetryBusy: '正在恢复附件，请稍候',
        hintNoMessage: '本会话还没有可重试的用户消息',
        hintAttachmentsPartial: '部分附件恢复失败，请手动重新添加',
        hintAttachmentsFailed: '附件恢复失败，文字已填入，请手动重新添加附件',
        confirmTitle: '完全重启 DSH？',
        confirmBody: '将关闭 DSH 并在几秒后自动重新启动：DSH 0.4 及以上会先让应用正常退出（与官方重启同一套收尾：Host 正常关闭、日志落盘、服务释放），失败再强制结束进程。本页面会在重启完成后自动刷新到新实例。进行中的回复会中断；会话历史保存在磁盘上，不会丢失。',
        confirmGo: '重启', confirmCancel: '取消',
        restarting: '重启中…', restartDone: '已发起重启，DSH 将在几秒后自动重新打开',
        errorEmpty: '输入框是空的，没有可润色的内容',
        errorTooLong: '提示词太长，先精简一些再润色',
        errorNoChange: '模型没有给出改动',
        errorFailed: '润色失败，输入框内容未改动',
        errorTimeout: '模型超时，输入框内容未改动',
        errorRouteInvalid: '润色渠道和模型需同时选择，请先到设置中完成配置',
        errorNoSessionRoute: '当前会话未选择模型，请到设置中为润色指定渠道和模型',
        restartError: '重启请求失败',
        doubaoChecking: '检查中…',
        doubaoCheckFailed: '豆包检查失败',
        doubaoFixTitle: '修复豆包插件并重启？',
        doubaoFixBody: '将清理豆包插件残留的卡死锁（自动备份 state.json），并完全重启 DSH，约 30 秒。进行中的回复会中断；会话历史保存在磁盘上，不会丢失。',
        doubaoFixGo: '修复并重启',
        doubaoFixBusy: '已发起修复…',
        doubaoFixDone: '已发起修复，DSH 将在约 30 秒后自动重启完成',
        doubaoFixError: '豆包修复请求失败',
        cancelNote: '已取消',
        nav: '输入框按钮',
        cardTitle: '输入框按钮组',
        cardIntro: '控制输入框下方按钮的显示与说明。关闭的按钮不渲染；说明会追加到按钮悬停提示里。',
        btnPolish: '润色',
        btnPolishDesc: '单击轻修语病与歧义；双击重写为结构化提示词。可在下方单独指定润色渠道和模型；未指定时跟随当前会话。',
        btnGoOn: '继续',
        btnGoOnDesc: '在输入框填入「继续执行」并立即发送，作为一条新消息追加到当前对话（不会重跑上一轮，也不回滚上下文）。输入框已有内容时不覆盖，只提示。',
        btnRetry: '重试',
        btnRetryDesc: '把本会话最后一次发送的用户消息连同图片/附件放回输入框，仅填入不自动发送，确认后再手动发送。输入框已有内容时不覆盖，只提示。',
        btnRefreshDesc: '立即重载 DSH 页面，效果等同浏览器 F5；会话历史不丢。',
        btnRestartDesc: '完全重启 DSH 桌面应用：DSH 0.4 及以上优先让应用正常退出（保留原启动参数）后重新拉起，失败自动改为强制结束进程。进行中的回复会中断，会话历史不丢。',
        gracefulTitle: '优雅重启',
        gracefulDesc: 'DSH 0.4 及以上：点「重启」时先让应用正常退出（默认等 6 秒）再重新拉起，失败自动改为强制重启；低于 0.4 或非桌面版自动忽略。',
        gracefulTimeoutLabel: '优雅等待毫秒',
        btnDoubaoCheck: '检查',
        btnDoubaoCheckDesc: '只读检查豆包插件的卡死锁状态（state.json barrier/intent 与 CDP 生成状态），在按钮行显示简短结论，不修改任何文件。',
        btnDoubaoFix: '修复',
        btnDoubaoFixDesc: '一键修复豆包插件 GENERATION_UNCONFIRMED 卡死锁：备份并清理 state.json，豆包未开调试端口时自动带端口重启豆包，随后自动重启 DSH，约 30 秒；进行中的回复会中断。',
        polishProviderLabel: '润色渠道',
        polishModelLabel: '润色模型',
        polishFollowSession: '跟随当前会话',
        polishModelPlaceholder: '请选择模型',
        polishNotAvailable: '不在可用列表',
        polishCatalogLoading: '正在加载可用渠道和模型…',
        polishCatalogFailed: '加载可用渠道和模型失败',
        polishCatalogRetry: '重试',
        polishCatalogEmpty: '没有可用的渠道，请检查渠道登录状态后重试。',
        polishProviderEmpty: '该渠道暂无可用模型，请更换渠道或检查登录状态。',
        polishProviderStale: '已保存的润色渠道不在当前可用列表中，请重新选择。',
        polishModelStale: '已保存的润色模型不在该渠道的可用列表中，请重新选择。',
        polishRouteIncomplete: '润色渠道和模型需同时选择；完成前“润色”按钮不可用。',
        polishPickModelNext: '已选渠道，请继续选择模型；两者都选好后生效。',
        noteLabel: '自定义说明（追加到悬停提示，可留空）',
        notePlaceholder: '例如：下班前记得重启',
        orderHint: '用 ↑ ↓ 调整按钮顺序：卡片里的先后就是输入框下方按钮的左右次序。',
        moveUp: '上移（更靠左）',
        moveDown: '下移（更靠右）',
        resetOrder: '恢复默认顺序',
        saveRefused: '保存被拒绝，已恢复原值（详情见诊断日志）',
        saved: '已保存', saveFailed: '保存失败：',
      },
      en: {
        light: 'Polish',
        busyLight: 'Polishing…',
        busyRewrite: 'Rewriting…',
        undo: 'Undo',
        hintLight: 'Click to fix wording and ambiguity; double-click to rewrite as a structured prompt',
        refresh: 'Refresh', refreshHint: 'Reload the DSH page (like browser F5; history survives)',
        restart: 'Restart', restartHint: 'Fully restart the DSH app: DSH 0.4+ asks the app to quit gracefully first (~6 s) and force-restarts only if that fails (running replies abort; history survives)',
        doubaoCheck: 'Check', doubaoCheckHint: 'Doubao plugin read-only check: inspect state.json locks and CDP generation state; modifies nothing',
        doubaoFix: 'Fix', doubaoFixHint: 'Doubao plugin one-click fix: clear the GENERATION_UNCONFIRMED lock and restart DSH (~30 s); auto-restarts Doubao with the CDP port when it runs without one',
        goOn: 'Continue', goOnHint: 'Fill the composer with "继续执行" and send it now as a new message (does not rerun the previous turn)',
        retry: 'Retry', retryHint: "Put this session's last user message (with images/files) back into the composer (fill only; never sends)",
        hintDraftNotEmpty: 'The composer already has text; nothing was overwritten',
        hintBusy: 'A submission is in flight; try again in a moment',
        hintRetryBusy: 'Restoring attachments; please wait',
        hintNoMessage: 'This session has no user message to retry yet',
        hintAttachmentsPartial: 'Some attachments could not be restored; please re-add them manually',
        hintAttachmentsFailed: 'Attachment restore failed; text was filled in — please re-add attachments manually',
        confirmTitle: 'Fully restart DSH?',
        confirmBody: 'DSH will close and reopen in a few seconds. On DSH 0.4+ the app is first asked to quit gracefully (the same teardown the official restart uses: Host close, journal drain, service dispose); only if that fails is it force-stopped. This page refreshes itself onto the new instance. Running replies abort; conversation history is stored on disk and survives.',
        confirmGo: 'Restart', confirmCancel: 'Cancel',
        restarting: 'Restarting…', restartDone: 'Restart requested; DSH reopens in a few seconds',
        errorEmpty: 'The composer is empty; nothing to polish',
        errorTooLong: 'The prompt is too long; shorten it first',
        errorNoChange: 'The model returned no change',
        errorFailed: 'Polish failed; the draft is unchanged',
        errorTimeout: 'The model timed out; the draft is unchanged',
        errorRouteInvalid: 'Choose both a polish channel and a model in settings before polishing',
        errorNoSessionRoute: 'No session model is selected; choose a polish channel and model in settings',
        restartError: 'Restart request failed',
        doubaoChecking: 'Checking…',
        doubaoCheckFailed: 'Doubao check failed',
        doubaoFixTitle: 'Fix Doubao plugin and restart?',
        doubaoFixBody: 'Clear any stuck Doubao plugin lock (state.json is backed up first) and fully restart DSH, about 30 seconds. Running replies abort; conversation history is stored on disk and survives.',
        doubaoFixGo: 'Fix and restart',
        doubaoFixBusy: 'Fix started…',
        doubaoFixDone: 'Fix started; DSH will restart automatically in about 30 seconds',
        doubaoFixError: 'Doubao fix request failed',
        cancelNote: 'Cancelled',
        nav: 'Composer buttons',
        cardTitle: 'Composer button group',
        cardIntro: 'Control which composer buttons show and what they say. Hidden buttons are not rendered; notes extend the button tooltip.',
        btnPolish: 'Polish',
        btnPolishDesc: 'Click to fix wording and ambiguity; double-click to rewrite as a structured prompt. Choose a separate polish channel and model below; when both are empty it follows the current session.',
        btnGoOn: 'Continue',
        btnGoOnDesc: 'Fill the composer with "继续执行" and send it immediately as a new message appended to the conversation (it does not rerun the previous turn or roll back context). A non-empty draft is never overwritten; the button only reports that.',
        btnRetry: 'Retry',
        btnRetryDesc: "Put this session's last user message together with its images/files back into the composer. Fill only — never sends; you send it yourself. A non-empty draft is never overwritten.",
        btnRefreshDesc: 'Reload the DSH page immediately, like browser F5; history survives.',
        btnRestartDesc: 'Fully restart the DSH desktop app: DSH 0.4+ quits gracefully first (keeping the original launch arguments) and relaunches, falling back to a forced stop. Running replies abort; history survives.',
        gracefulTitle: 'Graceful restart',
        gracefulDesc: 'DSH 0.4+: ask the app to quit gracefully (6 s by default) before relaunching, falling back to a forced restart; ignored below 0.4 and outside the desktop app.',
        gracefulTimeoutLabel: 'Graceful wait (ms)',
        btnDoubaoCheck: 'Check',
        btnDoubaoCheckDesc: 'Read-only check of the Doubao plugin lock state (state.json barriers/intents and CDP generation state); shows a short verdict inline, modifies nothing.',
        btnDoubaoFix: 'Fix',
        btnDoubaoFixDesc: 'One-click fix for the Doubao plugin GENERATION_UNCONFIRMED lock: back up and clear state.json, auto-restart Doubao with the CDP port when it runs without one, then fully restart DSH (~30 s). Running replies abort.',
        polishProviderLabel: 'Polish channel',
        polishModelLabel: 'Polish model',
        polishFollowSession: 'Follow current session',
        polishModelPlaceholder: 'Select a model',
        polishNotAvailable: 'not in available list',
        polishCatalogLoading: 'Loading available channels and models…',
        polishCatalogFailed: 'Failed to load available channels and models',
        polishCatalogRetry: 'Retry',
        polishCatalogEmpty: 'No channels are available. Check channel sign-in status and retry.',
        polishProviderEmpty: 'This channel has no available models. Choose another channel or check its sign-in status.',
        polishProviderStale: 'The saved polish channel is not in the available list; choose again.',
        polishModelStale: 'The saved polish model is not available on this channel; choose again.',
        polishRouteIncomplete: 'Choose both a polish channel and model. The Polish button stays unavailable until both are selected.',
        polishPickModelNext: 'Channel selected — now pick a model to activate the route.',
        noteLabel: 'Custom note (appended to the tooltip; may be empty)',
        notePlaceholder: 'e.g. restart before leaving work',
        orderHint: 'Use ↑ ↓ to reorder: the card order is the left-to-right order of the buttons under the composer.',
        moveUp: 'Move up (further left)',
        moveDown: 'Move down (further right)',
        resetOrder: 'Restore default order',
        saveRefused: 'Save was refused; the previous value was restored (see diagnostics)',
        saved: 'Saved', saveFailed: 'Save failed: ',
      },
    }

    /**
     * Unified composer-button visual rule: every button renders a real outline
     * SVG icon next to its label; Chinese labels stay at two characters
     * (“润色 / 继续 / 重试 / 刷新 / 重启 / 撤销”). New buttons must add an entry
     * here and render through buttonContent() instead of glyph prefixes.
     */
    const BUTTON_ICONS = {
      polish: [
        ['path', { d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z' }],
        ['path', { d: 'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z' }],
      ],
      goOn: [
        ['path', { d: 'M5 12h14' }],
        ['path', { d: 'M13 6l6 6-6 6' }],
      ],
      retry: [
        ['path', { d: 'M20 12a8 8 0 1 1-2.6-5.9' }],
        ['path', { d: 'M20 4v4h-4' }],
      ],
      refresh: [
        ['path', { d: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }],
        ['path', { d: 'M3 3v5h5' }],
        ['path', { d: 'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16' }],
        ['path', { d: 'M16 16h5v5' }],
      ],
      restart: [
        ['path', { d: 'M12 3v9' }],
        ['path', { d: 'M7.5 6.5a8 8 0 1 0 9 0' }],
      ],
      doubaoCheck: [
        ['circle', { cx: 11, cy: 11, r: 7 }],
        ['path', { d: 'M16.5 16.5L21 21' }],
        ['path', { d: 'M8.5 11l1.8 1.8 3.4-3.6' }],
      ],
      doubaoFix: [
        ['path', { d: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17v3h3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.8-2.8 2.3-2.7Z' }],
      ],
      undo: [
        ['path', { d: 'M9 7L4 12l5 5' }],
        ['path', { d: 'M4 12h9a6 6 0 0 1 6 6v1' }],
      ],
      reset: [
        ['path', { d: 'M4 12a8 8 0 1 0 2.6-5.9' }],
        ['path', { d: 'M4 4v4h4' }],
      ],
    }

    function buttonIcon(id, size = 14) {
      const shapes = BUTTON_ICONS[id]
      if (shapes === undefined) return null
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', focusable: 'false',
        style: { flex: 'none', display: 'block' },
      }, shapes.map(([tag, attrs], index) => h(tag, { key: index, ...attrs })))
    }

    function buttonContent(id, label) {
      return h(React.Fragment, null, buttonIcon(id), h('span', null, label))
    }

    /** Inline styles; every colour is a host theme token so both themes work. */
    const S = {
      // ONE row for ALL buttons: `conversation.input.dock` hands entries a
      // FULL-WIDTH seat, so the row recenter with auto margins and the width
      // subtracts the card's side clearance plus the dock inset (the shipped
      // TodoPanel formula, also used by prompt-polish). Rendering polish and
      // the utility buttons in THIS single row is what keeps them horizontal.
      row: {
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
        boxSizing: 'border-box',
        margin: '0 auto',
        width: 'calc(100%'
          + ' - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance)'
          + ' - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset)'
          + ' - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset))',
        maxWidth: 'calc(var(--dsh-composer-card-max-width)'
          + ' - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset)'
          + ' - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset))',
      },
      button: {
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '4px 12px', borderRadius: 'var(--dsw-radius-sm)',
        font: 'inherit', fontSize: 12, lineHeight: '18px', fontWeight: 500,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-module-platform)',
        color: 'var(--dsw-alias-label-primary)',
        flex: 'none',
      },
      undo: {
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '3px 10px', borderRadius: 'var(--dsw-radius-sm)',
        font: 'inherit', fontSize: 12, lineHeight: '18px',
        border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent',
        color: 'var(--dsw-alias-link)',
        flex: 'none',
      },
      primary: {
        // FIXED colours, deliberately not theme tokens: verified in the asar,
        // `--dsw-alias-button-primary-fill` resolves to near-white
        // (bluish-50) in this dialog's context and no `static-white` token
        // exists, so the confirm button rendered white-on-white (2026-11-28).
        // The fixed pair stays readable in both themes and matches the DSH
        // dialog accent.
        color: '#ffffff',
        background: '#2563eb',
        border: '1px solid #1d4ed8',
      },
      note: { fontSize: 11, lineHeight: '16px', color: 'var(--dsw-alias-label-secondary)' },
      status: {
        fontSize: 11, lineHeight: '16px', color: 'var(--dsw-alias-label-secondary)',
        flexBasis: '100%', minWidth: 0, overflowWrap: 'anywhere',
      },
      error: {
        fontSize: 11, lineHeight: '16px', color: 'var(--dsw-alias-state-error-primary)',
        flexBasis: '100%', minWidth: 0, overflowWrap: 'anywhere',
      },
    }

    /** Hover, focus, and disabled states inline styles cannot express. */
    const STYLE_CSS = [
      '.composer-buttons-button { cursor: pointer; transition: background-color .1s ease, border-color .1s ease; }',
      '.composer-buttons-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }',
      '.composer-buttons-button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color); outline-offset: 2px; }',
      '.composer-buttons-button:disabled { cursor: default; opacity: .45; }',
      '.composer-buttons-button.composer-buttons-primary:hover:not(:disabled) { background: #1d4ed8; }',
      '.composer-buttons-button.composer-buttons-primary:disabled { opacity: .7; }',
    ].join('\n')

    /** Settings card styles (theme tokens only). */
    const CARD_CSS = [
      '.cb-card { display:flex; flex-direction:column; gap:10px; max-width:560px; }',
      '.cb-card-row { display:flex; align-items:flex-start; gap:10px; padding:10px 12px;',
      '  border:.5px solid var(--dsw-alias-border-l2); border-radius:10px;',
      '  background:var(--dsw-alias-bg-layer-3, rgba(128,128,128,.06)); }',
      '.cb-card-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:4px; }',
      '.cb-card-name { font-size:13px; font-weight:600; color:var(--dsw-alias-label-primary); }',
      '.cb-card-desc { font-size:11.5px; line-height:1.6; color:var(--dsw-alias-label-secondary); }',
      '.cb-card-note { width:100%; margin-top:4px; padding:5px 8px; font:inherit; font-size:11.5px;',
      '  border:.5px solid var(--dsw-alias-border-l3, #4a4a55); border-radius:8px;',
      '  background:transparent; color:var(--dsw-alias-label-primary); box-sizing:border-box; }',
      '.cb-card-note:focus { outline:2px solid var(--dsw-focus-ring-color); outline-offset:1px; }',
      // Switch visuals are inline styles now (theme-independent); these legacy
      // class rules remain only for focus visibility.
      '.cb-switch input:focus-visible { outline:2px solid var(--dsw-focus-ring-color); outline-offset:2px; }',
      '.cb-route { display:flex; flex-direction:column; gap:8px; padding:10px 12px;',
      '  border:.5px solid var(--dsw-alias-border-l2); border-radius:10px;',
      '  background:var(--dsw-alias-bg-layer-3, rgba(128,128,128,.06)); }',
      '.cb-route-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }',
      '.cb-route-title { font-size:13px; font-weight:600; color:var(--dsw-alias-label-primary); }',
      '.cb-route-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }',
      '@media (max-width: 480px) { .cb-route-grid { grid-template-columns:1fr; } }',
      '.cb-route-field { display:flex; flex-direction:column; gap:4px; min-width:0; }',
      '.cb-route-label { font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); }',
      '.cb-card-select { width:100%; min-height:28px; padding:4px 8px; font:inherit; font-size:11.5px; line-height:18px;',
      '  border:.5px solid var(--dsw-alias-border-l3, #4a4a55); border-radius:8px;',
      '  background:var(--dsw-alias-bg-layer-2, #202024); color:var(--dsw-alias-label-primary); box-sizing:border-box; }',
      '.cb-card-select option { background:var(--dsw-alias-bg-layer-2, #202024); color:var(--dsw-alias-label-primary); }',
      '.cb-card-select:focus-visible { outline:2px solid var(--dsw-focus-ring-color); outline-offset:1px; }',
      '.cb-card-select:disabled { opacity:.55; cursor:default; }',
      '.cb-route-warning { font-size:11.5px; line-height:1.6; color:var(--dsw-alias-state-error-primary); overflow-wrap:anywhere; }',
      '.cb-route-status { font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }',
      '.cb-route-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }',
    ].join('\n')

    /** The per-button config the Host row carries; visible by default. */
    function defaultButtons() {
      return {
        polish: { visible: true, note: '', provider: '', model: '' },
        goOn: { visible: true, note: '', provider: '', model: '' },
        retry: { visible: true, note: '', provider: '', model: '' },
        refresh: { visible: true, note: '', provider: '', model: '' },
        restart: { visible: true, note: '', provider: '', model: '' },
        doubaoCheck: { visible: true, note: '', provider: '', model: '' },
        doubaoFix: { visible: true, note: '', provider: '', model: '' },
      }
    }

    /** Default wait window for the graceful restart attempt. */
    const DEFAULT_GRACEFUL_TIMEOUT_MS = 6000

    /** Graceful-first restart settings; DSH 0.4+ prefers the shell's own quit. */
    function defaultGraceful() {
      return { enabled: true, timeoutMs: DEFAULT_GRACEFUL_TIMEOUT_MS }
    }

    /**
     * Sanitize the persisted graceful-restart settings: one boolean switch and
     * a wait window clamped to the range the Host clamps to as well.
     * @param raw - the persisted `{ enabled, timeoutMs }` pair, if any.
     * @returns the normalized pair.
     */
    function normalizeGraceful(raw) {
      const source = raw !== null && typeof raw === 'object' ? raw : {}
      const timeout = Number(source.timeoutMs)
      return {
        enabled: source.enabled !== false,
        timeoutMs: Number.isFinite(timeout) && timeout >= 1000 && timeout <= 60000
          ? Math.trunc(timeout)
          : DEFAULT_GRACEFUL_TIMEOUT_MS,
      }
    }

    function sameGraceful(a, b) {
      return a.enabled === b.enabled && a.timeoutMs === b.timeoutMs
    }

    /**
     * Buttons whose settings row shows a channel/model picker (plan A,
     * 2026-12-18). The schema already carries provider/model for EVERY button,
     * so a new model-calling button only needs its id added here — its
     * settings row then renders the picker automatically.
     */
    const MODEL_BUTTONS = new Set(['polish'])

    /** Render order shipped with the plugin; the settings card can reorder it. */
    const DEFAULT_ORDER = ['polish', 'goOn', 'retry', 'refresh', 'restart', 'doubaoCheck', 'doubaoFix']

    /**
     * Sanitize a persisted order: keep only known ids, drop duplicates, and
     * append every missing button in the shipped order. A partial or stale
     * order therefore still renders all five buttons — the config can never
     * hide a button by omission (only `visible` does that).
     * @param raw - the persisted `order` array, if any.
     * @returns a permutation of every known button id.
     */
    function normalizeOrder(raw) {
      const known = new Set(DEFAULT_ORDER)
      const out = []
      if (Array.isArray(raw)) {
        for (const id of raw) {
          if (typeof id !== 'string' || !known.has(id) || out.includes(id)) continue
          out.push(id)
        }
      }
      for (const id of DEFAULT_ORDER) if (!out.includes(id)) out.push(id)
      return out
    }

    function normalizeButtons(raw) {
      const base = defaultButtons()
      if (typeof raw !== 'object' || raw === null) return base
      for (const id of Object.keys(base)) {
        const one = raw[id]
        if (typeof one !== 'object' || one === null) continue
        if (typeof one.visible === 'boolean') base[id].visible = one.visible
        if (typeof one.note === 'string') base[id].note = one.note.slice(0, 200)
        base[id].provider = choiceText(one.provider)
        base[id].model = choiceText(one.model)
      }
      return base
    }

    /**
     * Read the row config into the two values the surfaces share: the
     * per-button switches and the render order.
     * @param value - the config form's current `value`, or undefined.
     * @returns normalized buttons and a full-order permutation.
     */
    function readConfig(value) {
      return {
        buttons: normalizeButtons(value?.buttons),
        order: normalizeOrder(value?.order),
      }
    }

    /**
     * Move one entry within an order array.
     * @param order - current permutation.
     * @param id - button to move.
     * @param delta - -1 towards the front, +1 towards the end.
     * @returns a new array, or the same reference when the move is a no-op.
     */
    function moveInOrder(order, id, delta) {
      const from = order.indexOf(id)
      if (from === -1) return order
      const to = from + delta
      if (to < 0 || to >= order.length) return order
      const next = order.slice()
      next[from] = next[to]
      next[to] = id
      return next
    }

    function report(payload) {
      try {
        void fetch(REPORT_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
      } catch { /* diagnostics must never break the feature */ }
    }

    async function requestPolish(prompt, mode, route, signal) {
      let response
      try {
        response = await fetch(REWRITE_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt, mode, ...(route === undefined ? {} : { route }) }),
          signal,
        })
      } catch (error) {
        if (signal.aborted) return { ok: false }
        report({ stage: 'polish-fetch-threw', mode, message: String(error?.message ?? error).slice(0, 200) })
        return { ok: false, errorKey: 'errorFailed' }
      }
      const status = response.status
      let raw = ''
      try { raw = await response.text() } catch { /* empty body */ }
      let failure
      try { failure = raw === '' ? undefined : JSON.parse(raw) } catch { /* non-JSON */ }
      if (response.ok) {
        const ok = typeof failure?.prompt === 'string' && failure.prompt !== ''
        report({ stage: 'polish-answer', mode, status, ok })
        return ok ? { ok: true, prompt: failure.prompt } : { ok: false, errorKey: 'errorNoChange' }
      }
      report({ stage: 'polish-http-error', mode, status, body: raw.slice(0, 300) })
      if (failure?.code === 'timeout') return { ok: false, errorKey: 'errorTimeout' }
      if (failure?.code === 'prompt-too-long') return { ok: false, errorKey: 'errorTooLong' }
      if (failure?.code === 'polish-route-invalid') return { ok: false, errorKey: 'errorRouteInvalid' }
      const reason = typeof failure?.message === 'string' ? failure.message.trim() : ''
      if (reason !== '') return { ok: false, errorKey: 'errorFailed', detail: reason }
      return { ok: false, errorKey: 'errorFailed', detail: raw === '' ? `HTTP ${status}` : `HTTP ${status}: ${raw.slice(0, 160)}` }
    }

    async function requestRestart() {
      try {
        const response = await fetch(RESTART_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        })
        if (!response.ok) {
          let detail = ''
          try { detail = String((await response.json())?.error ?? '') } catch { /* no body */ }
          return { ok: false, error: 'HTTP ' + response.status + (detail ? ' · ' + detail : '') }
        }
        return { ok: true }
      } catch (error) {
        return { ok: false, error: String(error?.message ?? error) }
      }
    }

    async function requestDoubaoCheck() {
      try {
        const response = await fetch(DOUBAO_CHECK_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        })
        let value
        try { value = await response.json() } catch { /* non-JSON */ }
        if (!response.ok || value?.ok !== true) {
          return { ok: false, summary: String(value?.summary ?? value?.error ?? `HTTP ${response.status}`) }
        }
        return { ok: true, summary: String(value?.summary ?? '') }
      } catch (error) {
        return { ok: false, summary: String(error?.message ?? error) }
      }
    }

    async function requestDoubaoFix() {
      try {
        const response = await fetch(DOUBAO_FIX_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        })
        if (!response.ok) {
          let detail = ''
          try { detail = String((await response.json())?.error ?? '') } catch { /* no body */ }
          return { ok: false, error: 'HTTP ' + response.status + (detail ? ' · ' + detail : '') }
        }
        return { ok: true }
      } catch (error) {
        return { ok: false, error: String(error?.message ?? error) }
      }
    }

    /** Decode a base64 string into a Uint8Array without deprecated atob on Node-ish stubs. */
    function base64ToBytes(base64) {
      if (typeof atob === 'function') {
        const binary = atob(base64)
        const out = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
        return out
      }
      // Fallback for environments without atob (offline tests): Buffer.
      if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(base64, 'base64'))
      throw new Error('no base64 decoder available')
    }

    /** Infer an image MIME from a filename; used only for durable file refs. */
    function mimeFromName(name) {
      const ext = String(name || '').toLowerCase().split('.').pop()
      const map = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
        gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf',
        txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
        json: 'application/json', zip: 'application/zip',
      }
      return map[ext] ?? 'application/octet-stream'
    }

    /**
     * Read one durable image's bytes through the session's gateway-authorized
     * readAttachment, then rebuild a browser File. Image refs carry a verified
     * mediaType, so no filename sniffing is needed.
     */
    async function imageToFile(session, ref) {
      const result = await session.readAttachment({
        attachmentId: ref.attachmentId,
        mediaType: ref.mediaType ?? 'image/png',
        bytes: ref.bytes ?? 0,
        width: ref.width ?? 0,
        height: ref.height ?? 0,
        ...(ref.name === undefined ? {} : { name: ref.name }),
      })
      const value = result?.ok === true ? result.value : result
      const data = value?.data
      if (typeof data === 'string') {
        return new File([base64ToBytes(data)], ref.name ?? 'image', { type: ref.mediaType ?? 'image/png' })
      }
      if (data instanceof Uint8Array || ArrayBuffer.isView(data)) {
        return new File([data], ref.name ?? 'image', { type: ref.mediaType ?? 'image/png' })
      }
      throw new Error('image bytes unavailable')
    }

    /**
     * Read one durable file's bytes through the Host route, then rebuild a File.
     * Never sends a filesystem path — only the opaque attachment reference.
     */
    async function fileToFile(ref) {
      const response = await fetch(ATTACHMENT_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ref }),
      })
      const raw = await response.text().catch(() => '')
      let body
      try { body = raw === '' ? undefined : JSON.parse(raw) } catch { /* non-JSON */ }
      if (!response.ok) throw new Error(body?.message || `HTTP ${response.status}`)
      if (typeof body?.data !== 'string') throw new Error('file bytes unavailable')
      return new File([base64ToBytes(body.data)], ref.name ?? body.name ?? 'attachment', {
        type: mimeFromName(ref.name ?? body.name),
      })
    }

    /**
     * Restore every attachment of one user message into browser Files.
     * Each attachment is independent: one failure never blocks the others.
     * @returns `{ files, failed }` — rebuilt Files in message order and a
     *   failure count for the non-blocking notice.
     */
    async function restoreFiles(session, content) {
      const files = []
      let failed = 0
      for (const ref of content.images) {
        try { files.push(await imageToFile(session, ref)) } catch { failed += 1 }
      }
      for (const ref of content.files) {
        try { files.push(await fileToFile(ref)) } catch { failed += 1 }
      }
      return { files, failed }
    }

    /** The session's selected model, read through the keyed projection hook. */
    function routeOf(projection) {
      const value = projection?.modelSelection ?? projection
      const selection = value?.next ?? value?.lastUsed
      if (selection === null || typeof selection !== 'object') return undefined
      const { provider, model, reasoningEffort } = selection
      if (typeof provider !== 'string' || typeof model !== 'string') return undefined
      return { provider, model, ...(typeof reasoningEffort === 'string' ? { reasoningEffort } : {}) }
    }

    /**
     * Parse one user message row's content blocks into retry content.
     * Text blocks are joined; image/file blocks keep their durable attachment
     * reference so retry can read the bytes back and rebuild a draft File.
     * @returns `{ text, images, files }` in block order (`images`/`files` are
     *   ordered among themselves, matching the message's attachment order).
     */
    function userContentOf(node) {
      const content = node?.data?.content
      const result = { text: '', images: [], files: [] }
      if (!Array.isArray(content)) return result
      const parts = []
      for (const block of content) {
        if (block?.type === 'text' && typeof block.text === 'string' && block.text !== '') {
          parts.push(block.text)
          continue
        }
        if (block?.type === 'image' && typeof block.attachment?.attachmentId === 'string') {
          const a = block.attachment
          result.images.push({
            attachmentId: a.attachmentId,
            mediaType: typeof a.mediaType === 'string' ? a.mediaType : undefined,
            name: typeof a.name === 'string' ? a.name : undefined,
            bytes: Number.isFinite(a.bytes) ? a.bytes : undefined,
            width: Number.isFinite(a.width) ? a.width : undefined,
            height: Number.isFinite(a.height) ? a.height : undefined,
          })
          continue
        }
        if (block?.type === 'file' && typeof block.attachment?.attachmentId === 'string') {
          const a = block.attachment
          result.files.push({
            attachmentId: a.attachmentId,
            name: typeof a.name === 'string' ? a.name : undefined,
            bytes: Number.isFinite(a.bytes) ? a.bytes : undefined,
          })
        }
      }
      result.text = parts.join('')
      return result
    }

    /**
     * The LAST user-authored message of the loaded transcript that carries
     * retryable content (text OR attachments). Order comes from
     * `snapshot.order` (the publication order Chat renders), so this stays
     * correct without relying on array identity. Steering rows count as
     * user-authored: they are messages the user really sent.
     * @param store - `snapshot.nodes`, the identity-stable keyed reader.
     * @param order - `snapshot.order`, the published row keys in render order.
     * @returns the parsed content, or undefined when no retryable message exists.
     */
    function lastUserContent(store, order) {
      if (store === undefined || typeof store.get !== 'function') return undefined
      const keys = Array.isArray(order) ? order : []
      for (let index = keys.length - 1; index >= 0; index -= 1) {
        const key = keys[index]
        if (typeof key !== 'string') continue
        const node = store.get(key)
        if (node?.kind !== 'user' && node?.kind !== 'steering') continue
        const content = userContentOf(node)
        if (content.text.trim() !== '' || content.images.length > 0 || content.files.length > 0) return content
      }
      return undefined
    }

    /**
     * Whether two orders are the same sequence.
     * @param a - first order.
     * @param b - second order.
     * @returns true when both list the same ids in the same positions.
     */
    function sameOrder(a, b) {
      if (a === b) return true
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
      for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
      return true
    }

    /**
     * Whether two button maps carry the same switches and notes.
     * @param a - first normalized map.
     * @param b - second normalized map.
     * @returns true when every button's `visible` and `note` match.
     */
    function sameButtons(a, b) {
      if (a === b) return true
      if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
      const keys = new Set([...Object.keys(a), ...Object.keys(b)])
      for (const key of keys) {
        const one = a[key]
        const two = b[key]
        if (one === undefined || two === undefined) return false
        if (one.visible !== two.visible || one.note !== two.note) return false
        if (choiceText(one.provider) !== choiceText(two.provider)) return false
        if (choiceText(one.model) !== choiceText(two.model)) return false
      }
      return true
    }

    /** Normalize one persisted provider/model id. */
    function choiceText(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    /** Read one button's independent route from the buttons map. */
    function readPolishRoute(buttons) {
      const polish = buttons?.polish
      if (typeof polish !== 'object' || polish === null) return { provider: '', model: '' }
      return { provider: choiceText(polish.provider), model: choiceText(polish.model) }
    }

    /**
     * Decide which route the Polish button should use.
     * - both fields empty: follow the session route (undefined if absent)
     * - both non-empty: use the independent channel + model only
     * - exactly one non-empty: refuse locally instead of guessing/falling back
     */
    function resolvePolishChoice(choice, sessionRoute) {
      const provider = choiceText(choice?.provider)
      const model = choiceText(choice?.model)
      if (provider !== '' && model !== '') return { route: { provider, model } }
      if (provider !== '' || model !== '') return { errorKey: 'errorRouteInvalid' }
      if (sessionRoute === undefined) return { errorKey: 'errorNoSessionRoute' }
      return { route: sessionRoute }
    }

    /** Normalize the Host catalog payload into unique provider groups/models. */
    function normalizeModelCatalog(body) {
      const groups = []
      const seenGroups = new Set()
      for (const rawGroup of Array.isArray(body?.groups) ? body.groups : []) {
        const id = choiceText(rawGroup?.id)
        if (id === '' || seenGroups.has(id)) continue
        seenGroups.add(id)
        const models = []
        const seenModels = new Set()
        for (const rawModel of Array.isArray(rawGroup?.models) ? rawGroup.models : []) {
          const modelId = choiceText(rawModel?.id)
          if (modelId === '' || seenModels.has(modelId)) continue
          seenModels.add(modelId)
          const rawName = choiceText(rawModel?.name)
          models.push({ id: modelId, name: rawName === '' ? modelId : rawName })
        }
        const rawLabel = choiceText(rawGroup?.label)
        groups.push({ id, label: rawLabel === '' ? id : rawLabel, models })
      }
      return groups
    }

    /** Load available provider/model groups from the Host LLM catalog. */
    async function requestModelCatalog() {
      try {
        const response = await fetch(MODELS_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
        let raw = ''
        try { raw = await response.text() } catch { /* empty body */ }
        let body
        try { body = raw === '' ? undefined : JSON.parse(raw) } catch { /* non-JSON */ }
        if (!response.ok) {
          const reason = typeof body?.message === 'string' ? body.message.trim() : ''
          return { ok: false, error: reason || `HTTP ${response.status}` }
        }
        if (body === null || typeof body !== 'object' || !Array.isArray(body.groups)) {
          return { ok: false, error: 'invalid catalog response' }
        }
        return { ok: true, groups: normalizeModelCatalog(body) }
      } catch (error) {
        return { ok: false, error: String(error?.message ?? error) }
      }
    }

    /** Insert style tags once per document. */
    function ensureStyles() {
      if (typeof document === 'undefined') return
      const css = STYLE_CSS + '\n' + CARD_CSS
      const existing = document.getElementById('composer-buttons-styles')
      if (existing !== null) {
        if (existing.textContent !== css) existing.textContent = css
        return
      }
      const style = document.createElement('style')
      style.id = 'composer-buttons-styles'
      style.textContent = css
      document.head.appendChild(style)
    }

    /* ---------------- settings card ---------------- */

    /**
     * One switch row: name, description, optional channel/model picker
     * (MODEL_BUTTONS), editable note, reorder pair. The picker writes through
     * the same onChange (whole-buttons mutate) as the switch and note, so the
     * row keeps exactly one save path.
     */
    function ButtonRow({ t, id, label, desc, value, onChange, onMove, first, last, catalog }) {
      const stepStyle = {
        width: 26, height: 24, padding: 0, borderRadius: 6,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        font: 'inherit', fontSize: 12, lineHeight: 1,
        border: '.5px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      }
      const step = (glyph, delta, disabled, title) => h('button', {
        type: 'button',
        style: disabled ? { ...stepStyle, opacity: 0.35, cursor: 'default' } : stepStyle,
        disabled,
        title,
        'aria-label': title,
        onClick: () => onMove(delta),
      }, glyph)
      // Per-row route picker state (only rendered for MODEL_BUTTONS ids).
      const showPicker = MODEL_BUTTONS.has(id)
      const groups = Array.isArray(catalog) ? catalog : []
      const selectedGroup = groups.find(group => group.id === value.provider)
      const providerStale = catalog !== undefined && value.provider !== '' && selectedGroup === undefined
      const modelStale = selectedGroup !== undefined && value.model !== ''
        && selectedGroup.models.every(model => model.id !== value.model)
      const incomplete = (value.provider !== '') !== (value.model !== '')
      const pickProvider = (provider) => onChange({ ...value, provider, model: '' })
      const pickModel = (model) => onChange({ ...value, model })
      return h('div', { className: 'cb-card-row' },
        h('div', { className: 'cb-card-main' },
          h('div', { className: 'cb-card-name' }, label),
          h('div', { className: 'cb-card-desc' }, desc),
          showPicker ? h('div', { className: 'cb-route-grid' },
            h('label', { className: 'cb-route-field' },
              h('span', { className: 'cb-route-label' }, t('polishProviderLabel')),
              h('select', {
                className: 'cb-card-select',
                value: value.provider,
                onChange: (e) => pickProvider(e.target.value),
              },
                h('option', { value: '' }, t('polishFollowSession')),
                groups.map(group => h('option', { key: group.id, value: group.id }, group.label)),
                providerStale
                  ? h('option', { value: value.provider }, `${value.provider}（${t('polishNotAvailable')}）`)
                  : null,
              ),
            ),
            h('label', { className: 'cb-route-field' },
              h('span', { className: 'cb-route-label' }, t('polishModelLabel')),
              h('select', {
                className: 'cb-card-select',
                value: value.model,
                disabled: value.provider === '',
                onChange: (e) => pickModel(e.target.value),
              },
                h('option', { value: '' },
                  value.provider === '' ? t('polishFollowSession') : t('polishModelPlaceholder')),
                selectedGroup !== undefined
                  ? selectedGroup.models.map(model =>
                      h('option', { key: model.id, value: model.id, title: model.id }, model.name))
                  : null,
                modelStale
                  ? h('option', { value: value.model }, `${value.model}（${t('polishNotAvailable')}）`)
                  : null,
              ),
            ),
          ) : null,
          showPicker && providerStale ? h('div', { className: 'cb-route-warning' }, t('polishProviderStale')) : null,
          showPicker && modelStale ? h('div', { className: 'cb-route-warning' }, t('polishModelStale')) : null,
          // Selecting a channel is a NORMAL mid-config state, not an error:
          // neutral hint only; red stays for genuinely stale saved values.
          showPicker && incomplete
            ? h('div', { className: 'cb-route-status' }, t('polishPickModelNext'))
            : null,
          showPicker && selectedGroup !== undefined && selectedGroup.models.length === 0
            ? h('div', { className: 'cb-route-status' }, t('polishProviderEmpty'))
            : null,
          h('input', {
            className: 'cb-card-note',
            type: 'text',
            value: value.note,
            placeholder: t('notePlaceholder'),
            'aria-label': t('noteLabel'),
            onChange: (e) => onChange({ ...value, note: e.target.value.slice(0, 200) }),
          }),
        ),
        h('div', {
          style: { display: 'flex', alignItems: 'center', gap: 6, flex: 'none', marginTop: 2 },
        },
          // Order controls sit left of the switch so the switch column stays
          // aligned down the card.
          h('div', { style: { display: 'flex', gap: 4 } },
            step('↑', -1, first, t('moveUp')),
            step('↓', 1, last, t('moveDown')),
          ),
          h('label', {
            className: 'cb-switch',
            style: { position: 'relative', width: 34, height: 20, flex: 'none', display: 'inline-block' },
          },
          h('input', {
            type: 'checkbox',
            checked: value.visible,
            onChange: (e) => onChange({ ...value, visible: e.target.checked }),
            'aria-label': label,
            style: { position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer', zIndex: 1, width: '100%', height: '100%', margin: 0 },
          }),
          // Theme-independent switch colours: theme tokens resolved to near-
          // white in this deployment's dark theme, leaving a white thumb on a
          // white track (the "白色的按钮" report). Fixed blue/grey instead.
          h('span', {
            style: {
              position: 'absolute', inset: 0, borderRadius: 10,
              background: value.visible ? '#4f8cff' : 'rgba(127,127,127,.45)',
              transition: 'background .15s ease', pointerEvents: 'none',
            },
          }),
          h('span', {
            style: {
              position: 'absolute', top: 2, left: 2, width: 16, height: 16, borderRadius: 8,
              background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.45)',
              transform: value.visible ? 'translateX(14px)' : 'translateX(0)',
              transition: 'transform .15s ease', pointerEvents: 'none',
            },
          }),
          ),
        ),
      )
    }

    /**
     * Error boundary around the settings card: a card crash must not blank
     * the whole settings page, and its message must reach the diagnostics.
     */
    class CardBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: undefined }
      }
      static getDerivedStateFromError(error) {
        return { error }
      }
      componentDidCatch(error) {
        report({ stage: 'settings-card-crashed', message: String(error?.message ?? error).slice(0, 300) })
      }
      render() {
        if (this.state.error !== undefined) {
          return h('div', { className: 'cb-card-desc', style: { color: 'var(--dsw-alias-state-error-primary)' } },
            '输入框按钮设置加载失败：' + String(this.state.error?.message ?? this.state.error))
        }
        return this.props.children
      }
    }

    function SettingsCard({ t, form }) {
      // Same subscription pattern as the WORKING ComposerButtons row
      // (useState + useEffect), not useSyncExternalStore: its snapshot
      // contract kept tearing this card down (blank tab, 2026-11-28).
      const [state, setState] = useState(defaultButtons)
      const [order, setOrder] = useState(DEFAULT_ORDER)
      // Graceful-first restart (DSH 0.4+): switch plus its wait window.
      const [graceful, setGraceful] = useState(defaultGraceful)
      // Provider/model catalog from the Host; `undefined` = not loaded yet.
      const [catalog, setCatalog] = useState(undefined)
      const [catalogBusy, setCatalogBusy] = useState(false)
      const [catalogError, setCatalogError] = useState(undefined)
      const alive = useRef(true)
      useEffect(() => () => { alive.current = false }, [])
      useEffect(() => {
        if (form === undefined) return undefined
        const read = () => {
          const value = form.getSnapshot().value
          // Keep the previous reference when nothing actually changed:
          // normalizeOrder/normalizeButtons always build new objects, and
          // storing them unconditionally would re-render (and could reset
          // local edits) on every unrelated config notification.
          const nextButtons = normalizeButtons(value?.buttons)
          const nextOrder = normalizeOrder(value?.order)
          const nextGraceful = normalizeGraceful({
            enabled: value?.gracefulRestart,
            timeoutMs: value?.gracefulTimeoutMs,
          })
          setState(prev => (sameButtons(prev, nextButtons) ? prev : nextButtons))
          setOrder(prev => (sameOrder(prev, nextOrder) ? prev : nextOrder))
          setGraceful(prev => (sameGraceful(prev, nextGraceful) ? prev : nextGraceful))
        }
        read()
        return form.subscribe(read)
      }, [form])
      const [saved, setSaved] = useState(false)
      const [saveError, setSaveError] = useState(undefined)

      const flashSaved = useCallback(() => {
        setSaved(true)
        window.setTimeout(() => setSaved(false), 1600)
      }, [])

      /**
       * Persist the button switches.
       *
       * `mutate` resolves to a BOOLEAN, and `false` means the Host refused the
       * write (it then reloads its own state, discarding our optimistic
       * value). Awaiting it without checking the result made a refused write
       * look successful and then silently snap back on the next read — the
       * "改完又自动复原" complaint. On refusal we re-read the form so the UI
       * shows the Host's truth and the user gets a visible message.
       *
       * DSH's settings write validates EVERY op path against the schema's
       * volatile nodes (verified in the running asar, 2026-12-18): a container
       * path like ['buttons'] is NOT volatile (only its leaf fields are), so
       * the old whole-map write was always refused with `settings-write-refused`
       * (diagnostic log 15:18:35-54, four hits). Leaf ops in ONE mutate call
       * are still a single atomic transaction.
       */
      const write = useCallback(async (buttons) => {
        if (form === undefined) {
          report({ stage: 'settings-write-no-form' })
          return
        }
        const ids = Object.keys(defaultButtons())
        const ops = []
        for (const id of ids) {
          const one = buttons[id]
          if (one === undefined) continue
          ops.push({ op: 'set', path: ['buttons', id, 'visible'], value: one.visible === true })
          ops.push({ op: 'set', path: ['buttons', id, 'note'], value: String(one.note ?? '').slice(0, 200) })
          ops.push({ op: 'set', path: ['buttons', id, 'provider'], value: String(one.provider ?? '') })
          ops.push({ op: 'set', path: ['buttons', id, 'model'], value: String(one.model ?? '') })
        }
        setState(buttons)
        setSaveError(undefined)
        try {
          const ok = await form.mutate(ops)
          report({ stage: 'settings-write-result', ok: ok === true, okType: typeof ok, ops: ops.length })
          if (ok === false) {
            setSaveError(t('saveRefused'))
            report({ stage: 'settings-write-refused' })
            return
          }
          flashSaved()
        } catch (error) {
          setSaveError(t('saveRefused'))
          report({ stage: 'settings-write-failed', message: String(error?.message ?? error).slice(0, 200) })
        }
      }, [flashSaved, form, t])

      /**
       * Persist a new order; the local state wins immediately so ↑/↓ feels
       * instant, and a refused write rolls the visible order back to the
       * Host's value instead of leaving a lie on screen.
       */
      const writeOrder = useCallback(async (next) => {
        if (form === undefined) return
        const previous = order
        setOrder(next)
        setSaveError(undefined)
        try {
          const ok = await form.mutate([{ op: 'set', path: ['order'], value: next }])
          if (ok === false) {
            setOrder(previous)
            setSaveError(t('saveRefused'))
            report({ stage: 'settings-order-write-refused' })
            return
          }
          flashSaved()
        } catch (error) {
          setOrder(previous)
          setSaveError(t('saveRefused'))
          report({ stage: 'settings-order-write-failed', message: String(error?.message ?? error).slice(0, 200) })
        }
      }, [flashSaved, form, order, t])

      /**
       * Persist the graceful-restart switch and its wait window. Only the
       * touched leaf is written, matching the Host's volatile-path rule for
       * settings writes (a container path would be refused).
       */
      const writeGraceful = useCallback(async (patch) => {
        if (form === undefined) return
        const previous = graceful
        const next = normalizeGraceful({ ...graceful, ...patch })
        const ops = []
        if (patch.enabled !== undefined) ops.push({ op: 'set', path: ['gracefulRestart'], value: next.enabled })
        if (patch.timeoutMs !== undefined) ops.push({ op: 'set', path: ['gracefulTimeoutMs'], value: next.timeoutMs })
        if (ops.length === 0) return
        setGraceful(next)
        setSaveError(undefined)
        try {
          const ok = await form.mutate(ops)
          report({ stage: 'settings-graceful-write-result', ok: ok === true, ops: ops.length })
          if (ok === false) {
            setGraceful(previous)
            setSaveError(t('saveRefused'))
            report({ stage: 'settings-graceful-write-refused' })
            return
          }
          flashSaved()
        } catch (error) {
          setGraceful(previous)
          setSaveError(t('saveRefused'))
          report({ stage: 'settings-graceful-write-failed', message: String(error?.message ?? error).slice(0, 200) })
        }
      }, [flashSaved, form, graceful, t])

      /** Load (or reload) the available channels and models. */
      const loadCatalog = useCallback(async () => {
        setCatalogBusy(true)
        setCatalogError(undefined)
        const result = await requestModelCatalog()
        if (!alive.current) return
        setCatalogBusy(false)
        if (result.ok) setCatalog(result.groups)
        else setCatalogError(String(result.error ?? ''))
      }, [])
      useEffect(() => { void loadCatalog() }, [loadCatalog])

      const labels = {
        polish: [t('btnPolish'), t('btnPolishDesc')],
        goOn: [t('btnGoOn'), t('btnGoOnDesc')],
        retry: [t('btnRetry'), t('btnRetryDesc')],
        refresh: [t('refresh'), t('btnRefreshDesc')],
        restart: [t('restart'), t('btnRestartDesc')],
        doubaoCheck: [t('btnDoubaoCheck'), t('btnDoubaoCheckDesc')],
        doubaoFix: [t('btnDoubaoFix'), t('btnDoubaoFixDesc')],
      }

      // Rows follow the persisted order, so dragging a button up in the card
      // is literally where it lands in the composer row.
      const rows = order.map((id, index) => h(ButtonRow, {
        key: id,
        t, id,
        label: labels[id][0],
        desc: labels[id][1],
        value: state[id],
        first: index === 0,
        last: index === order.length - 1,
        catalog,
        onChange: (value) => void write({ ...state, [id]: value }),
        onMove: (delta) => void writeOrder(moveInOrder(order, id, delta)),
      }))

      const reordered = order.join(',') !== DEFAULT_ORDER.join(',')

      return h('div', { className: 'cb-card' },
        h('div', { className: 'cb-card-desc' }, t('cardIntro')),
        h('div', { className: 'cb-card-desc' }, t('orderHint')),
        rows,
        // Graceful-first restart: a switch plus its wait window. It is not a
        // button row, so it carries no up/down controls.
        h('div', { className: 'cb-card-desc', style: { marginTop: 6 } }, t('gracefulTitle')),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h('label', {
            className: 'cb-switch',
            style: { position: 'relative', width: 34, height: 20, flex: 'none', display: 'inline-block' },
          },
            h('input', {
              type: 'checkbox',
              checked: graceful.enabled,
              'aria-label': t('gracefulTitle'),
              onChange: (e) => { void writeGraceful({ enabled: e.target.checked }) },
              style: { position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer', zIndex: 1, width: '100%', height: '100%', margin: 0 },
            }),
            h('span', {
              style: {
                position: 'absolute', inset: 0, borderRadius: 10,
                background: graceful.enabled ? '#4f8cff' : 'rgba(127,127,127,.45)',
                transition: 'background .15s ease', pointerEvents: 'none',
              },
            }),
            h('span', {
              style: {
                position: 'absolute', top: 2, left: 2, width: 16, height: 16, borderRadius: 8,
                background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.45)',
                transform: graceful.enabled ? 'translateX(14px)' : 'translateX(0)',
                transition: 'transform .15s ease', pointerEvents: 'none',
              },
            }),
          ),
          h('input', {
            className: 'cb-card-note',
            type: 'number',
            min: 1000,
            max: 60000,
            step: 500,
            value: graceful.timeoutMs,
            disabled: !graceful.enabled,
            'aria-label': t('gracefulTimeoutLabel'),
            style: { width: 96 },
            onChange: (e) => { void writeGraceful({ timeoutMs: Number(e.target.value) }) },
          }),
          h('span', { className: 'cb-card-desc' }, t('gracefulDesc')),
        ),
        catalogBusy ? h('div', { className: 'cb-route-status' }, t('polishCatalogLoading')) : null,
        catalogError !== undefined
          ? h('div', { className: 'cb-route-actions' },
              h('span', { className: 'cb-route-warning' }, `${t('polishCatalogFailed')}：${catalogError}`),
              h('button', {
                type: 'button',
                className: 'composer-buttons-button',
                style: { ...S.undo, padding: '4px 10px' },
                disabled: catalogBusy,
                onClick: () => { void loadCatalog() },
              }, buttonContent('reset', t('polishCatalogRetry'))),
            )
          : null,
        catalog !== undefined && catalog.length === 0 && !catalogBusy && catalogError === undefined
          ? h('div', { className: 'cb-route-status' }, t('polishCatalogEmpty'))
          : null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
          reordered ? h('button', {
            type: 'button',
            className: 'composer-buttons-button',
            style: { ...S.undo, padding: '4px 10px' },
            onClick: () => void writeOrder(DEFAULT_ORDER.slice()),
          }, buttonContent('reset', t('resetOrder'))) : null,
          saved ? h('span', { className: 'cb-card-desc' }, t('saved')) : null,
          saveError !== undefined
            ? h('span', { className: 'cb-card-desc', style: { color: 'var(--dsw-alias-state-error-primary)' } }, saveError)
            : null,
        ),
      )
    }

    /**
     * The Plugins-page row config entry: `view: 'summary'` renders the
     * one-liner (used when the row has no description of its own), `view:
     * 'page'` renders the switches. The owner dispatches both through the
     * key '@local/composer-buttons#composer-buttons-host'.
     */
    function RowConfigPage({ view = 'page', t, form }) {
      if (view === 'summary') return h('span', null, t('cardIntro'))
      return h(SettingsCard, { t, form })
    }

    /* ---------------- composer row ---------------- */

    function ComposerButtons(props) {
      const {
        useInput, inputActions, useProjection, useChat, t: slotT, form,
        conversation, sessions, sessionId: sessionIdProp, session: sessionSnapshot,
      } = props
      // `conversation.input.dock` owner props are InputZone `{ session, input }`;
      // some hosts also pass a bare `sessionId`. Accept either.
      const sessionId = sessionIdProp ?? sessionSnapshot?.sessionId
      const t = slotT || ((key) => (dictionaries.zh[key] ?? key))

      // Button switches from the plugin's own config form, delivered through
      // the slot's inject props (a component defined at factory scope has no
      // access to the apply-time `ctx`). Soft: without it, defaults render.
      const [buttons, setButtons] = useState(defaultButtons)
      const [order, setOrder] = useState(DEFAULT_ORDER)
      useEffect(() => {
        if (form === undefined) return undefined
        const read = () => {
          const value = form.getSnapshot().value
          const nextButtons = normalizeButtons(value?.buttons)
          setButtons(prev => (sameButtons(prev, nextButtons) ? prev : nextButtons))
          setOrder(normalizeOrder(value?.order))
        }
        read()
        return form.subscribe(read)
      }, [form])

      const draft = useInput ? useInput(state => state.draft) : undefined
      const phase = useInput ? useInput(state => state.phase) : undefined
      const projection = typeof useProjection === 'function' ? useProjection('modelSelection') : undefined

      // Two narrow selectors instead of the whole snapshot: `nodes` is an
      // identity-stable keyed reader and `order` changes only when a row is
      // published, so streamed tokens never re-render this button row.
      const chatStore = typeof useChat === 'function' ? useChat(snapshot => snapshot?.nodes) : undefined
      const transcriptOrder = typeof useChat === 'function'
        ? useChat(snapshot => (Array.isArray(snapshot?.order) ? snapshot.order : undefined))
        : undefined

      const [busy, setBusy] = useState(undefined)
      const [restoreBusy, setRestoreBusy] = useState(false)
      const [undoable, setUndoable] = useState(undefined)
      const [errorText, setErrorText] = useState(undefined)
      const [restartOpen, setRestartOpen] = useState(false)
      const [restartBusy, setRestartBusy] = useState(false)
      const [restartStatus, setRestartStatus] = useState(undefined)
      const [doubaoCheckBusy, setDoubaoCheckBusy] = useState(false)
      const [doubaoCheckStatus, setDoubaoCheckStatus] = useState(undefined)
      const [doubaoFixOpen, setDoubaoFixOpen] = useState(false)
      const [doubaoFixBusy, setDoubaoFixBusy] = useState(false)
      const [doubaoFixStatus, setDoubaoFixStatus] = useState(undefined)

      const pendingClick = useRef(undefined)
      const inFlight = useRef(undefined)
      const undoExpiry = useRef(undefined)
      const alive = useRef(true)
      const retrySession = useRef(sessionId)

      useEffect(() => {
        alive.current = true
        retrySession.current = sessionId
        return () => { alive.current = false }
      }, [sessionId])

      useEffect(() => () => {
        alive.current = false
        if (pendingClick.current !== undefined) clearTimeout(pendingClick.current)
        if (undoExpiry.current !== undefined) clearTimeout(undoExpiry.current)
        inFlight.current?.abort()
      }, [])

      useEffect(() => { ensureStyles() }, [])

      const polish = useCallback(async (mode) => {
        const current = draft
        if (typeof current !== 'string' || current.trim() === '') {
          setErrorText(t('errorEmpty'))
          return
        }
        if (current.length > MAX_PROMPT_CHARS) {
          setErrorText(t('errorTooLong'))
          return
        }
        // Refuse locally instead of guessing: half-filled config or a
        // session without a model must never fall back silently.
        const resolution = resolvePolishChoice(readPolishRoute(buttons), routeOf(projection))
        if (resolution.errorKey !== undefined) {
          setErrorText(t(resolution.errorKey))
          return
        }
        setErrorText(undefined)
        setBusy(mode)
        setUndoable(undefined)
        const controller = new AbortController()
        inFlight.current = controller
        try {
          const result = await requestPolish(current, mode, resolution.route, controller.signal)
          if (controller.signal.aborted) return
          if (!result.ok) {
            setErrorText(result.detail ? `${t(result.errorKey)}：${result.detail}` : t(result.errorKey))
            return
          }
          if (result.prompt === current) {
            setErrorText(t('errorNoChange'))
            return
          }
          inputActions.setDraft(result.prompt)
          setUndoable(current)
          if (undoExpiry.current !== undefined) clearTimeout(undoExpiry.current)
          undoExpiry.current = window.setTimeout(() => { setUndoable(undefined) }, UNDO_MS)
        } finally {
          if (inFlight.current === controller) inFlight.current = undefined
          if (!controller.signal.aborted) setBusy(undefined)
        }
      }, [buttons, draft, inputActions, projection, t])

      const undo = useCallback(() => {
        if (undoable === undefined) return
        inputActions.setDraft(undoable)
        setUndoable(undefined)
        setErrorText(undefined)
        if (undoExpiry.current !== undefined) clearTimeout(undoExpiry.current)
      }, [undoable, inputActions])

      const onPolishClick = useCallback(() => {
        if (pendingClick.current !== undefined) clearTimeout(pendingClick.current)
        pendingClick.current = window.setTimeout(() => {
          pendingClick.current = undefined
          void polish('light')
        }, DOUBLE_CLICK_MS)
      }, [polish])

      const onPolishDoubleClick = useCallback(() => {
        if (pendingClick.current !== undefined) {
          clearTimeout(pendingClick.current)
          pendingClick.current = undefined
        }
        void polish('rewrite')
      }, [polish])

      const doRefresh = useCallback(() => { window.location.reload() }, [])

      /* --- continue / retry ------------------------------------------- *
       * Both refuse to overwrite a non-empty draft (user decision
       * 2026-12-08): they report and leave the composer untouched.
       * ---------------------------------------------------------------- */

      const draftIsEmpty = typeof draft !== 'string' || draft.trim() === ''

      /**
       * 【继续】Fill the composer with the fixed continuation text and submit it
       * right away. `setDraft` commits a Lexical `discrete` update, so the
       * projection is already republished when `submit()` runs in the same
       * tick; the microtask hop is a cheap belt for older editor builds.
       */
      const doContinue = useCallback(() => {
        if (inputActions === undefined) return
        if (phase !== undefined && phase !== 'plain') {
          setErrorText(t('hintBusy'))
          return
        }
        if (!draftIsEmpty) {
          setErrorText(t('hintDraftNotEmpty'))
          return
        }
        setErrorText(undefined)
        inputActions.setDraft(CONTINUE_TEXT)
        queueMicrotask(() => {
          try {
            inputActions.submit()
          } catch (error) {
            report({ stage: 'continue-submit-failed', message: String(error?.message ?? error).slice(0, 200) })
          }
        })
      }, [draftIsEmpty, inputActions, phase, t])

      /**
       * 【重试】Put the last user message — text AND attachments — back into
       * the composer. Fill only; sending stays the user's decision. Attachment
       * bytes are read back from durable refs and rebuilt as browser Files,
       * then registered through the conversation draft-attachment pipeline.
       */
      const doRetry = useCallback(async () => {
        if (inputActions === undefined || restoreBusy) return
        if (!draftIsEmpty) {
          setErrorText(t('hintDraftNotEmpty'))
          return
        }
        const content = lastUserContent(chatStore, transcriptOrder)
        if (content === undefined) {
          setErrorText(t('hintNoMessage'))
          return
        }
        const attachmentCount = content.images.length + content.files.length
        if (attachmentCount === 0) {
          // Fast path: no async work, exactly the old behavior.
          setErrorText(undefined)
          inputActions.setDraft(content.text)
          return
        }

        const expectedSession = retrySession.current
        setRestoreBusy(true)
        setErrorText(undefined)
        try {
          // Resolve the session object for gateway-authorized image reads.
          let session
          try {
            const binding = typeof sessions?.binding === 'function' ? sessions.binding(expectedSession) : undefined
            session = binding?.session
          } catch { /* session may have been released */ }

          const { files, failed } = await restoreFiles(session, content)
          // Discard stale results after a session switch or unmount.
          if (!alive.current || retrySession.current !== expectedSession) return

          let added = false
          if (files.length > 0 && typeof conversation?.createDrafts === 'function'
              && typeof inputActions.addAttachments === 'function') {
            try {
              // DSH computes `ordinary = session.subagent === null` and passes
              // it as `uploadImages`: a subagent continuation sends images
              // inline instead of staging a Host upload. Mirror that here.
              let uploadImages = true
              try {
                const subagent = session?.getSnapshot?.().subagent
                if (subagent !== undefined) uploadImages = subagent === null
              } catch { /* keep the safe default */ }
              const drafts = conversation.createDrafts(expectedSession, files, uploadImages)
              const ids = (drafts ?? []).map(draft => draft.id).filter(id => typeof id === 'string')
              if (ids.length > 0) added = inputActions.addAttachments(ids) === true
            } catch (error) {
              report({ stage: 'retry-create-drafts-failed', message: String(error?.message ?? error).slice(0, 200) })
            }
          }

          // Text is always restored, even if every attachment failed.
          inputActions.setDraft(content.text)
          if (failed > 0 || (files.length > 0 && !added)) {
            setErrorText(failed === attachmentCount
              ? t('hintAttachmentsFailed')
              : t('hintAttachmentsPartial'))
          }
        } catch (error) {
          report({ stage: 'retry-failed', message: String(error?.message ?? error).slice(0, 200) })
          // Last-resort: at least put the text back.
          if (alive.current && retrySession.current === expectedSession) {
            inputActions.setDraft(content.text)
            setErrorText(t('hintAttachmentsFailed'))
          }
        } finally {
          if (alive.current) setRestoreBusy(false)
        }
      }, [chatStore, conversation, draftIsEmpty, inputActions, restoreBusy, sessions, t, transcriptOrder])

      const hasRetryable = useMemo(
        () => lastUserContent(chatStore, transcriptOrder) !== undefined,
        [chatStore, transcriptOrder],
      )

      const doRestart = useCallback(async () => {
        setRestartBusy(true)
        // Close the dialog IMMEDIATELY and lock the trigger button: a second
        // click used to fire a second kill and abort the freshly launching
        // instance (observed twice on 2026-11-27).
        setRestartOpen(false)
        const result = await requestRestart()
        if (result.ok) {
          setRestartStatus(t('restartDone'))
          // The app returns on a NEW random port; the current tab would keep
          // polling a dead origin, so hand the browser to the new session by
          // reloading shortly after the relaunch window (delayMs + margin).
          window.setTimeout(() => { window.location.reload() }, 8000)
        } else {
          setRestartBusy(false)
          setErrorText(`${t('restartError')}：${result.error ?? ''}`)
        }
      }, [t])

      const doDoubaoCheck = useCallback(async () => {
        setDoubaoCheckBusy(true)
        setDoubaoCheckStatus(undefined)
        try {
          const result = await requestDoubaoCheck()
          if (alive.current) {
            setDoubaoCheckStatus(result.ok
              ? result.summary
              : `${t('doubaoCheckFailed')}：${result.summary}`)
          }
        } finally {
          if (alive.current) setDoubaoCheckBusy(false)
        }
      }, [t])

      const doDoubaoFix = useCallback(async () => {
        setDoubaoFixBusy(true)
        setDoubaoFixOpen(false)
        const result = await requestDoubaoFix()
        if (result.ok) {
          setDoubaoFixStatus(t('doubaoFixDone'))
          // The fix script relaunches DSH on a NEW random port (~30 s);
          // reload after the full window so the tab joins the new instance.
          window.setTimeout(() => { window.location.reload() }, 35000)
        } else {
          setDoubaoFixBusy(false)
          setErrorText(`${t('doubaoFixError')}：${result.error ?? ''}`)
        }
      }, [t])

      const frozen = phase !== undefined && phase !== 'plain'
      // Same refusal rule as polish(): keep the disabled state and the tooltip
      // consistent with what a click would actually do.
      const polishResolution = resolvePolishChoice(readPolishRoute(buttons), routeOf(projection))
      const polishDisabled = busy !== undefined || frozen || polishResolution.errorKey !== undefined

      const polishNote = buttons.polish?.note || ''
      const goOnNote = buttons.goOn?.note || ''
      const retryNote = buttons.retry?.note || ''
      const refreshNote = buttons.refresh?.note || ''
      const restartNote = buttons.restart?.note || ''
      const doubaoCheckNote = buttons.doubaoCheck?.note || ''
      const doubaoFixNote = buttons.doubaoFix?.note || ''
      const polishRouteChoice = readPolishRoute(buttons)
      const polishRouteSummary = polishResolution.errorKey !== undefined
        ? t('polishRouteIncomplete')
        : (polishRouteChoice.provider !== '' && polishRouteChoice.model !== ''
          ? `${polishRouteChoice.provider} · ${polishRouteChoice.model}`
          : t('polishFollowSession'))
      const polishTip = `${t('hintLight')}\n${t('polishProviderLabel')}: ${polishRouteSummary}` + (polishNote ? '\n' + polishNote : '')
      const goOnTip = t('goOnHint') + (goOnNote ? '\n' + goOnNote : '')
      const retryTip = (restoreBusy ? t('hintRetryBusy') : hasRetryable ? t('retryHint') : t('hintNoMessage')) + (retryNote ? '\n' + retryNote : '')
      const refreshTip = t('refreshHint') + (refreshNote ? '\n' + refreshNote : '')
      const restartTip = t('restartHint') + (restartNote ? '\n' + restartNote : '')
      const doubaoCheckTip = t('doubaoCheckHint') + (doubaoCheckNote ? '\n' + doubaoCheckNote : '')
      const doubaoFixTip = t('doubaoFixHint') + (doubaoFixNote ? '\n' + doubaoFixNote : '')

      const anyVisible = buttons.polish?.visible || buttons.goOn?.visible || buttons.retry?.visible
        || buttons.refresh?.visible || buttons.restart?.visible
        || buttons.doubaoCheck?.visible || buttons.doubaoFix?.visible

      /**
       * One element per button id, then rendered through `order`. Building the
       * map first (instead of a fixed JSX sequence) is what makes the row
       * follow the persisted order without duplicating every button's props.
       */
      const buttonById = {
        polish: buttons.polish?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          onClick: onPolishClick,
          onDoubleClick: onPolishDoubleClick,
          disabled: polishDisabled,
          'aria-busy': busy !== undefined,
          title: polishTip,
        }, busy === 'rewrite' ? buttonContent('polish', t('busyRewrite'))
          : busy === 'light' ? buttonContent('polish', t('busyLight'))
          : buttonContent('polish', t('light'))) : null,
        goOn: buttons.goOn?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          onClick: doContinue,
          title: goOnTip,
        }, buttonContent('goOn', t('goOn'))) : null,
        retry: buttons.retry?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          onClick: doRetry,
          disabled: !hasRetryable || frozen || restoreBusy,
          title: retryTip,
        }, buttonContent('retry', t('retry'))) : null,
        refresh: buttons.refresh?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          onClick: doRefresh,
          title: refreshTip,
        }, buttonContent('refresh', t('refresh'))) : null,
        restart: buttons.restart?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          disabled: restartBusy,
          onClick: () => { setRestartStatus(undefined); setErrorText(undefined); setRestartOpen(true) },
          title: restartTip,
        }, buttonContent('restart', t('restart'))) : null,
        doubaoCheck: buttons.doubaoCheck?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          disabled: doubaoCheckBusy,
          'aria-busy': doubaoCheckBusy,
          onClick: () => { void doDoubaoCheck() },
          title: doubaoCheckTip,
        }, buttonContent('doubaoCheck', doubaoCheckBusy ? t('doubaoChecking') : t('doubaoCheck'))) : null,
        doubaoFix: buttons.doubaoFix?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          disabled: doubaoFixBusy,
          onClick: () => { setDoubaoFixStatus(undefined); setErrorText(undefined); setDoubaoFixOpen(true) },
          title: doubaoFixTip,
        }, buttonContent('doubaoFix', doubaoFixBusy ? t('doubaoFixBusy') : t('doubaoFix'))) : null,
      }

      // The Undo affordance belongs to the polish button, so it rides directly
      // after polish wherever the user moved that button.
      const ordered = []
      for (const id of order) {
        if (buttonById[id] === null) continue
        ordered.push(h(React.Fragment, { key: id }, buttonById[id],
          id === 'polish' && undoable !== undefined ? h('button', {
            type: 'button',
            className: 'composer-buttons-button',
            style: S.undo,
            onClick: undo,
          }, buttonContent('undo', t('undo'))) : null))
      }

      return h(React.Fragment, null,
        anyVisible ? h('div', { style: S.row, 'data-composer-buttons': '', 'data-button-order': order.join(',') },
          ordered,
          errorText !== undefined ? h('span', { style: S.error, role: 'alert' }, errorText) : null,
          restartStatus !== undefined ? h('span', { style: S.status }, restartStatus) : null,
          doubaoCheckStatus !== undefined ? h('span', { style: S.status, role: 'status' }, doubaoCheckStatus) : null,
          doubaoFixStatus !== undefined ? h('span', { style: S.status, role: 'status' }, doubaoFixStatus) : null,
          restartOpen ? h('div', {
            role: 'dialog', 'aria-modal': 'true', 'aria-label': t('confirmTitle'),
            style: {
              position: 'fixed', inset: 0, zIndex: 100002,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(0,0,0,.5)',
            },
            onMouseDown: (e) => { if (e.target === e.currentTarget && !restartBusy) { setRestartOpen(false); setRestartStatus(t('cancelNote')) } },
          },
            h('div', {
              style: {
                width: 'min(420px, calc(100vw - 32px))',
                background: 'var(--dsw-alias-bg-layer-2, #202024)',
                border: '1px solid var(--dsw-alias-border-l2)',
                borderRadius: 12,
                padding: 18,
                boxShadow: '0 18px 60px rgba(0,0,0,.5)',
                color: 'var(--dsw-alias-label-primary)',
              },
            },
              h('div', { style: { fontSize: 15, fontWeight: 600, marginBottom: 8 } }, t('confirmTitle')),
              h('div', { style: { fontSize: 12.5, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)', marginBottom: 16 } }, t('confirmBody')),
              h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
                h('button', {
                  type: 'button', className: 'composer-buttons-button', style: S.button,
                  disabled: restartBusy, onClick: () => { setRestartOpen(false); setRestartStatus(t('cancelNote')) },
                }, t('confirmCancel')),
                h('button', {
                  type: 'button', className: 'composer-buttons-button composer-buttons-primary', style: { ...S.button, ...S.primary },
                  disabled: restartBusy, onClick: () => { void doRestart() },
                  'aria-busy': restartBusy,
                }, restartBusy ? t('restarting') : t('confirmGo')),
              ),
            ),
          ) : null,
          doubaoFixOpen ? h('div', {
            role: 'dialog', 'aria-modal': 'true', 'aria-label': t('doubaoFixTitle'),
            style: {
              position: 'fixed', inset: 0, zIndex: 100002,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(0,0,0,.5)',
            },
            onMouseDown: (e) => { if (e.target === e.currentTarget && !doubaoFixBusy) { setDoubaoFixOpen(false); setDoubaoFixStatus(t('cancelNote')) } },
          },
            h('div', {
              style: {
                width: 'min(420px, calc(100vw - 32px))',
                background: 'var(--dsw-alias-bg-layer-2, #202024)',
                border: '1px solid var(--dsw-alias-border-l2)',
                borderRadius: 12,
                padding: 18,
                boxShadow: '0 18px 60px rgba(0,0,0,.5)',
                color: 'var(--dsw-alias-label-primary)',
              },
            },
              h('div', { style: { fontSize: 15, fontWeight: 600, marginBottom: 8 } }, t('doubaoFixTitle')),
              h('div', { style: { fontSize: 12.5, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)', marginBottom: 16 } }, t('doubaoFixBody')),
              h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
                h('button', {
                  type: 'button', className: 'composer-buttons-button', style: S.button,
                  disabled: doubaoFixBusy, onClick: () => { setDoubaoFixOpen(false); setDoubaoFixStatus(t('cancelNote')) },
                }, t('confirmCancel')),
                h('button', {
                  type: 'button', className: 'composer-buttons-button composer-buttons-primary', style: { ...S.button, ...S.primary },
                  disabled: doubaoFixBusy, onClick: () => { void doDoubaoFix() },
                  'aria-busy': doubaoFixBusy,
                }, doubaoFixBusy ? t('doubaoFixBusy') : t('doubaoFixGo')),
              ),
            ),
          ) : null,
        ) : null)
    }

    return {
      inject: ['slots', 'locale', 'configForms', 'conversation', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, dictionaries), '@local/composer-buttons: dictionaries')

        // The single dock row: polish, refresh, restart side by side.
        const form = (() => {
          try { return ctx.configForms.get(SETTINGS_NS) } catch { return undefined }
        })()
        // Services used by Retry to rebuild attachments. Optional: without
        // them Retry still restores text (the 0.2.6 behavior).
        const conversation = (() => {
          try { return ctx.get('conversation') } catch { return undefined }
        })()
        const sessions = (() => {
          try { return ctx.get('sessions') } catch { return undefined }
        })()
        const withForm = (inject) => () => ({
          t: ctx.locale.bind(NS), form, conversation, sessions, ...inject?.(),
        })

        ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'composer-buttons',
          order: 10,
          locale: NS,
          inject: withForm(),
        }, ComposerButtons)), '@local/composer-buttons: composer entry')

        // Two settings surfaces for the per-button switches:
        //
        // 1. plugins.row.config (keyed `<package>#<rowId>`) — the Plugins page
        //    row detail renders this; the key must match the patch row id
        //    exactly ('composer-buttons-host').
        // 2. settings.section + settings.section.icon — a left-nav row of its
        //    own (same pattern as loomy-connect / unified-model-center).
        //
        // Both share `form` (the Host row's config form) so a switch flipped in
        // either surface updates the composer row immediately.

        // 1. Plugins page row config.
        ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: 'dsh-composer-buttons#composer-buttons-host',
          locale: NS,
          inject: withForm(),
        }, (props) => h(CardBoundary, null, h(RowConfigPage, props)))), '@local/composer-buttons: row config page')

        // 2. Own settings page with a nav icon. Wrapped in whileServed so the
        //    registration waits until the Host actually serves our namespace
        //    (the unified-model-center pattern; a bare inject would race the
        //    namespace's first accepted document).
        ctx.effect(() => {
          try {
            return ctx.configForms.whileServed([SETTINGS_NS], () => ctx.slots.inject('settings.section', () => {
              const disposers = []
              disposers.push(ctx.slots.register({
                name: 'settings.section',
                id: 'composer-buttons',
                order: 37,
                label: () => ctx.locale.bind(NS)('nav'),
                locale: NS,
                inject: withForm(),
              }, (props) => h(CardBoundary, null, h(SettingsCard, props))))
              try {
                const iconDisposer = ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
                  name: 'settings.section.icon',
                  key: 'composer-buttons',
                  locale: NS,
                }, ({ size }) => h('svg', {
                  width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
                  stroke: 'currentColor', 'stroke-width': 1.8, 'aria-hidden': 'true',
                },
                  h('rect', { x: 3, y: 4, width: 18, height: 5, rx: 2 }),
                  h('circle', { cx: 8, cy: 6.5, r: 1, fill: 'currentColor', stroke: 'none' }),
                  h('rect', { x: 3, y: 15, width: 18, height: 5, rx: 2 }),
                  h('circle', { cx: 8, cy: 17.5, r: 1, fill: 'currentColor', stroke: 'none' }),
                )))
                if (typeof iconDisposer === 'function') disposers.push(iconDisposer)
              } catch { /* icon is cosmetic */ }
              return () => {
                for (const dispose of disposers) {
                  try { dispose() } catch { /* already disposed */ }
                }
              }
            }))
          } catch (error) {
            report({ stage: 'whileServed-unavailable', message: String(error?.message ?? error).slice(0, 200) })
            return undefined
          }
        }, '@local/composer-buttons: settings section')
      },
    }
  },
})
