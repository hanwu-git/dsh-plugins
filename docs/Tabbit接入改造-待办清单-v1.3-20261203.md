# Tabbit 接入改造 · 待办清单 v1.3

> 本文件是 `Tabbit接入改造-待办清单-v1.2-20261203.md` 的新版本副本（+0.1），原件保留不改。
> v1.3 变更：T012 从"待验证"转为"已修复"——找到并修复了渠道勾选框失效的真实根因。
> 日期：2026-12-03（北京时间 UTC+8）。
> 状态合法值：待处理 / 进行中 / 已完成 / 暂停 / 已暂停 / 已关闭。

---

## 任务清单

| 任务 ID | 任务描述 | 状态 | 截止时间 |
|---|---|---|---|
| T001 | 摸底核对 Tabbit 只读路由字段结构与目录映射 | 已完成 | 2026-12-03 18:00 |
| T002 | 积分面板加 Tabbit 两行 | 已完成 | 2026-12-03 18:00 |
| T003 | 模型选择框加 Tabbit 两列 | 已完成 | 2026-12-03 18:00 |
| T004 | 连接状态行（方案 A） | 已完成 | 2026-12-03 18:00 |
| T005 | 语法与落盘校验 | 已完成 | 2026-12-03 18:00 |
| T006 | 版本与发布（推送待确认） | 已完成（发布动作待确认） | 2026-12-03 18:00 |
| T007 | 修复空渠道在设置页不可见 | 已完成 | 2026-12-03 18:00 |
| T008 | 渠道整条开关 disabledProviders | 已完成 | 2026-12-03 18:00 |
| T009 | 积分面板跟随渠道开关 | 已完成 | 2026-12-03 18:00 |
| T010 | 行为验证与收尾 | 已完成 | 2026-12-03 18:00 |
| T011 | 修复区域过滤：`m.region` 是 `tabbit-cn` 而非 `cn`，导致两个标签 0 个模型 | 已完成 | 2026-12-03 18:00 |
| T012 | **修复渠道勾选框无效**：config 载体缺字段致写入被丢弃；改为 localStorage 为权威来源 | 已完成 | 2026-12-03 18:00 |

---

## T012 修复明细（本轮重点）

### 根因链（三层，缺一不可）

| # | 位置 | 问题 |
|---|---|---|
| 1 | bundle 的 `cordis.patch.yml` | `config:` 下只声明 `hidden` / `modelOrder` / `providerOrder`，没有 `disabledProviders` |
| 2 | live profile 的 `cordis.patch.yml` | 该插件的 config 行是 profile 初始化时写入的既成事实，不会因 bundle 更新自动补字段 |
| 3 | 代码默认 | 开关值只从 config 读、写 config；config 不认该字段 → 写入被静默丢弃 → 回读弹回 |

> 重要澄清：这**不是** `index.js` 里 `z.object` 少声明（那里已声明），也**不是** schemastery 丢弃未知字段（实测不丢）。带 `volatile()` 的字段依赖 config 行的种子值，行里没有该键就不算 schema 的一部分。

### 修法

1. **补声明**：bundle 的 `cordis.patch.yml` 增加 `disabledProviders: []`。
2. **补 live config**：`C:\Users\hhwxx\.dsh\profiles\desktop\cordis.patch.yml` 的该插件 config 行追加 `disabledProviders: []`，并把漏掉的 `tabbitCn` / `tabbitGlobal` 补进 `providerOrder`（备份：`.bak-before-disabledproviders-20261203-1630`）。
3. **换权威来源**：`localStorage` 键 `umc:disabled-providers:v1` 从"镜像"提升为"权威"：
   - `setPrefs`：**键存在就以它为准**（含空数组——空数组正好是"重新打开渠道"），只有键不存在才回落 config 值；
   - `toggleProvider`：先 `writeStoredChannels` + `setPrefs` + `setGroups` **立即生效**，再 `void persist(next, { keepOnFailure: true })` 尝试落库；
   - `persist` 在 `keepOnFailure` 下**不回滚**，改提示「已生效（本机保存）」。

### 验证（模拟 Host 拒写场景）

| 断言 | 结果 |
|---|---|
| 点击后 UI 中该渠道 enabled=false | OK |
| localStorage 记录 `["tabbitGlobal"]` | OK |
| 用 local 值重建后仍为关闭 | OK |
| 用 host 旧值重建会弹回 true（= 修复前的行为，对照证明） | 已复现 |
| 无存储键时所有渠道恢复开启（可重新打开） | OK |

4/4 断言通过。

### 为何不能只靠 config

`volatile()` 字段不保证持久化；而 config 行的补字段只能靠改 profile 文件。让 localStorage 做权威，才能做到「无论 Host 认不认，开关都立刻生效且重启后保留」。

## 未完成清单

- T006 的「提交/推送 GitHub + 更新 index.json source.commit」待确认。
- 本轮改动需**刷新页面**加载新 bundle 后由你确认界面行为。

## 风险与约束

- 只改自有插件，不改 `dsh-connect-tabbit`。
- 修改 live profile 配置前已备份 `.bak-before-disabledproviders-20261203-1630`。
- 文档类改动一律新建版本副本。
