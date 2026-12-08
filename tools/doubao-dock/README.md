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

## 补丁内容（5 处，均带 `[patch:doubaowork]` 标记）

| # | 函数 | 改动 |
|---|---|---|
| 1 | `pickTarget` | 接受 `doubaowork://doubaowork-chat`；仍排除 `doubaowork-background` |
| 2 | `windowsRunningClient` | `Get-Process -Name DoubaoWork,Doubao`，正则 `Doubao(?:Work)?\.exe` |
| 3 | `windowsInstalledClient` | 注册表键优先查 `Uninstall\DoubaoWork`，候选路径加 `DoubaoWork.exe` |
| 4 | `clientRunning` | 先查 `DoubaoWork.exe`，再回落 `Doubao.exe` |
| 5 | `discoverClientExe` 兜底 | `<root>\DoubaoWork\` 两种布局 |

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
