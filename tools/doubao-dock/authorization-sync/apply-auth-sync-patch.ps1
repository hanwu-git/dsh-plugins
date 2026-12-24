#!/usr/bin/env pwsh
<#
.SYNOPSIS
    为 dsh-doubao-dock 打「DSH 会话权限 -> 豆包工作授权模式」同步补丁（幂等）。

.DESCRIPTION
    升级插件后 node_modules/.../dist/ 会被覆盖，本补丁随之丢失。重新运行本脚本即可
    按锚点规则重打；先备份、逐条校验命中、用 DSH 运行时做语法检查，失败自动回滚。

     补丁内容：
       1. 新增 dist/doubao/authorization-sync.js（权限映射 + 客户端授权模式与本地文件夹持久授权写入脚本）
       2. dist/doubao/bridge.js   : liveBridge.syncAuthorization（复用单页签名守卫）
       3. dist/doubao/client.js   : streamWorkChat 发送前同步授权模式与本地文件夹授权
      4. dist/adapter.js         : harness 生成传入 authorizationMode
      5. dist/index.js           : inject sessions/permissionPresets，读取当前权限预设

.PARAMETER Restore
    还原到本补丁最近一次备份（删除新增的 authorization-sync.js）。

.PARAMETER Check
    只检查补丁状态，不修改文件。退出码：0=已打，1=未打，2=部分/结构不匹配。

.EXAMPLE
    .\apply-auth-sync-patch.ps1
.EXAMPLE
    .\apply-auth-sync-patch.ps1 -Restore
.EXAMPLE
    .\apply-auth-sync-patch.ps1 -Check
#>
[CmdletBinding()]
param(
    [switch]$Restore,
    [switch]$Check,
    [string]$PluginRoot = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-doubao-dock"
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path $MyInvocation.MyCommand.Path -Parent
$marker = '[patch:auth-sync]'
$stampFormat = 'yyyyMMdd_HHmmss'
$relativeFiles = @('dist\index.js', 'dist\adapter.js', 'dist\doubao\client.js', 'dist\doubao\bridge.js')
$moduleRel = 'dist\doubao\authorization-sync.js'
$moduleSrc = Join-Path $scriptDir 'dist\doubao\authorization-sync.js'

$pkgPath = Join-Path $PluginRoot 'package.json'
if (-not (Test-Path $pkgPath)) {
    throw "找不到 $pkgPath —— 请确认 dsh-doubao-dock 已安装，或用 -PluginRoot 指定。"
}
foreach ($rel in $relativeFiles) {
    if (-not (Test-Path (Join-Path $PluginRoot $rel))) {
        throw "找不到 $(Join-Path $PluginRoot $rel) —— 插件结构可能已变化，请人工核对补丁。"
    }
}
if (-not (Test-Path $moduleSrc)) {
    throw "补丁仓库缺少模块文件：$moduleSrc"
}
$version = (Get-Content $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json).version
$utf8 = New-Object System.Text.UTF8Encoding $false
$files = foreach ($rel in $relativeFiles) {
    [pscustomobject]@{ Rel = $rel; Full = Join-Path $PluginRoot $rel }
}
$moduleDst = Join-Path $PluginRoot $moduleRel

function Get-LatestBackupStamp {
    $first = (Get-Item (Join-Path $PluginRoot 'dist\index.js'))
    $dir = Split-Path $first.FullName
    $backups = @(Get-ChildItem -LiteralPath $dir -Filter 'index.js.bak-authsync-*' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending)
    if ($backups.Count -eq 0) { return $null }
    return ($backups[0].Name -replace '^index\.js\.bak-authsync-', '')
}

function Test-Syntax([string]$path) {
    $exe = $env:DSH_NODE_EXECUTABLE
    if ($exe -and (Test-Path $exe)) {
        $start = [System.Diagnostics.ProcessStartInfo]::new($exe)
        $start.Arguments = "--check `"$path`""
        $start.Environment['ELECTRON_RUN_AS_NODE'] = '1'
        $start.UseShellExecute = $false
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $proc = [System.Diagnostics.Process]::Start($start)
        $err = $proc.StandardError.ReadToEndAsync()
        $out = $proc.StandardOutput.ReadToEnd()
        $proc.WaitForExit()
        if ($proc.ExitCode -ne 0) { throw "语法检查失败：$path`n$($err.Result)$out" }
        return
    }
    node --check $path 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "语法检查失败：$path" }
}

$patchedCount = @($files | Where-Object { (Get-Content $_.Full -Raw -Encoding UTF8).Contains($marker) }).Count
$hasModule = Test-Path $moduleDst

if ($Check) {
    Write-Host "dsh-doubao-dock 版本: $version" -ForegroundColor Cyan
    Write-Host ("标记文件: {0}/{1}，同步模块: {2}" -f $patchedCount, $files.Count, $(if ($hasModule) { '在位' } else { '缺失' }))
    if ($patchedCount -eq $files.Count -and $hasModule) {
        Write-Host '✓ 权限同步补丁已就位。' -ForegroundColor Green
        exit 0
    }
    if ($patchedCount -eq 0 -and -not $hasModule) {
        Write-Host '✗ 补丁缺失（多半是插件升级覆盖）。' -ForegroundColor Red
        Write-Host '  重打：.\apply-auth-sync-patch.ps1'
        exit 1
    }
    Write-Host '⚠ 补丁处于部分状态，请先 -Restore 再重打。' -ForegroundColor Yellow
    exit 2
}

if ($Restore) {
    $stamp = Get-LatestBackupStamp
    if (-not $stamp) { throw '没有可用的 authsync 备份，无法还原。' }
    foreach ($entry in $files) {
        $bak = "$($entry.Full).bak-authsync-$stamp"
        if (-not (Test-Path $bak)) { throw "备份缺失：$bak" }
        Copy-Item -LiteralPath $bak -Destination $entry.Full -Force
    }
    if ($hasModule -and (Get-Content $moduleDst -Raw -Encoding UTF8).Contains($marker)) {
        Remove-Item -LiteralPath $moduleDst -Force
    }
    Write-Host "已还原补丁（备份批次 $stamp）：$PluginRoot" -ForegroundColor Green
    Write-Host '下一步：重启 DSH 生效。' -ForegroundColor Cyan
    $global:LASTEXITCODE = 0
    exit 0
}

if ($patchedCount -eq $files.Count -and $hasModule) {
    Write-Host "插件 $version 已打过权限同步补丁，跳过。" -ForegroundColor Yellow
    Write-Host '如需重打，先执行 -Restore 再运行。'
    $global:LASTEXITCODE = 0
    exit 0
}
if ($patchedCount -gt 0 -or $hasModule) {
    throw "检测到部分补丁状态（$patchedCount/$($files.Count) 个文件含标记）。请先执行 -Restore 再重打。"
}

$stamp = Get-Date -Format $stampFormat
foreach ($entry in $files) {
    Copy-Item -LiteralPath $entry.Full -Destination "$($entry.Full).bak-authsync-$stamp" -Force
}
Write-Host "已备份 4 个文件（批次 $stamp）"

$rules = @{}
function Add-Rule([string]$rel, [string]$old, [string]$new) {
    if (-not $rules.ContainsKey($rel)) { $rules[$rel] = New-Object System.Collections.ArrayList }
    [void]$rules[$rel].Add([pscustomobject]@{ Old = $old; New = $new })
}

Add-Rule 'dist\index.js' "import { createDoubaoAdapter } from './adapter.js';" @"
import { createDoubaoAdapter } from './adapter.js';
import { mapPermissionSpecToDoubaoMode } from './doubao/authorization-sync.js'; // $marker
"@
Add-Rule 'dist\index.js' "export const inject = ['llm'];" "export const inject = ['llm', 'sessions', 'permissionPresets'];"
Add-Rule 'dist\index.js' '    const adapter = createDoubaoAdapter({ signal: service.signal, clientOptions, createClient: service.createGenerationClient, allowedPluginTools:' @'
    const resolveAuthorizationMode = sessionId => {
        if (!sessionId)
            return undefined;
        try {
            const session = ctx.sessions?.get(sessionId);
            if (!session)
                return undefined;
            const preset = ctx.permissionPresets?.current(session);
            const spec = preset ? ctx.permissionPresets.resolve(preset) : undefined;
            return mapPermissionSpecToDoubaoMode(spec);
        }
        catch { return undefined; }
    };
    const adapter = createDoubaoAdapter({ signal: service.signal, clientOptions, createClient: service.createGenerationClient, resolveAuthorizationMode, allowedPluginTools:
'@

Add-Rule 'dist\adapter.js' "                        for await (const event of client.streamWorkChat(prompt, { model, reasoningEffort, requestMode, requestKind: compaction ? 'compaction' : 'harness', declaredTools: tools, ...(uploadedImages.length ? { images: uploadedImages } : {}), ...(imageTurn ? { skill: 'imageGen' } : {}), ...(project ? { project } : {}), signal: options.signal, onProgress: markProgress, ...(conversation ? { conversation, clearContext: !incremental } : {}) })) {" @"
                        // $marker Pass the session's Harness permission preset to the client.
                        const authorizationMode = !compaction ? this.deps.resolveAuthorizationMode?.(sessionId) : undefined;
                        for await (const event of client.streamWorkChat(prompt, { model, reasoningEffort, requestMode, requestKind: compaction ? 'compaction' : 'harness', declaredTools: tools, ...(authorizationMode ? { authorizationMode } : {}), ...(uploadedImages.length ? { images: uploadedImages } : {}), ...(imageTurn ? { skill: 'imageGen' } : {}), ...(project ? { project } : {}), signal: options.signal, onProgress: markProgress, ...(conversation ? { conversation, clearContext: !incremental } : {}) })) {
"@

Add-Rule 'dist\doubao\client.js' @"
        catch (error) {
            throw withRiskDiagnostics(error);
        }
        const life = this.lifecycle(options.signal, totalMs);
"@ @"
        catch (error) {
            throw withRiskDiagnostics(error);
        }
        // $marker Sync Harness's session permission preset into Doubao Work before sending
        // the chat request. Best effort: older clients without runtimeStorage keep
        // their own authorization mode instead of failing the generation.
        if (options.authorizationMode && this.bridgeTransport?.syncAuthorization) {
            try {
                this.lastAuthorizationSync = await this.bridgeTransport.syncAuthorization(options.authorizationMode, this.bridgePort, options.signal);
            }
            catch { /* Best effort; never replace the model call failure. */ }
        }
        const life = this.lifecycle(options.signal, totalMs);
"@

Add-Rule 'dist\doubao\bridge.js' "import { accountMenuProgram } from './account-menu.js';" @"
import { accountMenuProgram } from './account-menu.js';
import { authorizationSyncProgram, localFolderPermissionSyncProgram, defaultLocalSyncFolders } from './authorization-sync.js'; // $marker
"@
Add-Rule 'dist\doubao\bridge.js' @"
export const liveBridge = {
    available: bridgeAvailable,
    ensure: ensureBridge,
    switchAccount: switchDesktopAccount,
"@ @'
async function syncAuthorization(mode, port, signal) {
    const cdp = await connect(port, signal, 'account-menu');
    if (!cdp)
        return 'unavailable';
    try {
        const result = await cdp.send('Runtime.evaluate', {
            expression: authorizationSyncProgram(mode), returnByValue: true, awaitPromise: true, userGesture: true,
        }, signal, 4000);
        const modeResult = record(result.result)?.value ?? 'unavailable';
        // [patch:auth-sync] FullAccess also persists local folder write permission globally,
        // so pulling generated files back does not prompt "allow once" on every turn.
        let localResult = 'skipped';
        if (mode === 'always_allow') {
            try {
                const local = await cdp.send('Runtime.evaluate', {
                    expression: localFolderPermissionSyncProgram(defaultLocalSyncFolders()),
                    returnByValue: true, awaitPromise: true, userGesture: true,
                }, signal, 4000);
                localResult = record(local.result)?.value ?? 'unavailable';
            }
            catch { localResult = 'unavailable'; }
        }
        syncAuthorization.lastLocalFolderSync = localResult;
        return modeResult === 'updated' || localResult === 'updated' ? 'updated' : modeResult;
    }
    finally {
        cdp.close();
    }
}
export const liveBridge = {
    available: bridgeAvailable,
    ensure: ensureBridge,
    switchAccount: switchDesktopAccount,
    syncAuthorization,
'@

$applied = 0
$missed = @()
$ruleCount = ($rules.Values | ForEach-Object { $_.Count } | Measure-Object -Sum).Sum
try {
    foreach ($entry in $files) {
        $text = Get-Content $entry.Full -Raw -Encoding UTF8
        foreach ($rule in $rules[$entry.Rel]) {
            if ($text.Contains($rule.Old)) {
                $text = $text.Replace($rule.Old, $rule.New)
                $applied++
            }
            else {
                $missed += "$($entry.Rel): $($rule.Old.Substring(0, [Math]::Min(64, $rule.Old.Length)).Replace("`n", ' '))"
            }
        }
        [System.IO.File]::WriteAllText($entry.Full, $text, $utf8)
    }
    Copy-Item -LiteralPath $moduleSrc -Destination $moduleDst -Force
    foreach ($entry in $files) { Test-Syntax $entry.Full }
    Test-Syntax $moduleDst
}
catch {
    # 回滚到本批次备份
    foreach ($entry in $files) {
        $bak = "$($entry.Full).bak-authsync-$stamp"
        if (Test-Path $bak) { Copy-Item -LiteralPath $bak -Destination $entry.Full -Force }
    }
    if (Test-Path $moduleDst) { Remove-Item -LiteralPath $moduleDst -Force }
    throw "补丁应用失败，已回滚到批次 $stamp。$($_.Exception.Message)"
}

Write-Host ""
Write-Host ("权限同步补丁完成：插件 {0}，命中 {1}/{2} 条规则" -f $version, $applied, $ruleCount) -ForegroundColor Green
Write-Host "备份批次: $stamp"
Write-Host "语法检查: OK（5 个文件）"
if ($missed.Count -gt 0) {
    Write-Warning ("未命中锚点（{0} 条），请人工核对上游新版结构：" -f $missed.Count)
    $missed | ForEach-Object { Write-Warning "  $_" }
    Write-Host '建议先 .\apply-auth-sync-patch.ps1 -Restore 再对照 patches\ 中的 diff 调整规则。' -ForegroundColor Yellow
    exit 2
}
Write-Host '下一步：重启 DSH（或在插件页禁用/启用 dsh-doubao-dock），补丁才会生效。' -ForegroundColor Cyan
$global:LASTEXITCODE = 0
exit 0
