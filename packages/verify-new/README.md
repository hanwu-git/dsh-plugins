# @local/verify-new

检查已安装的 DSH 插件是否有新版本，对比版本差异与 CHANGELOG，给出升级建议并生成 Markdown 报告。

## 能力

- **一键验新**：扫描 profile 已装插件，按来源（npm / GitHub / 官方 / 自有 / 本地）查询最新版本。
- **升级建议**：规则引擎三档结论（建议升级 / 可选升级 / 暂缓），含 `engines.dsh` 宿主兼容性核验。
- **AI 深度分析**：可选，对建议升级项逐个调用模型。输入为**主要功能 + 版本差 + 本机插件是否被修改过 + 升级日志**，系统提示词要求模型直接逐条读懂升级日志、结合本地修改综合判断是否值得升级（而非只比版本号），输出结构化结论。复用宿主 `ctx.llm.prepareCall`，超时有界，失败仅标注不影响报告。
- **本机修改检测**：扫描时对每个插件比对本地核心文件与官方发布源的 sha256，判定是否打补丁/手改；该状态是 AI 分析与报告的关键输入。
- **报告落盘**：检查完成自动生成 Markdown，路径可配；面板提供「打开文件」「打开目录」两个按钮，经 Host 路由调用系统默认程序打开，并限定在报告目录内。**仅对有新版本的插件**按「插件名称 / 主要功能 / 升级建议（AI 中文结论）/ 插件日志升级总结（AI 中文）」四段展开；无新版本、查询失败及本地插件只在汇总表简列。功能说明与升级日志总结均由 AI 用中文生成。

## 入口

设置 → 插件 → **验新** 标签页（注册在 `plugins.tab` 插槽，低频使用不占设置导航行）。

## 结构

| 文件 | 说明 |
| --- | --- |
| `index.js` | Host 侧：扫描 / 清单 / 模型目录 / AI 分析 / 报告 五条路由 |
| `client.js` | 浏览器侧：插件页「验新」标签页面板 |
| `cordis.patch.yml` | 配置行（reportsDir / cacheTtlMin / requestDelayMs / analyzeTimeoutMs） |
| `locale/` | 插件详情页 meta（zh / en） |
| `docs/DETAIL.md` | 插件详情文档 |

## 安装

### 从插件市场安装（推荐）

插件页 → 打开**自定义插件索引** → 添加索引源：

```
https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/index.json
```

「发现」标签里找到「插件验新」→ 选择版本 → 确认安装。

### 本地 link 安装（开发用）

在 profile 的 `package.json` 加依赖并列入 bundle：

```json
"@local/verify-new": "link:D:/obj/dsh-mod-sel/packages/verify-new"
```

并在 `dsh.profile.bundles` 中加入 `"@local/verify-new"`，然后 `pnpm install`。

## 报告目录

默认写到 `<profile>/verify-new-reports/`。要改位置，在插件配置里设 `reportsDir`（绝对路径）。

## 验证

- `node --check index.js` / `node --check client.js` 通过。
- 发布就绪：`node tools/release-check.cjs verify-new`（图标、patch 无机器路径、locale 详情被 files 覆盖、engines/exports 可解析）。
- 真机：插件页出现「验新」标签，全量扫描成功，报告落盘且条目与来源实况逐条核对。
- 离线：规则引擎 semver 分类用例、报告格式快照。
