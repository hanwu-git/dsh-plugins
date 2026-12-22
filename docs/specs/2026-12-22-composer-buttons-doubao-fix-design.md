# composer-buttons 0.2.9：豆包插件检查/修复按钮设计

日期：2026-12-22 · 状态：已确认（老韩拍板「同一脚本两种模式」「包内 scripts/」「行内简短状态」「确认，开干」）

## 背景

豆包插件 `dsh-doubao-dock` 在长任务超时后可能残留 `GENERATION_UNCONFIRMED` 锁
（`state.json` 的 `requestBarriers` / `requestIntents`），需要跑
`doubao-dock-unstuck.ps1` 清理并重启 DSH。老韩希望在 composer-buttons 按钮组里
直接放两个按钮执行：

- `pwsh -File <script> -CheckOnly`（只读检查）
- `pwsh -File <script> -AutoRestart`（清锁并自动重启 DSH，约 30 秒）

## 架构（方案 A）

两个专用 Host 路由，均位于 `rejected(req, res)` 连接信任栅栏后、POST only；
脚本路径由 Host 模块自身目录解析，**不接受客户端传路径或任意命令**：

- `POST /composer-buttons/doubao-check`：同步 `spawn('pwsh', ['-NoProfile','-File', script, '-CheckOnly'])`
  ，30s 硬超时，捕获 stdout，解析 `state:` 与 `gencheck:` 行，返回 `{ok, summary, detail}`。
- `POST /composer-buttons/doubao-fix`：写临时包装脚本 `%TEMP%\composer-buttons-doubao-fix.ps1`
  （内容 `& pwsh -File <script> -AutoRestart`），复用 `launchHelper()` 的
  `cmd.exe -> powershell.exe` detached 链（避免直接 detached powershell 秒退），
  返回 `{ok:true,pid}`。`-AutoRestart` 会杀掉当前 DSH 进程，因此**绝不能**在宿主进程内同步等待。

## 组件

### ① 脚本落地

- 从 `D:\obj\DHSws\doubao-dock-unstuck.ps1` 拷到 `packages/composer-buttons/scripts/doubao-dock-unstuck.ps1`。
- 仅把默认 `$LogPath` 改为 `Join-Path $PSScriptRoot 'doubao-dock-unstuck.log'`，
  不再写死 `D:\obj\DHSws`。其余逻辑（CDP 生成检查、备份清锁、停/启 DSH、重启后校验）保持原样。
- `package.json.files` 确认包含 `scripts/`。

### ② Host（`index.js`）

- 新增 `DOUBAO_CHECK_PATH = '/composer-buttons/doubao-check'`、
  `DOUBAO_FIX_PATH = '/composer-buttons/doubao-fix'`。
- `Config.buttons` 增加 `doubaoCheck`、`doubaoFix`（与现有按钮同构：visible/note/provider/model
  均 `.volatile()`）；`order` 默认追加两按钮到末尾：
  `['polish','goOn','retry','refresh','restart','doubaoCheck','doubaoFix']`。
- 摘要解析：`state:` 行取 `barriers`/`intents` 数量，`gencheck:` 行取 `generating`/`check`：
  - 无 barrier/intents 且非 generating →「检查通过：无待清锁，豆包未在生成」
  - 有 barrier/intents →「发现 N 个 barrier / M 个 intent，可点『修复』清理」
  - generating=true →「豆包仍在生成中，请等完成后再修复」
  - 脚本异常/超时 → 返回错误消息与日志路径。

### ③ 浏览器半（`client.js`）

- `DEFAULT_ORDER` 追加 `doubaoCheck`、`doubaoFix`；`BUTTON_ICONS` 加放大镜（检查）与扳手（修复）。
- `dictionaries` 加中英文案：中文两字标签「检查」「修复」，tooltip 注明「豆包插件」。
- 「检查」：POST `doubao-check`，按钮行内显示一行中文摘要（行内状态，不弹窗）。
- 「修复」：点击弹确认框（复用现有 dialog，文案说明清锁并重启 DSH 约 30 秒）→
  POST `doubao-fix` → 行内显示「已发起修复，约 30 秒后重启完成」→ 35 秒后 `window.location.reload()`。

### ④ 配置与验证

- `cordis.patch.yml` 的 `order` 同步补两项。
- `verify-config.cjs` 空串默认值断言 15 → 21（7 按钮 × note/provider/model）。
- 补充新路由/摘要解析的离线验证；`node --check` + `release-check.cjs`。

### ⑤ 版本

0.2.9，CHANGELOG 记录；发布（提交+刷索引+push）在验证通过后另行确认。
