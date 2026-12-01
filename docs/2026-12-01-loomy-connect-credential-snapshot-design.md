# loomy-connect 凭据快照与一键拉取设计（v0.4.0）

- 日期：2026-12-01
- 范围：`packages/loomy-connect`
- 决策来源：与用户确认的三项选择（DSH 官方凭据服务存储 / 快照优先读取 / 按钮仅在插件配置卡片）

## 1. 背景

插件此前每次聊天请求都现场读取 Loomy 桌面端 LevelDB 里的登录缓存（`readAllLoomyCredentials()`）。一旦客户端清缓存、换机器、LevelDB 读失败，插件就没有凭据可用。用户要求把「当前需要的登录信息」拉到插件自己保存，并在卡片上给一个按钮手动触发拉取。

## 2. 方案

新增一层**凭据快照**：按账号把 `session / userId / maskedPhone` 写入 DSH 官方凭据服务 `ctx.credentials` 的记录空间，记录 key 形如 `loomy:account:<userId>`，记录类型 `kind: 'grant'`，`payload` 为 JSON 结构体。聊天请求改为**快照优先**。

### 2.1 存储

- 记录 key：`loomy:account:<userId>`
- payload：`{ session, userId, maskedPhone?, savedAt }`，`savedAt` 为 ISO 时间串
- 通过 `credentials.modifyRecord(key, mutate)` 做 upsert，`credentials.readRecord(key)` 读，`credentials.deleteRecord(key)` 删，`credentials.listRecords()` 枚举
- 凭据服务可选：读不到该服务时插件退回「实时读客户端缓存」的旧行为，不因为缺少服务而整个插件加载失败

### 2.2 读取优先级

1. 若 `activeUserId` 已设置：先取该账号的快照；没有快照时取该账号的实时客户端缓存
2. 该账号完全取不到时：取快照里 `savedAt` 最新的账号
3. 仍取不到：取实时客户端缓存里最新登录的账号（旧行为）
4. 全部取不到：报错提示「请先登录 Loomy 客户端并点『拉取登录信息』」

### 2.3 拉取动作

- `POST LOOMY_STATUS_PATH` 增加 `{"action":"pull"}` 分支：读客户端缓存的**全部**账号，逐条写入快照，返回 `{ ok: true, accounts: [{ userId, maskedPhone?, savedAt }] }`
- 返回值**只含掩码手机号与保存时间，token 不出 host**，与现有路由脱敏原则一致
- `GET LOOMY_STATUS_PATH` 的状态文档新增 `snapshots` 字段，供卡片展示每个账号的快照保存时间

### 2.4 卡片

- 在现有「刷新」按钮旁新增「拉取登录信息」按钮，带 busy 态
- 成功提示「已保存 N 个账号」，失败显示脱敏后的错误
- 不涉及聊天输入框控件

## 3. 版本与记录

- 包版本 0.3.0 → 0.4.0
- CHANGELOG.md 记录本次全部改动
- 源码侧 monorepo 提交后，构建产物同步到实际生效目录 `D:\obj\DHSws\_migrate\dsh-loomy-connect`（该目录独立 git，一并提交）

## 4. 验证

- 离线单测：快照编码/解码、upsert 覆盖、删除、按 activeUserId 解析优先级
- 链路验证：`POST {action:'pull'}` 返回账号列表 → 清空客户端缓存变量不可行，改为验证快照优先读取确实命中快照
- 真实对话验证：拉取后发一条消息确认正常返回

## 5. 边界

快照解决的是客户端缓存层面的可靠性。若某个账号在 Loomy 上游本身返回 503 / `no_provider_error`，快照不绕过上游故障；此时应在卡片上切换账号。
