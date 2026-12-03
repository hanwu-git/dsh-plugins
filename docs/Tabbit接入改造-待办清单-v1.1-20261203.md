# Tabbit 接入改造 · 待办清单 v1.1

> 本文件是 `Tabbit接入改造-待办清单-v1.0-20261203.md` 的新版本副本（小幅修订 +0.1），原件保留不改。
> v1.1 变更：T001–T006 全部完成并已实测；新增第二轮 T007–T010（渠道开关、设置页 Tabbit 分组、积分面板联动）。
> 日期：2026-12-03（北京时间 UTC+8）。
> 状态合法值：待处理 / 进行中 / 已完成 / 暂停 / 已暂停 / 已关闭。

---

## 任务清单

| 任务 ID | 任务描述 | 状态 | 截止时间 |
|---|---|---|---|
| T001 | 摸底核对：确认 Tabbit 插件只读路由字段结构，确认两个自建包的源码/安装目录映射 | 已完成 | 2026-12-03 18:00 |
| T002 | 积分面板加 Tabbit：credit-hud 的 SOURCES 增加 tabbit-cn / tabbit-global 两行，展示订阅周期剩余额度百分比 | 已完成 | 2026-12-03 18:00 |
| T003 | 模型选择框加 Tabbit：unified-model-center 的 PROVIDERS 增加两列，按 region 过滤，展示倍率/上下文/视觉标记 | 已完成 | 2026-12-03 18:00 |
| T004 | 连接状态行（方案 A）：Tabbit 标签顶部显示账号数、周期剩余额度、连接状态 | 已完成 | 2026-12-03 18:00 |
| T005 | 语法与落盘校验：node --check 全通过、monorepo 与 profile 目录 hash 一致、路由实测 200 | 已完成 | 2026-12-03 18:00 |
| T006 | 版本与发布：CHANGELOG 新版本副本、package.json 升级、index.json 更新（推送待确认） | 已完成（发布动作待确认） | 2026-12-03 18:00 |
| T007 | 设置页补 Tabbit 分组：修复空渠道（Tabbit 国际 modelCount=0）被 `shown.length===0` 整组跳过、导致设置页看不到也无法关闭的问题 | 已完成 | 2026-12-03 18:00 |
| T008 | 渠道整条开关：Config 新增 `disabledProviders`，设置页分组头加勾选框，关闭后从标签行/搜索结果消失，但仍留在设置页可重新打开 | 已完成 | 2026-12-03 18:00 |
| T009 | 积分面板联动：渠道开关写入 `umc:disabled-providers:v1` + 派发 `umc:channels-changed`；credit-hud 读该键隐藏对应行，事件即时刷新 | 已完成 | 2026-12-03 18:00 |
| T010 | 行为验证与收尾：用真实数据跑组件逻辑（分组 9 项、过滤 7 项断言全通过）、同步 live、升版本、新建 CHANGELOG、清理临时文件 | 已完成 | 2026-12-03 18:00 |

---

## 第二轮改动明细（T007–T010）

### 改了什么

| 文件 | 改动 |
|---|---|
| `unified-model-center/index.js` | Host `Config` 新增 `disabledProviders: z.array(z.string()).default([]).volatile()` |
| `unified-model-center/client.js` | prefs 承载 `disabledProviders`；`applyPrefs` 过滤整个渠道；`buildEditorGroups` 标注 `enabled`；新增 `toggleProvider`；分组头加勾选框与「已关闭」「未登录」标记；空渠道照常渲染；`serializeGroups` 保留开关；镜像到 localStorage 并派发事件；新增 4 条 locale 文案与 3 条 CSS |
| `credit-hud/client.js` | 每个数据源加 `channel` 字段（与 umc provider id 对应）；新增 `readDisabledChannels()`；加载时过滤已关闭渠道；监听事件即时刷新 |

### 版本

- `@local/unified-model-center`：1.2.0 → **1.3.0**（新增功能）
- `@local/credit-hud`：0.2.0 → **0.2.1**（跟随联动）

### 验证结果（可复现）

| 验证项 | 方法 | 结果 |
|---|---|---|
| 语法 | `node --check` 三份文件 | 全部 exit 0 |
| Bundle 可加载 | 桩化 `window.__ModuleLoader__` + React 执行两个 bundle | 均成功注册 |
| 设置页注册 | 桩化 ctx 驱动 `apply()` | 注册到 `settings.section` 等 3 个插槽 |
| 分组逻辑 | 抽取真实 `buildEditorGroups`/`serializeGroups` 跑真实数据 | 9/9 断言通过 |
| 积分过滤 | 抽取真实 `SOURCES` + `readDisabledChannels` | 7/7 断言通过 |
| 落盘一致性 | SHA256 比对 monorepo 与 live 目录 | 三份全部 MATCH |
| UI 实测 | 浏览器 | **未做**（Web GUI 401，需会话令牌） |

### 关键设计取舍

- 渠道开关与「隐藏单个模型」是两套独立配置（`disabledProviders` vs `hidden`），互不覆盖：关渠道是"整条不看"，隐藏模型是"这条不看"。
- 关掉的渠道**保留在设置页**（带「已关闭」标记、半透明、模型行折叠），否则关掉后再无入口重新打开。
- 两个插件不共享配置存储，通过同源 `localStorage` 的单一键 + 自定义事件桥接；读取端全部 best-effort，键缺失或损坏一律回退为"不隐藏任何渠道"，积分面板不会因另一个插件的数据问题而少显示。
- 签到接口是 POST 写操作，只读面板不触发、不展示签到状态。

## 未完成清单

（无未完成项。T006 的「提交/推送 GitHub + 更新 index.json source.commit」仍待用户确认后作为独立发布动作执行。）

## 风险与约束

- 只改自有插件，不改 `dsh-connect-tabbit` 源码。
- 所有数据来自插件公开只读路由，不写账号/凭据。
- `disabledProviders` 是 Host Config 新增字段，**需重启 DSH 由 Host 重新加载 schema** 后才可见并持久化。
- 同一文件多处修改串行执行，改完回读验证。
- 文档类改动一律新建版本副本，不覆盖原件。
