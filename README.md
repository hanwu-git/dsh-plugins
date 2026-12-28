# 老韩的 DSH 插件集

自建 DeepSeek Harness 插件的集中源码仓库。采用 **本地 monorepo → GitHub 公开仓库 → 插件市场索引** 的发布方式，让其他 DSH 可以在插件页「发现」中直接安装与更新。

## 仓库结构

```
.
├── packages/          # 插件源码（每个目录一个 bundle，共 10 个）
│   ├── loomy-connect/
│   ├── unified-model-center/
│   ├── memory-nodes/
│   ├── composer-buttons/
│   ├── credit-hud/
│   ├── verify-new/
│   ├── session-docs/        # 会话累计文档：每轮末尾列出本次交付的文件
│   ├── guess-next/          # 猜你下一步~：回合末尾按需显示下一步选项按钮
│   ├── skill-manager/       # 技能管理：列出并删除已装技能
│   └── todolist-panel/      # 待办面板：浮窗 + 侧栏双模式管理 todolist.md
├── docs/              # 设计文档、资料汇总、原型、开发坑记、发布约定
├── icons/             # 市场索引引用的图标（每个已发布插件一个 svg）
├── scripts/           # build-index.mjs：生成并校验市场索引
├── tools/             # 开发期验证脚本（verify-new 测试、豆包 issue 草稿、ASAR 探针）
├── reports/           # verify-new 生成的验新报告（运行产物，不入库）
├── index.json         # 插件市场索引（由 build-index.mjs 生成）
└── pnpm-workspace.yaml
```

## 插件清单

10 个插件互相独立、可按需选装，但**组合使用体验最佳**——推荐全部安装。

| 插件 | 版本 | 发布 | 作用 |
|---|---|---|---|
| `dsh-unified-model-center` | 1.6.6 | 市场 | 统一模型中心：横排标签宽弹窗，集中所有平台模型（含 Tabbit 国内/国际），点击即切；**同时承担插件集的更新提醒** |
| `dsh-composer-buttons` | 0.3.5 | 市场 | 输入框下一行按钮组：润色提示词 / 继续 / 重试 / 刷新页面 / 重启应用，每个按钮可开关、可自定义说明；重试可带回图片与附件；重启在 DSH 0.4+ 优先走优雅退出，失败才强杀 |
| `dsh-memory-nodes` | 1.2.5 | 市场 | 平台级 + 项目级长期记忆节点，自动注入每个会话，下拉选项目查看记忆 |
| `dsh-loomy-connect` | 0.5.5 | 市场 | Loomy 桌面端模型接入 DSH；积分胶囊、倍率弹层、多账号选择 |
| `dsh-credit-hud` | 0.3.3 | 市场 | 左下角积分浮窗，汇总 Trae / WorkBuddy / Qoder / Loomy / Tabbit / 豆包工作 各平台余额 |
| `dsh-verify-new` | 0.3.1 | 市场 | 插件验新：扫描已装插件有无新版本、对比 CHANGELOG、AI 给出升级建议、一键更新到最新版并生成 Markdown 报告 |
| `dsh-skill-manager-ui` | 0.4.2 | 市场 | 技能管理：设置里列出全部技能（名称/类别/中文概括），支持搜索、类别筛选、排序、展开详情，并删除自己安装的技能 |
| `dsh-session-docs` | 0.2.2 | 市场 | 会话累计文档：每轮回复末尾列出本次会话通过 `present` 交付的文件清单，按修改时间倒序 |
| `dsh-guess-next` | 0.2.1 | 待推送 | 猜你下一步~：模型只在确有 2–3 个值得选择的下一步时，在文档归纳之后紧凑显示单行指令按钮（超出省略号，悬停或键盘聚焦展开全文）；最优先排最上，单击填入输入框可改、双击直接发送，无选择时不显示 |
| `dsh-todolist-panel` | 1.0.2 | 市场 | 待办面板：浮窗（620px 表格）+ 侧栏（卡片）双模式管理 `todolist.md`，按紧急度排序、10 字段详情、对话补录（缺必填字段自动追问）、在线文档状态标注与增删、可配置周备份时间与任务报告；文件不存在时可指定目录一键生成模板 |

10 个插件的 `engines.dsh` 统一为 `>=0.3.0-0 <0.5.0-0`：覆盖 DSH 0.3 系列与 **0.4 大版本下的全部小版本**（0.4.0 ~ 0.4.x，正式版），不含 0.5.0。注意 semver 的预发布规则会排除 `0.4.0-alpha/rc` 这类 0.4 预发布版；若将来要在 0.4 预发布上安装，需改写成两段式 `^0.3.0-rc.4 || ^0.4.0-0`。版本号以各包 `package.json` 为准，本表随发布同步更新。

## 插件验新（verify-new）

回答一个问题：**「我装的这些插件，哪些该升级、升了会不会出问题、能不能直接升？」**

入口：**设置 → 插件 → 「验新」标签页**（注册在插件页 `plugins.tab` 插槽，不占设置左导航）。

### 它做什么

| 环节 | 说明 |
|---|---|
| 扫描 | 只读、无副作用地枚举当前 profile 已装插件，按来源分别查最新版：npm 走 registry `/latest`，`github:` 走 raw `package.json`，`@deepseek-ai/*` 走 registry，自有插件比对发布仓 `index.json`，`link:` 本地插件跳过版本查询 |
| 规则判定 | semver 差异分类（主/次/补丁/预发布）+ `engines.dsh` 宿主兼容性核验，输出 **建议升级 / 可选升级 / 暂缓** 三档 |
| 本机修改检测 | 比对本地核心文件与官方发布源的 sha256，判断该插件是否被打过补丁/手改过——**这是升级风险评估的关键输入** |
| AI 深度分析 | 可选。把「功能描述 + 版本差 + 是否本机改过 + CHANGELOG 原文」交给模型，让它读懂升级日志后给中文结论（功能说明、是否值得升、理由、风险、一句话结论），而不是只比版本号大小 |
| 一键更新 | 可更新的插件展开后有「更新」按钮，直接升到最新版，**失败自动回滚** |
| 报告落盘 | 自动生成 Markdown 报告，面板可直接打开文件或所在目录 |

### 一键更新的边界（重要）

「更新」按钮走 DSH 平台自带的 `plugin-manager.updateBundle()`，因此**只有宿主能替换的插件才可点**：

| 安装方式 | 能否一键更新 | 原因 |
|---|---|---|
| 同名 npm 包（registry） | ✅ 可以 | 有明确的新版本可安装 |
| `github:owner/repo` 固定 commit | ✅ 可以 | 可切到同一仓库目录的新 commit |
| `link:` / `file:` 本地插件 | ❌ 不可以 | 本地源码没有可升级的发布源，需自己 `git pull` |
| `@deepseek-ai/*` 官方插件 | ❌ 不可以 | 随 DSH 宿主版本一起升级 |
| 承载插件管理功能的 bundle | ❌ 不可以 | 平台保护，不允许在运行中替换 |

不可更新的插件按钮会**置灰并直接显示原因**，不会让人点了才失败。

### 面板默认行为

- **检查后自动分析**默认开启（消耗所选模型积分；规则检查本身零消耗），可手动关闭，选择会被记住。
- **上次的检查结果会保留**：离开标签页再回来，仍能看到上一轮的行数据、AI 结论、报告路径和检查时间，不必重扫。
- 报告默认写到 `<profile>/verify-new-reports/`，可在插件配置里改 `reportsDir`。

### 配置项

| 键 | 默认 | 说明 |
|---|---|---|
| `reportsDir` | 空（→ `<profile>/verify-new-reports`） | 报告输出目录 |
| `cacheTtlMin` | 60 | 扫描结果缓存时长（分钟） |
| `requestDelayMs` | 300 | 两次联网查询之间的礼貌延迟 |
| `analyzeTimeoutMs` | 120000 | 单次 AI 分析超时 |

## 技能管理（skill-manager）

DSH 本身没有技能列表页：技能散在多个目录，只能靠输入框敲 `/` 看到名字，看不到说明和来源，也没法删。更麻烦的是**技能名不合规时会被静默忽略**——文件在磁盘上却不生效，界面上毫无提示。

这个插件把技能目录直接摆到 **设置 → 技能管理**。

### 列表显示什么

| 列 | 内容 |
|---|---|
| 技能 | kebab-case 技能名 + `SKILL.md` 绝对路径；非双向可调用时标注「仅模型可调用 / 仅手动调用」 |
| 类别 | 用户安装 / 项目级 / 自定义目录 / 插件提供 / 内置 |
| 功能说明 | frontmatter 的 `description`，有 `whenToUse` 时一并显示 |
| 操作 | 「删除」按钮，或「不可删除」标记（悬停看原因） |

顶部有搜索框（匹配名称与说明）、**类别筛选**（只列数据里真实存在的类别）、**「只看可删除」开关**、**按类别/名称/可删除排序**（可点表头或下拉，支持升降序）、清除筛选与刷新。

按类别排序时，降序只反转类别组，组内名称始终保持升序。

### 类别与可删性

类别取的是**技能发现实际找到它的来源**，不是从名字猜的：

| 类别 | 来源 | 能否删除 |
|---|---|---|
| 用户安装 | `~/.agents/skills`、`~/.dsh/skills` | ✅ |
| 项目级 | 当前仓库的 `.agents/skills`、`.dsh/skills` | ❌ 属于仓库，请在仓库里改 |
| 自定义目录 | `customSkillDirs` 配置的额外目录 | ❌ 到该目录处理 |
| 插件提供 | 插件运行时注册的虚拟技能 | ❌ 卸载或禁用对应插件 |
| 内置 | 随 DSH 发布的技能 | ❌ |

### 删除的四道约束

1. **只有用户目录可删**，其余来源在 Host 侧就判为只读，界面显示「不可删除」。
2. **路径由 Host 从技能目录反查**，浏览器只传技能名，不信任浏览器传来的路径。
3. **必须是用户根目录的直接子目录**，深层嵌套或 `..` 逃逸一律拒绝。
4. **同源校验**，路由拒绝跨源请求。

删除不可撤销，没有回收站。

### 配置项

| 键 | 默认 | 说明 |
|---|---|---|
| `extraUserRoots` | `[]` | 额外的用户技能根目录；与文件系统技能提供方的 `customSkillDirs` 一致时，那些技能也可删 |

### 一个实用副作用

磁盘上有、列表里没有的技能 = **加载失败**。最常见原因是 `SKILL.md` 的 `name` 不是 kebab-case（DSH 要求 `^[a-z0-9]+(?:-[a-z0-9]+)*$`），此时技能会被静默丢弃。用这个页面一眼就能看出来。

## 猜你下一步~（guess-next）

在回复末尾的「文档归纳」之后，**按需**显示下一步操作按钮：只有当前会话模型判断确实存在值得选择的下一步时才出现，没有选择内容时不渲染任何东西。

- **模型驱动**：Host 注册 `propose_next_steps(options: [{ text }])` 工具并注入一句引导；只有模型成功调用工具且参数有效（2–3 个不同的完整指令）才会产生按钮。工具描述明确要求：没有真正的选择时不要调用、按推荐优先级排序、不要只写简短标题、不在正文重复选项。
- **位置与门控**：Client 注册 `conversation.chat.turnTail`（order 30，晚于 session-docs 的 10），所以排在「会话累计文档」之后、回合动作行之前；`useChat` 确认本回合是最新回合，`useProjection('guessNextOptions')` 确认本回合有已确认提议，两者都满足才渲染。
- **展示**：最多 3 项、数组顺序即优先级；每个选项默认紧凑单行显示（超出省略号截断），鼠标悬停或键盘聚焦时该项在行内换行展开完整指令、不遮挡其它选项；第 1 项带「最优先」徽标、高亮描边与实心序号，其余依次为 2、3。
- **交互**：单击延迟 250ms 消歧后把完整指令填入输入框（只填不发，可修改）；双击取消待执行的单击、填入并立即发送；输入框处理中（`phase !== 'plain'`）按钮禁用；双击发送后本回合锁定。
- **数据来源**：Host 投影 `guessNextOptions` 折叠会话日志中的 `tool/call` / `tool/result`，只在工具成功返回后把提议提升为 `{ turn, seq, options }`；与 DSH 的投影机制一致，重载、恢复、分叉都能重建，插件不写额外持久化文件、不发起网络请求、不额外调用模型。
- **设置**：无配置项、无独立设置页，安装即用。详见 [packages/guess-next/README.md](packages/guess-next/README.md)。

## 安装步骤

1. DSH 插件页 → 在「实验性插件」下打开 **自定义插件索引**（Custom plugin indexes）。
2. 「发现」标签 → **添加索引源**，输入：
   ```
   https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/index.json
   ```
3. 逐卡浏览，点开想装的插件卡片 → 选择版本 → 确认安装（每个插件独立安装、独立确认）。

### 自动更新提醒

插件集的版本更新**无需手动盯梢**：

- **统一模型中心（UMC）内置更新检查器**：DSH 启动 30 秒后自动拉取本仓库线上索引，比对已装版本与最新版本。
- 监视范围是 `WATCHED_PLUGINS` 中的 5 个：`dsh-loomy-connect`、`dsh-unified-model-center`、`dsh-memory-nodes`、`dsh-composer-buttons`、`dsh-credit-hud`。**其余 5 个自研插件（`dsh-session-docs`、`dsh-guess-next`、`dsh-skill-manager-ui`、`dsh-verify-new`、`dsh-todolist-panel`）不在自动监视范围内**——用「验新」标签页手动检查即可。
- 发现有新版本时自动弹窗，列出插件名、版本变化和更新日志；点击「前往更新」直达插件页，逐个确认升级。
- 不想被某个版本的提醒打扰，点「忽略此版本」即可，下次出新版仍会提醒。

> 说明：DSH 平台要求插件安装/更新必须人工逐个确认（安全设计），没有静默自动更新 API；UMC 的更新提醒是平台边界内"自动化程度最高"的形态——**检测自动、弹窗自动、更新一键直达**。

## 本地开发

- 依赖：Node >= 22、pnpm、git。
- 插件源码在 `packages/`；每个插件保留自己的 `package.json` / `cordis.patch.yml` / `locale` / `icon`。
- 索引生成与校验：`node scripts/build-index.mjs` / `node scripts/build-index.mjs --check`（等价于 `pnpm index` / `pnpm index:check`）。

### 生效目录：全部指向本仓库（单一源码）

本机 profile 的 `link:` 依赖一律指向本仓库，**改本仓库就是改线上生效的那份**，无需再同步副本：

| 插件 | profile 依赖键 | profile 指向 |
|---|---|---|
| `dsh-loomy-connect` | `dsh-loomy-connect` | `packages/loomy-connect` |
| `dsh-composer-buttons` | `dsh-composer-buttons` | `packages/composer-buttons` |
| `dsh-verify-new` | `dsh-verify-new` | `packages/verify-new` |
| `dsh-session-docs` | `dsh-session-docs` | `packages/session-docs` |
| `dsh-guess-next` | `dsh-guess-next` | `packages/guess-next` |
| `dsh-skill-manager-ui` | `dsh-skill-manager-ui` | `packages/skill-manager` |
| `dsh-unified-model-center` | `dsh-unified-model-center` | `packages/unified-model-center` |
| `dsh-credit-hud` | `dsh-credit-hud` | `packages/credit-hud` |
| `dsh-memory-nodes` | `dsh-memory-nodes` | `packages/memory-nodes` |
| `dsh-todolist-panel` | `dsh-todolist-panel` | `packages/todolist-panel` |

约定：**一个插件只有一个身份**——`dependencies` 的键、`dsh.profile.bundles` 的条目、包内 `package.json` 的 `name` 三者必须完全一致，且只登记一个键；否则插件页会出现一行启用、一行停用的重复项。原 `D:/obj/DHSws/` 下的副本已于 2026-12-25 归档到 `D:/obj/DHSws/_archive/20261225-converge/`，不再参与加载。

## 发布到插件市场

1. 在 `packages/*/package.json` 确认 `engines.dsh` 与显示元数据（`locale/{zh,en}.json` 的 `meta.title/description`）。`engines.dsh` 统一写 `>=0.3.0-0 <0.5.0-0`（0.3 起、0.4 全小版本、不含 0.5）。坑：semver 的预发布规则要求「版本号带预发布标记时，范围内必须有一个同号段且带预发布标记的比较器」，所以单段范围会排除 `0.4.0-alpha/rc`；要覆盖 0.4 预发布须改写成 `^0.3.0-rc.4 || ^0.4.0-0`。
2. 运行 `node scripts/build-index.mjs` 生成 `index.json`（`source.type=git`，指向当前 HEAD 的 40 位 commit，支持发现页一键更新）。
3. 修 bug 升 patch 版本、加功能升 minor 版本；`scripts/build-index.mjs` 的 `PLUGIN_DIRS` 与 `packages/` 下**要发布的**目录保持同步。
4. 推送代码与索引；其他 DSH 的 UMC 会在 30 秒内自动检测到新版本并提醒用户更新。

发布流程的强制约定见 `docs/发布工作约定.md`：**先问是否推送**、每次改动递增版本号、推送后刷新索引。

> 发布 `verify-new` 的三个额外条件（已满足，改动时勿回退）：
> 1. `icons/verify-new.svg` 必须存在——`build-index.mjs` 缺图标直接报错退出；
> 2. `cordis.patch.yml` **不能写死本机绝对路径**，否则装到别人机器上报告目录非法；`reportsDir` 留空即按 `<profile>/verify-new-reports` 解析；
> 3. `locale/zh.json` 的 `meta.detail` 指向 `docs/DETAIL.md`，该文件必须列进 `package.json` 的 `files`，否则插件详情页打不开。

## 验证

`tools/` 下是开发期验证脚本，全部为可独立运行的 Node 脚本：

| 脚本 | 覆盖 | 用法 |
|---|---|---|
| `verify-new-test.cjs` | 验新规则引擎 / 报告渲染（58 项） | `node tools/verify-new-test.cjs` |
| `verify-new-analyze-test.cjs` | `/verify-new/analyze` 路由级（22 项） | `node tools/verify-new-analyze-test.cjs` |
| `verify-new-update-test.cjs` | `/verify-new/{updatable,update}` 可更新性判定与更新（19 项） | `node tools/verify-new-update-test.cjs` |
| `verify-new-client-test.cjs` | 面板行为：默认自动分析、结果恢复、更新按钮（9 项） | `node tools/verify-new-client-test.cjs` |
| `verify-new-integration.cjs` | profile 枚举 + 各源最新版本查询（16 项，需联网） | `node tools/verify-new-integration.cjs` |
| `verify-new-profilefix.cjs` | profile 路径解析（4 项） | `node tools/verify-new-profilefix.cjs` |
| `verify-new-hostversion-test.cjs` | 宿主版本解析（5 项） | 需 `ELECTRON_RUN_AS_NODE=1` + `DSH_NODE_EXECUTABLE`（普通 Node 读不了 `app.asar`） |
| `skill-manager-test.cjs` | 技能管理 Host：列表分类、可删性判定、路径越界防护、删除与各类拒绝、中文判定、详情与概括路由（46 项） | `node tools/skill-manager-test.cjs` |
| `skill-manager-client-test.cjs` | 技能管理 UI：查询匹配、类别/可删筛选、三种排序与升降序、组合筛选（36 项） | `node tools/skill-manager-client-test.cjs` |
| `guess-next-test.cjs` | 猜你下一步~ Host：选项规范化/校验（2–3 项、优先级、去重）、投影折叠与视图（仅成功调用生效）、工具描述约束（23 项） | `node tools/guess-next-test.cjs` |
| `guess-next-client-test.cjs` | 猜你下一步~ Client：turnTail 注册（order 30）、最新回合门控、按优先级紧凑单行渲染与悬停展开规则、单击延迟填充/双击发送时序、忙时禁用、中英文案（20 项） | `node tools/guess-next-client-test.cjs` |

## 文档

- `docs/发布工作约定.md`：推送 / 版本号 / 索引刷新的强制流程。
- `docs/DSH插件集中源码管理方案-v2.0-20261123.md`：完整方案（含市场机制、索引格式、执行步骤）。
- `docs/DSH自建插件清单-v1.1-20261123.md`：自建插件盘点。
- `docs/统一模型中心-需求与设计方案-v1.0-20261123.md`：统一模型中心设计。
- `docs/composer-buttons-开发坑记.md`：configForms / 设置插槽 / 主题令牌 / 重启助手等平台坑。
- `docs/README-模型选择宽改版-v1.1-20261123.md`：模型宽改版资料汇总。
- `docs/验新插件开发规划_20261210_v1.0.md`：验新插件规划。
- `docs/豆包调用避坑清单_20261209_v1.1.md`：豆包工作渠道调用限制与规避。

## 许可

各插件遵循其原仓库许可；本仓库聚合与文档部分为 MIT。
