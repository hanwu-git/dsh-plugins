# 输入框按钮组 更新日志

## 0.2.3 (2026-11-29)
- **修复两段式"杀完仍不拉起"**：阶段标记实测杀循环死在第三个 PID（已被级联终结的进程）——`$ErrorActionPreference="Stop"` 下 taskkill 对已死 PID 的 stderr（"没有找到进程"）**无论管道还是 `>$null 2>&1` 重定向形态都会被包装成终止性错误**，第二段脚本中途死亡。杀循环改用 .NET `Process.Kill()` + `Refresh()`/`HasExited` 前置判定（死进程直接跳过），不再依赖 taskkill，端到端演练全链路通过。

## 0.2.2 (2026-11-29)
- **修复重启"杀掉后没拉起"**：阶段标记实测证明 Electron 主进程的 Windows Job 会把插件 spawn 的整个 helper 链连坐（phases 断流点=主进程死亡点）。改为**两段式**：第一段（Job 内）只通过 WMI `Win32_Process.Create` 把第二段交给系统服务 WmiPrvSE 拉起（天然在 Job 外，行为学验证强杀后存活），第二段完成杀进程 → 等待 → 重新启动 DSH 全链路。红窗（Windows 崩溃恢复拉起 DSH）不应再出现，改为第二段干净拉起。

## 0.2.1 (2026-11-29)
- **修复重启按钮从未真正生效的问题**：原实现用 `spawn(powershell.exe, {detached:true})` 直接拉起助手，在 Windows 上 powershell 子进程会立即退出（约 150~450ms、exit code 0、无报错），脚本一行都没执行过——历史上的"重启成功"实为 8 秒后页面 reload 造成的假象。现改为 `cmd.exe /c powershell.exe` 中间层（实测可绕开该秒退、且宿主死亡后链路照常存活），验证标志改为 `%TEMP%\composer-buttons-last-run.txt` 出现新时间戳行。

## 0.2.0 (2026-11-27)
- 合并润色 / 刷新 / 重启为一行按钮组；每个按钮可独立开关并自定义悬停说明；确认按钮与开关控件适配深浅主题。

## 0.1.0
- 初始版本（prompt-polish 时期：输入框下方润色按钮）。


