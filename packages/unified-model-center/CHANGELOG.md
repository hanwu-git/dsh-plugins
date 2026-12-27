# 统一模型中心 更新日志

## 1.6.7 (2026-12-27)
- 修复「在 Trae 下选模型却跳到 Loomy 渠道」的跨渠道串扰：模型 id 只在单个 provider 内唯一，Trae 与 Loomy 存在 `deepseek-v4.1-flash-1214`、`qwen3.8-flash` 等同名模型（Trae 与 WorkBuddy 还有 11 个重合 id）。当模型中心 HTTP 目录领先于 Host `ctx.llm` 目录、或目标渠道目录暂时不可用时，原 `doPick` 会退化为「遍历所有 provider 找第一个同名模型」，从而静默切到同名但不同渠道（甚至已被隐藏的 Loomy 模型）上。
- 为每个渠道声明精确的 DSH provider id 集合（`providerIds`），移除全局按 id 兜底：选择只在被点击渠道自己的 provider 分组内解析；未命中则提示刷新该渠道并重试，**绝不调用 `dir.select` 切到其他渠道**。同时把 `matchesProvider` 的宽松前缀匹配改为精确匹配，避免 Qoder/Trae/Tabbit 的分区域渠道互相误标「当前选中」（WorkBuddy 因模型中心只有一个合并标签，仍同时接受 `workbuddy` 与 `workbuddy-global`）。
- 新增 `scripts/verify-provider-resolution.mjs` 回归测试，覆盖同名模型、Host 目录滞后、渠道分组缺失、分区域渠道精确匹配与 defaultEffort 保留。

## 1.6.6 (2026-12-27)
- `engines.dsh` 改为 `>=0.3.0-0 <0.5.0-0`：兼容 DSH 0.3 系列与 **0.4 大版本下全部小版本**（0.4.0 ~ 0.4.x），上限不含 0.5.0。
- 注意 semver 预发布规则：单段范围会排除 `0.4.0-alpha/rc`，若将来需要在 0.4 预发布上安装，需改写成 `^0.3.0-rc.4 || ^0.4.0-0`。

## 1.6.5 (2026-12-26)
- 修复设置页「保存到配置」等 primary 按钮在深色主题下发白看不清：DSH 的 `--dsw-alias-brand-primary` 在当前主题解析为近白色，与白字重叠；`.umc-set-btn.primary` / `.umc-upd-btn.primary` / `.umc-team-btn.primary` 改用固定高对比蓝 `#4f8cff` 配白字，禁用态仍用低对比灰。

## 1.6.4 (2026-12-25)
- 模型中心弹窗底部集成原生「智能体团队协作」开关：模型中心隐藏原生 `conversation.input.model` 锚点时一并遮住的团队选项现可在选模型时直接开启/关闭，读写同一份 `agentTeam` 投影与 `remote.agentTeams.setEnabled`，文案复用 DSH `agent-team` 语言字典。
- 完整保留原生语义：仅根会话显示；会话已使用过模型时关闭需二次确认；保存失败行内提示可重试；锁定或投影未就绪时禁用开关。

## 1.6.3 (2026-12-25)
- 设置页勾选模型、全部显示/隐藏、渠道开关及 ↑↓ 排序改为**本地即时生效**：偏好以 `localStorage`（`umc:prefs:v1` + 既有 `umc:disabled-providers:v1`）为权威源，点击不再等待 Host 配置写盘与两轮全量 Loader 重组，响应从秒级降到毫秒级。
- 工具条新增「保存到配置」按钮：仅在有未同步改动时可点，一次 `form.mutate` 只提交变动字段写入 `cordis.patch.yml`；失败不回滚本地 UI，仍提示「已生效（本机保存）」。
- 新增 `umc:prefs-synced:v1` 记录上次已同步快照，刷新页面后未同步提示与保存按钮仍可用；首次升级自动把 Host 配置一次性迁移到本地。`umc:channels-changed` 与 credit-hud 联动保持不变，并监听 `storage` 事件支持同机多窗口同步。

## 1.6.2 (2026-12-25)
- 更新监控清单 `WATCHED_PLUGINS` 跟随包名改名：`@local/unified-model-center`、`@local/composer-buttons`、`@local/credit-hud` 改为 `dsh-unified-model-center`、`dsh-composer-buttons`、`dsh-credit-hud`，按 profile `node_modules` 下的新目录读版本。不改会因名称与索引/目录不一致而检测不到新版本。
- 自检脚本 `scripts/verify-health.mjs` 的模块 id 断言同步改为 `dsh-unified-model-center`。

## 1.6.1 (2026-12-24)
- 新增 LongCat 渠道（`id: longcat`）：LongCat 通过 `@deepseek-ai/dsh-llm-pi-ai` 以 API Key 直连，没有连接器 HTTP 端点，因此用 `staticModels` 静态清单展示；模型清单与 `cordis.patch.yml` 中该路由的 `models` 声明保持一致（当前为 `LongCat-2.5`、`LongCat-2.6-Flash-Preview`）。
- `loadOne()` 支持 `staticModels`：命中时直接返回该清单并视为已登录，不再请求不存在的插件路由。

## 1.6.0 (2026-12-16)
- 新增「Qoder 国际」渠道（`id: qoderGlobal`，对应 DSH provider `qoder-global`），与「Qoder 国内」（`qoder`）分开显示、分别开关；两项分别请求 `/plugins/dsh-connect-qoder/usage` 与 `/models/refresh` 并带 `region=cn` / `region=global`，避免国际渠道沿用缺省的 cn 数据。
- 渠道开关 id 与积分浮窗 channel 对齐：关闭「Qoder 国际」写入 `umc:disabled-providers:v1` 的 `qoderGlobal`，积分浮窗据此隐藏对应行；关闭「Qoder 国内」写入 `qoder`，两者互不干扰。
- 两项 Qoder 渠道共用同一模型解析函数 `parseQoderModels`。

## 1.5.0 (2026-12-08)
- 豆包渠道由 `dsh-connect-doubao` 切换为 `dsh-doubao-dock`（豆包工作）：渠道标签改「豆包工作」，模型读 `/plugins/dsh-doubao-dock/state`，映射上下文/推理档/生图/订阅专享角标。
- 模型倍率恢复：doubao-dock 的 `/state` 不含倍率，Host 新增只读路由 `/plugins/unified-model-center/doubao-rates`，解析豆包工作客户端本地 `Preferences` 菜单缓存（`saman.local_storage_for_web['frontend-request-cache']` → `BriefListRequestCache` → `item_list[].tag_list`），按 `modelItemKey` 精确关联到模型行；Preferences 不可读时回落内置快照（截至 2026-12-08，标注"仅供参考"）。
- 健康检测改用 doubao-dock 的 `health.state`（`rate_limited` 等），比失败计数更准；探针按钮改为刷新 `/state`。
- 倍率来源在模型行 title 提示（本地缓存 / 内置快照）。

## 1.4.0 (2026-12-06)
- 新增限流健康检测（豆包工作 + Loomy）：模型行显示健康角标（正常/额度紧张/限流中），限流时显示预计恢复时间（无时间则标注"未提供恢复时间"）。
- 低成本预警：打开模型勾选中心时自动读取豆包 `/quota`+`/stats` 与 Loomy `/status`，5 分钟缓存；渠道不可达静默降级，不打扰用户。
- 精确探针：豆包与 Loomy 渠道分组头新增「检测」按钮，对当前勾选模型串行探测（单个 15 秒超时）；Loomy 复用 0.5.0 的 `test-chat`，豆包无 HTTP 探针端点故退化为渠道级额度刷新。
- 角标显示"最近检测时间"，明确为瞬时观测；不暴露任何凭证。

## 1.1.1 (2026-11-28)
- 更新提醒清单修正：被合并下线的 prompt-polish 移出监控，加入 composer-buttons（输入框按钮组）；监控对象覆盖当前全部 5 个自研插件。

## 1.1.0 (2026-11-27)
- 新增插件更新提醒：启动 30 秒后检测 5 个自研插件的新版本，展示更新日志，可更新 / 取消 / 忽略。
- 修复跨连接器同 id 模型被误标为"当前选中"的问题（判定加入 provider 匹配）。
- 打开弹窗时自动定位到当前模型所在的平台标签。

## 1.0.0
- 初始版本：横排标签宽弹窗，集中所有平台模型，常用区按使用频率置顶，跨连接搜索，点击切换会话模型。
