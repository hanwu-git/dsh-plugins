# loomy-connect 0.5.0 设计规格（Loomy 2.0 适配）

| 项目 | 内容 |
|---|---|
| 日期 | 2026-12-04（北京时间 UTC+8） |
| 状态 | 设计稿，待老韩审阅后实施 |
| 依据方案 | `docs/Loomy2.0接入方案-v1.0-20261204.md`（方案 A） |
| 已确认决策 | ① 原地升级到 0.5.0（不覆盖目录、git 保留 0.4.2 历史）；② 积分改读服务端 `auth/points-summary` + 本地缓存兜底；③ 签到做「立即领取」按钮，点击后 POST，遇 409 引导到 Loomy 主窗口 |

## 1. 目标与非目标

### 目标

1. Loomy 2.0 下恢复模型倍率展示，且提供比 1.0 更精确的「每百万 token 积分」单价。
2. 模型清单改走 2.0 结构化目录端点，保留 1.0 与离线兜底，任一环失败不影响对话。
3. 积分改读服务端实时接口，解决旧缓存停在 2026-12-02 的陈旧问题。
4. 卡片展示签到状态；`available` 时提供「立即领取」按钮，点击触发领取接口；服务端要求 GT4（409）时只给引导文案，不自行实现验证码。
5. 减少每请求凭据解析与启动发现开销（顺带优化"慢"）。

### 非目标

- 不改对话链路：`/api/v1/chat/completions` 的 base、请求体归一化、SSE 透传全部保持 0.4.2 行为。
- 不实现自动静默签到、不保存/转发 GT4 验证状态、不绕过风控。
- 不动其他插件（umc、credit-hud 等）、不改市场索引（审计与发布另行确认）。
- 不做 UI 大改：只在现有「积分」页加签到提示/按钮、在模型行展示单价。

## 2. 架构与数据流

```
                          ┌─ ① GET /api/v1/desktop/models  (Accept + Authorization: Bearer)
目录/倍率数据源（新） ─────┼─ ② ~/.loomy/cache/official-models/models.json (version=2)
                          └─ ③ GET /api/v1/models (旧，token 头，无倍率，仅兼容)
                                    │
                             LoomyCatalog（解析+归一化）
                                    │
                     ┌──────────────┴──────────────┐
                 shim（对话代理）            web-status（卡片）
                                                    │
积分数据源（新） ─ GET /api/workspace/auth/points-summary (token + Origin)
                  └ 旧 leveldb 缓存兜底
                                                    │
签到（新） ─ POST /api/workspace/points/daily-check-in (token + Origin + businessDate)
                  409 + verificationId → 卡片提示「请在 Loomy 主窗口完成安全验证」
```

## 3. 组件改造清单

### 3.1 `package.json`

- `version`: `0.4.2` → `0.5.0`。

### 3.2 `src/upstream.ts`

- 新增 `desktopModels(credential, signal)`：`GET {LOOMY_API_BASE}/desktop/models`，请求头 `Accept: application/json` + `Authorization: Bearer <session>`，复用现有 10s 超时与 `AbortSignal` 合并逻辑。
- 保留 `models()`（旧端点）不动，供兼容回落。

### 3.3 `src/catalog.ts`

- `LoomyModel` 扩展（均为可选，保持现有字段兼容）：
  - `rate?: number`（来自 `display_multiplier`，支持 0.5/0.8 小数）
  - `tokenPricing?: { input: number; output: number; cachedInput: number; rounding: 'ceil_per_request' }`
  - `imagePrice?: number`（`image_pricing.points_per_image`）
- 新增 `parseLoomy2Catalog(text)`：解析新端点 `{object, data[]}`，逐项取 `id/name/display_multiplier/token_pricing/image_pricing/inputTypes/outputTypes/context_length/max_output_tokens/is_free`；`outputTypes` 不含 `text` 的标 `image=true`（视频/图像均只展示不注册）。
- 保留 1.0 的 `parseLoomyApiModels` / `parseLoomyModels` 与正则解析，作为兼容回落；**优先级**：新端点 → 本地缓存 → 旧端点 → 配置文件 → 内置快照。
- `LoomyCatalog` 新增 `refreshFromDesktopApi(credential)`、`refreshFromLocalCache(userId?)`；`accept()` 逻辑不变（只把 text 模型设为 served）。

### 3.4 新模块 `src/local-catalog.ts`

- `defaultLoomy2CacheCandidates()`：Windows `~/.loomy/cache/official-models/models.json`，macOS `~/Library/Application Support/loomy/cache/official-models/models.json`（按 Loomy 2.0 `userDirectories()` 约定，具体以实测为准，做多候选）。
- `readLoomy2Catalog(userId?)`：读取 JSON，校验 `version === 2`、`Array.isArray(value)`、`checkedAt` 有效；若传 `userId` 则校验 `account.userId` 一致；调用 `parseLoomy2Catalog` 风格的归一化后返回模型数组。
- 纯只读、不写文件；mtime+size 记忆化，避免轮询重复读。

### 3.5 新模块 `src/points-service.ts`（服务端积分 + 签到）

- 基址常量 `LOOMY_WORKSPACE_BASE = 'https://loomy.xunfei.cn'`（可由环境变量 `LOOMY_WORKSPACE_BASE` 覆盖）。
- `fetchWorkspacePoints(credential, signal)`：`GET {base}/api/workspace/auth/points-summary`，头 `token: <session>` + `Accept` + `Origin: {base}`；解析 `{success, data:{permanent,daily,dailyCheckIn}}`；`dailyCheckIn` 结构 `{status:'available'|'claimed'|'inactive', amount, businessDate, resetsAt}`。
- `claimDailyPoints(credential, businessDate, signal)`：`POST {base}/api/workspace/points/daily-check-in`，body `{"businessDate":"YYYY-MM-DD"}`，头同上；返回归一化的 `{ok, status, message, needsVerification, verificationId?}`。
  - 409 / code `FREE_REWARD_VERIFICATION_REQUIRED` → `{ok:false, needsVerification:true, message:'请完成安全验证后领取奖励'}`（verificationId 不进浏览器，仅记日志脱敏）。
  - 成功 → `{ok:true, status:'claimed'}`，调用方随后刷新 points。
- 复用现有 `readLoomyPoints()`（§3.6）作兜底。

### 3.6 `src/points.ts`

- 保持现有 `readLoomyPoints()` 接口不变（本地缓存兜底）。
- 新增 `LoomyPointsSummary.dailyCheckIn?` 可选字段结构，供服务端结果投进状态文档；本地缓存读不到该字段时不伪造。
- `resetLoomyPointsCache()` 语义不变。

### 3.7 `src/status-paths.ts`

- `LoomyWebPoints` 增加可选字段：
  - `source?: 'workspace' | 'cache'`：数据来源，卡片可提示实时/兜底。
  - `dailyCheckIn?: { status: 'available'|'claimed'|'inactive'; amount: number; businessDate: string; resetsAt: string }`。
- `LoomyWebModel` 增加可选：`rateSource?: 'structured'|'legacy'`、`tokenPricing?: {...}`、`imagePrice?: number`，供卡片展示单价。
- 新增 POST 动作契约：`LoomyWebStatusAction = { action: 'claim-daily'; businessDate?: string }`（复用现有 status 路由的 POST 分支）。

### 3.8 `src/web-status.ts`

- `LoomyStatusRouteOptions` 新增：
  - `pointsRemote?: () => Promise<LoomyWebPoints | undefined>`：服务端积分读取，失败由路由内回落到 `points()`（本地）。
  - `claimDaily?: (businessDate?: string) => Promise<{ ok: boolean; message?: string; needsVerification?: boolean }>`。
- GET：优先 `pointsRemote()`，失败/空则回落 `points()`；`dailyCheckIn` 状态随 points 返回。
- POST 已有 `pull` / 切换账号分支，新增 `action==='claim-daily'`：校验 businessDate（缺省今天，北京时间 UTC+8），调用 `claimDaily()`；结果 JSON 返回；`needsVerification` 时给明确文案。
- 所有错误仍经 `safeMessage()` 脱敏；verificationId/captchaId 绝不进响应。

### 3.9 `src/index.ts`

- `points` 相关依赖注入按 §3.8 接好：`pointsRemote` 用 `fetchWorkspacePoints(await requestCredential())` 投影；`claimDaily` 用 `claimDailyPoints(...)`。
- `reapply()` 的目录刷新链改为：
  `refreshFromDesktopApi(credential)` → `refreshFromLocalCache(activeUserId())` → `refreshFromFile(configFile())`（旧配置文件）→ 记录 warn，保留内置快照。
  （旧 `refreshFromApi` 仅在结构化链全失败时最后尝试，作为兼容。）
- `models` 投影补上 `rateSource/tokenPricing/imagePrice`。
- 导出新增模块与类型（`parseLoomy2Catalog`、`readLoomy2Catalog`、`fetchWorkspacePoints`、`claimDailyPoints` 等），保持旧导出不删。

### 3.10 浏览器端（卡片）

- `src/client/LoomyPluginCard.tsx`：在「积分」页 permanent/daily 数值下方，按 `dailyCheckIn.status` 渲染：
  - `claimed` → 提示「今日 5000 已领取」；
  - `available` → 「立即领取」按钮，POST `{action:'claim-daily', businessDate}` 到 status 路由；按钮结果回填提示；`needsVerification` → 「请在 Loomy 主窗口完成安全验证后重试」；
  - `inactive` → 「当前账号暂不满足领取条件」。
- 模型表 `renderModelRow`：在倍率列旁展示 `tokenPricing` 的「每百万 token 积分」摘要（in/out），图像模型展示 `imagePrice`（每张积分）。
- `src/client/LoomyComposerControl.tsx`：popover 的 ModelRow 同步展示单价（空间不足时只 display rate，单价放 title）。
- `src/client/locales.ts` + `locale/zh.json` + `locale/en.json`：新增 key（签到状态/按钮/引导/单价标签/数据来源），zh/en 双语齐全。
- 复用现有 `Button`/`Tag` 等 primitive；不引入新依赖。

### 3.11 凭据读取优化（`src/shim.ts`）

- 每条请求的 `readLoomyCredential` 改为：先查进程内快照缓存（按 userId，短 TTL 如 60s），命中即止；未命中才读 Loomy 凭据并重填缓存。账号切换时清空。
- 不改变对外行为：凭据仍只在网关内解析，token 不出网关；缓存不落盘。

## 4. 错误与边界处理

| 场景 | 行为 |
|---|---|
| 新端点 401/网络失败 | 回落本地缓存 → 旧端点 → 配置文件 → 内置快照；不抛到卡片 |
| `display_multiplier` 缺失 | `rate` 缺省 1（与 Loomy 源码一致）；不写 undefined 到卡片 |
| `token_pricing` 校验失败 | 不展示单价，不影响倍率 |
| 本地缓存 `version≠2` / userId 不匹配 | 忽略该候选，继续下一个/回落 |
| 积分服务端失败 | 回落本地 leveldb 缓存；仍失败则 `pointsError`，不崩溃 |
| 签到 409 / GT4 | 提示「请在 Loomy 主窗口完成安全验证」，不做验证码、不保存验证状态 |
| 签到成功但复查未到账 | 以服务端返回 `claimed` 为准；卡片下次轮询会刷新 |
| 多账号 | 所有读取都以 `activeUserId` 选择的账号为准；签到 body 带 businessDate，不含 userId（沿用会话 token 的账号） |

## 5. 测试与验证计划

1. **静态**：`pnpm run check`（tsc 双端 + tsdown 构建）通过。
2. **单测/脚本**：若现有 `scripts/*.mjs` 有探针，新增/复用只读探针验证 `parseLoomy2Catalog` 对实测 JSON 的解析（倍率 0.5/0.8、单价、imagePrice）。
3. **本机实测**：
   - 用 link 方式把 0.5.0 装入当前 profile（仅本地验证，不发布）；
   - 打开插件配置卡片，核对：倍率显示（0.5/0.8/1/2）、单价列、积分实时值、签到状态；
   - 对 176 账号（若当日仍未领）点「立即领取」，确认 409 后引导文案正确；**不重复真实领取实验，除非老韩再次授权**；
   - 对话一次最小请求，确认模型可用（需老韩确认是否接受积分消耗）。
4. **发布前**：`build-index.mjs` 重建索引、`engines.dsh` 保持 `>=0.2.2-0 <0.3.0`、source.type=git；**本规格不包含实际发布动作**。

## 6. 风险与回滚

- 风险：新端点 bearer 凭据语义与旧快照不完全一致 → 本地缓存兜底；实测用快照 session 已成功。
- 风险：`~/.loomy` 路径在他人机器不同 → 多候选 + 旧端点兜底。
- 回滚：git revert 本次提交即可回到 0.4.2；市场索引未改，线上不受影响。

## 7. 自检清单（写作后自检）

- [x] 无 TBD/TODO 占位
- [x] 架构与组件清单一致
- [x] 范围聚焦单个插件 0.5.0，可单计划实施
- [x] 签到行为明确为「用户点击 + 409 引导」，无自动静默分支
