# 猜你下一步~（dsh-guess-next）

在 DSH 回合末尾的「文档归纳」之后，按需显示下一步操作按钮：模型**只在确实存在值得用户选择的下一步时**才提供 2–3 个选项；没有选择内容时整块不渲染，界面与未安装时完全一样。

## 界面与交互

- **位置**：注册在 `conversation.chat.turnTail`，`order: 30`（晚于 `session-docs` 的 `10` 与 `schedule-created` 的 `20`），因此排在「本次会话累计文档」之后、回合动作行之前。
- **按需显示**：只有模型成功调用 `propose_next_steps` 工具且当前回合是最新回合时才渲染；不调用工具 = 没有按钮。历史回合滚动回看时不显示（latest-only）。
- **排序**：数组顺序即优先级，模型把最推荐的放第一位；第一项带「最优先」徽标、描边高亮和实心序号 1，其余依次为 2、3。
- **紧凑单行 + 悬停展开**：每个选项默认固定显示为一行，超出部分以省略号截断；内边距、行高、序号与徽标同步收窄，三项整体更省空间。鼠标悬停在选项上（或用 Tab 键盘聚焦）时，该项在所在行内自动换行展开完整指令，不遮挡其他选项；移开后收起。
- **单击**：延迟 250ms 消歧后把完整指令写入输入框（`inputActions.setDraft`），不发送；可继续修改或手动发送。再次单击其他选项会覆盖输入框内容（与原型一致）。
- **双击**：取消待执行的单击，立刻填入并随后 `submit()`（与 `composer-buttons` 的「继续」同一 `queueMicrotask` 时序），并锁定本回合按钮防止重复发送。
- **忙时禁用**：输入框 `phase !== 'plain'`（发送中/处理中）时按钮禁用并提示稍后再试。
- **主题**：只用宿主 `--dsw-alias-*` 主题变量，深/浅色自动适配。

## 数据流

1. **模型侧**：Host 注册工具 `propose_next_steps(options: [{ text }])`，并注入一段简短系统提示说明何时调用。工具描述要求：仅在至少 2 个真实可选、有意义的下一步时调用；最多 3 个，按优先级排序；每个 `text` 是可直接发送给模型的完整中文指令（自包含、可较长）；调用完直接写最终正文，不在正文重复选项。**只要回复里建议或询问是否安装、启用、升级插件**，就必须调用本工具，把「帮我安装 `<完整包名@版本>`，并确认启用结果」作为第 1 项（最优先），再配 1–2 个真实替代项，不要只发纯文字询问。
2. **Host 校验**：`validateProposalArgs` 清理空白与控制字符、去重、丢弃超长项、取前 3 个；不足 2 个有效选项时抛错并提示模型「没有可选项就不要调用」。
3. **投影**：Host `sessionProjections` 单元 `guessNextOptions` 折叠会话日志里的 `tool/call` 与 `tool/result`：先暂存合法调用，工具成功返回后成为 `latest = { turn, seq, options }`；失败/报错的结果不会成为选项；回合结束时清理未完成的暂存。状态只从会话日志推导，重载、恢复、分叉都能重现，不写额外持久化文件。
4. **Client**：`useProjection('guessNextOptions')` 取 `latest`，`useChat` 读 `timeline.turnOrder` 最后一项（0.3 回退 `navigation.items()`）判断本回合是否最新；两者都满足才渲染。

## 文件

- `index.js` — Host：投影注册、`propose_next_steps` 工具、引导段落。
- `src/host/options.js` — 选项规范化/校验、工具描述、结果文案（无 DSH 导入，可离线测试）。
- `src/host/projection.js` — 投影纯函数折叠（无 DSH 导入）。
- `client.js` — Client：turnTail 组件、单双击判定、样式与字典。
- `tools/guess-next-test.cjs` / `tools/guess-next-client-test.cjs` — 离线测试（在仓库根 `tools/`）。

## 验证

```
node tools/guess-next-test.cjs          # 选项规则 + 投影折叠 + 工具定义
node tools/guess-next-client-test.cjs   # 注册、门控、渲染、单击/双击时序
node tools/release-check.cjs guess-next # 发布就绪检查
```

## 安装

在插件页「添加插件（本地目录）」选择本目录，或在 profile 以 `link:D:/obj/dsh-mod-sel/packages/guess-next` 登记 `dsh-guess-next` 并加入 `dsh.profile.bundles`。新增 Host 端工具与投影后需要重启 DSH（或用插件管理重载）才生效。

## 边界与已知限制

- 插件本身不调用模型、不消耗积分；选项由当前会话模型通过工具调用产生。
- 只有模型判断存在选择时才有按钮：模型不调用工具或调用参数不合法时不会有任何显示；这是有意设计，而非遗漏。
- 安装询问同样依赖模型调用工具：强触发文案提高命中率，但不解析正文、不硬塞按钮；点击「帮我安装 …」选项仍是发给模型由 `plugin_manager` 执行，保留宿主权限审批。
- 单击会覆盖输入框中已有草稿（与确认过的原型一致）；双击会直接发送，不做二次确认。
- 选项只在提供它的那个回合是最新回合时显示；发送后按钮随回合失效。
- 历史版本兼容：面向 DSH `>=0.3.0-0 <0.5.0-0`，在 0.4.0-rc.1 上核对过 `conversation.chat.turnTail`、`useProjection`、`useChat`、`inputActions` 契约；宿主大改后需复核。
