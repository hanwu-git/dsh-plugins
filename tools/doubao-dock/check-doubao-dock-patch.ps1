#!/usr/bin/env pwsh
<#
.SYNOPSIS
    检查 dsh-doubao-dock 是否需要重新打「豆包工作」兼容补丁。

.DESCRIPTION
    本机装的是「豆包工作」(DoubaoWork.exe / doubaowork://)，而 dsh-doubao-dock
    原本只支持旧版「豆包」(Doubao.exe / doubao://)。我们给它的
    dist/doubao/bridge.js 打了 [patch:doubaowork] 补丁。

    **插件升级会覆盖 node_modules 里的 dist/，补丁随之丢失。** 升级后必须运行
    本脚本判断：上游是否已原生支持豆包工作（那就别再打补丁），还是仍需重打。

    退出码：
      0 = 无需动作（上游已支持，或补丁已就位）
      1 = 需要重打补丁（上游仍不支持）
      2 = 情况不明（上游改了结构，需人工核对）

.EXAMPLE
    .\check-doubao-dock-patch.ps1
#>
[CmdletBinding()]
param(
    [string]$PluginRoot = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-doubao-dock"
)

$ErrorActionPreference = 'Stop'
$bridge = Join-Path $PluginRoot 'dist\doubao\bridge.js'
$pkgPath = Join-Path $PluginRoot 'package.json'

if (-not (Test-Path $bridge)) {
    Write-Host "✗ 找不到 $bridge" -ForegroundColor Red
    Write-Host '  插件可能未安装，或安装路径不同。'
    exit 2
}

$version = (Get-Content $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json).version
$text = Get-Content $bridge -Raw -Encoding UTF8

Write-Host ""
Write-Host "dsh-doubao-dock 版本: $version" -ForegroundColor Cyan
Write-Host "bridge.js: $bridge"
Write-Host ""

# ---- 检查 1：补丁是否还在 ----
$hasPatch = $text.Contains('[patch:doubaowork]')
$patchMarks = ([regex]::Matches($text, '\[patch:doubaowork\]')).Count

# ---- 检查 2：上游是否已原生支持 doubaowork ----
# 先把我们自己加的补丁代码剥掉，否则会把补丁误判成上游支持。
# 补丁块的形态：以 `// [patch:doubaowork]` 开头的若干注释行，加上紧随其后的
# 相关语句。这里采取更稳的做法：删掉所有 patch 注释行，并删掉补丁引入的
# doubaowork / DoubaoWork 字面量，再看还剩不剩上游自带的痕迹。
$withoutPatch = ($text -split "`n" |
    Where-Object { $_ -notmatch '\[patch:doubaowork\]' }) -join "`n"
# 补丁引入的具体代码行（含 doubaowork 协议分支、DoubaoWork 探测），逐条剔除。
$patchLines = @(
    "doubaowork:",
    "doubaowork-chat",
    'Get-Process -Name DoubaoWork,Doubao',
    'Doubao(?:Work)?',
    'DoubaoWork.exe',
    'DoubaoWork\',
    "Uninstall\\DoubaoWork"
)
foreach ($marker in $patchLines) {
    $withoutPatch = ($withoutPatch -split "`n" |
        Where-Object { $_ -notlike "*$marker*" }) -join "`n"
}
$upstreamPickTarget = $withoutPatch -match "doubaowork"
$upstreamRunning = $withoutPatch -match 'DoubaoWork'

Write-Host '上游原生支持情况（已排除我们的补丁）：'
Write-Host ("  pickTarget 认 doubaowork 协议 : {0}" -f $(if ($upstreamPickTarget) { '是' } else { '否' }))
Write-Host ("  进程/注册表认 DoubaoWork     : {0}" -f $(if ($upstreamRunning) { '是' } else { '否' }))
Write-Host ("  当前补丁状态                 : {0}" -f $(if ($hasPatch) { "已打（$patchMarks 处标记）" } else { '未打' }))
Write-Host ""

if ($upstreamPickTarget -and $upstreamRunning) {
    Write-Host '✓ 上游已原生支持豆包工作。' -ForegroundColor Green
    if ($hasPatch) {
        Write-Host '  建议还原到备份，避免补丁与上游逻辑叠加：' -ForegroundColor Yellow
        Write-Host '    .\patch-doubao-dock.ps1 -Restore'
    } else {
        Write-Host '  无需任何动作。'
    }
    exit 0
}

if ($hasPatch) {
    Write-Host '✓ 上游仍未原生支持，但补丁已在位。' -ForegroundColor Green
    Write-Host '  无需动作。若刚升级过插件且补丁意外存在，请确认版本与补丁内容一致。'
    exit 0
}

Write-Host '✗ 上游仍不支持豆包工作，且补丁已丢失（多半是插件升级覆盖了 dist/）。' -ForegroundColor Red
Write-Host '  请重新打补丁：'
Write-Host '    .\patch-doubao-dock.ps1'
Write-Host ''
Write-Host '  打完补丁后需重启 DSH 才生效。'
exit 1
