# 模型中心与积分浮窗对接 dsh-doubao-dock（豆包工作）设计规格（2026-12-08）

- 状态：设计已确认，随本文档直接进入实现（用户授权）
- 目标插件：`@local/unified-model-center` 1.4.0 → **1.5.0**；`@local/credit-hud` 0.2.1 → **0.3.0**
- 背景：用户已用第三方插件 `dsh-doubao-dock` v0.6.0（npm，Jensen0925）替换旧 `dsh-connect-doubao`。旧插件路由已 404，模型中心与积分浮窗的"豆包"渠道失效。doubao-dock 注册 provider `doubao`（显示名"豆包工作 · Doubao Work"），路由挂 `/plugins/dsh-doubao-dock/*`，全部 `auth:required`（浏览器同源带登录态可访问）。

## 1. 用户确认的决策

| 决策点 | 结论 |
| --- | --- |
| 模型数据源 | doubao-dock `GET /plugins/dsh-doubao-dock/state`（一次返回 models+quota+health） |
| 积分模板 | 主数值 `available`，`expiringSoon` 作"3 天内到期"列（与 trae/workbuddy 模板一致） |
| 渠道标识 | 渠道 id 保持 `doubao`（沿用已有开关/排序配置），标签改「豆包工作」 |
| 模型倍率 | doubao-dock `validateModels` 白名单剥掉了倍率字段，`/state` 无倍率 → 从豆包工作客户端本地缓存恢复：**Preferences 文件（主）→ 内置静态快照（兜底）** |

## 2. 倍率本地缓存通道（关键发现）

### 2.1 数据源验证（2026-12-08 实测本机）

豆包工作客户端 Preferences：`C:\Users\hhwxx\AppData\Local\DoubaoWork\User Data\Default\Preferences`

解析路径（与旧 dsh-connect-doubao 同构，纯 JSON 无需二进制解析）：

```
JSON.parse(Preferences).saman.local_storage_for_web["frontend-request-cache"]  // 内层是 JSON 字符串
  → 对每个 key 含 "BriefListRequestCache" 的缓存项：
      entry.data.modeSelectData.menuConfV2.model_list.item_list   // 或 menuConf.item_list
        → item: { model_item_key, name, tag_list[] }
```

实测 18 个模型全部带倍率：自动=小额免费、豆包 2.1 Lite=限时优惠 0.01x、豆包 2.1 Pro=0.65x、DeepSeek V4.1 Flash=限时优惠 0.01x、GLM 5.4=新上线 0.80x、Qwen 4 Max=新上线 0.47x、Kimi K3.1 Pro=0.95x、Kimi K3.1 Pro 高速=1.44x、Kimi K3=1.48x、GLM 5.3=0.80x、GLM 5.3 Flash=0.08x、DeepSeek V4 Pro=0.46x、Qwen 3.8 Max=0.74x、Qwen 3.8 Flash=0.05x 等。文件随客户端菜单刷新实时重写（实测 mtime 当日上午）。

### 2.2 倍率规则（移植自旧插件 `rateOf`）

`tag_list` 首个非空 `text` 原样展示；`kind` 判定：纯 `^[\d.]+x$` → `ratio`（实心倍率样式），否则 → `promo`（"限时优惠 0.01x"/"新上线 0.80x"/"小额免费"等，虚线优惠样式）。

### 2.3 关联键

umc 前端把倍率合并进 doubao-dock 模型行：**`ModelConfig.modelItemKey` ↔ `item_list[].model_item_key`** 精确匹配；对不上的（如 doubao-dock 合成的 `image-gen` 生图入口）倍率留空，不做名称模糊匹配（避免错配）。

## 3. 架构与数据流

```
豆包工作客户端本地缓存
  Preferences: saman.local_storage_for_web['frontend-request-cache']
    └─ BriefListRequestCache → item_list[]{ model_item_key, name, tag_list }
                                       │
dsh-doubao-dock  GET /plugins/dsh-doubao-dock/state  (浏览器同源, auth:required)
  └─ DockState { activeAccountId, models[], quota{acct:QuotaSummary}, health{acct:Health} }
       │                              │
       │  umc client                  │  umc host (新增只读路由)
       │  ├─ parse models[] → 模型行   │  GET /plugins/unified-model-center/doubao-rates
       │  │    └─ merge rates ←───────┤  ├─ 主: Preferences 解析 (TTL 10min)
       │  ├─ health[active].state     │  └─ 兜底: 内置静态快照 (截至 2026-12-08)
       │  └─ 限流角标 (rate_limited)   │
       └─ credit-hud client
            └─ adapt quota[active] → available 主值 + expiringSoon 到期列
```

两个浏览器 bundle（umc、credit-hud）各自 fetch `/state`，各自 TTL 缓存，互不耦合；倍率路由仅 umc 使用。

## 4. unified-model-center 改动

### 4.1 client.js — PROVIDERS `doubao` 项

- `label`: `'豆包'` → `'豆包工作'`；`path`/`refreshPath` → `/plugins/dsh-doubao-dock/state`；`refreshMethod: 'GET'`。
- `parse(j)`：入参为 `DockState`。
  - `models = (j.models || [])`，映射：`id`/`name`、`ctx: m.contextWindow`、`image: !!m.images`、`effort: (m.reasoningLevels||[]).map(l=>l.id)`（空→null）、`badge: m.subscriptionRequired ? '订阅专享' : (m.badge||null)`、`rate: null`（先留空，倍率由 4.3 合并填充）、`promo: false`。
  - 只取 `enabled !== false` 的模型（尊重插件内开关）。

### 4.2 client.js — 健康检测（限流角标）

`loadHealthChannel('doubao')` 改为读 `/state`：
- `state.health[state.activeAccountId].state`：`rate_limited` → `{level:'bad', reason:'rateLimited'}`（Health.checkedAt 为检测时刻；无恢复时间则显示"未提供恢复时间"）；`credentials`/`network`/`error` → `{level:'warn', reason:'recentFail'}`；`available` → `{level:'ok'}`；无 health 记录 → `{level:'ok'}`。
- `/state` 请求失败（401/404/超时）→ `{level:'unknown'}` 静默降级。
- 探针按钮（渠道级）：点击后重读 `/state` 刷新，保持 1.4.0 的"豆包无单模型探针"取舍，提示文案更新为"已刷新豆包工作状态"。

### 4.3 client.js — 倍率合并

新增模块级 `ensureDoubaoRates(force)`：
- fetch `/plugins/unified-model-center/doubao-rates`，TTL 10 分钟，失败静默（rates 视为空 Map）。
- `PROVIDERS.doubao.parse` 完成后（或渲染前）按 `modelItemKey` 填 `model.rate = rates[key].text`、`model.promo = rates[key].kind === 'promo'`。
- 数据结构：`doubaoRates = { map: Map<key,{text,kind}>, at }`。

### 4.4 index.js — host 路由 `doubao-rates`

- 路由：`GET /plugins/unified-model-center/doubao-rates`，复用现有 `isLoopback` 防护与 `json()` 输出。
- 解析函数 `readDoubaoRates()`（宿主侧，node:fs）：
  1. 候选目录：`%LOCALAPPDATA%\DoubaoWork\User Data`（存在性检查），读 `Default/Preferences`；将来 doubao 桌面版如恢复同名结构可扩展候选。
  2. 按 2.1 路径解析 `item_list`，输出 `{ key, name, text, kind }[]`。
  3. Preferences 不可读/结构缺失 → 返回内置静态快照 `DOUBAO_RATES_SNAPSHOT`（18 条，`asOf: '2026-12-08'`，来源标注 `snapshot`）；Preferences 成功 → 来源 `live`。
- 响应：`{ ok, source: 'live'|'snapshot', asOf?, rates: [{key,name,text,kind}], fetchedAt }`。
- TTL：进程内缓存 10 分钟（与旧插件 DISCOVERY_TTL_MS 一致）。
- 永不抛出：任何异常 → `{ ok:false, rates: [] }` 由前端按空处理。

### 4.5 文案

zh/en 增加：`healthNoProbe` 文案更新为豆包工作版（"豆包工作渠道无单模型探针，已刷新渠道状态"）；倍率来源提示 `rateFromCache`（"倍率来自豆包工作客户端本地缓存"）/ `rateFromSnapshot`（"倍率为内置快照（{date}），仅供参考"）——放模型行 title。

## 5. credit-hud 改动（client.js SOURCES `doubao`）

- `url`: `/plugins/dsh-connect-doubao/quota?region=cn` → `/plugins/dsh-doubao-dock/state`。
- `adapt(json)`：
  - `state.activeAccountId` 取当前账号 `quota`（无 active 则取 `Object.values(state.quota)[0]`；都无 → `{value:null, detailKey:'signedOut', state:'warn'}`）。
  - 主数值 `available`（缺省回退 `windows[]` 各 `remaining` 求和）。
  - `expiring: expiringSoon`；`expiryAtMs: windows[] 中 3 天内最早 resetAt`（ISO 字符串 parse 为 ms）。
  - 详情：`planName` + 首个 window 的 `used/total`（有则显示）。
- 状态沿用现有 ok/warn/off 语义；`labelKey: 'srcDoubao'` 文案改「豆包工作」。

## 6. 错误处理与降级

| 场景 | 行为 |
| --- | --- |
| `/state` 401（未登录 DSH）| 渠道显示"未登录"，健康 unknown，静默 |
| `/state` 404（插件未装）| 同上 |
| 倍率路由 500/空 | 倍率留空，不影响模型/积分展示 |
| Preferences 缺失/结构变化 | 回落静态快照并在响应标注 `source:'snapshot'` |
| quota 字段缺失 | 逐字段防守卫，null 不影响其他字段 |

## 7. 测试策略

1. **离线验证脚本**（umc + credit-hud 各一）：桩 `/state`（正常/限流/多账号/缺字段/401 五场景）断言模型解析、健康分级、积分数值；桩倍率路由断言合并逻辑与 promo 样式判定。
2. **真实缓存解析验证**：对真机 `Preferences` 跑解析函数，断言 ≥14 个模型且含 `person-kimi-k3-1-pro-261111 → 0.95x`。
3. **语法检查**：`node --check` 两个 bundle 与 host。
4. **live 同步**：umc → `D:\obj\DHSws\dsh-unified-model-center`，credit-hud → 实际 link 目录（实现时核实），SHA256 比对一致。

## 8. 版本与发布

- umc `1.5.0`、credit-hud `0.3.0`，各补 CHANGELOG。
- 发布流程：提交源码 → 新 HEAD 跑 `scripts/build-index.mjs` → 提交 `index.json` → push → GitHub API 验证。
- 运行实例需重启加载新 bundle（无 dev:web watcher）。

## 9. 自审清单

- [x] 无 TBD/占位符
- [x] 倍率来源优先级明确：Preferences(live) → 静态快照 → 无
- [x] 关联键唯一：model_item_key，不模糊匹配
- [x] 两个 bundle 解耦，各自缓存
- [x] 静态快照带 asOf 日期，快照数据仅兜底不冒充实时
