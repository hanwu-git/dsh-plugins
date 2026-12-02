# DSH 插件 monorepo 当前插件清单 v1.0

| 项目 | 内容 |
|---|---|
| 文档版本 | v1.0（首次编制） |
| 编制日期 | 2026-12-02（北京时间 UTC+8） |
| 项目路径 | `D:\obj\dsh-mod-sel`（git monorepo，main 分支，HEAD=36bf8fc） |
| 统计口径 | `packages/` 下含 `package.json` 的插件包；以源码 `package.json` 版本为准，对照市场索引 `index.json` |
| 数据来源 | 各包 `package.json`、根 `index.json`、git 仓库状态 |

> 范围说明：本文档只统计**当前项目（monorepo）内的插件包**，共 5 个。它不同于 `docs/DSH自建插件清单-v1.1-20261123.md`——后者统计的是整个 DSH desktop profile 中以 `link:` 接入的全部自建插件（10 个），包含未纳入本 monorepo 的 tool-picker、md-default-editor、plugin-market、browser-use-playwright、border-collie-pet 等。

---

## 一、结论先行

- 当前项目共 **5 个插件包**全部纳入插件市场发布（根 `index.json`，format 1）。
- 5 个包中，**4 个源码版本与索引发布版本一致**；**1 个不一致**：`dsh-loomy-connect` 源码已到 0.4.2，索引 `latest` 仍为 0.4.0（详见第三节待办）。
- 所有插件均声明兼容 `dsh >=0.2.2-0 <0.3.0`，作者均为 `hanwu-git`，发布源均为 `source.type=git`（支持发现页一键更新）。

---

## 二、插件清单（5 个）

| # | 包名 | 中文名 | 源码版本 | 索引发布版本 | 目录 | 功能简介 |
|---|---|---|---|---|---|---|
| 1 | `dsh-loomy-connect` | Loomy 模型接入 | **0.4.2** | 0.4.0 ⚠️ | `packages/loomy-connect` | 把 Loomy 桌面 App 的模型接入 DSH，开箱即用；输入框积分胶囊 + 模型倍率弹层，设置卡片可查看积分与模型清单；多账号选择、凭据快照、首次交互提速 |
| 2 | `@local/unified-model-center` | 统一模型中心 | 1.1.1 | 1.1.1 | `packages/unified-model-center` | 一个宽弹窗集中所有已连接平台的模型：横排标签、按频率置顶常用、跨连接搜索、点击切换会话模型；独立于连接器插件 |
| 3 | `dsh-memory-nodes` | 记忆节点 | 1.1.0 | 1.1.0 | `packages/memory-nodes` | 平台级 / 项目级长期记忆，注入两个编译后的记忆节点，提供记忆读写工具，可在插件详情页将原始记录二次编译为结构化记忆 |
| 4 | `@local/composer-buttons` | 输入框按钮组 | 0.2.3 | 0.2.3 | `packages/composer-buttons` | 输入框下方一行可配置按钮：润色提示词、刷新页面、重启应用；可在插件设置里逐个开关与编辑说明 |
| 5 | `@local/credit-hud` | 积分浮窗 | 0.1.0 | 0.1.0 | `packages/credit-hud` | 左下角「积分」入口，浮窗汇总各平台当前积分余额（Trae 国内、WorkBuddy、Qoder 国内/国际、Loomy；豆包工作占位）；数据来自各插件只读路由 |

> 说明：表格中「索引发布版本」取自根 `index.json` 的 `dist-tags.latest`；「源码版本」取自各包 `package.json` 的 `version`。

---

## 三、版本与发布状态差异（待办）

| 插件 | 差异 | 影响 | 建议动作 |
|---|---|---|---|
| `dsh-loomy-connect` | 源码 0.4.2，索引 0.4.0 | 市场安装/更新仍拿到 0.4.0；0.4.0 的凭据键 `loomy:account:<userId>` 不合规（曾引发启动崩溃循环），0.4.2 才修复为 `loomy/account-<userId>` 并加写前断言 | 尽快将 0.4.2 同步至 `index.json`（新增 version 条目、更新 `dist-tags.latest`、更新 `source.commit`），重新校验后推送 GitHub |

其余 4 个插件源码与索引版本一致，无需处理。

---

## 四、发布元数据（统一特征）

| 项目 | 取值 |
|---|---|
| 索引格式 | format 1（支持发现页一键更新） |
| 索引标题 | zh「老韩的 DSH 插件」/ en「Hanwu's DSH plugins」 |
| 作者 | `hanwu-git` |
| 仓库 | `https://github.com/hanwu-git/dsh-plugins`（origin 为 SSH：`git@github.com:hanwu-git/dsh-plugins.git`） |
| 索引 URL | `https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/index.json`（实测 HTTP 200） |
| 发布源类型 | `source.type=git`，commit 均指向插件源码提交 `85cf626e...` |
| DSH 兼容范围 | `>=0.2.2-0 <0.3.0` |
| 本地化 | 每个插件均含 zh/en 的 `title` / `description` |

---

## 五、范围外插件（不在本 monorepo）

以下插件虽在 DSH desktop profile 中使用，但**不在当前项目内**，故不计入本清单：

- `dsh-tool-picker`、`@local/md-default-editor`、`@local/plugin-market`、`@local/browser-use-playwright`、`dsh-border-collie-pet`。
- 已卸载但源码保留：`dsh-loomy-settings`、`@local/credit-board`。
- 第三方 npm 插件（dsh-better-sidebar、dsh-context、dsh-connect-doubao/trae/workbuddy、@dmh2002/dsh-connect-qoder 等）亦不计入。

完整 profile 级清单见 `docs/DSH自建插件清单-v1.1-20261123.md`。

---

## 六、数据说明

1. 本清单为 2026-12-02 的一次性快照；插件版本或市场索引变动后需重新采集。
2. 版本号以源码 `package.json` 为「实际版本」，以 `index.json` 的 `dist-tags.latest` 为「市场发布版本」，两者可能不同步（见第三节）。
3. 采集方式：读取 `packages/*/package.json` 与根 `index.json`；git 状态用 `git -C D:\obj\dsh-mod-sel rev-parse --short HEAD`。
