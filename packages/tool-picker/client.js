/**
 * Tool picker — browser half: the Settings section that chooses which tools
 * the conversation keeps. Checkbox checked = the tool stays in the model's
 * catalog; unchecked = hidden from it. The write goes through the shared
 * settings form for this plugin's own `tool-picker` namespace, so only this
 * plugin's `hidden` list changes — no other configuration is touched.
 */
window.__ModuleLoader__.load({
  id: 'dsh-tool-picker',
  factory(require) {
    const React = require('react')
    const { useEffect, useMemo, useState } = React
    const h = React.createElement

    const NS = 'dshToolPicker'
    const NAMESPACE = 'tool-picker'

    const zh = {
      nav: '工具选择',
      title: '对话中可用的工具',
      description: '勾选的工具才会出现在对话里；未勾选的工具保持安装和配置不变，只是不再提供给模型。',
      visibleCount: '显示 {visible} / {total} 个工具',
      loading: '正在读取工具列表…',
      loadFailed: '暂时无法读取工具列表。',
      retry: '重试',
      refresh: '刷新',
      empty: '当前没有可显示的工具。打开一个会话后再试。',
      emptySearch: '没有匹配的工具。',
      search: '搜索工具',
      saveFailed: '保存失败，已恢复原状。',
      savedHint: '更改即时生效：当前会话的下一个步骤起，模型将看不到未勾选的工具。',
    }
    const en = {
      nav: 'Tool picker',
      title: 'Tools the conversation keeps',
      description: 'Checked tools stay available to the model. Unchecked tools remain installed and configured but are hidden from it.',
      visibleCount: '{visible} of {total} tools visible',
      loading: 'Reading the tool list…',
      loadFailed: 'The tool list is temporarily unavailable.',
      retry: 'Retry',
      refresh: 'Refresh',
      empty: 'No tools to show yet. Open a session and try again.',
      emptySearch: 'No matching tools.',
      search: 'Search tools',
      saveFailed: 'The change was not saved; the previous state is restored.',
      savedHint: 'Changes apply immediately: from the next step on, the model no longer sees unchecked tools.',
    }

    const CSS = `
.dtp-root{display:flex;flex-direction:column;gap:12px;width:100%;max-width:760px;color:var(--dsw-alias-label-primary)}
.dtp-title{font-size:14px;line-height:22px;font-weight:500}
.dtp-desc{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.dtp-count{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums}
.dtp-status{margin:0;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}
.dtp-error{border-radius:var(--dsw-radius-lg);padding:8px 10px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.dtp-failure{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dtp-btn{border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);padding:4px 10px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.dtp-btn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dtp-search input{box-sizing:border-box;width:100%;height:36px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);padding:0 12px;outline:none;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dtp-search input::placeholder{color:var(--dsw-alias-label-tertiary)}
.dtp-search input:focus-visible{border-color:var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary)) 18%,transparent)}
.dtp-list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none;border:0.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-lg);overflow:hidden;background:var(--dsw-alias-settings-card-fill)}
.dtp-row+.dtp-row{border-top:0.5px solid var(--dsw-alias-border-l2)}
.dtp-rowMain{display:flex;align-items:flex-start;gap:10px;padding:9px 12px;cursor:pointer}
@media (hover:hover){.dtp-rowMain:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dtp-rowMain:has(input:focus-visible){outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.dtp-rowMain input[type='checkbox']{flex:none;width:15px;height:15px;margin:2px 0 0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.dtp-texts{display:flex;flex-direction:column;gap:2px;min-width:0}
.dtp-name{font-family:var(--ds-font-family-code,monospace);font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.dtp-hint{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.dtp-foot{display:flex;align-items:center;justify-content:space-between;gap:10px}
`

    /**
     * The Settings section content.
     * @param props - renderer kit (t), injected operations, and the owner share.
     * @returns the section element tree.
     */
    function ToolPickerSection(props) {
      const { t, listTools, getHidden, setHidden, subscribeHidden } = props
      const [state, setState] = useState({ status: 'loading', tools: [] })
      const [errorText, setErrorText] = useState(undefined)
      const [hidden, setHiddenState] = useState(() => {
        try { return getHidden() } catch { return [] }
      })
      const [query, setQuery] = useState('')
      const [saveError, setSaveError] = useState(undefined)
      const [reload, setReload] = useState(0)

      useEffect(() => {
        let alive = true
        setErrorText(undefined)
        listTools().then(
          (value) => {
            if (!alive) return
            setState({ status: 'ready', tools: Array.isArray(value?.tools) ? value.tools : [] })
          },
          (error) => {
            if (!alive) return
            setState({ status: 'error', tools: [] })
            setErrorText(String(error?.message ?? error))
          },
        )
        try { setHiddenState(getHidden()) } catch { /* keep the current list */ }
        return () => { alive = false }
      }, [listTools, getHidden, reload])

      useEffect(() => subscribeHidden((next) => { setHiddenState(next) }), [subscribeHidden])

      const hiddenSet = useMemo(() => new Set(hidden), [hidden])
      const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase()
        if (needle.length === 0) return state.tools
        return state.tools.filter(tool =>
          tool.name.toLowerCase().includes(needle)
          || (tool.description ?? '').toLowerCase().includes(needle))
      }, [state.tools, query])
      const visibleCount = useMemo(
        () => state.tools.filter(tool => !hiddenSet.has(tool.name)).length,
        [state.tools, hiddenSet],
      )

      const toggle = async (name) => {
        const previous = hidden
        const next = hiddenSet.has(name)
          ? previous.filter(candidate => candidate !== name)
          : [...previous, name]
        setHiddenState(next)
        setSaveError(undefined)
        try {
          const ok = await setHidden(next)
          if (!ok) {
            setHiddenState(previous)
            setSaveError(t('saveFailed'))
          }
        } catch (error) {
          setHiddenState(previous)
          setSaveError(String(error?.message ?? error))
        }
      }

      return h('div', { className: 'dtp-root' },
        h('style', null, CSS),
        h('div', null,
          h('div', { className: 'dtp-title' }, t('title')),
          h('div', { className: 'dtp-desc' }, t('description')),
          state.status === 'ready' && state.tools.length > 0
            ? h('div', { className: 'dtp-count' }, t('visibleCount', {
                visible: String(visibleCount),
                total: String(state.tools.length),
              }))
            : null,
        ),
        saveError === undefined ? null : h('div', { className: 'dtp-error', role: 'alert' }, saveError),
        state.status === 'loading' ? h('p', { className: 'dtp-status' }, t('loading')) : null,
        state.status === 'error'
          ? h('div', { className: 'dtp-failure' },
              h('p', { className: 'dtp-status' },
                errorText === undefined ? t('loadFailed') : `${t('loadFailed')} ${errorText}`.trim()),
              h('button', {
                type: 'button',
                className: 'dtp-btn',
                onClick: () => { setReload(value => value + 1) },
              }, t('retry')),
            )
          : null,
        state.status === 'ready'
          ? (state.tools.length === 0
              ? h('p', { className: 'dtp-status' }, t('empty'))
              : h(React.Fragment, null,
                  h('label', { className: 'dtp-search' },
                    h('input', {
                      type: 'search',
                      value: query,
                      placeholder: t('search'),
                      'aria-label': t('search'),
                      onChange: (event) => { setQuery(event.currentTarget.value) },
                    }),
                  ),
                  filtered.length === 0
                    ? h('p', { className: 'dtp-status' }, t('emptySearch'))
                    : h('ul', { className: 'dtp-list' },
                        filtered.map(tool => h('li', { key: tool.name, className: 'dtp-row' },
                          h('label', { className: 'dtp-rowMain' },
                            h('input', {
                              type: 'checkbox',
                              checked: !hiddenSet.has(tool.name),
                              onChange: () => { void toggle(tool.name) },
                            }),
                            h('span', { className: 'dtp-texts' },
                              h('code', { className: 'dtp-name' }, tool.name),
                              tool.description
                                ? h('span', { className: 'dtp-hint', title: tool.description }, tool.description)
                                : null,
                            ),
                          ),
                        )),
                      ),
                  h('div', { className: 'dtp-foot' },
                    h('span', { className: 'dtp-status' }, t('savedHint')),
                    h('button', {
                      type: 'button',
                      className: 'dtp-btn',
                      onClick: () => { setReload(value => value + 1) },
                    }, t('refresh')),
                  ),
                ))
          : null,
      )
    }

    return {
      inject: ['slots', 'locale', 'connection', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'tool-picker: dictionaries')
        const t = ctx.locale.bind(NS)

        const readHidden = () => {
          const snapshot = ctx.configForms.get(NAMESPACE).getSnapshot()
          return Array.isArray(snapshot.value?.hidden) ? snapshot.value.hidden : []
        }
        const listTools = async () => {
          const result = await ctx.connection.rpc.call('/api', 'tool-picker-list', {})
          if (!result.ok) {
            throw new Error(result.error?.message || result.error?.code || 'tool-picker list failed')
          }
          return result.value
        }
        const injected = () => ({
          listTools,
          getHidden: readHidden,
          setHidden: (next) => ctx.configForms.get(NAMESPACE).set('hidden', next),
          subscribeHidden: (listener) => ctx.configForms.get(NAMESPACE).subscribe(() => {
            listener(readHidden())
          }),
        })

        // The page exists while the Host serves this plugin's settings
        // namespace; a disabled bundle leaves no trace in Settings.
        ctx.effect(() => ctx.configForms.whileServed([NAMESPACE], () => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'tool-picker',
          order: 60,
          label: () => t('nav'),
          locale: NS,
          inject: injected,
        }, ToolPickerSection))), 'tool-picker: settings section')
      },
    }
  },
})
