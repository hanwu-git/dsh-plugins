# DSH 重启按钮与托盘重启项 分析报告

> 版本：v1.1 ｜ 日期：2026-11-29 ｜ 作者：GLM-5.3-Flash（DSH 会话）
> v1.1 增补：根因已定位并修复（方案 A）、托盘重启项已实现（方案 B），实施记录见文末"实施结果（2026-11-29 当日完成）"。
> 性质：v1.0 为纯分析；v1.1 起附实施记录。老韩原话需求：①检查两个 DSH 本体操作按钮（刷新/重启）与"直接退出后重新启动"的效果不一致问题，确认开发过程；②评估能否在系统托盘"打开 DSH / 退出 DSH"里增加"重启 DSH"选项；③有实现路径则写明。

---

## 一、结论先行

| 问题 | 结论 |
|---|---|
| ① 重启按钮与手动退出重启**感觉不一致** | **你的感觉是对的，插件的重启功能从未真正成功过。** 铁证：7 次重启请求，helper 脚本的落盘标记文件（`composer-buttons-last-run.txt`）一次都没出现过——脚本主体一行都没执行过。你感觉到的"重启成功"实为假象（详见二）。 |
| ② 开发过程有没有问题 | **有。** v0.2.0 开发时把 `helper-exit code=0` 当成了成功信号写进坑记（第 7 条"验证标志"），实际那是 powershell 秒退的假成功信号。当时的"验证通过"结论是错的，这是本次分析的直接收获。 |
| ③ 托盘能否加"重启 DSH" | **插件层面做不到，改 asar 可以但有代价。** 托盘菜单是 Electron 主进程硬编码模板，插件无任何托盘 API（已穷举验证：无 `ctx.tray` 服务、DESKTOP_IPC 枚举里无 restart 通道）。唯一路径是直接改 `app.asar`——可行（内置"重启应用与 Host"菜单代码已存在，只是 development 模式才显示），但会被自动更新覆盖（默认 10 分钟检查一次更新）。 |
| ④ 推荐路径 | **托盘重启 = asar 直改**（30 行代码，内置 `app.relaunch()` + `quitWithoutConfirmation()` 现成可用）；**按钮重启 = 改用官方 relaunch 语义**或修复 helper spawn（两方案见四、五）。 |

---

## 二、重启按钮诊断：功能从未成功

### 2.1 实现链路（现状）

- **刷新按钮**：`window.location.reload()`——只重载页面，Host 进程不动。这个功能正常，不在本次问题范围。
- **重启按钮**：浏览器 POST `/composer-buttons/restart` → Host 用 `node:child_process` spawn **detached powershell.exe** 助手 → 助手脚本：sleep 800ms → `taskkill` 逐 PID 杀全部 DSH 进程 → sleep 3s → `Start-Process` 重开 → 浏览器端 8 秒后 `location.reload()` 跟进新实例。

### 2.2 物证链（全部实测，非推测）

| # | 证据 | 来源 |
|---|---|---|
| 1 | 7 个 helper 脚本目录（2026-11-27 ~ 11-28）都存在、内容正确、时间戳与请求吻合 | `%TEMP%\composer-buttons-*` |
| 2 | 4 次（11-28 起）`helper-exit code=0` 全部在 **122~413ms** 内退出——脚本第一步 sleep 就是 800ms，根本没活到 | `%TEMP%\composer-buttons-report.log` |
| 3 | 脚本首行 `Add-Content ...last-run.txt` 的标记文件**从未存在过** | `Test-Path` = False |
| 4 | 同参数（`-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File`）、同脚本、同机器，从独立进程 spawn 完整跑通 6.2 秒、5 个阶段标记全写入 | 本次中性化复测 ×2 |
| 5 | 独立测试与生产的唯一差异 = spawn 的发起者（DSH Electron Host 内的 node child_process） | — |
| 6 | 11-28 17:34 最后一次重启请求后，今天（11-29）13:49 的 DSH 进程是手动启动的（日志无对应 restart-requested） | 进程 StartTime + 日志交叉 |

**结论**：powershell.exe 由 DSH Host spawn 后立即退出（code=0、无 stderr、脚本零执行）。精确根因需要下一版在 Host 内加 A/B 探针才能定位（候选：Electron 打包应用的环境块继承异常、Job Object/DETACHED_PROCESS 组合行为），但工程结论已经牢固：**重启功能从上线起就从未工作过**。

### 2.3 为什么"感觉有时成功了"

- Host 从未被杀 → 8 秒后 `location.reload()` 重连的就是**原宿主** → 页面重载 ≈ 按了一次刷新，"看起来像重启了"，但 Host 进程、端口、配置都没换。
- 11-27 的 2 次请求无 exit 记录（当时运行的还是无 exit 监听的旧版），无法回判，但同款 spawn 大概率同样失败。
- 这与你的直觉"和直接退出再启动的效果不太一致"**完全吻合**——因为它实际上就是"刷新页面"，从来不是"重启 DSH"。

### 2.4 顺带发现的次要问题（修复重启时一并处理）

1. **坑记第 7 条的验证标志是错的**：`helper-exit code=0` 被当成功信号，实际是秒退信号。已在本报告纠正，后续应更新坑记。
2. `try { taskkill ... } catch {}` 形同虚设——外部命令失败不抛 PowerShell 异常，catch 不到任何东西。
3. 脚本按 exe 路径匹配杀进程：若老韩同时开两台 DSH（不同安装路径没事，同路径的便携版会误杀）——当前单机场景无实际影响。

---

## 三、托盘"重启 DSH"可行性

### 3.1 现状：托盘菜单是硬编码的

`app.asar` 内 `DesktopTray` 类（`lib/types/tray.js`）：

```js
tray.setContextMenu(Menu.buildFromTemplate([
  { label: messages.openApplication, click: () => this.options.open() },   // 打开 DSH
  { type: "separator" },
  { label: messages.quitApplication, click: () => this.options.quit() },   // 退出 DSH
]));
```

- 插件 API 层面：**没有任何托盘服务**（穷举验证：`ctx.tray` / `get('tray')` / `service:try` 均不存在）。插件无法注册托盘菜单项。**做不到。**
- IPC 层面：`DESKTOP_IPC` 枚举（27 个通道）里没有 restart/reload 通道；渲染进程的"重启应用与 Host"菜单项被 `...development ? [...] : []` 三元短路——**正式版根本不出现**。

### 3.2 但 DSH 本体已有现成的优雅重启原语（重要发现）

`app.asar` 里已有完整的内置重启实现（`DesktopFatalRecovery` 与开发模式菜单共用）：

```js
restart: () => {
  app.relaunch();              // Electron 官方 API：退出后自动重启本应用
  quitWithoutConfirmation();  // skipQuitConfirmation = true; app.quit()
}
```

`quitWithoutConfirmation` 走的是**完整优雅退出链** `finishQuit()`：
- 跳过"确认退出"对话框（正常托盘退出要弹确认）
- `backend.close()` → Host 优雅收尾 → `operationJournal.drain(500)` → 各服务 dispose → `app.quit()`

**这正是"直接退出后重新启动"的同款链路**——也就是说，用这两个原语做出来的托盘重启项，与手动"退出→再开"的效果**严格一致**，不存在当前按钮的"假重启"问题。

### 3.3 asar 直改的风险与存活期

| 项 | 评估 |
|---|---|
| 技术可行性 | 高。改 `DesktopTray.relabel()` 的菜单模板 + 复用现成 `app.relaunch()/quitWithoutConfirmation()`，约 30 行。中文文案 `quitApplication` 旁已有 `restartAppHostMenu: "重启应用与 Host"` 现成可用。 |
| 退出确认差异 | 托盘"退出 DSH"走 `app.quit()` → `before-quit` → `quitConfirmation.confirm()` 弹确认框；重启项应直接调 `quitWithoutConfirmation()`（内置恢复/开发重启同款，不弹框）。这是合理差异，不是坑。 |
| **持久性（主要代价）** | DSH 内置 electron-updater，默认**每 10 分钟**检查一次更新（`DSH_DESKTOP_UPDATE_CHECK_INTERVAL_MS` 可调），一旦升级，`app.asar` 被官方包整体覆盖，直改即失效，需重做。 |
| 升级冲突 | 直改 asar 与官方更新在同一文件上竞争；若官方某版自己加了托盘重启，直改变成多余。 |
| 回滚 | 容易：改前备份 `app.asar`（约 200MB），出问题换回即可。 |

### 3.4 结论

- **插件侧加托盘菜单：不可行**（无 API，平台未开放）。
- **asar 直改：可行、效果好（官方同款优雅重启链）、工作量小（约 30 行），代价是升级即失、需要维护。** 若接受"每次 DSH 升级后重打一次补丁"，这是最优解。

---

## 四、修复方案：重启按钮（两案对比）

### 方案 A：改用官方 relaunch 语义（推荐）

**思路**：放弃外部 powershell helper，让 Host 进程自己"安排好身后事再退出"。

**实现路径**：
1. Host 侧（composer-buttons `index.js`）注册新路由 `/composer-buttons/graceful-restart`；
2. 在 Host 侧**拿不到 `app` 对象**（插件运行在 DSH Host 的 node 环境，不在 Electron 主进程），所以实际可用的等价链是：
   - Host spawn 一个**外置**重启器（不进 DSH 进程树、不继承 Electron Job），执行"等端口死 → 起新 exe → 退出"；
   - 关键差异：spawn 发起者改为**计划任务/独立进程**（如 `schtasks /create ... /sc once`，或写 `cmd /c start` 的方式），绕开 Electron spawn 的诡异秒退——**先加探针定位根因再定最终写法**；
   - Host 自己收到请求后调 `process.exit(0)` 或等 taskkill——Host 侧优雅退出链（backend close）在 `process.exit` 时不会完整执行，**这是与方案 B 的本质差距**。
3. 浏览器端 8 秒 reload 逻辑保留（跟进新端口）。

**优点**：插件可更新、随市场分发、所有装了插件的用户都能修好。
**缺点**：Host 侧的优雅退出链（确认对话框跳过、journal drain、服务 dispose）无法完整复刻——重启仍是"杀进程"变体，只是把"杀+拉"做稳了。

### 方案 B：asar 直改，给正式版解锁"重启应用与 Host"菜单 + 托盘项（推荐一并做）

**思路**：既然要改 asar 加托盘重启项（三.4），把开发模式的 `restartAppHostMenu`（"重启应用与 Host"）一并从 `development` 短路里解放出来，让应用菜单、托盘菜单都有官方原生的优雅重启。

**实现路径**（两处 asar 改动，合计约 30 行）：
1. `DesktopTray.relabel()` 菜单模板：在"退出 DSH"前插入：
   ```js
   { label: messages.restartAppHostMenu, click: () => { app.relaunch(); quitWithoutConfirmation(); } }
   ```
   （需把 `app`/`quitWithoutConfirmation` 传入 `DesktopTray` options，或在其闭包作用域内直接引用——asar 内该类与 main.js 同 bundle，闭包可达。）
2. 应用菜单 `...development ? [...] : []` 处：把 `restartAppHostMenu` 项移出三元，正式版也显示。
3. 中文文案已存在（`restartAppHostMenu: "重启应用与 Host"`），无需新增 locale。

**优点**：官方同款优雅重启链，与手动退出重启**严格等价**；一次直改同时解决托盘项+菜单项。
**缺点**：asar 改动随官方更新丢失（10 分钟检查一次更新，升级后需重打）。

### 建议

- **老韩自用机**：方案 B（asar 直改）。效果最好（严格等价手动重启），托盘+菜单一步到位；接受升级重打补丁的维护成本。
- **插件市场分发**（其他 DSH 用户）：方案 A。插件机制内做不到优雅重启，只能做稳"杀+拉"；asar 直改无法随插件市场分发。
- 两者不冲突：插件修 spawn 修复"能重启"，asar 直改提供"优雅重启"。

---

## 五、后续待办（v1.0 时未动 → v1.1 已全部完成）

| # | 事项 | 状态 |
|---|---|---|
| 1 | 修复 composer-buttons 重启按钮（方案 A） | ✅ 已完成（v0.2.1，见下） |
| 2 | asar 直改加托盘重启项 + 正式版应用菜单重启项（方案 B） | ✅ 已完成（见下） |
| 3 | 更新坑记第 7 条 | ✅ 已改写（废弃 code=0 假信号） |
| 4 | 发布流程：升 0.2.1 → CHANGELOG → 索引 → 推送 | ✅ 代码已就绪，本条 md 随本次提交入库 |

---

## 六、实施结果（2026-11-29 当日完成）

### 6.1 方案 A：插件重启按钮修复（composer-buttons v0.2.1）

**根因定位（比 v1.0 更进一步）**：在独立 node 复刻生产 `spawn('powershell.exe', {detached:true})` 精确写法——**175ms 秒退、code 0、无 stderr、脚本零执行，与生产完全一致**。变量隔离矩阵：

| 写法 | 结果 |
|---|---|
| `detached:true` 直接 spawn powershell（生产写法，stdio pipe/ignore/inherit 均试） | **秒退，脚本零执行** |
| `detached:true` + 不 unref | 秒退，脚本零执行 |
| 不 detach（普通 spawn）powershell | 7.7s 完整执行 ✅ |
| `detached:true` + `shell:true` | 9.1s 完整执行 ✅ |
| `detached:true` + **cmd.exe 中间层**（`cmd /c powershell ...`） | 8.9s 完整执行 ✅ |
| cmd 链 + 宿主 2s 后 `process.exit` 自杀 | **脚本照常跑完** ✅ |

**结论**：node 的 `detached:true`（Windows `DETACHED_PROCESS` 标志）与 powershell.exe 直接组合存在兼容缺陷；cmd.exe 作为中间层可绕开，且实测宿主死亡后链路照常存活——满足"杀宿主后重启"的核心需求。

**修复**：`launchHelper` 改为 `spawn('cmd.exe', ['/c', 'powershell.exe', ...], {detached:true, stdio:'ignore', windowsHide:true})`。验证标志改为 `%TEMP%\composer-buttons-last-run.txt` 出现新时间戳行（脚本首行写入）。

**待老韩真机验证**：下次 DSH 运行中点"重启"按钮，重启后检查该文件应出现新行。（外部脚本无法过连接器信任栏，按钮是唯一验证路径。）

### 6.2 方案 B：asar 直改托盘+菜单重启项（已完成并替换生产文件）

**三处补丁**（`lib/main.js`）：
1. `DesktopTray.relabel()` 菜单模板：分隔线与"退出"之间插入 `messages.restartAppHostMenu` 项，click → `this.options.restart()`；
2. `new DesktopTray({...})` options 增加 `restart: () => { if (quitting) return; app.relaunch(); quitWithoutConfirmation(); }`——与内置崩溃恢复重启、开发模式菜单**同一官方链路**（先 `app.relaunch()` 登记，再走 `finishQuit()` 完整优雅退出：backend close → journal drain(500ms) → 各服务 dispose → `app.quit()`，不弹确认框）；
3. 应用菜单把 `restartAppHostMenu` 从 `...development ? [...] : []` 三元短路里移出——正式版应用菜单也显示"重启应用与 Host"。

**工程记录（重打包三关）**：
- fuse 检查：未发现 asarIntegrity 魔术串（老版 Electron），直改可行；
- 朴素 `asar pack` 会把 1666 个原 unpacked 文件内联进 archive（449MB vs 原 209MB），破坏 `.unpacked` 运行时解析——必须还原 unpacked 标记；
- `--unpack` glob 一次塞 1666 路径超过 minimatch 模式长度上限（"pattern is too long"）——给本地 `@electron/asar` 打了 5 行补丁让它接受**函数型 unpack**（按原 header 的 unpacked 精确列表逐文件判定），重打包 185MB、unpacked 1666/1666 全对、磁盘抽检通过。

**部署状态**：
- 原版备份：`D:\Program Files\DHS\resources\app.asar.bak-20261129`（209MB，可随时回滚）
- 新 `app.asar` 已替换（185MB），`app.asar.unpacked` 目录原样复用（未改动）
- **下次 DSH 完全重启后生效**：托盘右键将出现"重启应用与 Host"（位于"打开"与"退出"之间），应用菜单同款

**维护提醒**：DSH 官方升级（electron-updater，默认每 10 分钟检查）会覆盖此 asar，托盘重启项即失效——需要重打补丁（工具链已留存：`D:\obj\asar-work\{patch_tray.cjs, repack2.cjs, patch-asar-lib.cjs}`）。

### 6.3 两个方案的效果差异（如实写明）

| | 插件按钮（方案 A 修复后） | 托盘/菜单项（方案 B） |
|---|---|---|
| 重启方式 | taskkill 杀进程树 → 3 秒后 Start-Process 重开 | `app.relaunch()` + 官方优雅退出链 |
| 退出是否优雅 | 否（强制杀） | **是**（backend close → journal drain → dispose） |
| 与"手动退出再启动"的等价度 | 高但非严格等价（杀 vs 优雅退） | **严格等价**（同一条 finishQuit 链） |
| 分发 | 随插件市场，装了就有效 | 仅本机，升级即失 |

---

*本报告所有结论基于：`%TEMP%\composer-buttons-report.log` 30 行日志、7 个 helper 脚本目录、2 次独立复测（完整跑通 6.2s）、`app.asar` 反汇编（DesktopTray / DESKTOP_IPC / DesktopFatalRecovery / finishQuit / DesktopUpdateSchedule 五处源段）。*
