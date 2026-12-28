# 输入框按钮组 更新日志

## 0.3.5 (2026-12-27) — 重启优先走优雅链，失败才强杀
- **问题**：原「重启」只会强杀进程树再 `Start-Process` 重开，与 DSH 官方重启链（`app.relaunch(argv)` + `quitWithoutConfirmation()` → `finishQuit()`：Host 正常关闭 → journal drain → 服务 dispose → `app.quit()`）不等价——不保留启动参数、不做优雅收尾；杀不掉时（2026-12-27 20:56 实测 `s2-kill-failed-25316`）还会静默假成功。
- **前提核实（0.4.0-rc.1 实测）**：`DESKTOP_IPC` 无 quit/restart 通道；preload 未暴露对应 API；Host 侧无应用级重启服务；Host 自行退出会让壳弹「应用已意外停止」致命框（`DesktopHostProcess.stop()` 先置 `stopping=true` 再发 shutdown，自退时 `fail()` 必触发）。因此插件唯一能驱动的官方优雅入口是**让壳自己退出**。
- **实现（优雅优先）**：helper 先按「拥有应用可见窗口的进程」定位桌面壳（Host 是壳的孙进程：2120 → 14104 → 26076，`process.ppid` 不可靠），再向该进程的可见窗口投递 `WM_ENDSESSION` + `WM_CLOSE`——前者让 `sessionEnding=true`（关窗不再隐藏到托盘、`before-quit` 跳过确认），后者触发 `window-all-closed` → `app.quit()` → `finishQuit()`，即官方同款收尾。随后轮询等待进程自然退出，并用**退出前从 WMI 捕获的原命令行**重新拉起（保留 `--updated` 等开关）。
- **兜底**：等待超时（默认 6000ms，可调 1000–60000）、找不到壳窗口、或版本低于 0.4 → 回落到原来的强杀 + 重开；全程写 `composer-buttons-phases.txt`（`g1-*` 为优雅路径，`s2-*` 为强杀路径），点了哪条路径可事后核对。
- **新增设置**：`gracefulRestart`（默认开）、`gracefulTimeoutMs`（默认 6000）；设置卡新增「优雅重启」开关与等待毫秒输入。
- **版本闸门**：仅当壳版本 ≥ 0.4.0（含 `0.4.0-rc.1` 等预发布）且运行在桌面壳内（`DSH_CLIENT_VERSION` 存在）时尝试；否则直接走强杀，行为与 0.3.4 一致。
- 验证：新增 `verify-graceful-restart.cjs` **27/27**（版本闸门 10 项 + 生成脚本断言 16 项 + PowerShell 5.1 解析器 1 项）；`verify-buttons` 40/40、`verify-config` 5/5（布尔默认 7→8）、`verify-doubao-fix` 32/32、`verify-attachment-route` 14/14、`diagnose-order` 7/7；两份源码 `node --check` 通过。
- **顺带修掉三处改动前就存在的脚本漂移**（与本次功能无关，但会让闸门变红）：`verify-attachment-route.cjs` 的简易转译器不认 `export async function`（HEAD 即失败）；`diagnose-order.cjs`、`verify-config.cjs` 的入口仍指向旧包名 `@local/composer-buttons`；`verify-doubao-fix.cjs` 的版本断言停在 0.3.3。

## 0.3.4 (2026-12-27)
- `engines.dsh` 改为 `>=0.3.0-0 <0.5.0-0`：兼容 DSH 0.3 系列与 **0.4 大版本下全部小版本**（0.4.0 ~ 0.4.x），上限不含 0.5.0。
- 注意 semver 预发布规则：单段范围会排除 `0.4.0-alpha/rc`，若将来需要在 0.4 预发布上安装，需改写成 `^0.3.0-rc.4 || ^0.4.0-0`。

## 0.3.3 (2026-12-26) — 修复按钮彻底消除黑框且 DSH 不再依附控制台
- **问题**：0.3.2 去掉嵌套 powershell 后，WMI 创建的隐藏 stage 2 在 Windows 11 Terminal 下仍分配了可见控制台黑框；脚本用 `Start-Process $DshExe` 拉起 DSH 时，DSH 继承该控制台句柄，关框即杀 DSH。
- **双保险修复**：① `doubao-dock-unstuck.ps1` 的 `-AutoRestart` 改由 `Invoke-CimMethod Win32_Process.Create` 拉起 DSH（父进程为 `WmiPrvSE`，彻底脱离控制台与 Windows Job）；② stage 2 启动时用 Win32 `GetConsoleWindow` + `ShowWindow(hWnd, 0)` 显式隐藏可能弹出的控制台窗口，日志仍写文件与 `composer-buttons-phases.txt`。
- 验证：`verify-doubao-fix.cjs` **32/32**（新增 WMI 拉起 DSH 与控制台隐藏断言）、`verify-buttons` 40/40、`release-check` 31/31，PS 5.1 对脚本及生成的 stage 2 均解析 0 错误。

## 0.3.2 (2026-12-26) — 修复按钮不再残留可见控制台窗口
- **问题**：0.3.1 的「修复」在隐藏 WMI stage 2 里又嵌套启动了一个 `powershell.exe -File doubao-dock-unstuck.ps1 -AutoRestart`，这层分配了可见的 Windows Terminal 控制台；脚本内 `Start-Process $DshExe` 从该控制台拉起 DSH，导致新 DSH 继承其控制台/进程组，关闭黑窗口会连带关闭 DSH。
- **修复**：stage 2 直接 `& '<script>' -AutoRestart`（去掉嵌套 `powershell.exe`），与「重启」按钮同构：只有一层隐藏的 WMI stage 2，无可见窗口，DSH 不再挂在可关闭的控制台下。
- 验证：`verify-doubao-fix.cjs` 新增「fix 链路无嵌套 powershell.exe / stage2 无 powershell.exe」断言，31/31 通过；`verify-buttons` 40/40、`release-check` 31/31 通过。

## 0.3.1 (2026-12-25) — 修复按钮的 DSH 重启复用重启按钮的两阶段 WMI 逃逸
- **根因**：「修复」(`POST /composer-buttons/doubao-fix`) 原来只用单阶段 `cmd.exe → powershell.exe` 调 `doubao-dock-unstuck.ps1 -AutoRestart`；脚本杀掉 DSH 主进程时，Windows Job 级联终止仍在 Job 内的助手，导致 state.json 清了但 DSH 没能重新拉起。「重启」按钮之所以好用，是因为它先把 stage 2 交给 WMI (`Win32_Process.Create`)，由 `WmiPrvSE.exe`（系统服务）在 DSH Job 之外执行。
- **修复**：抽出 `writeWmiEscape(stage2Body, { label, exePath })`，重启按钮与修复按钮共用同一套两阶段 WMI 逃逸；修复的 stage 2 在 Job 外执行 `-AutoRestart`，并在 `composer-buttons-phases.txt` 写 `fix-s1-*`/`fix-s2-*` 诊断标记。
- 验证：`verify-doubao-fix.cjs` **31/31**、新增 WMI 两阶段与 `-AutoRestart` 断言；`verify-buttons` 40/40、`release-check` 31/31 全过。

## 0.3.0 (2026-12-24) — 检查/修复按钮适配 PowerShell 5.1 + 豆包端口自愈
- **根因修复：按钮在无 PowerShell 7 的机器上必然失败**。两条豆包路由与脚本用法原来硬编码 `pwsh`，本机只有 Windows 自带的 PowerShell 5.1，点「检查/修复」即「检查启动失败」。`index.js` 两条调用链与 `scripts/doubao-dock-unstuck.ps1` 用法说明全部改为 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File`。
- **脚本新增「豆包在跑但没开 9222 调试端口」自愈**（原盲区）：`Get-BridgeState`（TcpClient 1.5s 探测端口 + DoubaoWork 进程检测）在 `-CheckOnly` 增发 `dbridge: {port,process}` 行；helper mjs 加 `node:net` 端口预探测，端口未开时提前返回 `port-closed` 而非误报 unavailable；`-AutoRestart` 清锁前若豆包在跑且端口未开，`Restart-DoubaoWithPort` 自动结束全部 DoubaoWork 进程并以 `--remote-debugging-port=9222` 重新拉起（15s 轮询端口就绪）。
- **检查结论更准**：`summarizeDoubaoCheck` 新增 dbridge 分支——端口未开且豆包在跑 →「豆包在运行但调试端口 9222 未开放」；豆包未运行 →「豆包官方客户端未运行」；均附待清锁计数与「可点修复」提示。
- **PowerShell 5.1 兼容加固**：杀 DSH 进程的 `taskkill 2>$null` 改为 .NET `Kill()` + try/catch（EAP=Stop 下对已退出 PID 的 taskkill stderr 会升级为终止错误）；`$aj.barriers.Count` 改 `@($aj.barriers).Count`（单条目 PSCustomObject 无 Count 属性）。
- 文案同步（zh/en）：修复按钮悬停说明与设置卡描述注明「豆包未开调试端口时自动带端口重启豆包」。
- 顺手清理发布闸门遗留债务：`cordis.patch.yml` 删除冗余的 `exePath: 'D:\Program Files\DHS\...'`（机特定路径，触发 release-check「bundle patch 无机器特定路径」断言；`index.js` 的 Config schema 默认值同值，删行零行为变化）。
- 验证：`verify-doubao-fix.cjs` 扩到 **29 项**（版本 0.3.0、powershell.exe 断言、dbridge 摘要四分支、脚本加固断言）；`doubao-dock-unstuck.ps1` PS 5.1 `Parser::ParseFile` 通过、实跑 `-CheckOnly` 只读通过；`verify-buttons` 40/40、`verify-attachment-route` 14/14、`diagnose-order` 7/7、`verify-config` 4/4、`release-check` 26/26 全过；两份源码 `node --check` 通过。

## 0.2.9 (2026-12-22) — 豆包插件检查/修复按钮
- 新增两个按钮「检查」「修复」（统一描边 SVG 图标：放大镜勾选 / 扳手），按钮组内可开关、排序、自定义说明（与原有五按钮同构，均纳入 `Config.buttons` 与 `order`）。
- **检查**：`POST /composer-buttons/doubao-check` 在 Host 内同步运行 `scripts/doubao-dock-unstuck.ps1 -CheckOnly`（30s 超时），解析 `state:` / `gencheck:` 日志行为一行中文结论：无待清锁 / 发现 N 个 barrier 可点修复 / 豆包仍在生成中 / 错误；只读不改文件，完整日志写脚本同目录 `doubao-dock-unstuck.log`。
- **修复**：点击弹确认框（说明清锁并重启 DSH 约 30 秒），`POST /composer-buttons/doubao-fix` 复用 detached `cmd.exe → powershell.exe` 链跑 `-AutoRestart`；脚本会备份并清理 `state.json` 的 `requestBarriers`/`requestIntents`，关闭并重新拉起 DSH，页面在 35 秒后自动 reload 到新实例。绝不在宿主进程内同步等待（否则随 DSH 退出被杀）。
- 脚本从 DHSws 拉入包内 `scripts/doubao-dock-unstuck.ps1`（`package.json.files` 已纳入 `scripts/*.ps1`），默认日志路径改为 `$PSScriptRoot\doubao-dock-unstuck.log`，不再写死 `D:\obj\DHSws`；两条路由均在连接信任栅栏后、POST only，不接受客户端传路径或任意命令。
- 验证：`verify-buttons.cjs` 40/40（断言 5→7 按钮）、`verify-attachment-route.cjs` 14/14（转译器兼容 `import.meta.url`）、`diagnose-order.cjs` 7/7、`verify-config.cjs` 4/4（断言更新为 7 按钮 × 3 = 21 个空串默认值）、新增 `verify-doubao-fix.cjs` 21/21（摘要解析全分支与路由信任栅栏）、`release-check.cjs` 31/31；两份源码 `node --check` 通过。

## 0.2.8 (2026-12-18) — 统一图标 + 每按钮独立模型路由
- **统一视觉**：五个主按钮、撤销、重置顺序全部改为统一描边 SVG 图标（14px、1.8 线宽、`currentColor`），删除字符前缀（`▶ ↺ ⟳ ⏻ ↺`）；中文标签统一两字（润色/继续/重试/刷新/重启/撤销）。
- **每按钮独立模型路由（方案 A）**：schema 五个按钮统一增加 `provider` / `model` 字段（默认空、volatile）。设置卡里 `MODEL_BUTTONS` 集合内的按钮（现为润色）行内渲染「渠道 + 模型」两列下拉：目录来自 Host 新路由 `POST /composer-buttons/models`（`ctx.llm.listProviders/listModels`，8s deadline，单渠道失败保留空组）；换渠道自动清模型；已存值不在目录提示「不在可用列表」；只选一个渠道/模型为**中间态灰提示**（红色仅留给已存值失效）。
- **修复：按钮设置写入被 Host 整批拒绝**（「选完渠道就弹回」根因）：DSH `settings.write` 校验每个 mutate op 路径必须是 volatile 节点，容器路径 `['buttons']` 不满足 → 旧整值写入必拒（诊断日志 15:18 连续 4 条 `settings-write-refused`）。`write()` 改为**逐叶子路径原子提交**（一次 mutate 携带全部 `['buttons', id, visible|note|provider|model]` op，仍是单事务），并补 `settings-write-result`（含 op 数）诊断埋点。
- **润色按钮路由决策**（客户端 `resolvePolishChoice` + Host `resolvePolishRoute` 读 `config.buttons.polish`）：双空跟随当前会话；双齐走独立路由（不含推理档位）；只填一个本地拒发 + Host 409 `polish-route-invalid`；悬停提示显示当前路由摘要。
- 新按钮泛化规则：调用大模型的新按钮只需在客户端 `MODEL_BUTTONS` 集合加 id，schema 字段与行内选择器自动生效。
- 词典新增 zh/en 各 14 条（路由区文案、目录加载/失败/空态）；`ensureStyles` 支持已注入样式标签的内容更新。
- 验证：`verify-buttons.cjs` 40/40、`verify-attachment-route.cjs` 14/14、`diagnose-order.cjs` 7/7、`verify-config.cjs` 4/4（断言更新为 15 个空串默认值）、`release-check.cjs` 31/31；两份源码 `node --check` 通过。设置写入/模型目录/独立路由润色已在运行实例人工验收。

## 0.2.7 (2026-12-12) — 重试带回图片与附件
- **【重试】现在同时恢复最后一次用户消息的文字 + 图片 + 文件**：读回持久附件的字节、在浏览器重建 `File`、经 `conversation.createDrafts` + `inputActions.addAttachments` 放回输入框，仍**只填入不自动发送**。无附件时走原快速路径，行为不变。
- 图片走 `session.readAttachment(ref)`（网关授权读回）；普通文件新增 Host 路由 `POST /composer-buttons/attachment-bytes`，只接受不透明 `attachmentId` + 有效 `bytes`（不接受路径）、挂连接信任闸、单文件上限 50MB（base64 JSON 传输的内存代价，远低于 DSH 存储上限 200MB）、30s 超时，读字节用 `ctx.attachments.readFileStream` 流式读取并逐块校验上限。
- 容错：单个附件失败跳过并计数、文字照常填入并给非阻断提示；全部失败时提示手动重新添加；恢复期间按钮禁用防重复点击；会话切换/卸载用 ref guard 丢弃过期异步结果。
- `hasRetryable` 现在「有文字或有附件」即置为可用，纯附件消息也能重试；tooltip/设置说明同步更新（zh/en）。
- 注入面新增 `conversation` / `sessions` 服务与 `@deepseek-ai/dsh-api-session-controller` 客户端依赖；服务不可用时图片无法恢复（文件仍走 Host 路由），始终保住文字。`uploadImages` 按会话是否 subagent 派生（subagent 图片走内联、不走上传）。
- 验证：`scripts/verify-buttons.cjs` 扩到 **40 项**（新增 14 项附件恢复断言，含 addAttachments 返回 false、全失败、i18n 键）；新增 `scripts/verify-attachment-route.cjs` **14 项** Host 路由断言（信任闸真拦截且未读字节/GET 拒绝/非法引用/缺 bytes/超限声明与流式超限/读失败/正常返回）。

## 0.2.6 (2026-12-08) — 修复顺序调整后自动复原
- **根因**：`order` 字段少了 `.volatile()`。DSH 的设置投影**只认 volatile 节点**（`dsh-settings/src/schema.ts` 的 `volatileForm()` 把 schema 过滤成只剩 volatile 字段），所以 `describe()` 从不返回 `order`，卡片每次渲染都读到 `undefined` 而回退默认顺序；`mutate()` 对非 volatile 路径直接抛 `Config field "order" is not volatile`。加 `.volatile()` 后，`volatileForm`/`projectForm`/`applyPathOp`/`isVolatilePath` 四道关卡全部放行。
- **附带修掉两处会加重"复原"观感的问题**：
  - `mutate()` 的返回值是 **boolean**，`false` 表示 Host 拒写并回滚自己的状态。原来只 `await` 不看结果，写入被拒也当成功、下一拍读回就"复原"。现在检查返回值，失败时回滚本地顺序并显示「保存被拒绝」。
  - 配置订阅原来每次都 `setState(新对象)`，而 `normalizeOrder`/`normalizeButtons` 必定返回新引用，导致无关通知也重渲染。新增 `sameOrder`/`sameButtons` 比较，值没变就保留原引用。
- **新增诊断脚本** `scripts/diagnose-order.cjs`：按 DSH 真实代码路径（`volatileForm` → `projectForm` → `applyPathOp` → `isVolatilePath`）逐步模拟读写往返，7 项断言。修复前 `order` 在第 1 步就被过滤掉，能稳定复现"改完复原"。
- 验证脚本扩到 **26 项**，新增「拒写必须上报诊断」用例。

## 0.2.5 (2026-12-08)
- **新增按钮顺序配置**：设置卡片每行带 ↑ / ↓，卡片里的先后就是输入框下方按钮的左右次序；顺序持久化在 `order` 字段，改了立即生效。顺序与默认不同时卡片底部出现「恢复默认顺序」。
- `normalizeOrder` 容错：只认已知按钮 id、自动去重、缺失的按内置顺序补齐——旧的 profile 配置里没有 `order`，或顺序数组残缺/含脏值时，五个按钮依然全部渲染（隐藏按钮只能靠 `visible`，不会被顺序遗漏误伤）。
- 润色按钮的「撤销」现在跟着润色按钮走：把润色移到别处，撤销仍紧跟在它后面。
- 验证脚本扩到 **23 项**：新增顺序生效、残缺顺序补齐、未知 id 与重复项剔除、隐藏按钮从有序行里剔除、设置卡片每行都有 ↑↓、首行不能上移/末行不能下移、下移写入的路径与值正确。

## 0.2.4 (2026-12-08)
- **新增【继续】**：把「继续执行」填入输入框并立即发送，作为一条新消息追加到当前对话。不复用官方那个"继续生成"主按钮（那个只在上一轮失败时出现），两者语义不同，悬停提示已写明。
- **新增【重试】**：把本会话**最后一次发送的用户消息**放回输入框，**仅填入不自动发送**。文本取自 Chat 快照（`useChat` 的 `nodes` + `order`），只取 `type === 'text'` 的块拼合，图片/文件不还原。无可用消息时按钮置灰。
- **两者都遵守"非空不覆盖"**：输入框已有内容时点击只提示、不改动草稿（2026-12-08 老韩确认）。
- 新增 `scripts/verify-buttons.cjs`：桩化 `__ModuleLoader__` + React 离线渲染，12 项断言覆盖按钮顺序、置灰、取最后一条、只填入不发送、非空拒绝。
- `Config` schema 与 `cordis.patch.yml` 同步补 `buttons.goOn` / `buttons.retry`（`configForms` 写入目标必须预先声明）。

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
