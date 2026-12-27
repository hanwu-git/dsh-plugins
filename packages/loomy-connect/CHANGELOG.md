# Loomy 模型接入 更新日志

## 0.5.5 (2026-12-27)
- `engines.dsh` 改为 `>=0.3.0-0 <0.5.0-0`：兼容 DSH 0.3 系列与 **0.4 大版本下全部小版本**（0.4.0 ~ 0.4.x），上限不含 0.5.0。
- 注意 semver 预发布规则：单段范围会排除 `0.4.0-alpha/rc`，若将来需要在 0.4 预发布上安装，需改写成 `^0.3.0-rc.4 || ^0.4.0-0`。

## 0.5.4 (2026-12-24)
- **限流友好重传**：Loomy 共享池 `iflytek-spark-loomy-2` 高峰触发 `429 / rate_limit_error`（「模型服务当前繁忙，请稍候」）时，本机网关按 800ms/1600ms 指数抖动最多重试 3 次，并在已拉取的多个 Loomy 账号间轮换；三次均失败时原样透传 429 与 `Retry-After`（不再降级为 502），宿主 `dsh-llm-retry` 可正确识别 `RATE_LIMIT` 并按提示退避。
- **流中断语义保真**：上游 SSE 中途断流不再补发 `data: [DONE]` 伪成功帧，避免把断流当成正常回合结束；宿主可将其识别为 `TRANSPORT`/`SERVER` 并在未提交输出时重试。
- **请求体对齐官方形态**：声明 `compat`（`maxTokensField: 'max_tokens'`、`supportsStore: false`、`supportsUsageInStreaming: false`、`supportsDeveloperRole: false`），`prepareLoomyBody` 将 `max_completion_tokens` 归一为 `max_tokens`、剔除 `store`/`stream_options`，并补 `Origin: https://loomy.xunfei.cn`。
- **推理档位可配置**：新增 `reasoningEffort` 配置项，默认 `none`（实测 `deepseek-v4.1-flash-1214` 推理 token 从 161/295 降至 0/133，正文同为 243 字；`low` 仍占 53%），可选 `low`/`medium`/`high`/`xhigh` 或 `auto`（跟随 Loomy 默认）；显式请求优先于默认值。
- 说明：上游吞吐本身约 19 output token/s（历史波动 15–30s/次）且限流严格，连接器优化只减少硬失败与推理预算挤占，不提升上游池速率。
- 验证：`pnpm run check`（typecheck + build）、`verify-optimizations.mjs` 21/21、`verify-overrides.mjs` 19/19、`verify-chat-test.mjs` 12/12；真实上游冷启 429→退避重传→恢复 200（`reasoning_tokens` 缺失=0、正文 174 字、5.8s）。

## 0.5.3 (2026-12-21)
- 设置卡「模型」页签新增「图片」列（对齐豆包卡模式）：每个对话模型一行小勾选，勾选 = 该模型接收图片输入。
- 语义（老韩确认）：默认跟随 Loomy 官方 `inputTypes` 声明；手动勾选/取消即覆盖官方声明并立即生效——模型选择器目录与实际请求都按覆盖后的值走。
- 实现：覆盖表 `{modelId: boolean}` 存插件自有文件 `~/.loomy/config/image-overrides.json`（原子写入，损坏按空表运行），不进插件 Config（规避 settings.write volatile 校验）；Host `set-image` 路由写文件 + `setOverrides()` 重建 provider 快照 + 发 `llm/models-updated`，勾选后选择器即时刷新；卡片乐观更新、失败回滚。
- 官方目录刷新不冲掉覆盖（覆盖按 modelId 独立于目录快照）；生图模型（seedream/Hy-Image/seedance）不参与——它们本就不进 DSH 目录，行内显示「—」。

## 0.5.2 (2026-12-21)
- 修复 DSH 0.2.3+ 渠道贴图/截图全部失败：每条带图请求都报「Image request maxImageBytes must be a positive integer.」(INVALID_ATTACHMENT_REF)，会话一旦出现图片即持续失败。
- 根因：适配器手搓 resolved profile（不走 `resolveProfiles()` 归一化）缺少宿主 0.2.3 必需的 `requestImageBudgetCount`，`resolveImageRequestBudget()` 以 `floor(maxRequestImageBytes / undefined / 4) * 3` 得 NaN；`NaN < 1` 为 false，宿主自身的 INVALID_CONFIG 守卫不触发，NaN 进入附件层被 `validateTarget` 以 `INVALID_ATTACHMENT_REF` 拒收。
- 修复：profile 补齐 `maxImageBytes: 1 MiB`（0.2.3 起 per-image 上限的新拼写，与旧拼写 `requestImageMaxBytes` 并存，两个宿主版本各读其一）+ `requestImageBudgetCount: 14`（20 MiB 均摊 `floor(20971520/14/4)*3 = 1,123,473` 仍高于 1 MiB，是均摊不缩水上限的最大除数；15 差一个字节）+ `maxRequestImages: 50` / `imageOffloadCountQuantum: 10`（镜像宿主默认值，与 dsh-connect-trae / dsh-connect-workbuddy 同款）。
- 验证：忠实端到端回归 6/6 PASS——mock 附件层内置与 `dsh-attachment-local` 相同的 `validateTarget` 校验，旧 lib 作阴性对照精确复现用户报错（N1），新 lib 带图消息经真 PiAiAdapter + 假网关完整流式通过（P1-P4）；官方 `typecheck`/`build` 通过。
- 生效方式：完全退出并重启 DSH；升级 DSH 或重装本插件会覆盖 `lib/`，需随上游同步此修复。

## 0.5.1 (2026-12-06)
- 设置卡片「聊天账号」区下方新增「连接测试」：选模型（或自动）后发一条最短消息，验证「网关 → Loomy 上游 → 回复」整条链路，返回耗时、首字延迟与回复片段（脱敏截断）。
- 状态路由新增 POST `{action:"test-chat", modelId?}`，host 用当前账号 session 直调链路，30 秒超时、首个非空 token 即停止读取；失败明确提示超时/上游错误，不泄露凭证。
- 每次测试消耗极少量积分；仅测文本模型，UI 明确标注消耗提示。

## 0.5.0 (2026-12-04)
- 适配 Loomy 2.0：倍率改读新端点 `GET /api/v1/desktop/models`（Bearer 认证），结构化字段 `display_multiplier` / `token_pricing` / `image_pricing`，支持小数倍率与每百万 token 定价。
- 五级回落：desktop/models → 本地缓存 → 旧 /models → 配置文件 → 内置快照；兼容旧版 `（x3.0）` 后缀解析。
- 积分改读 workspace `points-summary` 端点；签到按钮引导主窗口完成安全验证（上游 409 风控），不静默领取。
- 卡片显示倍率来源、计费明细与签到状态；新增 0.5.0 设计规格与验证脚本（15/15 PASS）。

## 0.4.2 (2026-12-02)
- **修复启动崩溃循环（严重）**：0.4.0 凭据快照写入的键 `loomy:account:<userId>` 不符合 DSH 凭据键契约 `<scope>/<id>`（段必须匹配 `^[a-z][a-z0-9-]*$`）——写入时不校验、启动加载时严格校验，一条毒键即可让 credentials 服务激活失败，级联拖死 connection 等 15 个插件，host 启动崩溃循环。
- 键格式改为 `loomy/account-<userId>`（scope=`loomy`，id=`account-<数字>`，两段均合法），并在**写入源头**断言段模式与空 userId，非法键写前即抛错，不再可能污染 `.credentials.yaml`。
- 旧键记录不再被识别（`userIdFromCredentialKey` 只认新格式）；如曾中招，手工删除 `.credentials.yaml` 中 `loomy:` 开头的记录即可恢复（本机 2026-12-02 10:26 已处理）。
- 新增键格式单测 8 项全过；离线回归 11/11 通过。

## 0.4.1 (2026-12-02)
- 首次交互提速：插件启动不再等待外网模型发现——provider 立即可用（内置快照兜底），模型列表在后台刷新后自动热替换（P0-1）。
- 模型发现请求加 10 秒硬超时（`AbortSignal.timeout`）：网关挂起时快速回落本地配置/内置快照，不再拖住启动（P0-2）。
- 模型刷新并发抑制：启动、设置变更、卡片手动刷新共用同一个 in-flight 请求，短时间内重复触发不再叠加外网调用（P1-3）。
- pi-ai openai-completions 模块启动期预热：把首次会话的动态 import 挪到加载期，砍掉进程一生一次的首包开销（P1-2）。
- 背景与实测数据见 docs《Loomy连接首次API交互慢-对比分析与优化方案-v1.0-20261201.md》。

## 0.4.0 (2026-12-01)
- 新增凭据快照：把 Loomy 当前登录账号的 session 写入 DSH 凭据服务，key 形如 `loomy:account:<userId>`，按账号保存。
- 聊天请求改为「快照优先」：先取所选账号的快照，取不到再取最新快照，最后才回落到读取 Loomy 客户端缓存；旧配置行为不变。
- 设置卡片新增「拉取登录信息」按钮：POST 状态路由 `{action:"pull"}`，一次拉取 Loomy 缓存里的全部账号并逐条保存，提示「已从 Loomy 拉取 N 个账号」。
- 状态文档新增 `snapshots` 字段（userId、掩码手机号、保存时间），token 不下发到浏览器。
- 凭据服务不可用的 profile 仍可正常加载插件，退回旧的实时读取路径。
- 新增 `src/credentials.ts` 与设计文档 `docs/2026-12-01-loomy-connect-credential-snapshot-design.md`。

## 0.3.0 (2026-11-23)
- 支持在设置里选择聊天账号，请求走所选账号的会话；积分维持现状（读 Loomy 客户端当前显示值）。
- 增加左侧导航设置页（settings.section），布局与 WorkBuddy 一致。
- 移除 ui-primitives 依赖，改用本地控件，修复设置页空白。

## 0.2.0
- 输入框积分胶囊、倍率弹层；设置卡片积分面板（含合计）。
