# Tabbit 接入改造 · 待办清单 v1.0

> 新建日期：2026-12-03（北京时间 UTC+8）
> 背景：`dsh-connect-tabbit` v0.4.11 已装入 desktop profile，但自建的积分面板（credit-hud）与统一模型中心（unified-model-center）未收录 Tabbit，输入框旁无 Tabbit 连接状态胶囊。本清单按用户确认的方案 A 执行。
> 方案 A：在统一模型中心弹窗顶部新增 tabbit-cn / tabbit-global 两个连接标签，并在每个标签的模型列表顶部显示 Tabbit 连接状态（账号数/周期剩余额度/连接状态；签到接口为 POST 写操作，故只读面板不触发、不展示）；不新建插件，不改任何连接器源码。
> 统一截止时间（Deadline）：**2026-12-03 18:00**（用户 2026-12-03 确认）。
> 状态合法值：待处理 / 进行中 / 已完成 / 暂停 / 已暂停 / 已关闭。

---

## 任务清单

| 任务 ID | 任务描述 | 状态 | 截止时间 |
|---|---|---|---|
| T001 | 摸底核对：确认 Tabbit 插件只读路由（usage / models / accounts / checkin）的字段结构，确认两个自建包的源码/安装目录映射 | 已完成 | 2026-12-03 18:00 |
| T002 | 积分面板加 Tabbit：credit-hud 的 SOURCES 增加 tabbit-cn / tabbit-global 两行，读取 `/plugins/dsh-connect-tabbit/usage` 的 `regions[].credits[]`，展示订阅周期剩余额度百分比（Tabbit 额度非积分点）；同步 monorepo 与 profile 软链目标 | 已完成 | 2026-12-03 18:00 |
| T003 | 模型选择框加 Tabbit：unified-model-center 的 PROVIDERS 增加 tabbit-cn / tabbit-global 两列，读取 `/plugins/dsh-connect-tabbit/models` 的 `models[]`，按 region 分组，展示 usageMultiplier / 上下文 / 视觉标记；同步 monorepo 与 profile 软链目标 | 已完成 | 2026-12-03 18:00 |
| T004 | 输入框连接状态胶囊：按方案 A 在统一模型中心弹窗内为 Tabbit 两个连接标签增加连接状态行（账号数/周期剩余额度/连接状态，取自只读 usage 路由；签到接口为 POST 写操作故不读），不新建独立胶囊插件 | 已完成 | 2026-12-03 18:00 |
| T005 | 语法与落盘校验：4 份 client.js `node --check` 全通过、monorepo 与 profile 目录 hash 一致；Tabbit usage/models/accounts 路由实测 HTTP 200 且 real JSON 字段核对通过；Web GUI 401 无法匿名实测，记为验证限制 | 已完成 | 2026-12-03 18:00 |
| T006 | 版本与发布：CHANGELOG 已建新版本副本（credit-hud v0.2.0、umc v1.2.0），package.json 版本已就地升级并同步 profile 目标，index.json 版本号/描述已更新且 JSON 校验通过；提交/推送 GitHub 与更新 source.commit 为后续独立动作，本次未擅自执行（source.commit 仍为旧 SHA aec27ecc） | 已完成（发布动作待确认） | 2026-12-03 18:00 |

---

## 执行顺序与依赖

1. T001 → T002 → T003 → T004 → T005 → T006
2. T002/T003 均只改 browser 端 `client.js` 的常量数组 + 对应 locale 文案，宿主端无需改动。
3. T004 依赖 T003 的连接标签行改动，不产生新 bundle。
4. 改动落地目录：
   - monorepo 源码：`D:\obj\dsh-mod-sel\packages\credit-hud\client.js`、`D:\obj\dsh-mod-sel\packages\unified-model-center\client.js`
   - 实际生效目录（profile 软链目标）：`D:\obj\DHSws\_migrate\credit-hud\client.js`、`D:\obj\DHSws\dsh-unified-model-center\client.js`
   - 两处 hash 必须一致（改动后基线：credit-hud `41B7A5FA4497965A`，umc `1BB0905D7F8C55B7`）。

## 未完成清单（执行中逐条更新）

（无未完成项；T006 的「提交/推送 GitHub + 更新 source.commit」待用户确认后作为独立发布动作执行）

## 风险与约束

- 只改自有插件，不改 `dsh-connect-tabbit` 源码。
- 所有数据来自插件公开只读路由，不写账号/凭据、不发新请求到 Tabbit 官方。
- 若 usage 路由在用户未登录时返回 `regions[].available=false`，面板显示\"未登录\"或\"网关不可达\"，不臆造数字。
- 同一文件多处修改必须串行，改完回读验证。
- 文档类改动（本清单、CHANGELOG）一律新建版本副本，不覆盖原件。
