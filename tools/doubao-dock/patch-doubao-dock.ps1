#!/usr/bin/env pwsh
<#
.SYNOPSIS
    为 dsh-doubao-dock 打「豆包工作 (DoubaoWork)」兼容补丁。

.DESCRIPTION
    背景：插件 dsh-doubao-dock 是为旧版「豆包」(Doubao.exe / doubao://) 写的。
    本机装的是「豆包工作」(DoubaoWork.exe / doubaowork://)，多处不兼容导致报
    「豆包签名桥不可用，请先打开启用调试端口的官方客户端」：

      1. pickTarget()            只认 https://www.doubao.com 和 doubao://doubao-chat
      2. windowsRunningClient    只查进程 Doubao
      3. windowsInstalledClient  只查注册表 Uninstall\Doubao
      4. clientRunning           只 tasklist Doubao.exe
      5. Program Files 兜底      只拼 <root>\Doubao\

    本脚本对 dist/doubao/bridge.js 做幂等补丁（已打过则跳过），先备份，改完自动
    做语法检查，失败自动回滚。

.PARAMETER Restore
    还原到最近的备份。

.EXAMPLE
    .\patch-doubao-dock.ps1
.EXAMPLE
    .\patch-doubao-dock.ps1 -Restore
#>
[CmdletBinding()]
param(
    [switch]$Restore,
    [string]$PluginRoot = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-doubao-dock"
)

$ErrorActionPreference = 'Stop'
$bridge = Join-Path $PluginRoot 'dist\doubao\bridge.js'
if (-not (Test-Path $bridge)) {
    throw "找不到 $bridge —— 请确认 dsh-doubao-dock 已安装，或用 -PluginRoot 指定。"
}

$bridgeDir = Split-Path $bridge
$backups = @(Get-ChildItem $bridgeDir -Filter 'bridge.js.bak-doubaowork-*' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending)
$backup = if ($backups.Count -gt 0) { $backups[0].FullName } else { $null }

if ($Restore) {
    if (-not $backup) { throw '没有可用备份，无法还原。' }
    Copy-Item $backup $bridge -Force
    Write-Host "已还原: $bridge" -ForegroundColor Green
    Write-Host "来源:   $backup"
    exit 0
}

$text = Get-Content $bridge -Raw -Encoding UTF8
$version = (Get-Content (Join-Path $PluginRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version

if ($text.Contains('[patch:doubaowork]')) {
    Write-Host "插件 $version 已打过补丁，跳过。" -ForegroundColor Yellow
    Write-Host '如需重打，先执行 -Restore 再运行。'
    exit 0
}

if (-not $backup) {
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $backup = Join-Path $bridgeDir "bridge.js.bak-doubaowork-$stamp"
    Copy-Item $bridge $backup
    Write-Host "已备份: $backup"
}

# 每条替换都是「原文片段 -> 新片段」，逐条应用并记录是否命中。
$rules = New-Object System.Collections.ArrayList
function Add-Rule([string]$name, [string]$old, [string]$new) {
    [void]$rules.Add([pscustomobject]@{ Name = $name; Old = $old; New = $new })
}

# ---- 1. pickTarget：接受 doubaowork://doubaowork-chat ----
Add-Rule 'pickTarget' @'
            return url.origin === 'https://www.doubao.com'
                || ((url.protocol === 'doubao:' || url.protocol === 'chrome:') && url.hostname === 'doubao-chat' && !url.port);
'@ @'
            return url.origin === 'https://www.doubao.com'
                || ((url.protocol === 'doubao:' || url.protocol === 'chrome:') && url.hostname === 'doubao-chat' && !url.port)
                // [patch:doubaowork] The installed client is 豆包工作 (DoubaoWork), whose chat
                // surface is `doubaowork://doubaowork-chat/chat` instead of `doubao://doubao-chat`.
                // Its background target carries no cookie jar, so only the chat host is accepted.
                || (url.protocol === 'doubaowork:' && url.hostname === 'doubaowork-chat' && !url.port);
'@

# ---- 2. windowsRunningClient：探测 DoubaoWork 进程 ----
Add-Rule 'windowsRunningClient' @'
        const { stdout } = await runWindowsDiscovery('Get-Process -Name Doubao -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path', signal);
        const executable = stdout.split(/\r?\n/).map(value => value.trim()).find(Boolean);
        if (executable && /(?:^|[\\/])Doubao\.exe$/i.test(executable) && existsSync(executable))
'@ @'
        // [patch:doubaowork] Probe 豆包工作 (DoubaoWork) as well as legacy 豆包 (Doubao).
        const { stdout } = await runWindowsDiscovery("Get-Process -Name DoubaoWork,Doubao -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path", signal);
        const executable = stdout.split(/\r?\n/).map(value => value.trim()).find(Boolean);
        if (executable && /(?:^|[\\/])Doubao(?:Work)?\.exe$/i.test(executable) && existsSync(executable))
'@

# ---- 3a. 注册表键：加入 DoubaoWork ----
Add-Rule 'registry-keys' `
    "`$keys=@('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Doubao'," `
    "`$keys=@('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\DoubaoWork','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\DoubaoWork','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\DoubaoWork','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Doubao',"

# ---- 3b. 注册表候选路径：加入 DoubaoWork.exe ----
Add-Rule 'registry-candidates' @'
            const candidates = /(?:^|[\\/])Doubao\.exe$/i.test(raw)
                ? [raw]
                : [win32.join(win32.dirname(raw), 'app', 'Doubao.exe'), win32.join(win32.dirname(raw), 'Doubao.exe')];
'@ @'
            // [patch:doubaowork] Accept the DoubaoWork image and both install layouts.
            const candidates = /(?:^|[\\/])Doubao(?:Work)?\.exe$/i.test(raw)
                ? [raw]
                : [
                    win32.join(win32.dirname(raw), 'app', 'DoubaoWork.exe'),
                    win32.join(win32.dirname(raw), 'DoubaoWork.exe'),
                    win32.join(win32.dirname(raw), 'app', 'Doubao.exe'),
                    win32.join(win32.dirname(raw), 'Doubao.exe'),
                ];
'@

# ---- 4. clientRunning：tasklist 认 DoubaoWork.exe，放宽超时并修正误导文案 ----
Add-Rule 'clientRunning' @'
            const { stdout } = await run('tasklist', ['/FI', 'IMAGENAME eq Doubao.exe', '/NH'], 5000, signal);
            running = /Doubao\.exe/i.test(stdout);
        }
        catch {
            signal?.throwIfAborted();
            throw new BridgeStartupError('无法确认豆包是否已在运行，已停止自动启动。请检查系统进程查询权限后重试。');
'@ @'
            // [patch:doubaowork] Accept either image; the legacy filter matched Doubao.exe
            // only, so a running 豆包工作 looked "not running". Use 15s: a busy host with
            // 16 DoubaoWork processes can make tasklist exceed the old 5s limit.
            const { stdout } = await run('tasklist', ['/FI', 'IMAGENAME eq DoubaoWork.exe', '/NH'], 15000, signal);
            running = /DoubaoWork\.exe/i.test(stdout);
            if (!running) {
                const legacy = await run('tasklist', ['/FI', 'IMAGENAME eq Doubao.exe', '/NH'], 15000, signal);
                running = /Doubao\.exe/i.test(legacy.stdout);
            }
        }
        catch (error) {
            signal?.throwIfAborted();
            // [patch:doubaowork] The old text blamed permissions for every error, including
            // timeouts under load. Report the actual cause without exposing internals.
            const timedOut = error?.killed === true || error?.code === 'ETIMEDOUT';
            throw new BridgeStartupError(timedOut
                ? '查询豆包进程超时，已停止自动启动。系统繁忙时请稍后重试。'
                : '无法确认豆包是否已在运行，已停止自动启动。请检查系统进程查询权限后重试。');
'@

# ---- 5b. stopExistingClient：强杀 DoubaoWork（含无窗口后台进程）----
Add-Rule 'stopExistingClient-doubaowork' @'
            await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process -Name Doubao -ErrorAction SilentlyContinue | ForEach-Object { [void]$_.CloseMainWindow() }'], 5000, signal);
'@ @'
            // [patch:doubaowork] Force-kill 豆包工作 (DoubaoWork): most of its 16 processes
            // are windowless, so CloseMainWindow() never closes them and restart hangs.
            await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process -Name DoubaoWork,Doubao -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue'], 5000, signal);
'@

# ---- 5c. stopExistingClient 轮询：循环内反复强杀 + 新文案 ----
Add-Rule 'stopExistingClient-wait' @'
    for (let index = 0; index < 25; index++) {
        if (!await clientRunning(platform, signal))
            return;
        await delay(200, undefined, { signal });
    }
    throw new BridgeStartupError('豆包尚未退出，已停止重启。请先保存内容并手动退出豆包，再重新发起会话。', 'BRIDGE_QUIT_FAILED');
'@ @'
    // [patch:doubaowork] Re-kill survivors each tick (a watchdog may respawn them), and
    // report the real product name in the failure message.
    for (let index = 0; index < 50; index++) {
        if (!await clientRunning(platform, signal))
            return;
        await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process -Name DoubaoWork,Doubao -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue'], 5000, signal);
        await delay(200, undefined, { signal });
    }
    throw new BridgeStartupError('豆包工作尚未退出，已停止重启。请手动退出豆包工作后重试。', 'BRIDGE_QUIT_FAILED');
'@

# ---- 5. Program Files 兜底：加入 DoubaoWork ----
Add-Rule 'program-files-roots' @'
            for (const executable of [win32.join(root, 'Doubao', 'app', 'Doubao.exe'), win32.join(root, 'Doubao', 'Doubao.exe')])
'@ @'
            // [patch:doubaowork] The 豆包工作 build installs as <root>\DoubaoWork\.
            for (const executable of [
                win32.join(root, 'DoubaoWork', 'app', 'DoubaoWork.exe'),
                win32.join(root, 'DoubaoWork', 'DoubaoWork.exe'),
                win32.join(root, 'Doubao', 'app', 'Doubao.exe'),
                win32.join(root, 'Doubao', 'Doubao.exe'),
            ])
'@

# ---- 6. pageIdentityGuard：页面自身 URL 白名单加 doubaowork-chat ----
# 页面内 location.href 实际是 chrome://doubaowork-chat/chat，原判定只认 doubao-chat，
# 于是把持有签名钩子的页面本身拒掉。
Add-Rule 'identity-guard-page' @'
    const officialPage = !page.username && !page.password && (page.origin === 'https://www.doubao.com' || ((page.protocol === 'doubao:' || page.protocol === 'chrome:') && page.hostname === 'doubao-chat' && !page.port))
    if (!${JSON.stringify(official && expectedValid)} || !officialPage) throw identityFailure()
'@ @'
    const officialPage = !page.username && !page.password && (page.origin === 'https://www.doubao.com' || ((page.protocol === 'doubao:' || page.protocol === 'chrome:') && page.hostname === 'doubao-chat' && !page.port))
    // [patch:doubaowork] Inside the 豆包工作 client the chat surface reports its own
    // location as chrome://doubaowork-chat/chat (the doubaowork scheme is
    // normalised to chrome by the runtime), so the doubao-chat check above
    // rejects the very page that owns the signed fetch hook. Accept that host too.
    const officialPageDoubaoWork = !page.username && !page.password && page.protocol === 'chrome:' && page.hostname === 'doubaowork-chat' && !page.port
    if (!${JSON.stringify(official && expectedValid)} || !(officialPage || officialPageDoubaoWork)) throw identityFailure()
'@

# ---- 7. fetch credentials: 'include' ----
# 关键修复。页面是 chrome://doubaowork-chat，请求 https://www.doubao.com 属跨域，
# 默认 same-origin 策略下浏览器不发送 Cookie，guardPageCredentials 因拿不到登录
# cookie 而抛 BRIDGE_IDENTITY_UNCONFIRMED。实测加 include 后 Cookie 正常附加
# （含 sessionid/sid_guard/sid_tt），且错误账号仍被 ACCOUNT_MISMATCH 拒绝。
# 注意：这不是伪造凭据，只是让浏览器发送它本来就持有的 cookie。
Add-Rule 'fetch-credentials-identity' @'
      const identityResponse = await fetch(${JSON.stringify(reuse ? url : identityUrl.toString())}, { method: 'GET', headers: ${JSON.stringify(credentialToken ? { [CREDENTIAL_MARKER_HEADER]: `${credentialToken}:identity` } : {})}, signal: ctl.signal, redirect: 'error' })
'@ @'
      const identityResponse = await fetch(${JSON.stringify(reuse ? url : identityUrl.toString())}, { method: 'GET', headers: ${JSON.stringify(credentialToken ? { [CREDENTIAL_MARKER_HEADER]: `${credentialToken}:identity` } : {})}, credentials: 'include', signal: ctl.signal, redirect: 'error' })
'@

Add-Rule 'fetch-credentials-stream' @'
      const res = await fetch(${JSON.stringify(url)}, { method: 'POST', headers: ${JSON.stringify({ 'Content-Type': 'application/json', 'agw-js-conv': 'str', ...(credentialToken ? { [CREDENTIAL_MARKER_HEADER]: `${credentialToken}:business` } : {}) })}, body: ${JSON.stringify(body)}, signal: ctl.signal, redirect: 'error' })
'@ @'
      const res = await fetch(${JSON.stringify(url)}, { method: 'POST', headers: ${JSON.stringify({ 'Content-Type': 'application/json', 'agw-js-conv': 'str', ...(credentialToken ? { [CREDENTIAL_MARKER_HEADER]: `${credentialToken}:business` } : {}) })}, credentials: 'include', body: ${JSON.stringify(body)}, signal: ctl.signal, redirect: 'error' })
'@

Add-Rule 'fetch-credentials-json-init' @'
    const init = body === undefined
        ? `{ method: 'GET', headers: ${JSON.stringify(credentialToken ? { [CREDENTIAL_MARKER_HEADER]: `${credentialToken}:business` } : {})}, signal: ctl.signal, redirect: 'error' }`
        : `{ method: 'POST', headers: ${JSON.stringify(headers)}, body: ${JSON.stringify(body)}, signal: ctl.signal, redirect: 'error' }`;
'@ @'
    const init = body === undefined
        ? `{ method: 'GET', headers: ${JSON.stringify(credentialToken ? { [CREDENTIAL_MARKER_HEADER]: `${credentialToken}:business` } : {})}, credentials: 'include', signal: ctl.signal, redirect: 'error' }`
        : `{ method: 'POST', headers: ${JSON.stringify(headers)}, credentials: 'include', body: ${JSON.stringify(body)}, signal: ctl.signal, redirect: 'error' }`;
'@

$patched = $text
$applied = 0
$missed = @()
foreach ($rule in $rules) {
    if ($patched.Contains($rule.Old)) {
        $patched = $patched.Replace($rule.Old, $rule.New)
        $applied++
        Write-Host ("  命中 {0}" -f $rule.Name) -ForegroundColor DarkGray
    } else {
        $missed += $rule.Name
        Write-Warning ("  未命中 {0} —— 插件结构可能已变，需人工核对" -f $rule.Name)
    }
}

$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($bridge, $patched, $utf8)

# ---- 语法校验，失败回滚 ----
node --check $bridge 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    Copy-Item $backup $bridge -Force
    throw "语法检查失败，已回滚到 $backup"
}

$marks = ([regex]::Matches((Get-Content $bridge -Raw -Encoding UTF8), '\[patch:doubaowork\]')).Count
Write-Host ""
Write-Host ("补丁完成：插件 {0}，应用 {1}/{2} 条规则，{3} 处标记" -f $version, $applied, $rules.Count, $marks) -ForegroundColor Green
Write-Host "备份: $backup"
Write-Host "语法: OK"
if ($missed.Count -gt 0) {
    Write-Warning ("未命中的规则: {0}" -f ($missed -join ', '))
}
Write-Host ""
Write-Host '下一步：重启 DSH，补丁才会生效。' -ForegroundColor Cyan
