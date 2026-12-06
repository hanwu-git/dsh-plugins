# 模型中心限流健康检测设计规格（2026-12-06）

- 状态：设计已确认，待实现计划
- 作者：韩午 / DSH agent
- 目标插件：`@local/unified-model-center`（目标版本 1.4.0）
- 关联需求：豆包工作（DoubaoWork）调用经常"没做完就结束"、Loomy 对话偶发不通；需在模型勾选中心对限流模型作出提示。

## 1. 背景与现状

### 1.1 探查结论

1. **豆包连接器（`dsh-connect-doubao`）已有限流应对机制**：失败分类 `rate_limited` / `quota_exhausted`（均映射 HTTP 429）、错误码 `RISK_CHALLENGE` / `RATE_LIMIT`、`quota.windows[].resetsAt` 与 `startsOnUse`。
2. **豆包连接器暴露的只读端点**（loopback Origin 实测 200）：
   - `GET /plugins/dsh-connect-doubao/quota`：`{ ok, exhausted, windows[], available, fetchedAt }`
   - `GET /plugins/dsh-connect-doubao/stats`：`{ totals:{ requests, succeeded, failed }, byModel[], lastTurn }`
   - `GET /plugins/dsh-connect-doubao/catalog`：模型清单。
3. **豆包连接器没有 HTTP 探针端点**：只有 CLI `lib/cli-probe.js`（`probeAccount`），模型中心无法直接复用。
4. **"豆包工作"（DoubaoWork）不是 DSH 插件**，是本机客户端（`D:\Program Files\DoubaoWork\`），其额度靠 `DSHws/doubao-work-checkin.mjs` 签到；模型中心里 `doubao::person-*` 系列模型即由该账号提供。实测 `stats` 为 `requests:5, succeeded:0, failed:5`。
5. **Loomy 连接器（`dsh-loomy-connect`）**：
   - `GET /plugins/dsh-loomy-connect/status` 提供登录态、积分、模型清单、倍率。
   - 0.5.0 已在 status 路由新增 `POST { action:'test-chat', modelId? }`（`src/chat-test.ts`，30s 超时，返回首字延迟与回复片段），但**当前运行实例尚未重启加载该代码**。
6. **模型中心（`unified-model-center`）**：纯前端 bundle（`client.js`）定义 `PROVIDERS[]`（各渠道端点与解析），模型行渲染在 `renderRow`，已有 `umc-pill` 角标体系（rate / ctx / think / image / src）。Host 半（`index.js`）目前只有 `check-updates` 路由。

### 1.2 用户确认的范围与形态

| 决策点 | 结论 |
| --- | --- |
| 检测数据来源 | 两者结合：低成本端点自动预警 + 用户主动触发精确探针 |
| 覆盖连接器 | 豆包工作（`doubao` provider）+ Loomy（`loomy` provider） |
| 提示形态 | 仅模型行内角标 + 颜色，不做横幅、不做勾选二次确认 |
| 探针触发点 | 渠道分组头的「检测」按钮，作用于该渠道当前勾选的模型 |
| 恢复时间 | 角标显示恢复时间（如"限流中 · 约 2 小时后"） |
| 实现方案 | A：改动集中在模型中心一个插件，不改豆包/Loomy 连接器 |

## 2. 目标与非目标

### 目标
- 模型勾选中心里，`doubao` 与 `loomy` 两个渠道的模型行显示健康角标（正常 / 额度紧张 / 限流中）。
- 角标显示恢复时间，且标注"最近检测时间"，明确为瞬时观测。
- 低成本预警在打开模型中心 / 刷新模型时自动刷新并缓存；精确探针由用户点击分组头按钮触发。
- 不改豆包 / Loomy 连接器源码。

### 非目标
- 不做自动重试、自动换模型、自动签到。
- 不覆盖 Trae / Tabbit / WorkBuddy / Qoder 等其他渠道（留扩展结构，本版不接）。
- 不做顶部横幅、勾选二次确认。
- 不在角标显示积分数值或倍率（已有独立展示）。

## 3. 架构

在 `unified-model-center` 前端 bundle 内新增 health 子模块，分三层：

```
PROVIDERS[] ──(声明 health 配置)──> health 子模块
                                       │
          ┌────────────────────────────┼────────────────────────────┐
          │ 低成本预警 (自动)          │ 精确探针 (用户点击)         │ 缓存
          │ doubao: /quota + /stats    │ loomy: status POST test-chat│ 5 min
          │ loomy:  /status            │ doubao: 见 §4.3 取舍        │ TTL
          └────────────────────────────┴────────────────────────────┘
                                       │
                             模型行 umc-pill.health
```

### 3.1 数据结构

`PROVIDERS[]` 中 `doubao` 与 `loomy` 各增一个 `health` 字段：

```ts
type HealthConfig = {
  /** 低成本自动预警的只读端点 */
  signals: Array<{ path: string; method?: 'GET' | 'POST' }>
  /** 精确探针端点；不存在则为 undefined（本版豆包即如此） */
  probe?: { path: string; method: 'POST'; body: (modelId: string) => unknown }
}
```

health 子模块输出：

```ts
type ModelHealth =
  | { level: 'ok' }                                   // 正常
  | { level: 'warn'; reason: string }                  // 额度紧张/近期失败多
  | { level: 'bad'; reason: string; resetAt?: number } // 限流中，带恢复时间
  | { level: 'unknown' }                              // 未检测/端点不可用
```

渠道级健康：`Map<providerId, { level, checkedAt, resetAt?, perModel: Map<modelId, ModelHealth> }>`。

### 3.2 判定规则

**低成本预警（自动，仅渠道级）**
- `doubao`：`/quota.exhausted === true` → `bad`（若有 `windows[].resetsAt` 取最早的未来时间作 `resetAt`）；否则若 `/stats.totals.failed ≥ 3` 且 `succeeded === 0` → `warn`（"近期连续失败"）；否则 `ok`。
- `loomy`：`/status.status !== 'signed-in'` → `warn`（未登录）；否则 `ok`（Loomy 的 status 不含限流直接信号）。
- 端点不可达 → `unknown`，不报错、不打扰用户。

**精确探针（用户点击，模型级）**
- `loomy`：`POST /plugins/dsh-loomy-connect/status`，body `{ action:'test-chat', modelId }`。返回 `ok:true` → 该模型 `ok`；`ok:false` 且错误含 429/限流/风控关键词 → `bad`（`resetAt` 取响应中的恢复时间，无则按 30 分钟兜底并显示"未提供恢复时间"）；其他错误 → `warn`。
- `doubao`：**本版无 HTTP 探针端点**，分组头按钮点击时对 `doubao` 仅重新拉取 `/quota` + `/stats` 刷新渠道级预警，并在按钮旁提示"豆包渠道暂不支持单模型探针"。这是 A 方案"不改连接器"约束下的明确取舍。

### 3.3 缓存与刷新

- 渠道级预警缓存 5 分钟（TTL），打开模型中心或"重新拉取模型"时若缓存过期则刷新。
- 探针结果缓存 10 分钟，且仅在用户点击时更新。
- 所有请求带 loopback 同源凭据（fetch 默认 `credentials:'same-origin'`），无 token 进浏览器。

## 4. UI 改动

### 4.1 模型行角标

沿用 `renderRow` 的 `pills` 数组，在现有 pill 之后追加：

```ts
const h = healthOf(model) // providerId + modelId
if (h.level !== 'unknown') {
  pills.push(h('span', {
    className: 'umc-pill health ' + h.level,
    title: h.reason ? `${h.reason} · 最近检测 ${fmtTime(h.checkedAt)}` : `最近检测 ${fmtTime(h.checkedAt)}`,
  }, h.level === 'bad'
      ? `限流中${h.resetAt ? ' · ' + fmtReset(h.resetAt) : ' · 未提供恢复时间'}`
      : h.level === 'warn' ? '额度紧张' : '正常'))
}
```

颜色：`ok` 绿、`warn` 黄、`bad` 红；沿用 `umc-pill` 现有配色变量，新增 `.health.ok/.warn/.bad` 类到 bundle 内 `<style>`。

### 4.2 分组头检测按钮

在 `doubao` 与 `loomy` 渠道分组头增加一个小按钮「检测」，点击后：
- 对该渠道**当前勾选的模型**逐个发探针（串行，`loomy` 用 test-chat；`doubao` 退化为刷新只读端点）；
- 按钮显示"检测中…"，完成后显示"最近检测 HH:mm"；
- 单个探针 timeout 15s，失败不影响其他模型。

### 4.3 文案（locale/zh.json、en.json）

新增键：`health.probe`（检测）、`health.probing`（检测中…）、`health.checkedAt`（最近检测 {time}）、`health.ok`（正常）、`health.warn`（额度紧张）、`health.bad`（限流中）、`health.badReset`（限流中 · {reset}）、`health.badNoReset`（限流中 · 未提供恢复时间）、`health.noProbe`（豆包渠道暂不支持单模型探针，已刷新额度状态）、`health.reasonRecentFail`（近期连续失败）、`health.reasonExhausted`（额度已用尽）、`health.reasonSignedOut`（未登录）。

## 5. 错误处理与降级

- 任一只读端点 404 / 超时：对应渠道健康置 `unknown`，静默降级。
- 探针返回非 JSON / 结构不符：该模型置 `warn`，reason "检测响应异常"。
- `test-chat` 端点在旧版 Loomy 实例上返回 400：`doubao`/`loomy` 探针均置 `unknown`，不报错；提示用户升级 loomy-connect 至 0.5.0+。
- 所有探针串行，避免并发触发风控。

## 6. 测试策略

- 桩化 `fetch`，覆盖：
  1. `doubao /quota.exhausted=true` + `resetsAt` → `bad` + 恢复时间；
  2. `doubao /stats.failed≥3, succeeded=0` → `warn`；
  3. `loomy /status.status='signed-in'` → `ok`；
  4. `loomy test-chat` 返回 429 → `bad`；
  5. 端点 404 → `unknown` 且无异常抛出；
  6. 5 分钟 TTL 内不重复请求；
  7. 探针按钮仅对勾选模型发请求、串行、超时不阻塞；
  8. 响应中不含凭证。
- 手动验证：运行实例模型中心打开，`doubao` 渠道显示红色/黄色角标；点击「检测」后角标更新。
- 构建：`tsdown` 重新打包 `client.js`，`node --check` 通过。

## 7. 版本与发布

- 建议 `unified-model-center` 版本 1.4.0（新增功能，+0.1）。
- 发布遵循既有流程：源码提交 → 用新 HEAD 跑 `build-index.mjs` → 提交 `index.json` → push。
- profile link 指向 monorepo（`D:\obj\dsh-mod-sel\packages\unified-model-center`），改动自动生效（client bundle 需 DSH 重启/HMR 加载）。

## 8. 自审清单（写后检查）

- [x] 无 TBD / TODO
- [x] 各章节一致：架构 = §3，UI = §4，测试 = §6
- [x] 范围聚焦：仅模型中心插件，双渠道
- [x] 歧义已消除：豆包无 HTTP 探针端点，明确退化为只读预警（§3.2、§4.2）
