# Loomy 连接首次 API 交互慢：对比分析与优化方案

> 版本：v1.0 ｜ 日期：2026-12-01 ｜ 性质：**纯分析文档，未改任何代码**
> 需求来源：老韩反馈「调用 WorkBuddy 中的 API 速度都很快，只有使用 loomy 连接时，第一次和 API 模型交互就很慢」，要求对比差异并给出优化方案。

---

## 一、结论先行

| 问题 | 结论 |
|---|---|
| 差异到底在哪 | **不是同一个"网关"**：WorkBuddy 的自定义模型**直连**低延迟端点（阿里云 token-plan / 腾讯 tokenhub / Agnes，甚至 IP 直连），key 明文常驻内存；DSH 的 loomy-connect 借用 Loomy 桌面登录态，**必须经过讯飞网关 `loomyad.xunfei.cn`**，多一跳本地 loopback + 一次外网域名冷连接。 |
| 首次为什么特别慢 | 三个叠加因素：①**插件加载时用 `await` 强制做一次外网模型发现 `GET /v1/models`**（冷连接实测 813~1150ms，且无超时、无缓存）；②`loomyad` 域名冷 DNS 实测 **186ms**、首次 TLS 连接数百 ms（热连接后仅 22~71ms）；③pi-ai 的 `openai-completions.js` 进程内首次动态 import。 |
| 能不能优化 | **能，但要分层看**：插件侧可消除"启动阻塞"和"冷连接重复付出"（P0/P1 方案）；但 loomyad 端点自身冷连接 800ms+ 属于上游特性，插件代码无法消除——想达到 WorkBuddy 级别的速度，只有"换端点"这条路（见 P2 路线级方案）。 |
| 最推荐 | **P0-1 启动解耦 + P0-2 超时回落 + P1-1 显式连接复用三者配套**：解除启动阻塞，同时用显式 preconnect 接管原 `/v1/models` 附带的免费预热（否则极快首消息可能倒退）。凭据读取已是纯内存，**不是优化点**。 |

---

## 二、两条调用路径对比

### 2.1 WorkBuddy（快）

```
用户发消息
  → 直连 https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1（或 tokenhub / Agnes / IP 直连）
  → Bearer apiKey（明文，启动时读入内存常驻）
  → 首个 token
```

关键特征（均有本机文件系统证据）：
- 自定义模型配置 `C:\Users\hhwxx\.workbuddy\models.json`，3 条，**明文 apiKey + 直连 URL**，`useCustomProtocol=false`（OpenAI 兼容）。
- 启动 0.5s 内从缓存 `acc-product-config-v3-*.json` 发布 58~62 个模型；0.98~2.9s 完成 PAC 预热（`rule="DIRECT"`）。
- `http.proxy=""`、`proxySupport="off"`、`failover.json` 中 `proxyMode=DIRECT` —— **模型流量不经过本地代理**。
- 凭据常驻内存，无 token 交换、无认证握手。
- 端点本身快：实测 IP 直连端点 79~184ms，阿里云端点热连接 98~198ms。

### 2.2 DSH loomy-connect（首次慢）

```
DSH 用户发消息
  → pi-ai 客户端（首次还含 openai-completions.js 动态 import）
  → 本地 loopback shim http://127.0.0.1:<随机端口>/v1
  → 每次请求 await requestCredential()（凭据服务读快照）
  → fetch https://loomyad.xunfei.cn/api/v1/chat/completions（外网冷连接）
  → 首个 token
```

关键特征（源码证据）：
- `src/upstream.ts:4`：`LOOMY_API_BASE = 'https://loomyad.xunfei.cn/api/v1'` —— 唯一外网端点。
- `src/shim.ts:62-64`：进程内建 loopback HTTP 服务（随机端口）——多一跳本地 TCP。
- `src/shim.ts:89-92`：每请求 `await options.credential()` 后再 `client.chatStream(...)` ——凭据读取串在首 token 关键路径上。
- `src/index.ts:105-112`：快照优先（命中即返回，不读 LevelDB）；未命中才回落读 Loomy 的 LevelDB 登录缓存。
- `src/catalog.ts:176-178` + `src/index.ts:200,207`：**加载时 `await reapply()` 强制外网 GET `/v1/models`**，无超时、无缓存。

### 2.3 差异对照表

| 维度 | WorkBuddy | DSH loomy-connect | 影响 |
|---|---|---|---|
| 端点 | 直连阿里云/腾讯/Agnes/IP | 讯飞 `loomyad.xunfei.cn` | **端点本身差异最大**（冷 800ms+ vs 热 80~200ms） |
| 网关跳数 | 0（直连） | +1 本地 loopback | 本地 TCP，ms 级 |
| 凭据 | 明文 key 启动读入内存 | 每次 `await credential()`，快照命中为**纯内存 Map 查询**（微秒级）；未拉取快照才读 LevelDB | 快照命中时相当 |
| 模型列表 | 启动时从缓存发布，后台每小时刷新 | 加载时**同步 await** 外网 GET，无超时无缓存 | **首次阻塞风险** |
| 启动预热 | PAC prewarm + failover 健康探测常驻 | 无显式预热/健康探测（`/healthz` 仅被动端点，插件自己不调用）；但加载期 `/v1/models` 与 chat **同 origin**，undici 连接池共享，**间接预热了 TCP/TLS** | 首次仍暴露冷连接，但不是唯一因素 |
| 连接复用 | 多进程常驻（长连接未直接证实） | undici 默认 fetch 连接池，无显式 keepAlive 配置 | 首次无旧连接可复用 |
| 认证 | Bearer apiKey，无握手 | Bearer Loomy session，无握手 | 相当 |

---

## 三、首次慢的根因排序（附证据）

### #1 加载期强制外网模型发现（最大嫌疑）

- 证据：`src/index.ts:207` `await reapply()`；`:200` `await catalog.refreshFromApi(await requestCredential())`；`src/catalog.ts:177` `await new LoomyUpstreamClient().models(credential)`；`src/upstream.ts:15` 裸 `fetch(.../models)`。
- 该 GET **无 timeout、无缓存、无并发抑制**（5s 节流只对卡片手动 refresh 生效，`src/index.ts:160-168`）。
- 实测：清 DNS 后 `GET /v1/models` 三次为 **1072 / 1150 / 813ms**；DNS 热后 **267 → 57 → 22ms**。
- 表现：adapter 注册在 `reapply()` 之前（`:192` vs `:207`），若用户在加载完成前已经能看到模型并发出消息，首请求与这个 GET 竞争同一域名的 DNS/TLS；更常见的是"选模型/首次交互前明显卡一下"。
- **副作用（agent-1 复核）**：这个 GET 与 chat/completions 属同一 origin（`loomyad.xunfei.cn`），undici 全局 fetch 连接池共享——它**间接预热了后续 chat 的 TCP/TLS 连接**。所以 P0-1 把 `reapply()` 改为后台执行后，若用户几乎立刻发消息，可能失去这个"免费预热"；建议 P0-1 与 P1-1（显式连接复用/预热）一起做，或保留启动 GET 但解除对 adapter 的阻塞。

### #2 上游域名冷连接（DNS + TCP + TLS）

- 实测：`loomyad.xunfei.cn` DNS 解析 **186ms**（返回 114.118.75.245 / .244）；`chat/completions` 冷连接 **412ms**，热连接 **71ms**；`fetch` 冷 **267ms** vs 热 **22ms**；显式 keepAlive Agent 复用后 **11ms**。
- 这是"第一次慢、后面快"的经典特征——**后续调用复用了 DNS 缓存与 TCP/TLS 连接**。
- 该因素与 WorkBuddy 的差异不是"代码写错"，而是**端点不同**：WorkBuddy 的国内端点热连接 80~200ms，IP 直连甚至 79ms。

### #3 pi-ai 首次动态 import（进程一生一次）

- 证据：`src/adapter.ts:3` 引入 `openai-completions.lazy`；`pi-ai/dist/api/lazy.js:36-52` 首次使用才 `await import('./openai-completions.js')`（1000+ 行模块 + OpenAI SDK）。
- 本地耗时通常 <1s，但相对 WorkBuddy 官方 provider 是插件独有的首调用开销。

### #4 条件性：快照未拉取时每请求读 LevelDB

- 证据：`src/index.ts:108-111`，快照未命中才回落 `readLoomyCredentialFor()` → `readAllLoomyCredentials()` → `readdir + readFile` 全部 `.log/.ldb`（`src/auth.ts:141-152`、`src/leveldb.ts:69-74`）。
- **精确化（agent-1 复核）**：快照命中时凭据读取是**纯内存**——DSH 自带 `@deepseek-ai/dsh-credentials-local` 的 `readRecord()` 直接 `Promise.resolve(this.records.get(key))`（Map 在 init 时从 `.credentials.yaml` 加载，watcher 刷新），既不读 Loomy LevelDB 也不读 yaml；`listRecords()` 同样是内存 Map 展开。仅快照未命中才走磁盘。
- 本机 LevelDB 仅 0.08 MB（单个 3KB .log），实测 ms 级，不是当前瓶颈；但若 Loomy 长期运行日志膨胀，会影响每次请求。
- 0.4.0 的「拉取登录信息」快照机制已把凭据读取从"每请求读盘"变成"每请求内存查询"，**不是首请求慢的原因**。

### #5 条件性：浏览器卡片首屏

- 证据：`src/client/LoomyPluginCard.tsx:227-245` 展开即 GET status；`src/web-status.ts:86-122` 每次做 credential + accounts + snapshots + points 四项读取。
- 非 chat 首 token 路径，但会叠加"打开设置页/发第一条消息前卡"的体感。

---

## 四、优化方案

### P0｜快速收益（推荐先做，改动小、风险低）

**P0-1 启动解耦：模型发现不再阻塞 Provider 可用**
- 位置：`src/index.ts:189-208`（`shim.ready.then` 内）。
- 做法：先注册使用 `FALLBACK`（或上次缓存）catalog 的 adapter；把 `await reapply()` 改为后台 `void reapply()`（fire-and-forget + 错误日志），`reapply()` 完成后再调用 `loomy.invalidate()` 热替换模型列表。
- 效果：用户一进 DSH 就能选模型、发消息，不再等待外网 `/v1/models`；模型发现结果稍后自动补齐。
- 注意：`catalog.accept()` 是原地更新（`src/catalog.ts:169-174`），需在刷新完成后触发 `invalidate()`；加一个 in-flight promise 防止并发刷新竞态。

**P0-2 给模型发现加超时 + 缓存 + 快速回落**
- 位置：`src/upstream.ts:15`（`models()` 的 fetch）、`src/index.ts:195-206`（`reapply()`）。
- 做法：`fetch(..., { signal: AbortSignal.timeout(8000) })`；成功结果写入内存缓存并带短 TTL（如 5 分钟），超时/失败**立即**回落 `refreshFromFile()` → `FALLBACK`，不再等待默认超时。
- 效果：即使讯飞网关慢/挂起，启动也只等 8 秒上限（建议配合 P0-1 后实际上不阻塞用户）。

### P1｜中等改动（进一步抹平冷连接）

**P1-1 显式 HTTP 连接复用 + DNS 预热**
- 位置：`src/upstream.ts` 的 `fetch`。
- 做法：给 `fetch` 传统一 `dispatcher`（undici `Agent`，`keepAlive: true`、`connections`、`connect.timeout`），或对 `loomyad.xunfei.cn` 做启动期轻量 `preconnect`（一次无害 GET `/v1/models` 即已在 P0-1 的后台刷新中完成）。
- 收益：实测 keepAlive 复用后 11ms vs 冷 96ms——**后续请求**稳定受益；首次请求仍受上游冷连接物理限制。
- 与 P0-1 配套：解除启动阻塞后，需靠显式 preconnect/连接池接管原来 `/v1/models` 附带的"免费预热"，否则极快首消息可能反而变慢。

**P1-2 pi-ai 动态 import 预热**
- 位置：`src/index.ts` 的 `shim.ready.then`。
- 做法：`void import('@earendil-works/pi-ai/api/openai-completions.js')`（或构造一次空的 stream setup），把首请求的模块加载挪到启动期后台。

**P1-3 reapply 并发抑制**
- 位置：`src/index.ts:160-168,195-208`。
- 做法：把 5s 节流从"仅卡片 refresh 路径"扩展到所有触发源（启动 / settings onChange / 卡片 refresh），用单个 in-flight promise 合并重复调用，避免叠加外网请求。

### P2｜路线级（要达到 WorkBuddy 同级速度）

**P2-1 支持"自定义模型端点"（对标 WorkBuddy models.json）**
- 在 loomy-connect 增加一组可选配置：`baseUrl` + `apiKey` + 模型列表（OpenAI 兼容），走直连，不再经过 loomyad 和 Loomy 登录态。
- 效果：可填阿里云 token-plan / Agnes / 本地 IP 端点，实测这些端点热连接 80~200ms、IP 直连 79ms——**与 WorkBuddy 完全同一条快路径**。
- 代价：新增配置 UI 与凭据管理（可复用 DSH 凭据服务），工作量中等；属于功能增强而非 bug 修复。

**P2-2 凭据与卡片首屏减负（收益小）**
- 快照命中时 `readRecord()` 已是纯内存 Map 查询（微秒级），**再缓存收益极小、不值得做**；此项仅针对快照未命中（回落读 LevelDB）与卡片首屏 `accounts/snapshots/points` 四项读取：后者可延后到标签激活。

### 推荐落地顺序

1. **P0-1 + P0-2 + P1-1**（必须一起做）：解耦启动阻塞、给模型发现加超时回落，并用显式连接复用/preconnect 接管原 `/v1/models` 附带的免费预热——三者配套才能既"不卡启动"又"首消息不倒退"。
2. **P1-2 + P1-3**（建议）：抹平模块加载开销、抑制重复外网请求。
3. **P2-1**（按需）：若老韩希望 loomy 连接达到 WorkBuddy 的直连速度，这是唯一路线级方案——因为它换掉的是"讯飞网关"这个物理瓶颈，而不是插件代码。

---

## 五、实测数据附录（2026-12-01，本机北京时间 UTC+8）

| 项目 | 冷/首次 | 热/复用 | 备注 |
|---|---|---|---|
| `loomyad.xunfei.cn` DNS | 186ms | — | 114.118.75.245 / .244 |
| `GET /v1/models`（fetch） | 267ms | 57ms → 22ms | DNS/连接热后 |
| `POST /chat/completions` | 412ms | 71ms | 无有效凭据也测出连接成本 |
| `https.Agent` keepAlive | 96ms | 11ms → 33ms | 显式复用连接 |
| `GET /v1/models`（清 DNS 后） | 1072 / 1150 / 813ms | — | loomy 端点 |
| 同条件阿里云端点 | 2973ms | 98 / 198ms | 首次 401，热后快 |
| 同条件 Agnes 端点 | 1539ms | 576 / 1041ms | 401 |
| 同条件 Qwen IP 直连 | 184ms | 104 / 79ms | 无 DNS 解析 |
| Loomy LevelDB 目录 | 0.08 MB | — | 单文件 3KB，读盘非瓶颈 |
| DSH 凭据 store | 内存 Map | — | `readRecord()` = `this.records.get()` |

当前 DSH 状态路由实测：`status: signed-in, modelCount: 7`（说明启动时后台 `refreshFromApi` 已成功，catalog 非 FALLBACK 的 11）。

---

## 六、不确定项（诚实标注）

1. **未抓包验证真实首 token 时间**：本报告的耗时数据来自独立的 HTTP/DNS 探测，不是 DSH 会话内端到端埋点；"慢多少"的用户体感需埋点才能精确量化。
2. **WorkBuddy 的 HTTP 层 keep-alive 未直接证实**：日志只证明多进程常驻与 PAC 预热，未抓到模型请求级的连接复用证据（已标注为推测）。
3. **pi-ai 动态 import 的实际耗时未单独测量**：依据模块大小推断 <1s，标注为推测。
4. **讯飞网关服务端处理时间未知**：冷连接数据中包含了 DNS + TCP + TLS + 服务端处理，无法拆分。

---

*证据来源：monorepo `packages/loomy-connect/src/*`（auth / credentials / upstream / shim / adapter / catalog / web-status / LoomyPluginCard）、DSH `app.asar` 内 `pi-ai/dist/api/lazy.js` 与 `credentials-local`、`C:\Users\hhwxx\.workbuddy\{models.json,settings.json,failover.json,cache/,logs/}`、本机 DNS/TCP/TLS/HTTP 实测。*
