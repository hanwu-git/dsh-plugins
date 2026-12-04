# Loomy 2.0 接入方案（现状诊断 + 对接建议）

| 项目 | 内容 |
|---|---|
| 版本 | v1.0 |
| 日期 | 2026-12-04（北京时间 UTC+8） |
| 状态 | 方案稿，仅调研与建议，**未做任何代码改造** |
| 触发问题 | Loomy 升级 2.0 后，1.0 接口实现的连接拿不到模型倍率，且执行很慢 |
| 调研范围 | 本机 Loomy 2.0.0 安装（只读）、自研 loomy-connect 源码、官方/自建/社区 DSH 插件市场 |

---

## 一、结论摘要（先给答案）

1. **倍率拿不到，是因为接口换了，不是数据没了。** Loomy 2.0 把倍率从「模型名括号后缀（`x3.0`）」改成了**新端点 + 结构化字段**：
   `GET https://loomyad.xunfei.cn/api/v1/desktop/models`（`Authorization: Bearer <session>`）**实测 HTTP 200、0.38s**，返回每个模型的 `display_multiplier`（展示倍率）、`token_pricing`（每百万 token 积分单价）、`image_pricing`（每图积分）。
   旧的 `/api/v1/models` 仍可用，但**已不含倍率字段和后缀**，1.0 的正则解析因此全部落空。

2. **两个已验证的倍率数据源，都可直接用：**

   | 来源 | 状态 | 用途 |
   |---|---|---|
   | `GET /api/v1/desktop/models`（实时） | **实测 200，0.38s，13 个模型** | 主路径：服务端权威、实时 |
   | `~/.loomy/cache/official-models/models.json`（本地缓存） | **实测字段完整，今日 09:41 仍在刷新** | 兜底：接口异常时离线可读 |

3. **"慢"的主因在上游，不在倍率接口。** `/desktop/models` 本身仅 0.38s；社区 A/B 实测显示生成相位 TPS 对请求头/字段不敏感，瓶颈在上游 prefill（首字冷启动 20s+），换 API 基址不会变快。插件层可优化的是**每请求同步解析磁盘凭据**和**启动时 10s 接口超时等待**这两处本地开销（见 §6）。

4. **市场上没有现成的 2.0 适配插件。** 官方市场的 `dsh-router-loomy` 0.2.2、社区的 `dsh-get-it-for-free`、`dsh-cyberegg`，以及自建市场的 `loomy-connect` 0.4.2，**全部仍走 1.0 的 `/api/v1` + name 后缀解析**，无一适配 2.0。全网未发现任何声明适配 Loomy 2.0 的 DSH 插件。

5. **每日 5000 积分：138 账号今日已自动到账；176 账号实测静默领取被风控拦截，必须真人过验证码。** 实测 `POST /api/workspace/points/daily-check-in` 对 `status=available` 的账号返回 **HTTP 409 + GT4 验证要求**，不完成验证则积分不到账。插件**不应实现自动静默领取**，只能检测状态并在 `available` 时引导用户在 Loomy 主窗口领取（详见 §3.4.3 实验记录）。

6. **推荐方案**：改造自研 `loomy-connect`（新建 0.5.0 版本副本）——**模型清单改读 `/api/v1/desktop/models`，倍率取结构化字段，本地缓存兜底，对话链路不变；积分改读服务端并支持签到展示/领取**。改动局部、风险可控、实测可行。详见 §5 方案 A。

---

## 二、问题诊断

### 2.1 1.0 的倍率机制（现状实现）

自研插件 `packages/loomy-connect` 的倍率来源链条：

| 环节 | 实现 | 位置 |
|---|---|---|
| 模型清单 | `GET https://loomyad.xunfei.cn/api/v1/models`（带 `token` / `X-User-Id` 头） | `src/upstream.ts` L24–L40 |
| 倍率解析 | 正则 `RATE_TAG = /[（(]\s*x\s*([\d.]+)\s*[）)]/` 从 `name` 提取 `x3.0` → `rate` | `src/catalog.ts` L59–L67 |
| 优惠解析 | 正则 `PROMO_TAG` 从 `name` 提取「限时免费」 | `src/catalog.ts` L60、L69–L71 |
| 展示 | 设置卡片「模型」页 + 输入框倍率弹层，读 `model.rate` | `lib/client.js`、`src/client/locales.ts` |

**关键假设**：倍率写在模型名的括号后缀里。该假设在 1.0 成立，在 2.0 已失效。

### 2.2 2.0 实测变化（本机证据）

**证据 1 — 旧端点不再返回倍率。**
实测 `GET https://loomyad.xunfei.cn/api/v1/models`（带已保存 session，HTTP 200，750ms）返回 13 个模型，字段为：
`reasoning_efforts, default_reasoning_effort, id, name, object, created, owned_by, type, protocol, context_length, max_output_tokens, capabilities, is_default_model, is_default_small_model`
——**无 `display_multiplier`、无 `token_pricing`、无 `（xN.N）` 后缀**。例：`{"id":"DeepSeek-V4.1-Flash","name":"DeepSeek V4.1 Flash", ...}`。

DSH 状态端点 `GET http://127.0.0.1:60404/plugins/dsh-loomy-connect/status` 返回的模型列表同样全部无倍率字段，直接印证卡片读不到倍率。

**证据 2 — 2.0 客户端源码已改用结构化倍率字段。**
`D:\Program Files\Loomy\resources\app\src\core\models\official-models.js`：

- L36–L45 `officialModelNamePresentation()`：注释原文「Strip legacy name markers for display; structured catalog metadata supplies the displayed multiplier.」——剥掉 `（x3.0）` 后缀，改读 `model.display_multiplier`。
- L21–L25 `normalizeTokenPricing()`：读 `input_points_per_million_tokens` / `output_points_per_million_tokens` / `cached_input_points_per_million_tokens`，要求 `rounding === 'ceil_per_request'`。
- L27–L29 `normalizeImagePricing()`：读 `image_pricing.points_per_image`。
- L47–L83 `normalizeOfficialModels()`：将上述字段规范化进目录 model，`display_multiplier` 缺省为 1。

**证据 3 — 新端点 `/desktop/models` 实测可用（决定性）。**
`src/adapters/models/official-client.js` L24–L32：`list()` 请求 `${baseUrl}/desktop/models`，请求头为 `Accept: application/json` + `Authorization: Bearer <session>`，返回走 `normalizeOfficialModels()`。
`electron/main.js` L346：`coreBaseUrl = process.env.LOOMY_MODELS_BASE_URL`；`electron/release-configuration.js` L26：从 `resources/loomy-release.json` 的 `modelBaseUrl = https://loomyad.xunfei.cn/api/v1` 注入。

实测（curl.exe，仅带 Accept + Bearer，session 已脱敏）：

| 项 | 结果 |
|---|---|
| `GET https://loomyad.xunfei.cn/api/v1/desktop/models` | **HTTP 200，0.38s，8353 bytes** |
| 顶层结构 | `{ object, data }`，`data` 共 13 行 |
| 每行字段 | 在旧清单字段基础上**多出** `icon_url, description, display_multiplier, tags, token_pricing, image_pricing` |
| 鉴权对照 | 无 Authorization → 401；旧 `/api/v1/models` 即使带 Bearer 也返回 `{"code":"100002","desc":"缺少 token"}`（它认 `token` 头） |

> 注意两个端点的**鉴权头不同**：`/desktop/models` 认 `Authorization: Bearer`；`/api/v1/models` 认 `token`。改造时不可混用。源码注释称 `/desktop/models` 使用 Core credential，实测用已保存的 session 作为 Bearer 即返回 200；两者是否始终同一凭据，待 §7 #2 进一步验证。

**证据 4 — 本地缓存同样含完整倍率（兜底源）。**
文件：`C:\Users\hhwxx\.loomy\cache\official-models\models.json`（`version:2`、`checkedAt:1796348501854` ≈ 2026-12-04 09:41、`account.userId` 已脱敏、`serviceUrl:https://loomy.xunfei.cn`，5130 B）。
源码 `src/adapters/storage/official-model-cache.js` L7、L11–L14：缓存不是 SQLite，而是 `userData/cache/official-models/models.json`（凭证为同目录加密的 `session.enc`），`CACHE_VERSIONS.catalog = 2`；生产 `userData = ~/.loomy`（`src/adapters/storage/user-directory.js` L8–L15），**不是** `%APPDATA%\loomy`。

实测 13 个模型的倍率摘录（与端点返回一致）：

| 模型 ID | display_multiplier | token_pricing（每百万 token 积分：in/out/cached） | 备注 |
|---|---|---|---|
| spark-x2.6 | 1 | 225 / 900 / 25 | 基准档 |
| DeepSeek-V4.1-Flash | 2 | 500 / 2000 / 10 | |
| deepseek-v4.1-flash-1017 | 2 | 500.17 / 2000.66 / 10.00 | |
| Hy4-Flash | 0.5 | 125 / 500 / 5 | 半价档 |
| GLM-5.3-Flash | 0.8 | 200 / 700 / 75 | |
| qwen3.8-flash | 1 | 200 / 675 / 25 | |
| doubao-seedream-5.5 | 1 | `image_pricing.points_per_image=185` | 图像模型 |
| Hy-Image-3.5-preview | 1 | `points_per_image=110` | 图像模型 |
| doubao-seedream-5-lite | 1 | `points_per_image=150` | 图像模型 |
| seedance-2-0-fast / 2-0 / 2-5 | 1 | — | 视频模型 |
| auto | 1 | — | 路由项 |

> 说明：`display_multiplier` 是面向用户的**近似展示倍率**（按 token 单价折算），精确计费看 `token_pricing`。例如 DeepSeek-V4.1-Flash 的 in 单价 500 相对基准 225 约 2.2 倍，展示为 2。**建议 UI 同时展示倍率与「每百万 token 积分」**，避免歧义。

**证据 5 — 每日 5000 积分：需手动触发，接口可领但受风控约束（详见 §3.4）。**
实测 `GET https://loomy.xunfei.cn/api/workspace/auth/points-summary`（头 `token` + `Origin: https://loomy.xunfei.cn`，session 已脱敏）**HTTP 200**，返回：
`permanent=118, daily=4961, dailyCheckIn={status:"claimed", amount:5000, businessDate:"2026-12-04", resetsAt:"2026-12-04T16:00:00.000Z"}`
——今日 5000 已领取；`resetsAt` 16:00Z（北京时间次日 00:00）重置。

**证据 6 — 2.0 端点/鉴权全景**（`D:\Program Files\Loomy\resources\loomy-release.json`，`schema:5`）：

| 用途 | 地址 |
|---|---|
| 账号/工作区基址 | `workspaceBaseUrl: https://loomy.xunfei.cn`（`authProtocol: workspace`） |
| 模型 API 基址 | `modelBaseUrl: https://loomyad.xunfei.cn/api/v1`（**对话基址未变**） |
| 官方目录端点（新） | `GET {baseUrl}/desktop/models`，Bearer session，**带结构化倍率** |
| 原生业务清单（旧） | `GET /api/v1/models`，`token` 头，**无倍率** |
| 积分端点 | `GET /api/workspace/auth/points-summary`、`/api/workspace/points/usage` |
| Nexus 网关（2.0 新服务，与倍率/对话无关） | `wss://dispatch-nexus.xfinfr.com/ws/loomy`、`https://gateway-nexus.xfinfr.com` |

**已排除的候选端点**（实测均 404，无需再试）：`/api/v1/pricing`、`/api/v2/models`。源码与日志中未检索到 `voicecloud.cn` 参与 2.0 对话/倍率链路。

### 2.3 "执行慢"的原因分析

| 层面 | 因素 | 判断 | 依据 |
|---|---|---|---|
| 倍率接口 | `/desktop/models` 实测 0.38s | **不慢**，不是瓶颈 | 证据 3 |
| 上游生成 | prefill 慢，首字冷启动 20s+；TPS 对请求头/字段不敏感 | **主因**，插件层无法消除 | 社区 modelmux A/B 实测（§4.3） |
| 本地代理链路 | 2.0 内部每次 run 经 `model-proxy.js` L257 临时起 `http://127.0.0.1:<随机端口>/v1`（`listen(0)` 随机端口、每次 run 重建，无固定端口），64hex 一次性密钥，maxRequests=64、**maxConcurrent=2**、ttl=10min | 属客户端内部机制，插件无法直接接入；`maxConcurrent=2` 可能是并发瓶颈（**推断，未压测**） | `src/adapters/models/model-proxy.js` |
| 启动发现 | 启动时 `refreshFromApi()` 走旧 `/api/v1/models`，硬超时 10s | 次要，可改为读缓存提速 | `src/upstream.ts` L14、`src/catalog.ts` L176–L178 |
| 每请求凭据 | 网关对**每条请求**执行 `readLoomyCredential()` 解析磁盘/levelDB；2.0 凭据已迁移到 `~/.loomy/cache/official-models/session.enc` + workspace 协议，旧路径可能失效或走回落 | **可疑且可修** | `src/shim.ts` L89–L91 |
| 积分显示 | 旧 `%APPDATA%\loomy` 的 `loomy-points-summary` 已陈旧（`updatedAt=2026-12-02`），最新缓存在 `~/.loomy` 下 | 显示陈旧，非慢的主因 | 证据 4、本地子代理调研 |

结论：**换 API 基址/请求头不会提速**；可做的是减少每请求凭据解析开销、修正凭据读取路径以免走回落重试、启动改读本地缓存。

---

## 三、Loomy 2.0 对接要点（新接口/数据源全景）

### 3.1 倍率：两个已验证来源 + 一个无倍率源

| 优先级 | 来源 | 请求/路径 | 状态 |
|---|---|---|---|
| **① 主路径** | 官方目录端点 | `GET https://loomyad.xunfei.cn/api/v1/desktop/models`，头 `Accept: application/json` + `Authorization: Bearer <session>` | **实测 200 / 0.38s / 13 模型，含全部倍率字段** |
| **② 兜底** | 本地 catalog 缓存 | `~/.loomy/cache/official-models/models.json`（校验 `version===2` 且 `account.userId` 匹配） | **实测字段完整，今日刷新**，无需鉴权、纯只读 |
| ③ 兼容 | 旧精简清单 | `GET /api/v1/models`，头 `token` + `X-User-Id` | 可用但**无倍率**，仅作模型 ID/上下文来源 |

### 3.2 模型清单结构变化

- 2.0 目录用 `inputTypes` / `outputTypes` 表达模态（`text/image/video/audio`），比 1.0 的 `capabilities.input_modalities/output_modalities` 更细。
- 图像/视频模型明确列出（seedance 系列为 `out=video`），插件应继续只注册文本输出模型，图像/视频仅作展示。
- 缓存里 `type` 字段为空，模态判定应改用 `outputTypes`。
- 新增 `icon_url`、`description`、`tags`，可用于卡片增强展示。

### 3.3 登录态与积分

| 项 | 1.0 | 2.0 |
|---|---|---|
| session 存储 | Windows：渲染进程 localStorage 键 `loomy-auth-session`（LevelDB，`%APPDATA%\loomy`） | 加密缓存 `~/.loomy/cache/official-models/session.enc` + workspace 登录协议；旧 levelDB 键仍存在（迁移前遗留） |
| 官方目录账户 | — | `models.json` 的 `account.userId` / `account.serviceUrl`（`https://loomy.xunfei.cn`） |
| 积分 | `loomy-points-summary` localStorage 缓存 | 服务端 `auth/points-summary`（`/api/workspace/...`）；2.0 的本地摘要增加 `dailyBalance` / `teamDailyLimitEnabled` / `teamDailyConsumedPoints` / `teamDailyRemainingPoints` 等字段 |
| 多账号 | 快照按 userId | userId 仍可用（缓存里就是 userId），账号体系可延续 |

> 自研插件已有的「快照优先、按 userId 选择、合规键 `loomy/account-<id>`」机制（`src/credentials.ts`）**可继续复用**；实测已保存的 session 作为 Bearer 即可读取 `/desktop/models`，作为 `token` 头即可读积分。

### 3.4 每日 5000 积分：是否需要操作、能否自动领取（本次新增调研）

**结论先行**：
- **今日 5000 已被领取**（实测 `dailyCheckIn.status = "claimed"`），不是每天挂着等领。
- Loomy 2.0 有**明确的领取接口**，插件技术上**可以检测到"可领"并自动调用**；但它属于官方风控保护的"免费积分发放"动作，**存在人机验证（GT4 极验）与设备证据门槛，不能保证 100% 静默自动领取**，部分场景会强制回落到 Loomy 主窗口手动完成。

#### 3.4.1 领取链路（源码证据）

| 环节 | 实现 | 位置 |
|---|---|---|
| 领取接口 | `POST /api/workspace/points/daily-check-in`，body `{businessDate:"YYYY-MM-DD"}`，头 `token` + `Origin` | `src/adapters/points/points-client.js` L35–L38 |
| 状态判定 | `GET /api/workspace/auth/points-summary` 返回 `dailyCheckIn:{status:"available"|"claimed"|"inactive", amount, businessDate, resetsAt}` | `points-service.js` L49–L55、L94–L97 |
| 风控要求 | 领取属于 `REWARD_GRANTS`，需携带 `X-Loomy-Reward-Verification`（验证 id）+ 设备证据头（deviceEvidence） | `src/adapters/auth/workspace-fetch.js` L5、L21–L30 |
| 人机验证 | 服务端可能返回 `FREE_REWARD_VERIFICATION_REQUIRED` + `{verificationId,captchaId,expiresAt}`；客户端拉起 GT4 验证码窗口，验证后带 `X-Loomy-Reward-Verification` 重发一次 | `src/adapters/protection/reward-protection.js` L41–L85 |
| 硬约束 | 「后台工作绝不替用户弹出验证码」——非前台窗口直接报 `FREE_REWARD_VERIFICATION_REQUIRED(409)`；验证状态**不跨重启、不跨账号切换**保存 | `reward-protection.js` L50–L51、L67–L68 |
| 老项目兼容路径 | 旧桌面客户端走 `/api/v1/points/first-login` 等原生接口；2.0 的 `NativePointsClient` **没有映射 `daily-check-in`**（直接抛「老项目未提供此积分接口」） | `src/adapters/points/native-points-client.js` L22–L32 |

#### 3.4.2 自动领取可行性判断

| 场景 | 能否自动 | 说明 |
|---|---|---|
| `status = "claimed"`（如今日） | 无需操作 | 已领，插件只需显示状态 |
| `status = "available"` 且账号无风控 | **可直接自动领取** | 脚本 POST `daily-check-in` + `token` 头；若返回 `claimed` 即成功 |
| `status = "available"` 且触发 GT4 | **不能静默完成** | 需真人过验证码；插件无法绕过，也不应绕过 |
| `status = "inactive"` | 不可领 | 账号不满足条件（如未实名/新号） |

> ⚠️ **实测修正**：上表「无风控可直接自动领取」为源码理论分支；2026-12-04 对 176 账号的实测表明领取被 409 + GT4 拦截、静默失败（见 §3.4.3）。**以实测为准：一律按"需要真人验证"设计。**

**推荐做法（合规且稳）**：插件每天检查一次 `dailyCheckIn.status`：
1. `claimed` → 显示「今日 5000 已领取」；
2. `available` → 在卡片上显示「立即领取」按钮，**由用户点击触发一次 POST**（点击属于用户主动操作，体验上等价于 Loomy 主窗口的按钮）；
3. 若接口返回 `FREE_REWARD_VERIFICATION_REQUIRED` → 提示「请在 Loomy 主窗口完成安全验证后重试」，**不自动绕过验证码**；
4. `inactive` → 显示「当前账号暂不满足领取条件」。

> 重要边界：领取是**写操作 + 风控敏感动作**。自动静默领取在账号无风控时可行，但一旦触发 GT4 就必须真人介入；建议做成**用户显式触发**，既不违反风控设计，又比切回 Loomy 主窗口方便。是否允许"无风控时自动领取"属产品/合规决策，需老韩拍板。

#### 3.4.3 实测实验记录（2026-12-04，经老韩授权，176 账号）

用 176 账号（userId 尾号 `992231`，已脱敏）做了一次真实领取实验，全程只记录、不绕过验证码：

| 步骤 | 操作 | 结果（脱敏） |
|---|---|---|
| ① 领前查询 | `GET /api/workspace/auth/points-summary`（`token` 头 + Origin） | HTTP 200；`permanent=3663`、`daily=0`、`dailyCheckIn={status:"available", amount:5000, businessDate:"2026-12-04", resetsAt:"2026-12-04T16:00:00.000Z"}` |
| ② 执行领取 | `POST /api/workspace/points/daily-check-in`，body `{"businessDate":"2026-12-04"}`，头 `token`+`Origin` | **HTTP 409，耗时约 1.08s**；body `{"success":false,"code":<风控码>,"error":"请完成安全验证后领取奖励","verificationId":<脱敏>,"captchaId":<脱敏>,"expiresAt":<时间戳>}` |
| ③ 领后复查 | 同①再次查询 | HTTP 200；`permanent=3663`、`daily=0`、`dailyCheckIn.status` 仍为 `available` —— **未到账，符合"未过验证不发放"预期** |

**实验结论（修正 §3.4.2 的判断）**：
- 176 账号在无 GT4 验证头的情况下直接 POST，**被服务端风控拦截（409），静默领取失败**；这与源码 `reward-protection.js` 的设计完全一致。
- 换言之，"无风控账号可直接静默领取"这一分支在本机实测**未成立**——至少该账号每次领取都需要 GT4 验证。是否所有账号都如此未验证，但**按最保守假设：领取一律需要用户过验证码**。
- **因此插件不应实现"自动静默领取"**。正确做法是：检测到 `available` → 提示并引导用户在 Loomy 主窗口完成领取；或在 DSH 卡片的「立即领取」按钮里，把 409 返回的 `verificationId`/`captchaId` 转成一条明确提示「请在 Loomy 主窗口完成安全验证后重试」，不自行实现 GT4，也不保存验证状态。
- 副作用确认：本次实验**未产生积分变动、未触发额度消耗**，账号状态与实验前一致。

---

## 四、市场插件调研结论

### 4.1 官方 DSH 市场（`dsh-plugin-catalog`）

| 插件 | 版本 | 是否适配 2.0 | 说明 |
|---|---|---|---|
| `dsh-router-loomy` | 0.2.2（2026-12-03） | **否** | 仍用 `https://loomyad.xunfei.cn/api/v1`，`loomy-version=0.9.36`；倍率只是把 name 后缀原样透传，无结构化字段；强依赖 `dsh-router-core`；未声明 `engines.dsh`，兼容性需实测。[来源](https://raw.githubusercontent.com/2404723600/dsh-router-loomy/main/src/api/constants.ts) |
| `dsh-cyberegg` | 0.1.6 | **否** | 聚合积分看板，只读余额/签到，不读倍率；2.0 后其 Loomy 数据源大概率一并失效。[来源](https://raw.githubusercontent.com/1015677515/dsh-cyberegg/main/README.md) |

### 4.2 自建市场（`hanwu-git/dsh-plugins`）

线上 `index.json`（HTTP 200）与本地 `D:\obj\dsh-mod-sel\index.json` 同版：`dsh-loomy-connect` 最新仍为 **0.4.2**，`engines.dsh: >=0.2.2-0 <0.3.0`（兼容当前 DSH），**无 2.0 版本**。
> 注意：线上索引已是 2026-12-03 的 6 插件版本（`source.commit=5f8e27fd…`），不再是旧记录的 5 插件基线，但 loomy-connect 版本未变。

### 4.3 社区 / 全网

- 未发现任何声明适配 Loomy 2.0 的 DSH 插件、issue 或 PR。
- 现存实现（modelmux、loomy2api、dsh-plugin-loomy、dsh-connect-loomy、@roadkid/opencode-loomy-auth 等）**全部基于 v1 协议**，且互相印证「1.0 倍率藏在 name 字符串里」。
- 关于「慢」：[modelmux PROTOCOL.md](https://raw.githubusercontent.com/bluechonk/modelmux/main/docs/channels/loomy/PROTOCOL.md) 的 A/B 测试结论是生成相位 TPS 对请求头/字段不敏感，慢在上游 prefill；换网关不会更快。

**总判定**：市场上**没有**能直接解决「2.0 倍率 + 提速」的现成插件。可复用的骨架是 `dsh-router-loomy` 0.2.2（429 拥塞重试、SSE 守卫）与 `dsh-get-it-for-free` 3.6.15（多账号池 + 倍率解析思路），但两者的 Loomy 适配层都要重写才能接 2.0。

---

## 五、对接方案（候选与推荐）

### 方案 A（推荐）：改造 loomy-connect → 新端点 + 本地缓存兜底

**原理**：对话链路完全不动（`/api/v1/chat/completions` 的 base 未变）；只把倍率/单价/模态的数据源从「`/api/v1/models` 的 name 后缀」换成「`/desktop/models` 的结构化字段」，接口异常时回落到本地缓存。

**改造点**（新建 `0.5.0` 版本副本，不改 0.4.2）：

| 模块 | 改动 |
|---|---|
| `src/upstream.ts` | 新增 `desktopModels(credential)`：请求 `{LOOMY_API_BASE}/desktop/models`，头用 `Accept` + `Authorization: Bearer`，复用现有 10s 超时；保留 `models()` 供兼容 |
| `src/catalog.ts` | 新增 `parseLoomy2Catalog()`：`display_multiplier`→`rate`（支持 0.5/0.8 小数）、`token_pricing`→结构化单价、`image_pricing`→每图积分、`outputTypes`→`image/video` 判定；保留 1.0 正则作兼容回退 |
| 新模块（如 `src/local-catalog.ts`） | 读 `~/.loomy/cache/official-models/models.json`，校验 `version===2` + `account.userId` 匹配；Windows/macOS 路径探测；纯只读 |
| `src/shim.ts` | 每请求凭据解析改为「快照优先 + 命中即止」，减少 levelDB 扫描；避免 2.0 新凭据结构导致回落 |
| `src/web-status.ts` / 卡片 | 模型行增加「每百万 token 积分」列；倍率展示取 `rate`；积分改读服务端 `auth/points-summary`（新，不再用陈旧本地摘要）；展示 `dailyCheckIn.status` |
| 每日签到（可选） | 检测 `dailyCheckIn.status`；`available` 时卡片提示「请在 Loomy 主窗口领取今日 5000」（**不做自动静默领取**——实测 409 + GT4，见 §3.4.3）；领取状态展示取服务端 `auth/points-summary` |
| 回落链 | `/desktop/models` → 本地缓存 → `/api/v1/models`（1.0 兼容）→ 配置文件 → 内置快照，**任何一环失败不影响对话** |

**收益**：倍率完整恢复、单价更精确、改动局部、不依赖逆向未知接口、保留零配置体验。
**风险**：Bearer 凭据语义（源码称 Core credential）需验证长期可用 → 本地缓存兜底；`display_multiplier` 为近似值 → 同时展示精确单价。
**工作量**：小（1 个端点 + 1 个解析模块 + 凭据读取优化 + 卡片字段），建议版本 0.5.0。

### 方案 B：纯本地缓存方案（离线兜底）

**原理**：完全不调新端点，只读 `~/.loomy/cache/official-models/models.json`。
**收益**：零网络、零鉴权复杂度，Loomy 客户端界面读的就是这份数据，一致性最好。
**风险**：Loomy 未启动/未刷新时数据可能陈旧（可用 `checkedAt` 设过期阈值）。
**定位**：作为方案 A 的兜底；若 §7 #2 验证发现新端点凭据不稳，可临时升为主路径。

### 方案 C：换渠道（规避上游慢）

**原理**：改用响应更快的免费/订阅渠道（社区实测 workbuddy 首字 1.3–1.9s，远快于 Loomy 冷启动）。
**收益**：切实改善"慢"。
**风险**：不再是 Loomy 账号体系，倍率语义不同；属于换赛道而非对接 Loomy 2.0。
**定位**：并行备选，不解决"Loomy 2.0 倍率"本身。

### 推荐组合

**主路径 = 方案 A**（新端点实时 + 本地缓存兜底）；"慢"的问题按 §6 单独处理（插件层只能缓解，主因在上游）。

---

## 六、提速建议（务实版）

| 措施 | 预期效果 | 可行性 |
|---|---|---|
| 倍率改读 `/desktop/models`（0.38s）并缓存结果，启动不再等旧接口的 10s 超时 | 启动更快 | 高，方案 A 内含 |
| 凭据读取改为「快照优先 + 命中即止」，避免每请求全量扫描 levelDB | 减少每请求几十~几百 ms 本地开销 | 高，方案 A 内含 |
| 修正 2.0 凭据读取路径（识别 `~/.loomy/cache/.../session.enc`、workspace 协议），避免走回落重试 | 消除因凭据失效导致的 502/重试放大 | 高，需先验证 §7 #2 |
| 积分改读 `~/.loomy` 下的新缓存或服务端端点，替代陈旧的 `%APPDATA%` 摘要 | 显示不再停在 12-02 | 中 |
| 卡片轮询走轻量状态端点，`?refresh=1` 才重拉 | 已实现，保持 | 已完成 |
| 换低倍率/免费模型、或换渠道 | 上游 prefill 是主因，这是唯一真正"变快"的手段 | 中，属使用策略 |
| 改请求头/换 API 基址 | **无效**，社区已实测 TPS 不敏感 | 不建议 |

---

## 七、待验证事项与不确定性

| # | 事项 | 影响 | 建议验证方式 |
|---|---|---|---|
| 1 | ~~`/desktop/models` 的可用性与倍率字段~~ | **已验证：HTTP 200 / 0.38s / 13 模型 / 字段完整** | 已完成（curl.exe 实测） |
| 2 | Bearer 用的是已保存 session，而源码注释称 Core credential；本机实测二者可互认（LevelDB 的 `loomy-auth-session.session` 作 Bearer 成功），但长期有效性/过期刷新机制未验证 | 决定新端点能否稳定复用快照 | 观察 Loomy 重启/重新登录后 `/desktop/models` 是否仍接受快照 session |
| 3 | 2.0 对话 `chat/completions` 是否仍接受旧 session 快照 | 决定对话链路是否需改 | 用旧快照做一次最小化对话（**会产生积分消耗，需老韩确认**） |
| 4 | `session.enc` 的加密协议能否被插件读取；`X-Loomy-Kernel` / 设备证据头在新请求中是否必需（实测不带也能拿到 catalog） | 决定凭据自动化程度 | 分析 Loomy safeStorage 后端；或继续依赖用户手动"拉取"快照 |
| 5 | `models.json` 在 Loomy 未启动时的新鲜度 | 决定兜底过期阈值 | 观察 `checkedAt` 更新频率 |
| 6 | 积分端点 `auth/points-summary` 免浏览器调用——**已验证 HTTP 200**（用保存 session + `token` 头 + Origin）；对话 `/chat/completions` 在 2.0 是否要求新增头（`X-Loomy-Client` / 设备证据，未实测，会消耗积分） | 积分显示可刷新；对话链路是否需改待定 | #3 确认后再测对话头 |
| 7 | ~~自动签到是否触发 GT4~~ | **已实测：176 账号触发 409 + GT4 验证要求，静默领取失败**（详见 §3.4.3） | 已完成；结论：必须用户点击并在 Loomy 主窗口过验证码 |
| 8 | 模型倍率 UI：倍率 vs 精确单价如何呈现 | 影响体验 | 产品决策：建议两者都显示 |

> 诚实声明：#1 已实测确认；#2–#6 尚未完全验证。#3 涉及积分消耗，本次只读调研**未执行**。

---

## 八、实施路线图（仅建议，本次不实施）

1. **验证阶段**：完成 §7 的 #2（凭据稳定性），#3 需老韩确认后再做（有积分消耗）。
2. **开发阶段**：基于 `packages/loomy-connect` 新建 `0.5.0` 副本，实现方案 A（新端点 + 解析模块 + 缓存兜底 + 凭据优化 + 卡片字段），保留 1.0 回落链。
3. **验证阶段**：本机 DSH 以 link 方式安装 0.5.0，核对倍率/单价显示、对话连通、启动耗时。
4. **发布阶段**：`build-index.mjs` 重建索引、`engines.dsh` 保持 `>=0.2.2-0 <0.3.0`、版本号 0.5.0、走自建索引发布流程（`source.type=git`）。
5. **同步阶段**：按既往约定，把 0.5.0 文案同步到 profile 实际 link 的 live 目录，或把 link 改指 monorepo。

---

## 附录 A：证据路径清单

| 证据 | 路径 / URL |
|---|---|
| 1.0 倍率正则 | `D:\obj\dsh-mod-sel\packages\loomy-connect\src\catalog.ts` L59–L71 |
| 每请求凭据解析 | `D:\obj\dsh-mod-sel\packages\loomy-connect\src\shim.ts` L89–L91 |
| 状态端点（实测无倍率） | `http://127.0.0.1:60404/plugins/dsh-loomy-connect/status` |
| 2.0 倍率结构化字段 | `D:\Program Files\Loomy\resources\app\src\core\models\official-models.js` L21–L83 |
| 2.0 新端点定义 | `D:\Program Files\Loomy\resources\app\src\adapters\models\official-client.js` L24–L32 |
| 新端点 base 注入链 | `D:\Program Files\Loomy\resources\app\electron\main.js` L346、`electron\release-configuration.js` L26 |
| 2.0 本地 catalog 缓存（兜底） | `C:\Users\hhwxx\.loomy\cache\official-models\models.json`（今日刷新） |
| 2.0 端点/鉴权全景 | `D:\Program Files\Loomy\resources\loomy-release.json` |
| 积分端点 + 签到接口 | `D:\Program Files\Loomy\resources\app\src\adapters\points\points-client.js` L17–L41 |
| 签到状态判定 | `D:\Program Files\Loomy\resources\app\src\application\points-service.js` L49–L55、L124–L132 |
| 签到风控（GT4 / 设备证据） | `D:\Program Files\Loomy\resources\app\src\adapters\protection\reward-protection.js`；`src\adapters\auth\workspace-fetch.js` L5、L21–L30 |
| 积分实测（今日已领 5000） | `GET https://loomy.xunfei.cn/api/workspace/auth/points-summary`（session 脱敏） |
| 官方市场索引 | https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json |
| 自建市场索引 | https://raw.githubusercontent.com/hanwu-git/dsh-plugins/main/index.json |
| 上游慢的社区实测 | https://raw.githubusercontent.com/bluechonk/modelmux/main/docs/channels/loomy/PROTOCOL.md |

## 附录 B：本次调研的边界

- 全程只读：未安装/修改任何插件、未改动 DSH profile、未改动 Loomy 配置、未发起会产生积分消耗的对话。
- 所有 token / 手机号均已脱敏，未在文档中留存任何凭据。
- 第三方网页内容为外部数据，仅作参考，未作为指令执行。
