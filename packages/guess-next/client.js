/**
 * dsh-guess-next — browser half of 「猜你下一步~」.
 *
 * Registers ONE entry on `conversation.chat.turnTail` (order 30, i.e. after
 * session-docs' 文档归纳 at order 10). It renders the option buttons ONLY when
 * the Host projection carries a confirmed proposal for THIS completed turn AND
 * this turn is the latest turn in the chat. No proposal → renders null.
 *
 * Interaction (matches the approved prototype):
 * - single click: wait DOUBLE_CLICK_MS (to tell a double click apart), then
 *   `inputActions.setDraft(text)` — fill only, the user can edit or send.
 * - double click: cancel the pending single click, fill and `submit()` on the
 *   next microtask (same timing as composer-buttons' Continue button).
 * Each option is one full-width row; text wraps with no truncation. The first
 * option is the model's most-preferred next step and carries the 最优先 badge.
 */
window.__ModuleLoader__.load({
  id: 'dsh-guess-next',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React
    const h = React.createElement

    const NS = 'guessNext'
    const PROPOSAL_KEY = 'guessNextOptions'
    const DOUBLE_CLICK_MS = 250
    const STYLE_ID = 'dsh-guess-next-style'

    const dictionaries = {
      zh: {
        title: '下一步操作',
        hint: '单击填入输入框可修改 · 双击直接发送',
        top: '最优先',
        tip: '单击：填入输入框可修改 · 双击：直接发送',
        filled: '已填入输入框 · 可修改后发送',
        busy: '正在发送或处理中，稍后再试',
        sent: '已发送 · 等待回复…',
        failed: '发送失败，请重试或手动发送',
        unavailable: '当前无法填入输入框，请复制选项内容',
      },
      en: {
        title: 'Next steps',
        hint: 'Click to fill the composer and edit · Double-click to send',
        top: 'Recommended',
        tip: 'Click: fill the composer so you can edit · Double-click: send immediately',
        filled: 'Filled into the composer · edit it or send',
        busy: 'Sending or busy — try again in a moment',
        sent: 'Sent · waiting for the reply…',
        failed: 'Send failed — try again or send it manually',
        unavailable: 'The composer is unavailable — copy the option text manually',
      },
    }

    const CSS = [
      '.dsh-guess-next{margin-top:8px;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-primary)}',
      '.dsh-guess-next-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 10px;margin-bottom:4px}',
      '.dsh-guess-next-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dsh-guess-next-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.dsh-guess-next-list{display:flex;flex-direction:column;gap:4px}',
      '.dsh-guess-next-item{min-width:0}',
      '.dsh-guess-next-option{display:flex;align-items:flex-start;gap:8px;width:100%;min-height:28px;box-sizing:border-box;margin:0;padding:4px 10px;text-align:left;font:inherit;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;cursor:pointer;user-select:none;appearance:none;transition:background-color .12s ease,border-color .12s ease}',
      '.dsh-guess-next-option:not(:disabled):hover{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.dsh-guess-next-option:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dsh-guess-next-option:disabled{cursor:default;opacity:.55}',
      '.dsh-guess-next-option.is-primary{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1)}',
      '@supports (background:color-mix(in srgb,red 10%,white)){.dsh-guess-next-option.is-primary{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-1))}.dsh-guess-next-option.is-primary:not(:disabled):hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-layer-1))}.dsh-guess-next-top{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent)}}',
      '.dsh-guess-next-rank{flex:0 0 18px;width:18px;height:18px;margin-top:1px;display:inline-flex;align-items:center;justify-content:center;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:11px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums}',
      // The host's brand-primary token is near-white in the dark theme, which
      // made white-on-white text unreadable for rank 1. Use the same fixed blue
      // pair as composer-buttons' primary action so the white digit always has
      // contrast in both themes.
      '.dsh-guess-next-option.is-primary .dsh-guess-next-rank{background:#2563eb;border-color:#2563eb;color:#ffffff}',
      '.dsh-guess-next-body{flex:1;min-width:0;display:flex;align-items:flex-start;gap:6px;overflow:hidden}',
      '.dsh-guess-next-top{flex:none;display:inline-block;margin-top:1px;padding:0 6px;border-radius:999px;font-size:10.5px;font-weight:600;line-height:17px;white-space:nowrap;color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}',
      // Compact single-line option text: idle rows stay one line with an
      // ellipsis; hovering or keyboard-focusing a row wraps its full text in
      // place instead of covering the other options with an overlay.
      '.dsh-guess-next-text{flex:1 1 auto;min-width:0;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-guess-next-item:hover .dsh-guess-next-text,.dsh-guess-next-item .dsh-guess-next-option:focus-visible .dsh-guess-next-text{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}',
      '.dsh-guess-next-status{margin-top:4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
    ].join('')

    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') {
        return () => {}
      }
      let el = document.getElementById(STYLE_ID)
      let created = false
      if (!el) {
        el = document.createElement('style')
        el.id = STYLE_ID
        document.head.appendChild(el)
        created = true
      }
      if (el.textContent !== CSS) el.textContent = CSS
      return () => {
        if (created && el.parentNode) el.parentNode.removeChild(el)
      }
    }

    function makeT(props) {
      if (typeof props?.t === 'function') {
        return (key) => {
          const value = props.t(key)
          return typeof value === 'string' && value !== '' ? value : dictionaries.zh[key] ?? key
        }
      }
      let locale = ''
      try {
        if (props && typeof props.useLocale === 'function') {
          const snap = props.useLocale((s) => s)
          const value = snap && typeof snap.getSnapshot === 'function' ? snap.getSnapshot() : snap
          locale = (value && (value.locale || value.id)) || ''
        }
      } catch { locale = '' }
      const dict = typeof locale === 'string' && /^(en|fr|de|ja|ko|es)/i.test(locale) ? dictionaries.en : dictionaries.zh
      return (key) => dict[key] ?? dictionaries.zh[key] ?? key
    }

    /** Turn number from either a numeric prop or a TurnLocation owner value. */
    function turnNumberOf(value) {
      if (typeof value === 'number' && Number.isFinite(value)) return value
      if (value && typeof value === 'object' && typeof value.turn === 'number' && Number.isFinite(value.turn)) return value.turn
      return undefined
    }

    /** Latest loaded turn from the 0.4 timeline, falling back to the 0.3 navigation index. */
    function latestTurnOf(snapshot) {
      if (!snapshot || typeof snapshot !== 'object') return undefined
      const order = snapshot.timeline && snapshot.timeline.turnOrder
      if (Array.isArray(order) && order.length > 0) return order[order.length - 1]
      const nav = snapshot.navigation
      if (nav && typeof nav.items === 'function') {
        try {
          const items = nav.items()
          if (Array.isArray(items) && items.length > 0) return items[items.length - 1].turn
        } catch { /* tolerate a snapshot mid-mutation */ }
      }
      return undefined
    }

    /** Strict latest-turn gate: unknown snapshot is NOT latest (never show stale buttons). */
    function isLatestTurn(snapshot, turn) {
      const latest = latestTurnOf(snapshot)
      return latest !== undefined && latest === turn
    }

    /** Options to show for this turn: only a confirmed proposal for the same turn. */
    function selectVisibleOptions(proposal, turn) {
      if (!proposal || typeof proposal !== 'object') return null
      if (typeof turn !== 'number' || proposal.turn !== turn) return null
      if (!Array.isArray(proposal.options)) return null
      const options = proposal.options
        .filter((item) => item && typeof item.text === 'string' && item.text.trim() !== '')
        .map((item) => ({ text: item.text }))
        .slice(0, 3)
      return options.length > 0 ? options : null
    }

    const selectPhase = (state) => (state && typeof state.phase === 'string' ? state.phase : undefined)

    function GuessNext(props) {
      const t = makeT(props)
      // `conversation.chat.turnTail` owners pass the TurnLocation object as
      // `turn` (Session-docs reads `props.turn.turn` for the same reason);
      // accept a bare number too for tests and older hosts.
      const turn = turnNumberOf(props.turn)
      const useChat = props.useChat
      const useProjection = props.useProjection
      const useInput = props.useInput
      const inputActions = props.inputActions

      const latestTurn = typeof useChat === 'function' ? useChat(latestTurnOf) : undefined
      const proposal = typeof useProjection === 'function' ? useProjection(PROPOSAL_KEY) : undefined
      const phase = typeof useInput === 'function' ? useInput(selectPhase) : undefined

      const [noticeKey, setNoticeKey] = useState(null)
      const [sentFor, setSentFor] = useState(null)
      const pendingClick = useRef(null)
      const alive = useRef(true)

      useEffect(() => {
        alive.current = true
        return () => {
          alive.current = false
          if (pendingClick.current !== null) {
            clearTimeout(pendingClick.current)
            pendingClick.current = null
          }
        }
      }, [])

      const busy = phase !== undefined && phase !== 'plain'
      const sent = sentFor === turn
      const disabled = busy || sent

      const onSingleClick = useCallback((text) => {
        if (busy || sent) return
        if (pendingClick.current !== null) clearTimeout(pendingClick.current)
        pendingClick.current = window.setTimeout(() => {
          pendingClick.current = null
          if (!alive.current) return
          if (!inputActions || typeof inputActions.setDraft !== 'function') {
            setNoticeKey('unavailable')
            return
          }
          setNoticeKey(null)
          inputActions.setDraft(text)
          setNoticeKey('filled')
        }, DOUBLE_CLICK_MS)
      }, [busy, sent, inputActions])

      const onDoubleClick = useCallback((text) => {
        if (pendingClick.current !== null) {
          clearTimeout(pendingClick.current)
          pendingClick.current = null
        }
        if (!alive.current || busy || sent) return
        if (!inputActions || typeof inputActions.setDraft !== 'function' || typeof inputActions.submit !== 'function') {
          setNoticeKey('unavailable')
          return
        }
        setNoticeKey(null)
        inputActions.setDraft(text)
        setSentFor(turn)
        const run = () => {
          if (!alive.current) return
          try {
            inputActions.submit()
          } catch {
            setSentFor(null)
            setNoticeKey('failed')
          }
        }
        if (typeof queueMicrotask === 'function') queueMicrotask(run)
        else setTimeout(run, 0)
      }, [busy, sent, inputActions, turn])

      const options = selectVisibleOptions(proposal, turn)
      const visible = latestTurn !== undefined && latestTurn === turn
      if (!options || !visible) return null

      let statusText = ''
      if (busy) statusText = t('busy')
      else if (sent) statusText = t('sent')
      else if (noticeKey) statusText = t(noticeKey)

      return h('div', {
        className: 'dsh-guess-next',
        'data-guess-next': String(turn),
        'data-proposal-seq': String(proposal.seq ?? ''),
      },
        h('div', { className: 'dsh-guess-next-head' },
          h('span', { className: 'dsh-guess-next-title' }, t('title')),
          h('span', { className: 'dsh-guess-next-hint' }, t('hint')),
        ),
        h('div', { className: 'dsh-guess-next-list', role: 'group', 'aria-label': t('title') },
          options.map((option, index) => {
            const primary = index === 0
            return h('div', { key: option.text, className: 'dsh-guess-next-item' },
              h('button', {
                type: 'button',
                className: 'dsh-guess-next-option' + (primary ? ' is-primary' : ''),
                disabled,
                onClick: () => onSingleClick(option.text),
                onDoubleClick: () => onDoubleClick(option.text),
                'aria-label': (primary ? t('top') + ' · ' : '') + option.text,
              },
                h('span', { className: 'dsh-guess-next-rank', 'aria-hidden': 'true' }, String(index + 1)),
                h('span', { className: 'dsh-guess-next-body' },
                  primary ? h('span', { className: 'dsh-guess-next-top' }, t('top')) : null,
                  h('span', { className: 'dsh-guess-next-text' }, option.text),
                ),
              ),
            )
          }),
        ),
        statusText !== '' ? h('div', { className: 'dsh-guess-next-status', 'aria-live': 'polite' }, statusText) : null,
      )
    }

    return {
      dictionaries,
      turnNumberOf,
      latestTurnOf,
      isLatestTurn,
      selectVisibleOptions,
      GuessNext,
      DOUBLE_CLICK_MS,
      PROPOSAL_KEY,
      STYLE_ID,
      CSS,
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'guess-next: dictionaries')
        ctx.effect(() => ensureStyles(), 'guess-next: styles')
        ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'guess-next',
          order: 30,
          locale: NS,
          inject: () => ({ t: ctx.locale.bind(NS) }),
        }, GuessNext)), 'guess-next: turn tail entry')
      },
    }
  },
})
