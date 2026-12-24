# dsh-doubao-dock · DSH 权限自动同步补丁（`[patch:auth-sync]`）

> 适用版本基准：`dsh-doubao-dock` **0.11.0**（2026-12-23 实测）。
> 目标：在「豆包工作」渠道下，把 DSH 当前会话的权限预设自动同步为豆包工作客户端授权模式，使 DSH 选择「完全授权 / 最高权限」时不再弹「申请权限」。

## 原理

豆包工作把授权模式持久化在客户端 `neotix.runtimeStorage` 的 `samantha-web-authorization-mode`，并把 `authorization_selected_mode` 上报云端。客户端授权决策中 `SandboxAuthType.FullAccess = 2` 直接返回 `{action:"execute", executionMode:"unsandboxed"}`。

映射关系：

| DSH `PresetSpec` | 豆包模式 | `SandboxAuthType` |
|---|---|---|
| `danger-full-access` + `never` | `always_allow` | `2` (FullAccess) |
| `workspace-write` | `ask_risky` | `1` (AskOnRisk) |
| `read-only` / `ask` | `ask_always` | `0` (AlwaysAsk) |

聊天请求体（`requestMode='chat'`）本身不携带权限字段，因此补丁在**发起 `streamWorkChat` 之前**，通过既有 9222 签名桥 CDP 单页守卫（`connect(port, signal, 'account-menu')`）在官方桌面签名页写入：

- `neotix.runtimeStorage.set({ key: 'samantha-web-authorization-mode', value: { version:1, mode, confirmedAlwaysAllow, skillDelivered, updatedAt } })`
- `localStorage['doubao-authorization-mode']`
- `neotixChannel.broadcast('update_share_runtime_storage', 'update-value', ...)`

写入前读取旧值并保证 `updatedAt` 单调递增，模式未变时返回 `unchanged`（幂等）。同步失败 best-effort，不阻断模型调用。

## 文件清单

| 路径 | 说明 |
|---|---|
| `apply-auth-sync-patch.ps1` | 幂等打补丁 / 检查 / 还原脚本（UTF-8 BOM，兼容 Windows PowerShell 5.1） |
| `dist/doubao/authorization-sync.js` | 新增模块：权限映射 + 页面写入脚本 |
| `patches/dsh-doubao-dock-0.11.0-auth-sync.patch` | 相对 0.11.0 上游原版的完整 unified diff（人工核对用） |
| `grant-local-folders.mjs` | 配套工具：写入客户端「本地文件夹始终允许」全局快照（见下节） |

涉及的上游文件：`dist/index.js`、`dist/adapter.js`、`dist/doubao/client.js`、`dist/doubao/bridge.js`（共 7 条锚点替换规则，均带 `[patch:auth-sync]` 标记）。

## 插件升级后重打补丁

```powershell
cd D:\obj\dsh-mod-sel\tools\doubao-dock\authorization-sync

# 1. 检查补丁是否还在（退出码 0=已打，1=缺失需重打，2=部分/结构不匹配）
.\apply-auth-sync-patch.ps1 -Check

# 2. 重打（幂等；先备份 *.bak-authsync-<时间戳>，语法校验失败自动回滚）
.\apply-auth-sync-patch.ps1

# 3. 需要还原到干净上游版本时
.\apply-auth-sync-patch.ps1 -Restore
```

打完补丁后**重启 DSH**（或在插件页禁用/启用 `dsh-doubao-dock`），`dist/` 是启动时加载的。

若退出码 `2` 或出现「未命中锚点」，说明上游新版改了结构：先 `-Restore`，再对照 `patches/` 中的 diff 更新 `apply-auth-sync-patch.ps1` 的锚点规则。

## 验证记录（2026-12-23）

- 干净副本（0.11.0 上游原版）实测：`-Check`=1 → 应用命中 7/7 规则、5 文件语法检查 OK → `-Check`=0 → 与已安装插件逐字节一致（diff 为空）→ 重复应用幂等跳过 → `-Restore` → `-Check`=1。
- 真机 9222 CDP：`always_allow` 写入 `updated`，重复调用 `unchanged`；`ask_risky / ask_always / always_allow` 往返切换全部成功；回读客户端 `samantha-web-authorization-mode` 为 `always_allow + confirmedAlwaysAllow:true`。

## 验证记录（2026-12-24，本地文件夹自动同步）

- 干净备份还原 → 重打 7/7 锚点命中、5 文件语法检查 OK、`-Check`=0；参考 diff 在干净 `dist/` 副本上 `git apply --check` 通过，新增模块与权威副本逐行一致。
- 模块断言 9/9：`mapPermissionSpecToDoubaoMode` 三档映射、`defaultLocalSyncFolders()` 含 `D:/` 与用户目录、生成程序目标键/全局作用域/IndexedDB/幂等分支均正确。
- 强证明 E2E：删除客户端全局快照模拟权限重置 → 真实 `DoubaoClient.streamWorkChat` 带 `authorizationMode='always_allow'` 生成 3.7s 正常回复「链路成功」，`lastAuthorizationSync='updated'`，全局快照自动重建为 `["D:/","C:/Users/hhwxx","D:/obj/dsh-mod-sel"]`。

## 本地文件夹持久授权（配套工具）

补丁除同步**云端沙箱授权**（`samantha-web-authorization-mode` / `SandboxAuthType`）外，自 2026-12-24 起在 `mode === 'always_allow'`（DSH 完全授权）时**自动同步本地文件夹持久授权**。豆包把生成文件拉回本地目录时弹的「是否允许写入该文件夹？拒绝 / 允许一次」，属于**另一套本地文件权限体系**：

- 权威存储：IndexedDB `samantha-web` / `store`，键 `samantha-web-local-file-session-permission-store`（`{state:{migrationComplete:true,payload:{...}},version:1}`）；localStorage 同键为迁移前旧镜像。
- 全局持久作用域：`__local_file_global_folder_permissions__`（`getEffectiveSnapshot()` 合并当前会话快照与全局快照）。
- 点「允许一次」只作用于当次交互，不写全局快照，因此每次会话都会重复弹卡；只有「始终允许」才会把目录写入全局作用域。
- 自动同步默认目录：`D:/` + 当前用户目录（`USERPROFILE`/`HOME`）+ DSH 当前工作区 `process.cwd()`，合并追加、幂等；可用环境变量 `DOUBAO_SYNC_LOCAL_FOLDERS`（分号/逗号分隔）追加更多目录。同步发生在 `prepareBridge` 之后、业务请求之前，best-effort 不阻断生成；结果记在 `syncAuthorization.lastLocalFolderSync`。

需要临时追加目录或客户端已被重置时，也可手动运行（豆包工作客户端须已开 9222 调试端口）：

```powershell
cd D:\obj\dsh-mod-sel\tools\doubao-dock\authorization-sync
node grant-local-folders.mjs                                # 默认授权 D:/ 与当前用户目录
node grant-local-folders.mjs "D:/my_desk" "D:/obj/dsh-mod-sel"  # 自定义目录（合并追加，幂等）
```

现在只要补丁在位且 DSH 为完全授权，每次生成都会自动补齐全局快照；客户端升级重打补丁后无需再手动跑本工具。

## 边界

- `always_allow` 等同于官方「始终允许」高风险模式：豆包云端 Agent 可未经确认编辑本机任何文件，仅在 DSH 完全授权时同步开启。
- 云端主动下发的交互卡（`10041 请求确认操作`、`10066 申请权限`、`10080 快捷回复`）属于另一条 ask-human 通道，FullAccess 可显著减少但不保证 100% 不出现；插件 0.11.0 仍按设计返回 `USER_CONFIRMATION_REQUIRED` 而不代点。
- 若上游未来原生支持权限同步，可用 `-Restore` 撤掉本补丁。
