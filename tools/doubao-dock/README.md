# dsh-doubao-dock · 豆包工作兼容补丁

> 适用：本机装的是 **「豆包工作」(DoubaoWork)**，而插件 `dsh-doubao-dock` 只支持旧版 **「豆包」(Doubao)**。
> 最后更新：2026-12-08，针对插件 **0.7.0**。

## 症状

在模型中心选择「豆包工作 · Doubao Work」下任一模型发起对话，报：

```
豆包签名桥不可用，请先打开启用调试端口的官方客户端。本轮未发送直连请求。
```

即使豆包工作已经打开、也已经带 `--remote-debugging-port=9222` 启动，仍然报同一条。

## 根因

插件 `dist/doubao/bridge.js` 有 5 处硬编码只认旧版客户端。本机「豆包工作」与它的差异：

| 维度 | 插件期望 | 本机实际 |
|---|---|---|
| 进程名 | `Doubao.exe` | `DoubaoWork.exe` |
| 安装目录 | `<root>\Doubao\` | `D:\Program Files\DoubaoWork\` |
| 注册表卸载项 | `Uninstall\Doubao` | `Uninstall\DoubaoWork` |
| 页面协议 | `https://www.doubao.com` / `doubao://doubao-chat` | `doubaowork://doubaowork-chat/chat` |

`pickTarget()` 认不出页面 → `ensureBridge()` 返回 `false` → 抛 `BRIDGE_UNAVAILABLE`。

### 已验证的事实（2026-12-08 实测）

- 豆包工作是 **Chromium 内核**（`resources.pak`、`icudtl.dat`、`libEGL.dll` 齐全）
- 带 `--remote-debugging-port=9222` 启动后，`/json/version` 返回 `Chrome/147.0.7727.149`，端口正常
- 页面 `location.href` 实为 `chrome://doubaowork-chat/chat`（`doubaowork://` 会被解析成 `chrome://`），但 `/json/list` 上报的是 `doubaowork://doubaowork-chat/chat`
- 页面内 `fetch` **已被客户端包装**（`native: false`）→ 签名钩子存在，签名桥机制本身可用
- `document.cookie` 在该页面为空（cookie 走其他存储），插件另有身份核验逻辑，不影响 target 选取

## 补丁内容（9 处标记 / 12 条规则，均带 `[patch:doubaowork]`）

| # | 位置 | 改动 |
|---|---|---|
| 1 | `pickTarget` | 接受 `doubaowork://doubaowork-chat`；仍排除 `doubaowork-background` |
| 2 | `windowsRunningClient` | `Get-Process -Name DoubaoWork,Doubao`，正则 `Doubao(?:Work)?\.exe` |
| 3 | `windowsInstalledClient` | 注册表键优先查 `Uninstall\DoubaoWork`，候选路径加 `DoubaoWork.exe` |
| 4 | `clientRunning` | 先查 `DoubaoWork.exe`，再回落 `Doubao.exe`；`tasklist` 超时 5s→15s；catch 区分超时与权限、不再把所有错误误报为"检查权限" |
| 5 | `discoverClientExe` 兜底 | `<root>\DoubaoWork\` 两种布局 |
| 6 | `pageIdentityGuard` | 页面自身 URL 白名单加 `chrome://doubaowork-chat` |
| 7 | `stopExistingClient` | 自动重启时**强杀** `DoubaoWork,Doubao`（`Stop-Process -Force`）；16 个进程中多数无窗口，`CloseMainWindow()` 关不掉 |
| 8 | `stopExistingClient` 轮询 | 50×200ms(10s) 内每轮反复强杀（防守护进程重拉）；失败文案明确为"豆包工作尚未退出" |
| 9 | `fetch ×4` | 跨域请求补 `credentials: 'include'`（见下） |

> 第 4、7、8 条为 2026-12-09 补充：设置 `DOUBAO_DOCK_BRIDGE_RESTART=1` 后自动重启会跳过确认框；但 `stopExistingClient` 原只关旧版 `Doubao`，后改 `CloseMainWindow()` 对 `DoubaoWork` 无窗口后台进程无效 → 报 `BRIDGE_QUIT_FAILED`；`clientRunning` 的 `tasklist` 5s 超时在系统繁忙时误报"检查进程查询权限"。本次一并放宽超时到 15s、改用强杀 + 轮询反复强杀、失败文案明确为"豆包工作尚未退出"。

### 最关键的一处：`credentials: 'include'`（4 个 fetch 调用）

前 5 处修完后仍报**「无法核验实际代发页面的登录账号」**。根因是：

- 页面实际地址是 `chrome://doubaowork-chat/chat`
- 请求 `https://www.doubao.com/passport/account/info/v2/` 属于**跨域**
- `fetch` 未指定 `credentials`，默认 `same-origin` → **浏览器不发送 Cookie**
- `guardPageCredentials()` 要求请求头带含 `sessionid`/`sid_guard`/`sid_tt` 的 Cookie，拿不到就抛 `BRIDGE_IDENTITY_UNCONFIRMED`

实测对比（同一个页面、同一个请求）：

| fetch 选项 | 结果 | 请求头 |
|---|---|---|
| 默认（无 credentials） | status 200 | **无 Cookie** |
| `credentials: 'include'` | status 200 | `Cookie len=4686`，含 `sessionid`/`sid_guard`/`sid_tt` |

**这不是伪造凭据**，只是让浏览器发送它本来就持有的 cookie。安全校验未被削弱——错误账号仍被正确拒绝：

```
正确账号 → status=200, user_id_str=1735464637447924
错误账号 → BRIDGE_ACCOUNT_MISMATCH ✅
```

## 用法

```powershell
# 打补丁（幂等，已打过会跳过）
.\patch-doubao-dock.ps1

# 还原到备份
.\patch-doubao-dock.ps1 -Restore

# 检查是否需要打/重打（升级插件后必跑）
.\check-doubao-dock-patch.ps1
```

打完必须**重启 DSH**（用输入框按钮组的【重启】，或完全退出后重开），`dist/` 是启动时加载的。

## 验证

```powershell
node D:\tmp\verify-doubaowork-patch.cjs   # 需豆包工作带 9222 运行
```

覆盖 10 项：认出聊天页、排除 background、旧目标（`https://www.doubao.com`、`doubao://`、`chrome://`）仍兼容、`bridgeAvailable()` 为 true、`discoverClientExe` 找到 `DoubaoWork.exe`。

## 客户端启动行为（自动启动 / 后台）

`launchClient()` 在**发消息时**触发，行为如下：

| 情形 | 行为 |
|---|---|
| 9222 已开 | 直接复用，不启动 |
| 豆包工作未运行 | **自动启动**：`spawn(exe, ['--remote-debugging-address=127.0.0.1','--remote-debugging-port=9222'], { detached: true, windowsHide: false })` |
| 已运行但无 9222 | 弹窗询问是否重启（`autoRestartRunning` 默认 false） |

**不支持静默后台启动**：`windowsHide: false` 是写死的，且对 Electron 类应用该选项基本无效（应用自己决定是否显示主窗口）。

### 最小化启动：没有可靠的客户端参数，用外部最小化

实测（2026-12-08）四个候选参数：

| 参数 | 结果 |
|---|---|
| `--start-minimized` | ❌ 窗口正常显示 |
| `--minimized` | ⚠️ **不稳定**——首次看似有效，连测 2 次均失败（首次是启动时序造成的误判） |
| `--hidden` | ❌ 无效 |
| `--silent` | ❌ 无效 |

**可靠方案**：启动后调 Win32 `ShowWindow(hWnd, SW_MINIMIZE)`。实测 `IsIconic=True`，且 **9222 端口保持可用**，签名桥不受影响。

用 `start-doubao-minimized.ps1` 一步完成：

```powershell
cd D:\obj\dsh-mod-sel\tools\doubao-dock
.\start-doubao-minimized.ps1              # 启动（或复用）+ 最小化
.\start-doubao-minimized.ps1 -Restart     # 已在运行但没开端口时，退出重开
```

| 场景 | 脚本行为 | 退出码 |
|---|---|---|
| 未运行 | 带 9222 启动 → 等端口就绪 → 最小化 | 0 |
| 已运行且端口可用 | 直接复用 → 最小化现有窗口 | 0 |
| 已运行但无端口 | 提示需 `-Restart`（端口只能启动时开） | 2 |

实测记录：冷启动 `IsIconic=True` + `9222=True` + 身份核验 `status=200`；复用场景同样能把已还原的窗口重新最小化。

## 云电脑 vs 本机工作区

插件在系统提示（`adapter.js`）里明确要求：

> 当前真实工作区位于用户本机，由 Harness 工具管理；豆包会话没有挂载这些文件……**不要使用豆包原生任务、云电脑或其他工具操作该工作区**。

所以豆包界面显示“云电脑/自动切本机项目”**不影响 DSH 干活**：真正读写文件的是 Harness 工具，走本机磁盘。会话归入哪个豆包项目由 `projectId`/`projectName` 配置决定，留空 = 不归档。

## ⚠️ 插件升级后必做

**`npm`/插件市场升级会覆盖 `node_modules/.../dist/`，补丁随之丢失。** 升级后：

1. 跑 `.\check-doubao-dock-patch.ps1`
2. 退出码 `1` = 上游仍不支持，需重跑 `.\patch-doubao-dock.ps1`
3. 退出码 `0` = 无需动作（上游已原生支持，或补丁仍在）
4. 退出码 `2` = 结构变了，需人工核对补丁规则是否还匹配

检查脚本会**先剥掉自己的补丁**再判断上游支持情况，避免自欺。

## 已上报上游

建议同时给作者提 issue：<https://github.com/Jensen0925/dsh-doubao-dock/issues>
诉求：`pickTarget` 支持 `doubaowork://`，exe 发现支持 `DoubaoWork.exe` / `Uninstall\DoubaoWork`。
上游修复后即可 `-Restore` 回到干净状态。

## DSH 权限自动同步补丁（2026-12-23，0.11.0）

上面的 `[patch:doubaowork]` 补丁针对 0.7.0；0.7.3 起上游已原生支持豆包工作。
新的独立补丁在 [authorization-sync/](./authorization-sync/README.md)：把 DSH 当前会话权限预设同步为豆包工作客户端授权模式（完全授权 → `always_allow` / `FullAccess=2`），避免在豆包端重复弹「申请权限」。

**插件升级后必跑**（升级会覆盖 `dist/`）：

```powershell
cd D:\obj\dsh-mod-sel\tools\doubao-dock\authorization-sync
.\apply-auth-sync-patch.ps1 -Check   # 0=在位，1=缺失需重打，2=结构变化需人工核对
.\apply-auth-sync-patch.ps1          # 幂等重打，自动备份+语法检查+失败回滚
```

打完重启 DSH。详细原理、文件清单和验证记录见 [authorization-sync/README.md](./authorization-sync/README.md)。
