# DSH 项目插件功能说明（长期文档）

> **项目**：`dsh-mod-sel`（DeepSeek Harness 插件 monorepo）
> **源码目录**：`D:\obj\dsh-mod-sel\packages\*`
> **发布索引**：`https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/index.json`
> **最后更新**：2026-12-28 09:25（北京时间 UTC+8）

本文档是本项目的**长期使用文档**，记录仓库内全部插件的功能、入口与配置。**维护规则：此后凡对本项目任一插件进行修改（功能变更、版本升级、入口调整等），在发版之前必须同步更新本文档**——更新「最后更新」时间、开头大纲中的版本号，以及对应插件的功能说明。

---

## 插件清单大纲（最新版本号）

> 每个插件的最新版本号以当前仓库 `packages/*/package.json` 实况为准，修改插件后发版前必须同步本表。

**一、模型接入类**

1. **dsh-loomy-connect** — v0.5.4 — Loomy 桌面应用模型接入（模型 Provider）
2. **dsh-unified-model-center** — v1.6.1 — 统一模型中心：跨平台模型选择器

**二、界面增强类**

3. **dsh-credit-hud** — v0.3.2 — 积分浮窗：各平台额度一览
4. **dsh-composer-buttons** — v0.3.0 — 输入框按钮组：润色/继续/重试/刷新/重启/检查/修复

**三、运维管理类**

5. **dsh-verify-new** — v0.3.0 — 插件验新：版本检查 + AI 升级分析
6. **dsh-skill-manager-ui** — v0.4.1 — 技能管理：全量技能列表与删除

**四、记忆能力类**

7. **dsh-memory-nodes** — v1.1.0 — 记忆节点：平台/项目级长期记忆

**五、交付呈现类**

8. **dsh-session-docs** — v0.2.1 — 会话累计文档：回合末尾交付/改动文件清单（两列卡片）
9. **dsh-guess-next** — v0.2.1 — 猜你下一步~：回合末尾「文档归纳」之后按需显示紧凑单行选项按钮（悬停展开全文；单击填入 / 双击发送）

---

## 一、模型接入类

### 1. dsh-loomy-connect（Loomy 模型接入）v0.5.4

**功能**：将 Loomy 桌面应用内置的文本模型接入 DSH，无需 API Key，安装启用后模型直接出现在模型选择器。

- **模型 Provider（宿主端）**：注册 `loomy` provider，启动时从 Loomy 自动发现当前账号可用的模型清单，只纳入支持文本输出的模型。
- **设置卡片（浏览器端）**：设置 → 插件配置下分「账户」「模型」两个标签页。账户展示登录态、脱敏手机号与积分余额；模型以三列表格列出名称、上下文窗口与积分倍率（如 `x3.0`、限时免费），图像模型排在文本模型之后。
- **零配置**：只读方式读取 Loomy 落盘的登录态（`auth-session.json`）与模型清单（`opencode.json`），不复制、不上传、不改写任何文件。
- **限流友好（0.5.4）**：上游 429 自动抖动退避并轮换已登录账号，失败原样透传 429 与 `Retry-After`（不再降级为 502）；SSE 中途断流不补 `[DONE]` 伪成功帧。
- **请求体与推理档位（0.5.4）**：对齐 Loomy 官方 `max_tokens` 形态（归一 `max_completion_tokens`、去除 `store`/`stream_options`）；`reasoningEffort` 默认 `none` 以免推理占满输出预算，可配置 `low`/`medium`/`high`/`xhigh`/`auto`。
- **中英双语**：卡片文案跟随 DSH 界面语言。

**安全边界**：网关仅绑定 `127.0.0.1`；进程内随机密钥鉴权（`timingSafeEqual`）；`Host` 必须为 loopback；跨站请求校验 `Origin`；Loomy session token 仅在网关内按需从磁盘读取，DSH 不持有。

**已知限制**：依赖 Loomy 客户端接口（非官方开放 API）；模型清单启动时读取，Loomy 侧增删模型需重启 DSH 同步；积分读自 Loomy 本地缓存，缓存不存在时不显示积分（而非显示 0）。

**许可证**：MIT（仅供个人学习和研究使用）。

### 2. dsh-unified-model-center（统一模型中心）v1.6.1

**功能**：把所有已连接平台（Loomy / Trae / WorkBuddy / Qoder 国内 / Qoder 国际 / 豆包工作）的模型集中到一个选择器，界面完全独立于连接器插件，连接器升级不影响本插件界面。

**它解决什么问题**：过去每个连接器都往输入框插自己的状态胶囊、把模型入口嵌在自己的插件里，连接器一升级定制代码就失效。本插件只读取各连接器公开的状态接口（`/plugins/*/usage`、`/status`、`/catalog`），不修改、不嵌入任何连接器。

**核心功能**：

- **顶部横排连接标签**：鼠标悬停即切换下方模型列表；点击「统一模型中心」胶囊（位于输入框工具行，替代原生模型选择器）打开弹窗（固定 560×470，模型多少不跳动）。
- **常用区**：每个连接各自维护「常用」区（按使用频率自动排序，最多 3 个），不跨连接混排。
- **模型行信息**：展示倍率、上下文长度、免费/限免标记、思考档位、生图标记。
- **跨连接搜索**：跨所有平台统一搜索模型。
- **真实切换**：点击模型即通过宿主 `modelDirectories.select()` 切换当前会话模型，与原生选择器完全等价，下一条请求立即生效。

**版本要点（v1.6.0）**：

- 新增「Qoder 国际」渠道（`qoderGlobal`，对应 provider `qoder-global`），与「Qoder 国内」分开显示、分别开关，分别请求 `/usage` 与 `/models/refresh` 并带 `region=cn` / `region=global`。
- 渠道开关与积分浮窗对齐：关闭写入 `umc:disabled-providers:v1`，积分浮窗据此隐藏对应行。
- v1.5.0 起豆包渠道对接 `dsh-doubao-dock`（豆包工作），模型读 `/state`，倍率经只读路由 `/plugins/unified-model-center/doubao-rates` 解析豆包客户端本地菜单缓存，不可读时回落内置快照。
- v1.4.0 起支持限流健康检测：模型行显示健康角标（正常 / 额度紧张 / 限流中），限流时显示预计恢复时间；打开弹窗自动读取豆包与 Loomy 额度做低成本预警（5 分钟缓存）；渠道分组头有「检测」按钮做精确探针。
- v1.1.0 起支持自研插件更新提醒：启动 30 秒后检测新版本，展示更新日志，可更新 / 取消 / 忽略。

**使用**：设置 → 插件中启用后，输入框工具行出现「统一模型中心」胶囊。

---

## 二、界面增强类

### 3. dsh-credit-hud（积分浮窗）v0.3.2

**功能**：在侧边栏左下角增加「积分」入口，点击打开浮窗面板，汇总列出每个已接入平台当前积分/额度余额。

**覆盖渠道（9 个）**：Trae、WorkBuddy、Qoder 国内（`qoder`）、Qoder 国际（`qoderGlobal`）、Loomy（`loomy`）、Tabbit 国内（`tabbitCn`）、Tabbit 国际（`tabbitGlobal`）、豆包（`doubao`，对接 dsh-doubao-dock 的 `/state`）、LongCat（`longcat`，只报连接状态，见下）。

**核心功能**：

- **额度读取**：浮窗取当前账号（`activeAccountId`）的额度数据，`available` 为主值，「3 天内到期」取 `expiringSoon`（无该字段时按各额度窗口 `resetAt` 求和与最早到期）。
- **登录态判断**：豆包 `/state` 额度字段为 `quotas`（按账号键控）；Tabbit region 为 `tabbit-cn` / `tabbit-global` 前缀匹配。无当前账号额度时回落首个账号，完全无额度显示「未登录」。
- **渠道联动**：渠道开关与统一模型中心联动（读取 localStorage `umc:disabled-providers:v1`），被关闭的渠道在浮窗中隐藏对应行；读失败时回退不隐藏，避免误隐藏。
- **快捷入口（0.3.1 新增）**：左下角新增「设置」入口（排在「积分」上方），一键打开设置面板——优先调用官方 `settings.open` 快捷命令，不可用时回落账号菜单的「设置」行。
- **LongCat 渠道（0.3.2 新增）**：LongCat 走 `dsh-llm-pi-ai` 的 API Key 直连，公开 API 没有余额/用量接口（计费只在 longcat.chat 网页控制台），因此该行**只报告连接状态**，余额单元格显示「—」，不臆造数字。状态由 Host 只读路由 `/plugins/credit-hud/longcat` 读运行中的 LLM 注册表（`listProviders` + `listModels('longcat')`）得出，文案为「N 个模型可用 · 无额度接口」/「未配置 API Key」/「未声明 longcat 路由」。

### 4. dsh-composer-buttons（输入框按钮组）v0.3.0

**功能**：在输入框上方用一行并排放置可配置的功能按钮，替代原本堆叠的「润色提示词行 + 快捷操作行」（dock 插槽每行独占一行，只有单插件独占整行才能保持横排）。统一描边 SVG 图标（14px/1.8 线宽），中文标签两字。

**七个按钮**：

| 按钮 | 动作 | 确认 |
|---|---|---|
| 润色 | 单击轻度润色；双击改写为结构化提示词；可单独指定渠道和模型（双空跟随会话，双齐独立路由） | 无；改动后 8 秒内可撤销 |
| 继续 | 填入「继续执行」并立即作为新消息发送（无条件，不同于原生「继续生成」仅在失败重试时出现） | 无；草稿非空时拒绝 |
| 重试 | 取会话**最后一条用户消息**（含图片/文件附件）填回输入框，只填不发 | 无；无用户消息时禁用；草稿非空时拒绝 |
| 刷新 | `location.reload()` 即时刷新页面 | 无 |
| 重启 | 完整重启 DSH 桌面应用（宿主端 detached PowerShell 助手） | 是；进行中的回合会中止 |
| 检查 | 只读检查豆包插件卡死锁状态与豆包调试端口（`scripts/doubao-dock-unstuck.ps1 -CheckOnly`），按钮行显示一行中文结论 | 无；不改文件 |
| 修复 | 备份并清理豆包插件 `state.json` 的 `requestBarriers`/`requestIntents` 后自动重启 DSH（约 30 秒，detached helper）；豆包未开调试端口时先带端口重启豆包，页面 35 秒后自动 reload | 是；进行中的回合会中止 |

**重试如何还原附件**：图片经 `session.readAttachment`（网关授权），文件经 Host 路由 `POST /composer-buttons/attachment-bytes`（不透明 attachmentId + bytes，50MB 上限，30s 超时），重建为浏览器 `File` 并注册进输入框；附件失败仅跳过并提示，文本始终还原。

**豆包检查/修复**：脚本随插件打包在 `scripts/doubao-dock-unstuck.ps1`，默认日志写脚本同目录；Host 路由 `POST /composer-buttons/doubao-check`（同步捕获、30s 超时）与 `POST /composer-buttons/doubao-fix`（detached `cmd.exe → powershell.exe`），均不接受客户端传路径或任意命令。0.3.0 起：脚本与两条路由均改用系统自带 PowerShell 5.1（`powershell.exe -NoProfile -ExecutionPolicy Bypass`，不再依赖 pwsh）；检查新增豆包进程与 9222 端口探测（`dbridge:` 行）；修复发现「豆包在跑但端口未开」时自动带 `--remote-debugging-port=9222` 重启豆包。

**设置**：设置 → 插件 →「输入框按钮组」，每个按钮支持 ↑/↓ 排序（卡片顺序即按钮从左到右顺序）、显示/隐藏开关、固定描述、自定义提示备注；润色按钮行内渲染渠道/模型下拉；另有 `timeoutMs`、`maxOutputTokens`、`exePath`、`delayMs`、`order` 等配置项。全部路由均在连接信任围栏之后。

---

## 三、运维管理类

### 5. dsh-verify-new（插件验新）v0.3.0

**功能**：检查已安装的 DSH 插件是否有新版本，对比版本差异与 CHANGELOG，给出是否建议升级的结论，并生成 Markdown 验新报告。

**入口**：设置 → 插件 →「验新」标签页（注册在 `plugins.tab` 插槽，与「发现」标签页同机制，不占设置左导航）。

**核心功能**：

- **一键验新**：扫描 profile 已装插件，按来源查询最新版本：npm 走 registry `/latest`；GitHub 走 raw `package.json`；官方（`@deepseek-ai/*`）走 npm registry；自有（`link:` 且命中发布索引）走发布仓 `index.json`；本地 `link:` 未命中索引则跳过并标「本地」。查询串行 + 可配延迟，结果带 TTL 缓存，单个插件网络失败不中断整体。
- **规则引擎三档结论**：建议升级（主/次版本差且 `engines.dsh` 兼容）/ 可选升级（仅补丁差或版本号无法解析）/ 暂缓（目标为预发布版或宿主不兼容）。
- **AI 深度分析（可选）**：仅对有新版本的插件执行，输入为「原始功能描述 + 版本差 + 本机是否被修改过 + 升级日志原文」，提示词要求模型逐条读懂日志、结合本地修改综合判断是否值得升级，全部中文输出「功能说明 / 升级建议 / 升级日志总结 / 结论」。复用宿主 `ctx.llm.prepareCall`，超时有界，失败仅标注不影响报告；默认手动触发，不自动消耗积分。
- **本机修改检测**：扫描时对每个插件比对本地核心文件与官方发布源的 sha256，判定是否打补丁/手改；该状态是 AI 分析与报告的关键输入（升级可能覆盖本地补丁）。
- **报告落盘**：检查完成自动生成 Markdown（默认 `<profile>/verify-new-reports/`，本机为 `D:\obj\dsh-mod-sel\reports\`）。汇总表列全部插件（含「本机修改」列）；逐插件说明只对有新版本的插件按「插件名称 / 主要功能 / 升级建议 / 日志升级总结」四段展开，其余仅简列。面板提供「打开文件」「打开目录」按钮（Host 路由调用系统默认程序，限定报告目录内）。

**配置项**：`reportsDir`、`cacheTtlMin`、`requestDelayMs`、`analyzeTimeoutMs`；插件勾选与模型选择在面板内管理。

### 6. dsh-skill-manager-ui（技能管理）v0.4.1

**功能**：在「设置 → 技能管理」列出当前 DSH 能调用的全部技能（名称、类别、中文概括、原始说明、`SKILL.md` 路径），并允许删除自己安装的技能。

**它解决什么问题**：DSH 没有技能列表页，技能散落在多个目录，只能输入框敲 `/` 看名字，看不到说明与来源，也没法删；且技能名不合规时会被**静默忽略**（文件在磁盘上却不生效，界面毫无提示）。

**核心功能**：

- **全量列表**：每行显示技能名 + `SKILL.md` 绝对路径、类别、frontmatter 说明（含 `whenToUse`）、操作（删除/不可删除）；非双向可调用时标注「仅模型可调用 / 仅手动调用」。
- **中文概括**：英文说明自动生成一句中文（≤80 字），英文原文缩小显示在下方。CJK 字符占比 ≥30% 视为已是中文直接跳过；25 个技能通常只有 9 个英文需要生成。模型选择：页面所选 → 插件配置 `summaryModel` → 当前默认模型 → 第一个可用渠道。缓存到 `<profile>/skill-manager-summaries.json`，键为技能名 + 说明文本，说明变了才重翻；每条落盘即写（`.tmp` 再 rename，崩溃不损坏）。
- **来源分类（按发现来源判定，非猜测）**：用户安装（`~/.agents/skills`、`~/.dsh/skills`，可删）/ 项目级（仓库 `.agents/skills`，不可删）/ 自定义目录（`customSkillDirs`）/ 插件提供 / 内置。
- **搜索、类别筛选、排序**：按名称/说明/`whenToUse` 过滤；类别下拉只列真实存在的类别；按类别/名称/可删除排序（降序只反转类别组，组内名称始终升序）。
- **只看可删除**：一键筛出自己安装、能删的技能。
- **删除安全四约束**：仅用户目录可删；路径由 Host 从技能目录反查（不信任浏览器传的路径）；必须是用户根目录直接子目录（深层嵌套与 `..` 逃逸拒绝）；同源校验。删除不可撤销，无回收站，确认框显示目标目录。
- **工具栏**：搜索、类别、只看可删除、排序、概括模型（含「检查模型」毫秒级返回 `provider/model` 及来源，不调模型，用于排查概括未生成）、清除筛选、刷新。

**配置项**：`extraUserRoots`、`summarize`、`summaryModel`、`summaryTimeoutMs`、`summaryBatchMs`。

---

## 四、记忆能力类

### 7. dsh-memory-nodes（记忆节点）v1.1.0

**功能**：为 DSH 提供平台级与项目级两个长期记忆节点，沉淀跨会话事实与项目知识。

**核心功能**：

- **双节点双层结构**：平台级（跨项目通用）与项目级（每个工作区一份）各维护「原始记录层（raw）」与「编译层（compiled）」两层。
- **模型工具**：`memory_write` 沉淀原始记录（自动脱敏凭据样式字符串）与 `memory_read` 查看记忆全文。
- **自动注入**：编译层通过系统提示词动态上下文注入每个会话；内容不变时不产生重复开销。
- **二次编译**：将新增原始记录交给模型重新提炼为固定五节结构（概览 / 关键事实 / 偏好与约定 / 进行中事项 / 历史坑）。可从插件详情页手动触发（「立即编译」按钮），也可按「新增 ≥ 20 条或距今 ≥ 24 小时」自动触发（均可配置）。编译直接走 `ctx.llm.stream()`，单次尝试不重试，失败保留旧编译层并在元信息记录错误。

**存储**：全部集中在本机 `~/.dsh/memory/`（尊重 `DSH_HOME`）：`index.json`（工作区→workspaceId 映射）、`platform/`（平台级节点 raw.jsonl / compiled.md / meta.json / history）、`projects/<workspaceId>/`（项目级节点）。历史编译层保留最近 3 份。

**设置页**：设置 → 插件详情页「记忆节点」分区，平台级与项目级各一张卡片（编译层字节数、原始记录数、待编译条数、最近编译时间与所用模型、编译层预览前 40 行），每卡带「立即编译」（经 `connection.rpc` 调用 Host 端，与工具路径共享逻辑，失败原因直接显示在卡片上）。

**配置项**：`compileProvider`/`compileModel`（须成对，留空跟随会话路由）、`autoCompile`、`autoCompileRawDelta`、`autoCompileIntervalHours`、`compiledInjectBytes`（注入字节预算）、`rawMaxBytes`/`rawMaxLines`（原始层滚动裁剪阈值）。

**注意**：不存储凭据，请勿在记忆中保存密钥。

---

## 五、交付呈现类

### 8. dsh-session-docs（会话累计文档）v0.2.1

**功能**：在 DSH 每个已完成回合的末尾，在官方交付卡片之外，新增一个「本次会话累计文档」清单（适配 DSH `^0.3.0-rc.4+`）。v0.2.0 按用户拍板把范围从「只列 present」扩为「present 交付 + 当前会话改动文件」；v0.2.1 把卡片改为**每行两个**的两列布局。

**核心功能**：

- **范围（v0.2.0 变更）**：收录当前会话中 `present` 成功声明的交付文件，加上同一会话 `workspace/changes` 记录的改动文件；不列用户附件。每张卡片标来源 `交付` / `改动` / `交付·改动`；同路径 present 优先（保留描述与打开坐标）。
- **去重与排序**：按规范化路径去重，按文件最近修改时间（`mtime`）倒序排列，事件时间作为缺文件时的兜底排序键。
- **卡片呈现**：类型图标 + 文件名 + 大小（如 `8.1 MB`）+ 修改时间；**每行两个**卡片（v0.2.1 两列网格），默认显示前 4 张，「查看所有产物（N）」展开全部；每行有预览按钮与「⋯」菜单按钮。
- **打开方式**：交付文件主点击经官方 `api/present.open` 用系统默认应用打开；改动文件无交付坐标，主点击走右侧栏预览；Host 不可用（422 / 元数据不可用）时回退预览并提示。
- **右键菜单**：卡片右键或点「⋯」打开 DSH 共享文件菜单（与官方交付卡片同款，可打开/在文件夹中显示/预览）。
- **最新回合才渲染**（latest-only）：滚动回看不会产生越滚越多的累计清单；官方每回合交付卡片完整保留，与新清单共存。

**数据流**：Host 侧 `ctx.sessionProjections` 单元把 `deliverables/presented` 与 `workspace/changes` 事件纯函数折叠（改动文件列表在查询时经 `ctx.workspaceChanges.summary` 读取，事件本身只带回合号；DSH 持久化并检查点，插件不解析会话日志）→ 只读路由 `POST /session-docs/list`（仅收 `sessionId`，逐文件 `fs.stat` 分类排序，不接受任意路径）→ 客户端在挂载/会话切换/新 seq 关闭时查询，按请求令牌丢弃过期响应；右键菜单用 `useContextMenu().getTriggerProps`，target 为 `{kind:'file', value:{sessionId, path}}`。

**已知限制**：部分 Windows 机器 `.md` 无默认应用，主点击会回退预览；外部文件编辑在下一次刷新（下个完成回合）才反映；profile 级外挂 bundle，不修改 DSH 安装文件，不写会话日志，禁用/移除即恢复原状。

### 9. dsh-guess-next（猜你下一步~）v0.2.1

**功能**：在 DSH 回合末尾的「文档归纳」之后，**按需**显示下一步操作按钮。只有当前会话模型判断确实存在值得用户选择的下一步时，才提供 2–3 个选项；没有选择内容时整块不渲染，界面与未安装时一致。界面原型见 `docs/下一步选项按钮原型_20261227_v1.0.html`（v0.1.0 全宽版）与 `docs/下一步选项按钮原型_20261228_v0.2.0.png` / `..._v0.2.1.png`（紧凑单行 + 悬停展开预览）。

**核心功能**：

- **模型驱动、不硬塞**：Host 注册模型工具 `propose_next_steps(options: [{ text }])` 并注入简短引导段落。工具描述明确：仅在至少 2 个真实可选、有意义的下一步时调用（唯一显然的步骤、普通收尾、寒暄、等待确认均不调用）；最多 3 个，数组顺序即推荐优先级；每个 `text` 是用户选中后可直接发送的完整中文指令（自包含、可较长）；调用成功后直接给最终正文，不在正文重复选项。
- **位置**：Client 注册在 `conversation.chat.turnTail`，`order: 30`（晚于 session-docs 的 10 与 schedule-created 的 20），排在「本次会话累计文档」之后、回合动作行之前；仅在最新回合显示（latest-only），滚动回看历史回合不会出现。owner 传入的 `turn` 是 `TurnLocation` 对象，Client 统一经 `turnNumberOf()` 取 `.turn` 数字后再门控。
- **展示规则（0.2.0 紧凑版）**：最多 3 项，按模型给的优先级顺序排列；最优先的排最上面，带「最优先」徽标、高亮描边和实心序号 1，其余依次为 2、3；序号均为 11px 等宽数字，序号 1 用固定蓝底白字（`#2563eb` / `#ffffff`，与输入框按钮组主按钮一致）以避免深色主题下 `--dsw-alias-brand-primary` 接近白色造成白底白字不可见，序号 2、3 用 `label-primary` 文字配 `bg-layer-2` 底。每个选项默认固定显示为紧凑的一行（`white-space: nowrap` + `overflow: hidden` + `text-overflow: ellipsis`，超出以省略号截断），内边距 4px 10px、行高 1.5、序号 18px，三项整体高度明显下降。鼠标悬停在选项上（CSS `:hover`）或用 Tab 键盘聚焦（`:focus-visible`）时，该项在所在行内展开、`white-space: normal` + `overflow-wrap: anywhere` 换行显示完整指令，移开或失焦后收起，**不遮挡其他选项**。只用宿主 `--dsw-alias-*` 主题变量，深/浅色自动适配。
- **交互**：单击延迟 250ms（与双击消歧）后把完整指令写入输入框（`inputActions.setDraft`），只填不发，可继续修改或手动发送；双击取消待执行的单击，填入后经 `queueMicrotask` 调用 `submit()` 直接发送并锁定本回合按钮防止重复；输入框 `phase !== 'plain'`（发送/处理中）时按钮禁用并提示稍后再试。单击会覆盖输入框已有草稿（与确认过的原型一致），双击无二次确认。
- **校验与数据来源**：`validateProposalArgs` 清理空白与控制字符、去重、丢弃超长项、取前 3 项；不足 2 个有效选项时抛错并提示模型「没有可选项就不要调用」。Host 投影 `guessNextOptions` 折叠会话日志中的 `tool/call`（暂存）与 `tool/result`（成功后成为 `latest = { turn, seq, options }`；失败/报错结果不生效；回合结束清理未完成暂存），经 `wire.view` 以 `summary: false` 下发给 Client；`useProjection('guessNextOptions')` 与 `useChat` 最新回合判断同时满足才渲染。状态可重建（重载、恢复、分叉），插件不写额外持久化文件、不发网络请求、不额外调用模型。

**文件**：`packages/guess-next/`（`index.js`、`src/host/options.js`、`src/host/projection.js`、`client.js`、`package.json`、`cordis.patch.yml`、`locale/{zh,en}.json`、`icon.svg`、`README.md`、`docs/DETAIL.md`、`CHANGELOG.md`），仓库根 `icons/guess-next.svg`。

**测试**：`node tools/guess-next-test.cjs`（23 项，选项规则与投影折叠）；`node tools/guess-next-client-test.cjs`（20 项，注册/门控/优先级渲染/单行省略与悬停展开 CSS/DOM 全文/单双击时序）；`node tools/release-check.cjs guess-next`（31 项发布就绪检查）。

**配置项**：无（`cordis.patch.yml` 的 `config: {}`）。

**已知限制**：新增 Host 工具与投影后需重启 DSH（或由插件管理重载）才生效；选项完全依赖模型调用工具，模型未调用或参数不合法时不会显示；界面仅支持桌面悬停展开，触屏无悬停时单击会直接把完整指令填入输入框，可在输入框查看；面向 DSH `>=0.3.0-0 <0.5.0-0`（在 0.4.0-rc.1 上核对接口），宿主大改后需复核。

---

## 附：通用安装与发布说明

**安装方式（三选一）**：

1. **插件市场（推荐）**：插件页 → 打开自定义插件索引 → 添加索引 URL `https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/index.json` → 在「发现」标签找到对应插件 → 选择版本 → 安装。
2. **本地目录**：插件页 → 添加插件（本地目录），指定 `packages/<name>` 目录。
3. **本地 link（开发用）**：在 profile `package.json` 加 `"link:D:/obj/dsh-mod-sel/packages/<name>"` 依赖，并把包名手工加入 `dsh.profile.bundles`（`pnpm add` 只写 dependencies，不登记不加载），然后 `pnpm install`。

**发布前提**（各插件 `tools/release-check.cjs` 检查项）：`icons/<dir>.svg` 图标必备；`cordis.patch.yml` 禁绝对路径（`reportsDir` 等留空走默认相对路径）；`meta.detail` 的 `docs/DETAIL.md` 需包含在 `files` 中；`engines`/`exports` 可解析。

**文档索引**：各插件详细文档见其包内 `README.md`（loomy-connect / composer-buttons / verify-new / skill-manager / session-docs / guess-next / todolist-panel）与 `docs/DETAIL.md`（memory-nodes / unified-model-center / verify-new / skill-manager / session-docs / guess-next）；loomy-connect 另有 `docs/internals.md` 架构深入文档。

---

## 维护规则

1. **本文档是项目长期文档**：记录仓库全部插件的清单、版本、功能、入口与配置，作为插件使用与发版的权威说明。
2. **同步更新触发条件**：本项目任一插件发生修改（功能变更、版本号变化、入口调整、配置项增改等），在**发版之前**必须同步更新本文档，不得只改代码不更新文档。
3. **更新内容三件套**：① 开头「最后更新」时间改为修改当天（北京时间）；② 开头「插件清单大纲」中对应插件的最新版本号同步为新版本；③ 正文对应插件章节更新功能描述、配置项等与实际代码一致的内容。
4. **版本号以实况为准**：大纲中的版本号一律取 `packages/<插件>/package.json` 的 `version` 字段，不凭记忆填写。
