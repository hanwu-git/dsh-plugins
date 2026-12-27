# 更新记录

## [0.3.1] - 2026-12-27

`engines.dsh` 改为 `>=0.3.0-0 <0.5.0-0`：兼容 DSH 0.3 系列与 0.4 大版本下全部小版本（0.4.0 ~ 0.4.x），上限不含 0.5.0。注意 semver 预发布规则会排除 `0.4.0-alpha/rc`，需在 0.4 预发布上安装时改写成 `^0.3.0-rc.4 || ^0.4.0-0`。

## [0.3.0] - 2026-12-12

加入插件市场发布。

### 变更

- **进入市场索引**：`scripts/build-index.mjs` 的 `PLUGIN_DIRS` 加入 `verify-new`，本插件从「仅本机 link 安装」转为随索引分发，其他 DSH 可在插件页「发现」中安装与更新。
- **补齐市场图标**：新增 `icons/verify-new.svg`（36×36，与其余六个插件同一视觉规范）。`build-index.mjs` 缺图标会直接报错退出，这是发布硬性前提。
- **报告目录改为机器无关**：`reportsDir` 默认值由写死的 `D:\obj\dsh-mod-sel\reports` 改为空，运行时解析为 `<profile>/verify-new-reports`。原先的绝对路径装到别人机器上会指向不存在的目录。新增 `resolveReportsDir()` 统一解析，`/report` 写入与 `/open` 的越界校验共用同一结果。
- **`cordis.patch.yml` 去掉本机绝对路径**：不再下发 `reportsDir`，交给上述默认解析；其余三个参数（缓存、礼貌延迟、分析超时）保留。
- **`files` 补 `docs/DETAIL.md`**：`locale/zh.json` 与 `en.json` 的 `meta.detail` 指向该文件，此前未列入发布清单，别人装完后插件详情页会打不开。

### 验证

- 新增 `tools/release-check.cjs`：**31 项**发布就绪检查——索引图标存在且为合法 SVG、bundle patch 无机器相关绝对路径、locale 的 `meta.detail` 确实被 `files` 覆盖、`engines`/`exports` 可解析、`files` 中每个具体路径都真实存在、`Config` 默认值不含绝对路径。
- `node scripts/build-index.mjs --check` → `index OK: 7 plugins`。
- 回归：`verify-new-test` 58 项、`verify-new-analyze-test` 22 项、`verify-new-update-test` 19 项、`verify-new-client-test` 9 项、`verify-new-profilefix` 4 项全通过。

## [0.2.0] - 2026-12-12

新增一键更新能力，并修掉两处面板状态问题。

### 新增

- **一键更新插件**：展开任一有新版本的插件，除「AI 分析此插件」外新增「更新」按钮，点击确认后把该插件升级到扫描到的最新版本。Host 侧走 DSH 平台自带的 `plugin-manager` → `updateBundle()`，而不是自己拼 pnpm 命令——该接口自带失败回滚：新版装不上时会把旧版重新装回去，不会留下半个插件。
- **可更新性预检**：新增 `POST /verify-new/updatable`，先向宿主问清哪些插件能被替换，按钮据此启用或禁用并给出中文原因，避免用户点了才失败。
  - 只有「以同名包从 registry 安装」或「以固定 commit 从 git 安装」的第三方插件可一键更新；
  - `link:` / `file:` 本地插件没有可升级的发布源，**拒绝**；
  - `@deepseek-ai/*` 官方插件随 DSH 版本发布，**拒绝**；
  - 承载插件管理功能的 bundle、只读项、非本 profile 安装的项，**拒绝**。
- **更新后即时反映**：更新成功后该行当前版本就地改写为最新版、结论转为「无需升级」，并同步刷新已保存的运行记录；若宿主返回 `restart-required`，按钮旁提示「已更新，需重启 DSH 生效」。

### 修复

- **默认勾选自动分析**：`检查后自动分析有新版本的插件` 原先默认关闭，每次进入都要手动勾一次。改为默认开启，并把选择持久化到 `verify-new:auto-analyze:v1`——只有用户显式取消过才记住「关」。
- **上次结果不再丢失**：原先每次进入「验新」标签页都是一片空白（统计全 0、报告显示「尚未生成」），必须重新扫一遍。现在扫描结束即把本轮结果（行数据、汇总、AI 结论、报告路径、检查时间）写入 `verify-new:last-run:v1`，进入页面时先恢复再刷新插件清单；每完成一个插件的 AI 分析也会回写，因此回来时看到的是分析完的状态而不是「未分析」。写入失败（隐私模式或超出配额）时静默跳过，面板退回空态而不是抛错。

### 验证

- 新增 `tools/verify-new-update-test.cjs`：**19 项**路由级断言，覆盖 registry / git / link / 官方 / 只读 / 未知六类安装方式的可更新性判定、无插件管理器时的降级、更新成功路径、link 插件被 409 拒绝且 `updateBundle` **未被调用**、缺参数 400、底层抛错转 502。
- 新增 `tools/verify-new-client-test.cjs`：**9 项**面板行为断言，用最小 React 替身真实执行 `client.js` 组件——默认勾选、记忆「关」、恢复上次结果、更新按钮渲染与禁用、拒绝原因展示。
- 真机核对：用同一套规则跑本机 profile 的 21 个插件，判定 8 个可更新、13 个拒绝，截图中标「本地」的 `dsh-loomy-connect` / `dsh-memory-nodes` / `dsh-tool-picker` 均被正确拒绝。
- 回归：`verify-new-test` 58 项、`verify-new-analyze-test` 22 项、`verify-new-profilefix` 4 项全通过；`node --check` 双文件通过。

## [0.1.1] - 2026-12-12

修复 AI 分析整条链路的三处 API 误用——此前每次分析都输出满屏 `undefinedundefined…`、报告里只有「模型未返回合法 JSON，仅保留原文」。

### 修复

- **`text-delta` 取错字段（致命）**：DSH 的 `StreamChunk` 是 `{ type: 'text-delta'; index; text }`，原文读 `event.delta`（不存在）→ `'' + undefined` 拼成 `undefinedundefined…`。改为 `chunk.text`（保留 `?? chunk.delta` 兜底）。
- **系统提示词从未发出（致命）**：`GenerateOptions` 的请求级系统提示字段是 `system`，原文写的 `systemPrompt` 是无效字段，被适配器忽略——所以「全程中文 + 只输出一个 JSON 对象」的约束一直没生效，模型裸答。改为 `system`。
- **失败分支永不命中**：`StreamChunk` 没有 `error` 类型，失败是终止块 `finish` 的 `reason.kind = error | aborted`（附 `failure`）。原文 `event.type === 'error'` 永远为假，模型报错被当成空文本吞掉。改为按 `finish.reason.kind` 分流：`error`/`aborted` 抛真实 `failure.message`，`max-tokens` 明确提示 JSON 被截断、建议换输出上限更高的模型，流未收到 `finish` 则报「模型流在 finish 前结束」。
- **空文本不再伪装成「格式不合规」**：模型返回空串时返回 502 `empty-result`，与「返回了文本但不是 JSON」区分开。
- **模型输出做一次归一化**：新增 `normalizeAnalysis()`，把 `feature` / `changelogSummary` / `summary` 去空白并限长，`reasons` / `risks` 统一成字符串数组（模型返回单个字符串或混入非字符串时不再报错），未知键丢弃。`verdict` 不在「建议升级 / 可选升级 / 暂缓」三者内时置空，由规则引擎结论兜底——避免报告里出现模型自造的档位。
- **报告不再出现 `undefined` 字样**：汇总表「升级建议（AI）」列与逐插件「升级建议」段在 AI 未给出合法 verdict 时，回退显示「规则初判」结论；面板同一位置也改为回退规则标签，不再显示 `—`。
- **宿主版本永远读不到**：原实现读 `profileDir/node_modules/@deepseek-ai/dsh/package.json`，桌面版 dsh 在 `app.asar` 内、该路径不存在，导致报告「宿主版本：未知」且 `engines.dsh` 兼容性检查全部降级为「未知，未阻断」。改为优先读 `profileContext.installAnchor`（启动器交给 profile 的 dsh app `package.json` 绝对路径），并保留 `DSH_INSTALL_DIR` 与 profile 路径兜底。

### 验证

- 新增 `tools/verify-new-analyze-test.cjs`：**22 项**路由级断言，用真实 `StreamChunk` 形状驱动 `/verify-new/analyze`——覆盖正常 JSON、围栏 JSON、`finish:error`、空文本、流未终止、`max-tokens`、模型输出漂移（非法 verdict / 字符串型 reasons / 非字符串项），并断言 `system` 字段被传入且无 `systemPrompt` 残留。
- 新增 `tools/verify-new-hostversion-test.cjs`：**5 项**，覆盖 `installAnchor` 解析、`DSH_INSTALL_DIR` 兜底、无来源时不抛异常、以及解析出的宿主版本能正确通过/拒绝 `engines.dsh` 区间（需用 `ELECTRON_RUN_AS_NODE=1` 跑，普通 Node 读不了 asar）。
- 回归：`tools/verify-new-test.cjs` **58 项**（新增「报告无 undefined」「AI verdict 回退规则标签」两条）、`tools/verify-new-integration.cjs` **16 项**、`tools/verify-new-profilefix.cjs` **4 项**全通过；`node --check` 双文件通过。

## [0.1.0] - 2026-12-10

首个版本，按开发规划 v1.0 实现。

### 新增

- **验新标签页**：注册到插件页 `plugins.tab` 插槽，入口为「设置 → 插件 → 验新」，低频使用不占设置导航行。
- **插件可选**：面板内复选参与验新的插件，不必全选；选择持久化到 `localStorage`；默认本地 `link:` 插件不勾选。
- **扫描管线**：枚举 profile 已装插件，按来源分类查询最新版本——npm 走 registry `/latest`，GitHub 走 raw `package.json`，`@deepseek-ai/*` 走 registry，自有发布插件比对发布仓 `index.json`，本地 `link:` 跳过。串行查询 + 可配延迟 + TTL 缓存，单插件失败不中断整体，NDJSON 流式回报进度。
- **规则引擎**：semver 差异分类（主版本 / 次版本 / 补丁 / 预发布）+ `engines.dsh` 宿主兼容性核验，输出建议升级 / 可选升级 / 暂缓三档。
- **CHANGELOG 拉取**：对有版本差的插件拉取 CHANGELOG 摘要（上限 8 KB）。
- **AI 分析模型中心**：面板内渠道 + 模型两级下拉，数据来自宿主 `ctx.llm.listProviders()` + `listModels(provider)`（无会话，规避插件页 root 作用域无会话的限制）；默认跟随首个可用模型，选择持久化；支持手动触发与「检查后自动分析建议项」。
- **AI 深度分析**：对建议升级项逐个调用 `ctx.llm.prepareCall`，输出结构化 JSON（verdict / reasons / risks / summary），超时有界，失败仅标注不影响报告。
- **报告落盘**：检查完成自动生成 Markdown，路径可配（默认 `D:\obj\dsh-mod-sel\reports\`），含汇总表、逐插件明细、CHANGELOG 摘要、AI 结论。
- **配置**：`reportsDir`、`cacheTtlMin`、`requestDelayMs`、`analyzeTimeoutMs` 四项，经 schemastery Config + cordis.patch.yml 提供。

### 验证

- `node --check` 对 `index.js` 与 `client.js` 均通过。
- 真机：插件页「验新」标签渲染、全量扫描、报告落盘逐条核对。
- 离线：规则引擎 semver 分类用例、报告格式快照。

### 修复

- **profile 目录解析**：Host 侧解析 profile 目录改为优先读 Cordis `profileContext` 服务的 `dir`（与 umc 同款做法）。此前仅依赖 `process.env.DSH_PROFILE_DIR`，该变量只注入 shell 调用环境、不进 Host 进程，导致枚举落空、插件选择区只有搜索框没有勾选列表。另保留 env 与向上遍历作为无该服务时的兜底。
- **报告打开**：新增「打开文件」「打开目录」两个按钮，经 Host 路由 `/verify-new/open` 调用系统默认 opener（`cmd /c start`）。此前客户端用渲染进程 `window.open('file:///...')`，在 webview 安全策略下被拦截，两个按钮均不可用。新路由把目标路径限定在 `reportsDir` 内，防止渲染进程借此访问任意本地路径。
- **AI 深度分析升级为综合判断**：`/verify-new/analyze` 的输入从「版本差 + CHANGELOG」升级为「主要功能 + 版本差 + **本机插件是否被修改过** + 升级日志」，系统提示词明确要求模型直接逐条读懂升级日志、结合本地修改状态综合判断是否值得升级，而非只比较版本号大小。
- **本机修改检测**：扫描阶段对每个插件新增 `modified` 字段。`link:`/自有插件视为已修改；其余来源读取本地 `files` 清单，将核心 JS 文件与官方发布源逐文件做 sha256 比对，任一不一致即判定为「已修改」，并给出说明。该状态作为 AI 分析与报告的关键输入（升级可能覆盖本地补丁）。
- **插件描述获取**：扫描阶段新增 `description` 字段，优先读本地 `package.json`，缺失时回落官方发布清单，供报告「主要功能」使用。
- **报告改为逐插件四段式**：报告「逐插件说明」按「插件名称 / 主要功能 / 升级建议（AI 分析结论，缺失时回退规则引擎）/ 插件日志升级总结」逐个展开，汇总表增加「本机修改」列。
- **AI 全中文 + 无新版本不做分析**：AI 系统提示词要求所有输出字段（功能说明 feature、升级日志总结 changelogSummary、结论 reasons/risks/summary）一律中文，并直接从原始功能描述生成「功能说明」、从升级日志生成「升级日志总结」；**仅对有新版本的插件（建议升级/可选/暂缓）做 AI 分析与报告展开**，无新版本、查询失败及本地插件只在汇总表简列。客户端批量/自动分析同步只针对有新版本的插件。
- **AI 结果回写报告**：修复 AI 分析结果此前只存界面状态、未写入报告的问题——分析成功后写回行数据并重新生成 md，报告可直接呈现 AI 中文功能说明、中文升级日志总结与结论。
- **AI 失败原因可见**：修复自动/批量分析失败被静默吞掉的问题——无论成功失败都写回报告，失败时显示「AI 深度分析失败」及具体原因（超时/模型错误/无 adapter 等），便于定位。
- **预发布版本判定**：npm `latest` 标签落后于本地预发布版本时（如本地 0.2.2-rc.3、latest 0.1.6-alpha.1），由误判「可选升级」改为「无需升级」，不再塞进详情、不再送 AI 分析。
- **配置补全**：profile 主 `cordis.patch.yml` 补入 verify-new 配置行（与插件自身 patch id 一致），确保配置持久化。
- **修复 `call is not a function`（关键）**：`/verify-new/analyze` 原按 `const call = llm.prepareCall(...); call(...)` 调用，但 dsh-llm 的 `prepareCall` 是 async、返回 `PreparedLlmCall` 对象（须用其 `.stream(options)`），直接调用返回值触发 `call is not a function`，导致所有 AI 分析失败。改为官方推荐的 `ctx.llm.stream({ provider, model, messages, systemPrompt, signal })` 单步流式调用，消息 content 用 `[{type:'text',text}]` 块格式。
- **汇总更明确**：报告汇总改为顶部一句话结论（本次扫描 N 个、M 个有新版本、各档数量）、「有新版本的插件」主表（含 AI 升级建议与一句话结论）、「其余插件」简表；别名/管道符做转义防止破坏表格。
