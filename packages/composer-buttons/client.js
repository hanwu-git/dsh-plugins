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
  id: '@local/composer-buttons',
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
    const RESTART_PATH = '/composer-buttons/restart'
    const REPORT_PATH = '/composer-buttons/report'
    const ATTACHMENT_PATH = '/composer-buttons/attachment-bytes'

    const MAX_PROMPT_CHARS = 12000
    const UNDO_MS = 8000
    const DOUBLE_CLICK_MS = 250
    /** Text the Continue button sends (user decision 2026-12-08). */
    const CONTINUE_TEXT = '继续执行'

    const dictionaries = {
      zh: {
        light: '润色提示词',
        busyLight: '润色中…',
        busyRewrite: '重写中…',
        undo: '撤销',
        hintLight: '单击：轻修语病与歧义；双击：重写为结构化提示词',
        refresh: '刷新', refreshHint: '刷新 DSH 页面（相当于浏览器 F5，会话历史不丢）',
        restart: '重启', restartHint: '完全重启 DSH 应用（进行中的回复会中断，会话历史不丢）',
        goOn: '继续', goOnHint: '在输入框填入「继续执行」并立即发送，作为一条新消息（不会重跑上一轮）',
        retry: '重试', retryHint: '把本会话最后一次发送的用户消息（含图片/附件）放回输入框（仅填入，不自动发送）',
        hintDraftNotEmpty: '输入框已有内容，未覆盖',
        hintBusy: '正在发送或处理中，稍后再试',
        hintRetryBusy: '正在恢复附件，请稍候',
        hintNoMessage: '本会话还没有可重试的用户消息',
        hintAttachmentsPartial: '部分附件恢复失败，请手动重新添加',
        hintAttachmentsFailed: '附件恢复失败，文字已填入，请手动重新添加附件',
        confirmTitle: '完全重启 DSH？',
        confirmBody: '将关闭 DSH 并在几秒后自动重新启动，本页面会在重启完成后自动刷新到新实例。进行中的回复会中断；会话历史保存在磁盘上，不会丢失。',
        confirmGo: '重启', confirmCancel: '取消',
        restarting: '重启中…', restartDone: '已发起重启，DSH 将在几秒后自动重新打开',
        errorEmpty: '输入框是空的，没有可润色的内容',
        errorTooLong: '提示词太长，先精简一些再润色',
        errorNoChange: '模型没有给出改动',
        errorFailed: '润色失败，输入框内容未改动',
        errorTimeout: '模型超时，输入框内容未改动',
        restartError: '重启请求失败',
        cancelNote: '已取消',
        nav: '输入框按钮',
        cardTitle: '输入框按钮组',
        cardIntro: '控制输入框下方按钮的显示与说明。关闭的按钮不渲染；说明会追加到按钮悬停提示里。',
        btnPolish: '润色提示词',
        btnPolishDesc: '单击轻修语病与歧义；双击重写为结构化提示词。润色使用当前会话选中的模型。',
        btnGoOn: '继续',
        btnGoOnDesc: '在输入框填入「继续执行」并立即发送，作为一条新消息追加到当前对话（不会重跑上一轮，也不回滚上下文）。输入框已有内容时不覆盖，只提示。',
        btnRetry: '重试',
        btnRetryDesc: '把本会话最后一次发送的用户消息连同图片/附件放回输入框，仅填入不自动发送，确认后再手动发送。输入框已有内容时不覆盖，只提示。',
        btnRefreshDesc: '立即重载 DSH 页面，效果等同浏览器 F5；会话历史不丢。',
        btnRestartDesc: '完全重启 DSH 桌面应用：关闭进程树并自动重新拉起。进行中的回复会中断，会话历史不丢。',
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
        light: 'Polish prompt',
        busyLight: 'Polishing…',
        busyRewrite: 'Rewriting…',
        undo: 'Undo',
        hintLight: 'Click to fix wording and ambiguity; double-click to rewrite as a structured prompt',
        refresh: 'Refresh', refreshHint: 'Reload the DSH page (like browser F5; history survives)',
        restart: 'Restart', restartHint: 'Fully restart the DSH app (running replies abort; history survives)',
        goOn: 'Continue', goOnHint: 'Fill the composer with "继续执行" and send it now as a new message (does not rerun the previous turn)',
        retry: 'Retry', retryHint: "Put this session's last user message (with images/files) back into the composer (fill only; never sends)",
        hintDraftNotEmpty: 'The composer already has text; nothing was overwritten',
        hintBusy: 'A submission is in flight; try again in a moment',
        hintRetryBusy: 'Restoring attachments; please wait',
        hintNoMessage: 'This session has no user message to retry yet',
        hintAttachmentsPartial: 'Some attachments could not be restored; please re-add them manually',
        hintAttachmentsFailed: 'Attachment restore failed; text was filled in — please re-add attachments manually',
        confirmTitle: 'Fully restart DSH?',
        confirmBody: 'DSH will close and reopen in a few seconds; this page refreshes itself onto the new instance. Running replies abort; conversation history is stored on disk and survives.',
        confirmGo: 'Restart', confirmCancel: 'Cancel',
        restarting: 'Restarting…', restartDone: 'Restart requested; DSH reopens in a few seconds',
        errorEmpty: 'The composer is empty; nothing to polish',
        errorTooLong: 'The prompt is too long; shorten it first',
        errorNoChange: 'The model returned no change',
        errorFailed: 'Polish failed; the draft is unchanged',
        errorTimeout: 'The model timed out; the draft is unchanged',
        restartError: 'Restart request failed',
        cancelNote: 'Cancelled',
        nav: 'Composer buttons',
        cardTitle: 'Composer button group',
        cardIntro: 'Control which composer buttons show and what they say. Hidden buttons are not rendered; notes extend the button tooltip.',
        btnPolish: 'Prompt polish',
        btnPolishDesc: "Click to fix wording and ambiguity; double-click to rewrite as a structured prompt. Uses the session's selected model.",
        btnGoOn: 'Continue',
        btnGoOnDesc: 'Fill the composer with "继续执行" and send it immediately as a new message appended to the conversation (it does not rerun the previous turn or roll back context). A non-empty draft is never overwritten; the button only reports that.',
        btnRetry: 'Retry',
        btnRetryDesc: "Put this session's last user message together with its images/files back into the composer. Fill only — never sends; you send it yourself. A non-empty draft is never overwritten.",
        btnRefreshDesc: 'Reload the DSH page immediately, like browser F5; history survives.',
        btnRestartDesc: 'Fully restart the DSH desktop app: kill the process tree and relaunch. Running replies abort; history survives.',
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
    ].join('\n')

    /** The per-button config the Host row carries; visible by default. */
    function defaultButtons() {
      return {
        polish: { visible: true, note: '' },
        goOn: { visible: true, note: '' },
        retry: { visible: true, note: '' },
        refresh: { visible: true, note: '' },
        restart: { visible: true, note: '' },
      }
    }

    /** Render order shipped with the plugin; the settings card can reorder it. */
    const DEFAULT_ORDER = ['polish', 'goOn', 'retry', 'refresh', 'restart']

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
      }
      return true
    }

    /** Insert style tags once per document. */
    function ensureStyles() {
      if (typeof document === 'undefined') return
      if (!document.getElementById('composer-buttons-styles')) {
        const style = document.createElement('style')
        style.id = 'composer-buttons-styles'
        style.textContent = STYLE_CSS + '\n' + CARD_CSS
        document.head.appendChild(style)
      }
    }

    /* ---------------- settings card ---------------- */

    /** One switch row: name, description, switch, editable note, reorder pair. */
    function ButtonRow({ t, id, label, desc, value, onChange, onMove, first, last }) {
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
      return h('div', { className: 'cb-card-row' },
        h('div', { className: 'cb-card-main' },
          h('div', { className: 'cb-card-name' }, label),
          h('div', { className: 'cb-card-desc' }, desc),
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
          setState(prev => (sameButtons(prev, nextButtons) ? prev : nextButtons))
          setOrder(prev => (sameOrder(prev, nextOrder) ? prev : nextOrder))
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
       */
      const write = useCallback(async (buttons) => {
        if (form === undefined) return
        setState(buttons)
        setSaveError(undefined)
        try {
          const ok = await form.mutate([{ op: 'set', path: ['buttons'], value: buttons }])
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

      const labels = {
        polish: [t('btnPolish'), t('btnPolishDesc')],
        goOn: [t('btnGoOn'), t('btnGoOnDesc')],
        retry: [t('btnRetry'), t('btnRetryDesc')],
        refresh: [t('refresh'), t('btnRefreshDesc')],
        restart: [t('restart'), t('btnRestartDesc')],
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
        onChange: (value) => void write({ ...state, [id]: value }),
        onMove: (delta) => void writeOrder(moveInOrder(order, id, delta)),
      }))

      const reordered = order.join(',') !== DEFAULT_ORDER.join(',')

      return h('div', { className: 'cb-card' },
        h('div', { className: 'cb-card-desc' }, t('cardIntro')),
        h('div', { className: 'cb-card-desc' }, t('orderHint')),
        rows,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
          reordered ? h('button', {
            type: 'button',
            className: 'composer-buttons-button',
            style: { ...S.undo, padding: '4px 10px' },
            onClick: () => void writeOrder(DEFAULT_ORDER.slice()),
          }, '↺ ' + t('resetOrder')) : null,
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
          setButtons(normalizeButtons(value?.buttons))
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
        setErrorText(undefined)
        setBusy(mode)
        setUndoable(undefined)
        const controller = new AbortController()
        inFlight.current = controller
        try {
          const result = await requestPolish(current, mode, routeOf(projection), controller.signal)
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
      }, [draft, inputActions, projection, t])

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

      const frozen = phase !== undefined && phase !== 'plain'
      const polishDisabled = busy !== undefined || frozen

      const polishNote = buttons.polish?.note || ''
      const goOnNote = buttons.goOn?.note || ''
      const retryNote = buttons.retry?.note || ''
      const refreshNote = buttons.refresh?.note || ''
      const restartNote = buttons.restart?.note || ''
      const polishTip = t('hintLight') + (polishNote ? '\n' + polishNote : '')
      const goOnTip = t('goOnHint') + (goOnNote ? '\n' + goOnNote : '')
      const retryTip = (restoreBusy ? t('hintRetryBusy') : hasRetryable ? t('retryHint') : t('hintNoMessage')) + (retryNote ? '\n' + retryNote : '')
      const refreshTip = t('refreshHint') + (refreshNote ? '\n' + refreshNote : '')
      const restartTip = t('restartHint') + (restartNote ? '\n' + restartNote : '')

      const anyVisible = buttons.polish?.visible || buttons.goOn?.visible || buttons.retry?.visible
        || buttons.refresh?.visible || buttons.restart?.visible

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
        }, busy === 'rewrite' ? t('busyRewrite') : busy === 'light' ? t('busyLight') : t('light')) : null,
        goOn: buttons.goOn?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          onClick: doContinue,
          title: goOnTip,
        }, '▶ ' + t('goOn')) : null,
        retry: buttons.retry?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          onClick: doRetry,
          disabled: !hasRetryable || frozen || restoreBusy,
          title: retryTip,
        }, '↺ ' + t('retry')) : null,
        refresh: buttons.refresh?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          onClick: doRefresh,
          title: refreshTip,
        }, '⟳ ' + t('refresh')) : null,
        restart: buttons.restart?.visible ? h('button', {
          type: 'button',
          className: 'composer-buttons-button',
          style: S.button,
          disabled: restartBusy,
          onClick: () => { setRestartStatus(undefined); setErrorText(undefined); setRestartOpen(true) },
          title: restartTip,
        }, '⏻ ' + t('restart')) : null,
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
          }, t('undo')) : null))
      }

      return h(React.Fragment, null,
        anyVisible ? h('div', { style: S.row, 'data-composer-buttons': '', 'data-button-order': order.join(',') },
          ordered,
          errorText !== undefined ? h('span', { style: S.error, role: 'alert' }, errorText) : null,
          restartStatus !== undefined ? h('span', { style: S.status }, restartStatus) : null,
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
          key: '@local/composer-buttons#composer-buttons-host',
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
