/**
 * dsh-memory-nodes — browser half: settings.section page for both memory nodes.
 *
 * Mirrors the dsh-loomy-settings proven pattern: React + theme tokens only, one
 * first-class Settings section, data through ctx.connection.rpc.call to the
 * Host's /api/dsh-memory-nodes/rpc route (design v1.0 §8, v1.2 manual editing).
 */
window.__ModuleLoader__.load({
  id: 'dsh-memory-nodes',
  factory(require) {
    const React = require('react')
    const { useEffect, useCallback, useState, useRef } = React
    const h = React.createElement

    const NS = 'settings.memoryNodes'
    const RPC_ENDPOINT = 'dsh-memory-nodes/rpc'
    const KINDS = ['decision', 'preference', 'fact', 'pitfall']
    const KIND_LABEL = { observe: '观察', decision: '决策', preference: '偏好', fact: '事实', pitfall: '坑' }

    const zh = {
      nav: '记忆节点',
      title: '长期记忆节点',
      intro: '平台级与项目级两个记忆节点的当前状态。「概览」与「偏好与约定」常驻注入，其余小节按当前问题关键词按需检索（模型也可用 memory_search 主动查询）；可手工编辑精简、增删原始记录，并可一键二次编译或按项目删除。',
      loading: '正在读取…',
      refresh: '刷新',
      modelTitle: '编译模型',
      modelIntro: '从模型中心当前可用的模型中选择一个用于记忆编译；保存后立即生效，编译不再跟随会话模型。',
      modelLabel: '选择模型',
      modelSave: '保存编译模型',
      modelRefresh: '刷新模型',
      modelNone: '（未选择）',
      modelCurrent: '当前编译模型：{route}',
      modelUnset: '尚未选择编译模型，编译会失败。',
      modelSaved: '编译模型已保存：{route}。',
      modelLoadFailed: '读取可用模型失败：{message}',
      modelEmpty: '未读取到可用模型，请先在模型中心确认渠道已登录。',
      modelUnavailable: '当前编译模型 {route} 不在宿主可用模型列表中，编译会失败；请重新选择并保存。',
      modelCenterMissing: '未检测到模型中心（dsh-unified-model-center），请先启用模型中心插件后刷新。',
      platformTitle: '平台级记忆节点',
      platformIntro: '跨项目通用事实：用户偏好、通用约定、稳定结论。',
      projectTitle: '项目级记忆节点',
      projectIntro: '按工作区隔离的项目记忆；下拉选择项目查看对应记忆内容。',
      projectLabel: '选择项目',
      projectEmpty: '暂无项目记忆 —— 在对应工作区让模型写入原始记录后出现。',
      workspaceLabel: '工作区：{path}',
      compiledBytes: '编译层字节',
      rawCount: '原始记录',
      uncompiled: '待编译',
      lastCompiled: '最近更新：{time}',
      compiledByManual: '手工/手动',
      compiledByAuto: '自动',
      compiledModel: '模型：{model}',
      compiledThrough: '已编译至 #{seq}',
      rawCompiled: '已编译',
      rawPending: '未编译',
      neverCompiled: '尚未编译 —— 写入原始记录后可触发首次编译。',
      compile: '立即编译',
      compileConcise: '精简编译',
      compileTip: '把「待编译」的原始记录交给模型合并、去重并重写五节编译层；没有新增记录时跳过。',
      compileConciseTip: '即使没有新记录，也让模型重写并压缩现有编译层至 4096 B 预算内，用于精简过长的记忆。',
      compiling: '编译中…',
      compileDone: '编译完成。',
      compileSkipped: '没有新的原始记录，跳过编译。',
      compileFailed: '操作失败：{message}',
      loadFailed: '读取失败：{message}',
      unknownMeta: '未知',
      editorTitle: '编译层（可直接编辑）',
      editorHint: '此处是编译层原文：「概览」「偏好与约定」常驻注入，其余小节按需检索；删除过期条目或手工补充后保存即可，自动脱敏并控制在预算内。',
      help: '使用引导',
      helpTitle: '怎么用这个控件（实用引导）',
      guide1: '① 生效范围：上面编辑框保存后才会进入模型上下文——其中「概览」「偏好与约定」常驻，其余小节按当前问题检索命中后才注入；下面的「原始记录」只是流水素材，不直接进模型。',
      guide2: '② 只想删掉一条已生效结论：在编辑框删掉那一行 → 点「保存编辑」。不用编译，也不用删原始记录。',
      guide3: '③ 想连源头一起清掉：展开「原始记录」删对应条目。删原始记录不会自动修改编辑框，两处各管各的。',
      guide4: '④ 有「待编译」新记录时点「立即编译」，让模型合并去重；没有新记录、只是嫌太长时点「精简编译」，压缩到 4096 B 内。',
      guide5: '⑤ 注意：「立即编译」以现有编译层＋未编译原始记录为输入，新素材重提旧事时可能把手工删掉的结论补回；先删源头再编译更稳。',
      guideClose: '收起',
      save: '保存编辑',
      saved: '编译层已保存。',
      savedCompacted: '编译层已保存（超出预算，已自动精简）。',
      reset: '撤销修改',
      byteCounter: '{used} / {budget} B',
      overBudget: '超出预算，保存时将自动精简',
      rawToggle: '原始记录（{count} 条）',
      rawEmpty: '暂无原始记录。',
      rawDelete: '删除',
      rawDeleted: '已删除原始记录 #{seq}。',
      rawAdd: '添加记录',
      rawAdded: '已添加原始记录 #{seq}。',
      rawKind: '类型',
      rawText: '记录内容（不超过 2000 字符）',
      deleteProject: '删除项目记忆',
      deleteProjectConfirm: '确认删除「{name}」的全部项目记忆（编译层、原始记录、历史存档与索引）？此操作不可恢复。',
      deleteProjectYes: '确认删除',
      deleteProjectNo: '取消',
      deleteProjectDone: '已删除项目「{name}」的全部记忆。',
    }
    const en = {
      nav: 'Memory nodes',
      title: 'Long-term memory nodes',
      intro: 'Current state of the platform and project memory nodes. 概览 and 偏好与约定 stay resident; the other sections are recalled on demand by keyword against the current question (the model can also call memory_search). Edit or trim the compiled layer directly, manage raw records, re-compile, or delete a whole project.',
      loading: 'Reading…',
      refresh: 'Refresh',
      modelTitle: 'Compile model',
      modelIntro: 'Pick one of the models currently available in the model center for memory compilation. It takes effect immediately after saving; compiling never follows the session model.',
      modelLabel: 'Select model',
      modelSave: 'Save compile model',
      modelRefresh: 'Refresh models',
      modelNone: '(not selected)',
      modelCurrent: 'Current compile model: {route}',
      modelUnset: 'No compile model selected yet — compiling will fail.',
      modelSaved: 'Compile model saved: {route}.',
      modelLoadFailed: 'Failed to read available models: {message}',
      modelEmpty: 'No available models found; make sure the channel is signed in in the model center.',
      modelUnavailable: 'The current compile model {route} is not advertised by the host, so compiling will fail; pick another one and save.',
      modelCenterMissing: 'Model center (dsh-unified-model-center) is not available; enable it and refresh.',
      platformTitle: 'Platform memory node',
      platformIntro: 'Cross-project facts: user preferences, shared conventions, stable conclusions.',
      projectTitle: 'Project memory nodes',
      projectIntro: 'Per-workspace memory; pick a project from the dropdown to view its memory.',
      projectLabel: 'Select project',
      projectEmpty: 'No project memory yet — records appear after the model writes them in a workspace.',
      workspaceLabel: 'Workspace: {path}',
      compiledBytes: 'Compiled bytes',
      rawCount: 'Raw records',
      uncompiled: 'Uncompiled',
      lastCompiled: 'Last updated: {time}',
      compiledByManual: 'manual',
      compiledByAuto: 'auto',
      compiledModel: 'Model: {model}',
      compiledThrough: 'Compiled through #{seq}',
      rawCompiled: 'compiled',
      rawPending: 'pending',
      neverCompiled: 'Not compiled yet — records can be compiled after the first write.',
      compile: 'Compile now',
      compileConcise: 'Compact compile',
      compileTip: 'Merge pending raw records into the five-section compiled layer; skipped when there are no new records.',
      compileConciseTip: 'Rewrite and compress the existing compiled layer into the 4096 B budget even without new records.',
      compiling: 'Compiling…',
      compileDone: 'Compilation finished.',
      compileSkipped: 'No new raw records; skipped.',
      compileFailed: 'Action failed: {message}',
      loadFailed: 'Read failed: {message}',
      unknownMeta: 'unknown',
      editorTitle: 'Compiled layer (editable)',
      editorHint: 'This box is the full compiled layer: 概览 and 偏好与约定 stay resident, other sections are recalled on demand. Edit freely; secrets are masked and the budget is enforced.',
      help: 'Usage guide',
      helpTitle: 'How to use this control',
      guide1: '① What takes effect: only this editor box enters model context after saving — 概览 and 偏好与约定 stay resident, other sections are injected only when keyword recall matches the current question. Raw records below are source notes, never injected directly.',
      guide2: '② To remove one active fact: delete that line in the editor and click "Save edits". No compile and no raw deletion needed.',
      guide3: '③ To remove the source too: expand "Raw records" and delete the matching entry. Deleting a raw record does NOT edit the compiled box automatically.',
      guide4: '④ Use "Compile now" when there are pending records to merge; use "Compact compile" with no new records to compress the compiled layer into the 4096 B budget.',
      guide5: '⑤ Note: "Compile now" reads the current compiled layer + pending raw records, so a new note repeating an old fact may restore a line you manually deleted; delete the source first.',
      guideClose: 'Close',
      save: 'Save edits',
      saved: 'Compiled layer saved.',
      savedCompacted: 'Compiled layer saved (auto-compacted to budget).',
      reset: 'Discard changes',
      byteCounter: '{used} / {budget} B',
      overBudget: 'Over budget — saving will compact automatically',
      rawToggle: 'Raw records ({count})',
      rawEmpty: 'No raw records.',
      rawDelete: 'Delete',
      rawDeleted: 'Deleted raw record #{seq}.',
      rawAdd: 'Add record',
      rawAdded: 'Added raw record #{seq}.',
      rawKind: 'Kind',
      rawText: 'Record text (max 2000 chars)',
      deleteProject: 'Delete project memory',
      deleteProjectConfirm: 'Delete ALL memory for "{name}" (compiled layer, raw records, history and index)? This cannot be undone.',
      deleteProjectYes: 'Confirm delete',
      deleteProjectNo: 'Cancel',
      deleteProjectDone: 'Deleted all memory for "{name}".',
    }

    const CSS = `
.dmn-root{display:flex;flex-direction:column;gap:16px;width:100%;max-width:820px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.dmn-head{display:flex;flex-direction:column;gap:4px}
.dmn-title{font-size:15px;line-height:24px;font-weight:600}
.dmn-intro{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.dmn-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dmn-btn{border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);padding:5px 11px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.dmn-btn:disabled{opacity:.45;cursor:default}
.dmn-btn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dmn-help{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border-radius:50%;font-size:11px;font-weight:700;line-height:1}
.dmn-guide{border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:10px 12px;display:flex;flex-direction:column;gap:6px;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.dmn-guideTitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
@media (hover:hover){.dmn-btn:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dmn-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.dmn-confirm{border-radius:var(--dsw-radius-lg);padding:9px 12px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);display:flex;flex-direction:column;gap:8px;font-size:12px;line-height:18px}
.dmn-error{border-radius:var(--dsw-radius-lg);padding:9px 12px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.dmn-ok{color:var(--dsw-alias-state-success-primary);font-size:12px}
.dmn-card{border:0.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.dmn-cardHead{display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dmn-cardTitle{font-size:13px;font-weight:600;line-height:20px;margin:0}
.dmn-cardIntro{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px;margin:0}
.dmn-ws{color:var(--dsw-alias-label-secondary);font-size:11px;font-family:var(--ds-font-family-code,monospace);overflow-wrap:anywhere}
.dmn-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.dmn-stat{border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);padding:8px 12px;display:flex;flex-direction:column;gap:2px;background:var(--dsw-alias-bg-layer-1)}
.dmn-statLabel{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
.dmn-statValue{font-size:16px;line-height:24px;font-weight:600;font-variant-numeric:tabular-nums}
.dmn-meta{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px;margin:0}
.dmn-selectRow{display:flex;align-items:center;gap:8px}
.dmn-selectLabel{color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap}
.dmn-select{border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;padding:5px 9px;max-width:100%;min-width:0;flex:1}
.dmn-select:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dmn-select option{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dmn-previewTitle{color:var(--dsw-alias-label-secondary);font-size:11px;margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dmn-counter{font-size:11px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary)}
.dmn-counter.over{color:var(--dsw-alias-state-error-primary)}
.dmn-editor{border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:var(--ds-font-family-code,monospace);font-size:11px;line-height:17px;padding:10px 12px;min-height:220px;max-height:420px;overflow:auto;resize:vertical;width:100%;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere}
.dmn-editor:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dmn-rawList{display:flex;flex-direction:column;gap:6px;max-height:280px;overflow:auto}
.dmn-rawItem{border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);padding:7px 10px;display:flex;gap:8px;align-items:flex-start}
.dmn-rawBody{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.dmn-rawHead{font-size:11px;color:var(--dsw-alias-label-tertiary);font-family:var(--ds-font-family-code,monospace)}
.dmn-badge{display:inline-block;border-radius:var(--dsw-radius-sm);padding:0 5px;font-size:10px;line-height:16px;font-family:inherit;margin-left:4px;background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-tertiary)}
.dmn-badge.pending{background:color-mix(in srgb,var(--dsw-alias-state-warning-primary,var(--dsw-alias-state-business-primary)) 14%,transparent);color:var(--dsw-alias-state-warning-primary,var(--dsw-alias-state-business-primary))}
.dmn-rawText{font-size:11px;line-height:16px;white-space:pre-wrap;overflow-wrap:anywhere}
.dmn-addRow{display:flex;flex-direction:column;gap:6px;border-top:0.5px solid var(--dsw-alias-border-l2);padding-top:8px}
.dmn-addInput{border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;line-height:16px;padding:6px 8px;min-height:52px;resize:vertical;width:100%;box-sizing:border-box}
`

    const fmtTime = (iso) => {
      const ms = Date.parse(iso)
      return Number.isFinite(ms)
        ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms))
        : String(iso)
    }
    const fmtBytes = (n) => (n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`)
    const utf8Bytes = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : unescape(encodeURIComponent(s)).length)

    function SectionIcon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 3.5, y: 3.5, width: 17, height: 7.5, rx: 2, fill: 'currentColor', opacity: 0.95 }),
        h('rect', { x: 3.5, y: 13, width: 17, height: 7.5, rx: 2, fill: 'currentColor', opacity: 0.55 }),
        h('circle', { cx: 7, cy: 7.25, r: 1.3, fill: 'var(--dsw-alias-bg-layer-1, #fff)' }),
        h('circle', { cx: 7, cy: 16.75, r: 1.3, fill: 'var(--dsw-alias-bg-layer-1, #fff)' }),
      )
    }

    function NodeCard({ t, entry, budget, busy, onCompile, onSave, rawApi, onDeleteRaw, onDeleteProject }) {
      const isPlatform = entry.node === 'platform'
      const key = entry.node + (entry.workspacePath ?? '')
      const meta = entry.meta
      const byLabel = meta?.updatedBy === 'auto' ? t('compiledByAuto') : t('compiledByManual')
      const watermark = Number.isFinite(Number(meta?.compiledThrough)) ? Number(meta.compiledThrough) : 0
      const original = entry.compiled ?? ''
      const [draft, setDraft] = useState(original)
      const [showRaw, setShowRaw] = useState(false)
      const [rawRecords, setRawRecords] = useState(null)
      const [newKind, setNewKind] = useState('fact')
      const [newText, setNewText] = useState('')
      const [confirmDelete, setConfirmDelete] = useState(false)
      const [showGuide, setShowGuide] = useState(false)
      const [rawTick, setRawTick] = useState(0)
      const rawReq = useRef(0)

      useEffect(() => { setDraft(entry.compiled ?? '') }, [entry.compiled, entry.meta?.updatedAt])
      useEffect(() => { setConfirmDelete(false) }, [key])

      const loadRaw = useCallback(async () => {
        const req = ++rawReq.current
        try {
          const res = await rawApi.list(entry)
          if (req === rawReq.current) setRawRecords(res.records ?? [])
        } catch { if (req === rawReq.current) setRawRecords([]) }
      }, [rawApi.list, entry])

      useEffect(() => {
        if (showRaw) void loadRaw()
      }, [showRaw, entry.rawCount, rawTick, loadRaw])

      const dirty = draft !== original
      const used = utf8Bytes(draft)
      const over = used > budget

      return h('section', { className: 'dmn-card' },
        h('div', { className: 'dmn-cardHead' },
          h('div', null,
            h('p', { className: 'dmn-cardTitle' }, isPlatform ? t('platformTitle') : t('projectTitle')),
            h('p', { className: 'dmn-cardIntro' }, isPlatform ? t('platformIntro') : t('projectIntro')),
          ),
          h('div', { className: 'dmn-bar' },
            h('button', {
              type: 'button', className: 'dmn-btn', disabled: busy, title: t('compileTip'),
              onClick: () => onCompile(entry, false),
            }, busy ? t('compiling') : t('compile')),
            h('button', {
              type: 'button', className: 'dmn-btn', disabled: busy, title: t('compileConciseTip'),
              onClick: () => onCompile(entry, true),
            }, t('compileConcise')),
            h('button', {
              type: 'button', className: 'dmn-btn dmn-help', title: t('help'), 'aria-label': t('help'),
              'aria-expanded': showGuide,
              onClick: () => setShowGuide(v => !v),
            }, '?'),
            !isPlatform ? h('button', {
              type: 'button', className: 'dmn-btn dmn-danger', disabled: busy,
              onClick: () => setConfirmDelete(v => !v),
            }, t('deleteProject')) : null,
          ),
        ),
        !isPlatform && entry.workspacePath ? h('p', { className: 'dmn-ws' }, t('workspaceLabel', { path: entry.workspacePath })) : null,
        showGuide ? h('div', { className: 'dmn-guide' },
          h('span', { className: 'dmn-guideTitle' }, t('helpTitle')),
          [t('guide1'), t('guide2'), t('guide3'), t('guide4'), t('guide5')].map((line, i) => h('span', { key: i }, line)),
          h('div', { className: 'dmn-bar' },
            h('button', { type: 'button', className: 'dmn-btn', onClick: () => setShowGuide(false) }, t('guideClose')),
          ),
        ) : null,
        confirmDelete ? h('div', { className: 'dmn-confirm' },
          h('span', null, t('deleteProjectConfirm', { name: entry.workspacePath })),
          h('div', { className: 'dmn-bar' },
            h('button', {
              type: 'button', className: 'dmn-btn dmn-danger', disabled: busy,
              onClick: async () => { await onDeleteProject(entry); setConfirmDelete(false) },
            }, t('deleteProjectYes')),
            h('button', { type: 'button', className: 'dmn-btn', onClick: () => setConfirmDelete(false) }, t('deleteProjectNo')),
          ),
        ) : null,
        h('div', { className: 'dmn-kv' },
          h('div', { className: 'dmn-stat' },
            h('span', { className: 'dmn-statLabel' }, t('compiledBytes')),
            h('span', { className: 'dmn-statValue' }, fmtBytes(entry.compiledBytes ?? 0))),
          h('div', { className: 'dmn-stat' },
            h('span', { className: 'dmn-statLabel' }, t('rawCount')),
            h('span', { className: 'dmn-statValue' }, String(entry.rawCount ?? 0))),
          h('div', { className: 'dmn-stat' },
            h('span', { className: 'dmn-statLabel' }, t('uncompiled')),
            h('span', { className: 'dmn-statValue' }, String(entry.uncompiledCount ?? 0))),
        ),
        meta?.updatedAt
          ? h('p', { className: 'dmn-meta' },
              t('lastCompiled', { time: fmtTime(meta.updatedAt) })
              + ` · ${byLabel}`
              + (meta.model ? ` · ${t('compiledModel', { model: meta.model })}` : '')
              + ` · ${t('compiledThrough', { seq: watermark })}`)
          : h('p', { className: 'dmn-meta' }, t('neverCompiled')),
        meta?.lastError ? h('div', { className: 'dmn-error', role: 'alert' }, t('compileFailed', { message: meta.lastError })) : null,
        h('p', { className: 'dmn-previewTitle' },
          t('editorTitle'),
          h('span', { className: 'dmn-counter' + (over ? ' over' : '') },
            t('byteCounter', { used, budget }) + (over ? ' · ' + t('overBudget') : '')),
        ),
        h('p', { className: 'dmn-cardIntro' }, t('editorHint')),
        h('textarea', {
          className: 'dmn-editor', value: draft, spellCheck: false,
          'aria-label': t('editorTitle'),
          onChange: (e) => setDraft(e.target.value),
        }),
        h('div', { className: 'dmn-bar' },
          h('button', {
            type: 'button', className: 'dmn-btn', disabled: busy || !dirty,
            onClick: () => onSave(entry, draft),
          }, t('save')),
          dirty ? h('button', {
            type: 'button', className: 'dmn-btn', disabled: busy,
            onClick: () => setDraft(original),
          }, t('reset')) : null,
        ),
        h('div', { className: 'dmn-bar' },
          h('button', {
            type: 'button', className: 'dmn-btn', disabled: busy,
            onClick: () => setShowRaw(v => !v),
          }, t('rawToggle', { count: entry.rawCount ?? 0 })),
        ),
        showRaw ? h('div', null,
          rawRecords === null ? h('p', { className: 'dmn-intro' }, t('loading')) : null,
          rawRecords && rawRecords.length === 0 ? h('p', { className: 'dmn-intro' }, t('rawEmpty')) : null,
          rawRecords && rawRecords.length > 0 ? h('div', { className: 'dmn-rawList' },
            rawRecords.map((r, idx) => h('div', { className: 'dmn-rawItem', key: `${r.seq}:${idx}` },
              h('div', { className: 'dmn-rawBody' },
                h('span', { className: 'dmn-rawHead' },
                  `#${r.seq} · ${r.ts ? fmtTime(r.ts) : ''} · ${KIND_LABEL[r.kind] ?? r.kind}`,
                  h('span', { className: 'dmn-badge' + (r.seq > watermark ? ' pending' : '') },
                    r.seq > watermark ? t('rawPending') : t('rawCompiled'))),
                h('span', { className: 'dmn-rawText' }, r.text),
              ),
              h('button', {
                type: 'button', className: 'dmn-btn dmn-danger', disabled: busy,
                onClick: async () => {
                  await onDeleteRaw(entry, r.seq)
                  setRawTick(v => v + 1)
                },
              }, t('rawDelete')),
            )),
          ) : null,
          h('div', { className: 'dmn-addRow' },
            h('div', { className: 'dmn-selectRow' },
              h('label', { className: 'dmn-selectLabel' }, t('rawKind')),
              h('select', {
                className: 'dmn-select', value: newKind,
                onChange: (e) => setNewKind(e.target.value),
              }, KINDS.map(k => h('option', { key: k, value: k }, KIND_LABEL[k]))),
            ),
            h('textarea', {
              className: 'dmn-addInput', value: newText, spellCheck: false,
              placeholder: t('rawText'), 'aria-label': t('rawText'),
              onChange: (e) => setNewText(e.target.value),
            }),
            h('div', { className: 'dmn-bar' },
              h('button', {
                type: 'button', className: 'dmn-btn', disabled: busy || !newText.trim(),
                onClick: async () => {
                  await rawApi.add(entry, newKind, newText)
                  setNewText('')
                  setRawTick(v => v + 1)
                },
              }, t('rawAdd')),
            ),
          ),
        ) : null,
      )
    }

    function MemoryNodesPage({ t, api, getModelCenter }) {
      const [nodes, setNodes] = useState(undefined)
      const [budget, setBudget] = useState(4096)
      const [loadError, setLoadError] = useState(undefined)
      const [busyKey, setBusyKey] = useState(null)
      const [notice, setNotice] = useState(undefined)
      const [actionError, setActionError] = useState(undefined)
      const [selectedProject, setSelectedProject] = useState('')
      const [modelChoices, setModelChoices] = useState(undefined)
      const [modelRoute, setModelRoute] = useState(null)
      const [modelPick, setModelPick] = useState('')
      const [modelError, setModelError] = useState(undefined)

      const routeValue = (provider, model) => `${provider}\u0001${model}`

      // Model options come from the model center's own catalog service, so the list
      // here is exactly what the model center shows as available: connector catalog
      // filtered by channel/model switches and by the host's registered model groups.
      const modelOptions = React.useMemo(() => {
        return (modelChoices ?? []).map(o => ({
          value: routeValue(o.provider, o.model),
          provider: o.provider,
          model: o.model,
          label: o.label || `${o.providerName || o.provider} · ${o.modelName || o.model}`,
        }))
      }, [modelChoices])

      const modelRouteAvailable = modelRoute && modelOptions.length > 0
        ? modelOptions.some(o => o.provider === modelRoute.provider && o.model === modelRoute.model)
        : null

      const readModelCenter = useCallback(() => {
        try {
          const viaCtx = getModelCenter ? getModelCenter() : undefined
          if (viaCtx) return viaCtx
        } catch { /* fall through to the window global */ }
        return typeof window !== 'undefined' ? window.__dshModelCenter : undefined
      }, [getModelCenter])

      const loadRoute = useCallback(async () => {
        try {
          const value = await api.route()
          const route = value.route ?? null
          setModelRoute(route)
          setModelPick(route ? routeValue(route.provider, route.model) : '')
        } catch (e) {
          setModelError(e instanceof Error ? e.message : String(e))
        }
      }, [api])

      const loadChoices = useCallback(async () => {
        const center = readModelCenter()
        if (!center || typeof center.listAvailable !== 'function') {
          setModelChoices([])
          setModelError(t('modelCenterMissing'))
          return
        }
        try {
          const list = await center.listAvailable()
          setModelChoices(Array.isArray(list?.models) ? list.models : [])
          setModelError(undefined)
        } catch (e) {
          setModelChoices([])
          setModelError(e instanceof Error ? e.message : String(e))
        }
      }, [readModelCenter, t])

      useEffect(() => { void loadRoute() }, [loadRoute])
      useEffect(() => { void loadChoices() }, [loadChoices])

      useEffect(() => {
        const center = readModelCenter()
        if (!center || typeof center.subscribe !== 'function') return undefined
        const off = center.subscribe(() => { void loadChoices() })
        return () => { try { if (typeof off === 'function') off() } catch { /* gone */ } }
      }, [readModelCenter, loadChoices])

      const loadModels = useCallback(async (force) => {
        if (force) {
          const center = readModelCenter()
          if (center && typeof center.refresh === 'function') {
            try { await center.refresh() } catch (e) {
              setModelError(e instanceof Error ? e.message : String(e))
            }
          }
        }
        await loadChoices()
      }, [readModelCenter, loadChoices])

      const load = useCallback(async () => {
        try {
          const value = await api.nodes()
          setNodes(value.nodes ?? [])
          if (value.budget) setBudget(value.budget)
          setLoadError(undefined)
        } catch (e) {
          setLoadError(e instanceof Error ? e.message : String(e))
        }
      }, [api])

      useEffect(() => { void load() }, [load])

      const runAction = useCallback(async (entry, fn) => {
        const key = entry ? entry.node + (entry.workspacePath ?? '') : 'global'
        setBusyKey(key)
        setNotice(undefined)
        setActionError(undefined)
        try {
          return await fn()
        } catch (e) {
          setActionError(e instanceof Error ? e.message : String(e))
          return undefined
        } finally { setBusyKey(null) }
      }, [])

      const saveRoute = useCallback(async () => {
        const picked = modelOptions.find(o => o.value === modelPick)
        if (!picked) return
        await runAction(null, async () => {
          const result = await api.setCompileRoute(picked.provider, picked.model)
          setModelRoute(result?.route ?? { provider: picked.provider, model: picked.model })
          setNotice(t('modelSaved', { route: `${picked.provider}/${picked.model}` }))
        })
      }, [api, modelOptions, modelPick, runAction, t])

      const compileOne = useCallback(async (entry, force) => {
        await runAction(entry, async () => {
          const result = await api.compile(entry.node, entry.workspacePath, force)
          setNotice(result?.ok ? t('compileDone') : t('compileSkipped'))
          await load()
        })
      }, [api, load, runAction, t])

      const saveCompiled = useCallback(async (entry, markdown) => {
        await runAction(entry, async () => {
          const result = await api.saveCompiled(entry.node, entry.workspacePath, markdown)
          setNotice(result?.compacted ? t('savedCompacted') : t('saved'))
          await load()
        })
      }, [api, load, runAction, t])

      const listRaw = useCallback((entry) => api.raw(entry.node, entry.workspacePath), [api])
      const addRaw = useCallback(async (entry, kind, text) => {
        await runAction(entry, async () => {
          const result = await api.addRaw(entry.node, entry.workspacePath, kind, text)
          if (result?.record?.seq) setNotice(t('rawAdded', { seq: result.record.seq }))
          await load()
        })
      }, [api, load, runAction, t])
      const rawApi = React.useMemo(() => ({ list: listRaw, add: addRaw }), [listRaw, addRaw])

      const deleteRaw = useCallback(async (entry, seq) => {
        await runAction(entry, async () => {
          await api.deleteRaw(entry.node, entry.workspacePath, seq)
          setNotice(t('rawDeleted', { seq }))
          await load()
        })
      }, [api, load, runAction, t])

      const deleteProject = useCallback(async (entry) => {
        await runAction(entry, async () => {
          await api.deleteProject(entry.workspacePath)
          setNotice(t('deleteProjectDone', { name: entry.workspacePath }))
          await load()
        })
      }, [api, load, runAction, t])

      const platformNodes = (nodes ?? []).filter(entry => entry.node === 'platform')
      const projectNodes = (nodes ?? []).filter(entry => entry.node !== 'platform')
      const effectiveProject = projectNodes.some(p => p.workspacePath === selectedProject) || projectNodes.length === 0
        ? selectedProject
        : (projectNodes[0]?.workspacePath ?? '')
      const activeProject = projectNodes.find(p => p.workspacePath === effectiveProject)

      return h('div', { className: 'dmn-root' },
        h('style', null, CSS),
        h('div', { className: 'dmn-head' },
          h('span', { className: 'dmn-title' }, t('title')),
          h('span', { className: 'dmn-intro' }, t('intro')),
        ),
        h('div', { className: 'dmn-bar' },
          h('button', { type: 'button', className: 'dmn-btn', disabled: busyKey !== null, onClick: () => { void load() } }, t('refresh')),
          notice ? h('span', { className: 'dmn-ok' }, notice) : null,
        ),
        loadError !== undefined ? h('div', { className: 'dmn-error', role: 'alert' }, t('loadFailed', { message: loadError })) : null,
        actionError !== undefined ? h('div', { className: 'dmn-error', role: 'alert' }, t('compileFailed', { message: actionError })) : null,
        h('section', { className: 'dmn-card' },
          h('div', { className: 'dmn-cardHead' },
            h('div', null,
              h('p', { className: 'dmn-cardTitle' }, t('modelTitle')),
              h('p', { className: 'dmn-cardIntro' }, t('modelIntro')),
            ),
          ),
          h('p', { className: 'dmn-meta' },
            modelRoute
              ? t('modelCurrent', { route: `${modelRoute.provider}/${modelRoute.model}` })
              : t('modelUnset')),
          modelRoute && modelRouteAvailable === false
            ? h('div', { className: 'dmn-error', role: 'alert' },
                t('modelUnavailable', { route: `${modelRoute.provider}/${modelRoute.model}` }))
            : null,
          modelError !== undefined ? h('div', { className: 'dmn-error', role: 'alert' }, t('modelLoadFailed', { message: modelError })) : null,
          h('div', { className: 'dmn-selectRow' },
            h('label', { className: 'dmn-selectLabel', htmlFor: 'dmn-model-select' }, t('modelLabel')),
            h('select', {
              id: 'dmn-model-select',
              className: 'dmn-select',
              value: modelPick,
              disabled: busyKey !== null,
              onChange: (e) => setModelPick(e.target.value),
            },
              h('option', { value: '' }, t('modelNone')),
              modelOptions.map(o => h('option', { key: o.value, value: o.value }, o.label)),
            ),
          ),
          modelChoices !== undefined && modelOptions.length === 0 && modelError === undefined
            ? h('p', { className: 'dmn-cardIntro' }, t('modelEmpty'))
            : null,
          h('div', { className: 'dmn-bar' },
            h('button', {
              type: 'button', className: 'dmn-btn', disabled: busyKey !== null || !modelPick,
              onClick: () => { void saveRoute() },
            }, t('modelSave')),
            h('button', {
              type: 'button', className: 'dmn-btn', disabled: busyKey !== null,
              onClick: () => { void loadModels() },
            }, t('modelRefresh')),
          ),
        ),
        nodes === undefined ? h('p', { className: 'dmn-intro' }, t('loading')) : null,
        platformNodes.map(entry => h(NodeCard, {
          key: entry.node + (entry.workspacePath ?? ''),
          t, entry, budget,
          busy: busyKey === entry.node + (entry.workspacePath ?? ''),
          onCompile: compileOne, onSave: saveCompiled,
          rawApi, onDeleteRaw: deleteRaw, onDeleteProject: deleteProject,
        })),
        projectNodes.length > 0 ? h('section', { className: 'dmn-card' },
          h('div', { className: 'dmn-cardHead' },
            h('div', null,
              h('p', { className: 'dmn-cardTitle' }, t('projectTitle')),
              h('p', { className: 'dmn-cardIntro' }, t('projectIntro')),
            ),
          ),
          h('div', { className: 'dmn-selectRow' },
            h('label', { className: 'dmn-selectLabel', htmlFor: 'dmn-project-select' }, t('projectLabel')),
            h('select', {
              id: 'dmn-project-select',
              className: 'dmn-select',
              value: effectiveProject,
              onChange: (e) => setSelectedProject(e.target.value),
            }, projectNodes.map(p => h('option', {
              key: p.workspacePath ?? '',
              value: p.workspacePath ?? '',
            }, p.workspacePath ?? ''))),
          ),
          activeProject ? h(NodeCard, {
            t, entry: activeProject, budget,
            busy: busyKey === activeProject.node + (activeProject.workspacePath ?? ''),
            onCompile: compileOne, onSave: saveCompiled,
            rawApi, onDeleteRaw: deleteRaw, onDeleteProject: deleteProject,
          }) : null,
        ) : (nodes !== undefined ? h('p', { className: 'dmn-intro' }, t('projectEmpty')) : null),
      )
    }

    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-memory-nodes: dictionaries')
        const t = ctx.locale.bind(NS)
        // The model center's catalog service (provided by dsh-unified-model-center);
        // read lazily so the page still loads if the model center is absent.
        const getModelCenter = () => {
          try {
            const viaCtx = ctx.get('dshModelCenter')
            if (viaCtx) return viaCtx
          } catch { /* fall through */ }
          return typeof window !== 'undefined' ? window.__dshModelCenter : undefined
        }
        const api = {
          async call(payload) {
            const result = await ctx.connection.rpc.call('/api', RPC_ENDPOINT, payload)
            if (!result.ok) throw new Error(result.error?.message || result.error?.code || 'rpc failed')
            return result.value
          },
          nodes() { return this.call({ action: 'nodes' }) },
          route() { return this.call({ action: 'route' }) },
          setCompileRoute(provider, model) { return this.call({ action: 'setCompileRoute', provider, model }) },
          raw(node, workspacePath) { return this.call({ action: 'raw', node, workspacePath }) },
          compile(node, workspacePath, force) { return this.call({ action: 'compile', node, workspacePath, force }) },
          saveCompiled(node, workspacePath, markdown) { return this.call({ action: 'saveCompiled', node, workspacePath, markdown }) },
          addRaw(node, workspacePath, kind, text) { return this.call({ action: 'addRaw', node, workspacePath, kind, text }) },
          deleteRaw(node, workspacePath, seq) { return this.call({ action: 'deleteRaw', node, workspacePath, seq }) },
          deleteProject(workspacePath) { return this.call({ action: 'deleteProject', workspacePath }) },
        }

        ctx.effect(() => ctx.slots.inject('settings.section', () => {
          const disposers = []
          const id = 'memory-nodes'
          disposers.push(ctx.slots.register({
            name: 'settings.section',
            id,
            order: 36,
            label: () => t('nav'),
            locale: NS,
            inject: () => ({ t, api, getModelCenter }),
          }, MemoryNodesPage))
          disposers.push(ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
            name: 'settings.section.icon',
            id,
            locale: NS,
          }, SectionIcon)))
          return () => { for (const d of disposers) { try { d() } catch { /* gone */ } } }
        }), 'dsh-memory-nodes: settings section')
      },
    }
  },
})
