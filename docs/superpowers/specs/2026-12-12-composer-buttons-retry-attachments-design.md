# 输入框按钮组「重试」带回附件设计规格（2026-12-12）

- 状态：设计已确认，随本文档直接进入实现（用户授权 2026-12-12）
- 目标插件：`@local/composer-buttons` 0.2.6 → **0.2.7**
- 运行版本：DSH Desktop 0.2.2-rc.5（安装版，`app.asar` 内源码实测）
- 背景：当前【重试】只把最后一条用户消息的**文字**块拼回输入框，图片/文件被丢弃（CHANGELOG 0.2.4 已注明「图片/文件不还原」）。用户希望带图片或附件+文字的消息点重试时能连附件一起带回，仅填入、不自动发送。

## 1. 用户确认的决策

| 决策点 | 结论 |
| --- | --- |
| 恢复范围 | **图片 + 普通文件都要**（符合「图片或者附件」的原始诉求） |
| 发送行为 | 保持现状：**只填入输入框，不自动发送**，由用户确认后手动发送 |
| 架构 | 读回字节 → 重建 `File` → `createDrafts` → `addAttachments`，文字仍走 `setDraft` |

## 2. 现状与根因（源码实测）

- `client.js` `doRetry()`（L842）：取 `lastUserText(chatStore, transcriptOrder)` → `inputActions.setDraft(text)`。
- `userTextOf()`（L373）：只拼 `type === 'text'` 的 content 块；图片/文件块被忽略。
- 根因：消息发出后，浏览器侧的草稿附件对象随 `releaseDraftAttachments()`（service.ts L531）被释放销毁；会话快照里只剩附件**引用**：
  - 图片块 `{ type:'image', attachment: ImageAttachmentRef }`
  - 文件块 `{ type:'file', attachment: FileAttachmentRef }`
- 因此要恢复附件，必须拿引用**读回字节 → 重建 File → 重新走 DSH 草稿附件管线**。

## 3. DSH 可用能力（实测约束）

| 能力 | 位置 | 用途 / 约束 |
| --- | --- | --- |
| `inputActions.addAttachments(ids)` | client contract/input.ts L286 | 只接受已被 `createDrafts` 注册进 `draftAttachments` Map 的 id，不能直接伪造 |
| `conversation.createDrafts(sessionId, files[], uploadImages)` | service.ts L330 | 由 `File` 造草稿附件并重新上传；返回带 `.id` 的附件 |
| `session.readAttachment(imageRef)` → `{ attachment, data: Uint8Array }` | session.ts L109；实现走 Host `attachment` 命令（commands.ts L427，base64） | 读回**图片**字节；只接受 ImageAttachmentRef |
| 文件字节客户端 API | **不存在** | `readAttachment` 只收图片引用，普通文件必须新增 Host 读取路由 |
| `ctx.get('conversation')` / `ctx.get('sessions')` | hub.ts L320–329 | 插件可注入这两个服务；`sessions.binding(sessionId).session` 拿到 session 对象读图片 |
| `ctx.attachments.readFileStream(ref, signal)` | dsh-attachment-local | Host 侧按 FileAttachmentRef 读字节流，供新增路由使用 |
| `connection.requestRejection(req)` | 现有 index.js 路由同款 | 连接信任闸，新增路由沿用 |

## 4. 架构与数据流

```
点重试
  → lastUserContent(chatStore, transcriptOrder) 取最后一条 user/steering 节点
  → 解析 content 块为 { text, images[], files[] }（保持原顺序信息）
  → 非空草稿守卫（沿用「非空不覆盖」）
  → 恢复附件：
       图片：sessions.binding(sessionId).session.readAttachment(imageRef) → base64 → Blob → File(type=ref.mediaType)
       文件：POST /composer-buttons/attachment-bytes { ref } → base64 → Blob → File(type 由名字推断, 回退 octet-stream)
  → conversation.createDrafts(sessionId, files, uploadImages) → drafts[]
  → inputActions.addAttachments(drafts.map(d => d.id))
  → inputActions.setDraft(text)（文字非空时）
  → 输入框显示文字 + 附件卡片，用户手动发送
```

职责边界：Host 路由只做「按不透明 attachmentId 读字节」；浏览器负责「解析节点 → 重建 File → 注册草稿 → 填入输入框」。

## 5. 组件改动清单

### 5.1 `client.js`（浏览器半）
- 新增 `lastUserContent(store, order)`：取代 `lastUserText`，返回最后一条 user/steering 节点的 `{ text, images, files }`；纯附件消息视为可重试。
- `doRetry()` 改为 async 编排：守卫 → 读附件 → `createDrafts` → `addAttachments` → `setDraft`；恢复期间 `restoreBusy` 忙碌态禁用按钮防重复；sessionId + ref guard 丢弃过期异步结果。
- `restoreAttachments()`：图片走 `session.readAttachment`，文件走新增 Host 路由；单个失败跳过并计数，不阻断整体。
- 注入面：slot `inject` 增加 `conversation` / `sessions`（通过 apply ctx 注入 `ctx.get(...)`），供组件读取。会话 id 从 dock 的 owner props `InputZone { session, input }` 取 `session.sessionId`（同时兼容直接的 `sessionId` prop）。
- `hasRetryable` 改为「有文字或有附件」；tooltip 文案更新为含附件说明（zh/en）。

### 5.2 `index.js`（Host 半）
- 新增路由常量 `ATTACHMENT_PATH = '/composer-buttons/attachment-bytes'`。
- `apply` 的 `inject` 增加 `attachments`：`ctx.get('attachments')`。
- 注册 `POST` 路由：连接信任闸 → 校验 body 中 `ref.attachmentId` 为非空字符串、`ref.bytes` 为合法非负整数（DSH 会按它校验存储对象完整性）→ `ctx.attachments.readFileStream(ref)` 流式读字节并逐块校验上限 → base64 返回 `{ data, name, bytes }`；单文件体积上限 **50MB**（base64+JSON 往返内存代价约为原始字节 4 倍，明显低于 DSH 的 200MB 存储上限）与 30s 读取超时；非法引用/超限返回明确错误码。不接受任意路径，仅接受不透明 attachmentId，防路径穿越。

### 5.3 配置 / 文档
- `cordis.patch.yml`：无 schema 字段变化（按钮开关不变）。
- `package.json`：version 0.2.6 → 0.2.7。
- `CHANGELOG.md`：新增 0.2.7 条目。
- `README.md`：「How Retry reads the transcript」更新为含附件恢复说明。

## 6. 错误处理与边界

| 场景 | 处理 |
| --- | --- |
| 草稿非空 | 沿用「非空不覆盖」：只提示，不读附件、不动输入框 |
| 无 user 消息 | 按钮置灰 |
| 纯附件无文字消息 | 可重试（hasRetryable 含附件） |
| 单个附件读字节失败 | 跳过该附件，继续其余；`setErrorText` 非阻断提示失败数量，文字照填 |
| 全部附件失败 | 文字仍填入，提示「附件恢复失败，请手动重新添加」 |
| 重复点击 | `restoreBusy` 忙碌态禁用按钮 |
| 会话切换/卸载 | sessionId + alive ref guard 丢弃过期异步结果，避免串会话 |
| 体积超限 | Host 路由设上限 **50MB**，流式读取逐块校验，返回明确错误码 |
| `addAttachments` 返回 false | 视为注册失败，给出非阻断提示，文字仍填入（DSH 在 composer 冻结时返回 false，不能当成成功） |
| subagent 会话 | `uploadImages` 按 `session.getSnapshot().subagent === null` 派生：subagent 图片走内联、不走 Host 上传（与 DSH 自身调用点一致） |
| 安全 | Host 路由挂连接信任闸，仅收不透明 attachmentId，不接受路径 |

## 7. 测试与验证

- `scripts/verify-buttons.cjs` 扩展离线断言：解析 image/file 块；`lastUserContent` 取最后一条；纯附件可重试；图片/文件映射为 `File`；`createDrafts` + `addAttachments` 调用顺序；部分失败不阻断；非空草稿拒绝；恢复中防重复点击。
- `scripts/` 新增 Host 路由单测：`attachment-bytes` 连接信任闸、GET 拒绝、非法引用拒绝、超限拒绝、正常 base64 返回。
- 实机验证：profile/desktop 装 0.2.7，发「文字+图片+文件」消息 → 点重试 → 确认文字、图片卡片、文件卡片都回填且不自动发送；再验部分失败提示。

## 8. 范围外（YAGNI）

- 不改「继续」按钮语义。
- 不做官方「继续生成」失败重试的替换。
- 不回退上下文、不删除原消息——重试只是把内容重新填回输入框作为新的一次发送。

## 9. 风险与待确认

- 文件字节 Host 路由是新增攻击面，必须严格限定不透明引用 + 连接信任闸 + 体积上限；读出来的字节仅用于重建浏览器 `File`，不做路径暴露。
- 重新 `createDrafts` 会触发重新上传（图片/文件都会再走一遍上传管线），这是恢复附件的必要代价；上传失败会按 DSH 现有 fileUpload 状态显示，用户可点附件卡片上的重试。
- 若某附件引用在存储中已不存在（历史清理），读字节会失败，按第 6 节降级处理。
