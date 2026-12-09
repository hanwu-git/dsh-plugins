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

# 补丁前的原始文件（打补丁脚本写的备份），用来判断上游原生支持情况。
$bridgeDir = Split-Path $bridge
$backups = @(Get-ChildItem $bridgeDir -Filter 'bridge.js.bak-doubaowork-*' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending)
$backup = if ($backups.Count -gt 0) { $backups[0].FullName } else { $null }

# ---- 检查 2：上游是否已原生支持 doubaowork ----
# 判断「上游是否原生支持」不能靠剥自己补丁的字符串——补丁引入的标识符千变万化，
# 逐条剔除必然漏。改用最可靠的基准：和备份文件（补丁前的原始 bridge.js）比对。
#
#   - 有备份：备份就是上游原文，直接查它是否含 doubaowork 支持。
#   - 无备份：退化为查当前文件；此时若含 [patch:doubaowork] 标记，说明是补丁带来的，
#     上游情况未知，报 2（需人工核对）而不是瞎猜。
$baseline = $null
if ($backup) { $baseline = Get-Content $backup -Raw -Encoding UTF8 }

if ($baseline) {
    $upstreamPickTarget = $baseline -match 'doubaowork:'
    $upstreamRunning = ($baseline -match 'DoubaoWork') -or ($baseline -match 'Uninstall\\\\DoubaoWork')
    $baselineNote = '以备份文件为基准'
} elseif (-not $hasPatch) {
    # 没有补丁也没有备份：当前文件就是上游原文。
    $upstreamPickTarget = $text -match 'doubaowork:'
    $upstreamRunning = ($text -match 'DoubaoWork') -or ($text -match 'Uninstall\\\\DoubaoWork')
    $baselineNote = '当前文件即上游原文（未打补丁）'
} else {
    # 有补丁但备份丢了：无法判断上游。
    Write-Host ''
    Write-Host '上游原生支持情况：' -ForegroundColor Yellow
    Write-Host '  无法判断 —— 补丁已在位，但找不到补丁前的备份文件。' -ForegroundColor Yellow
    Write-Host ("  当前补丁状态: 已打（{0} 处标记）" -f $patchMarks)
    Write-Host ''
    Write-Host '⚠ 情况不明：备份缺失，无法区分「上游已支持」和「补丁带来的支持」。' -ForegroundColor Yellow
    Write-Host '  请人工核对：查看插件 CHANGELOG/上游仓库是否已支持豆包工作。'
    Write-Host '  若确认上游仍不支持，直接重跑 patch-doubao-dock.ps1 即可（幂等会跳过）。'
    exit 2
}

Write-Host ("上游原生支持情况（{0}）：" -f $baselineNote)
Write-Host ("  pickTarget 认 doubaowork 协议 : {0}" -f $(if ($upstreamPickTarget) { '是' } else { '否' }))
Write-Host ("  进程/注册表认 DoubaoWork     : {0}" -f $(if ($upstreamRunning) { '是' } else { '否' }))
Write-Host ("  自动重启关闭 DoubaoWork      : {0}" -f $(if ($baseline -match 'stopExistingClient' -and $baseline -match 'DoubaoWork,Doubao') { '是(上游)' } elseif ($text -match 'DoubaoWork,Doubao') { '是(补丁)' } else { '否' }))
Write-Host ("  进程查询超时文案/15s         : {0}" -f $(if ($text -match '查询豆包进程超时' -and $text -match 'DoubaoWork\.exe.*15000') { '是(补丁)' } else { '否' }))
Write-Host ("  关闭轮询放宽 50 次           : {0}" -f $(if ($text -match 'index < 50') { '是(补丁)' } else { '否' }))
Write-Host ("  强杀 DoubaoWork (Stop-Process): {0}" -f $(if ($text -match 'DoubaoWork,Doubao.*Stop-Process -Force') { '是(补丁)' } else { '否' }))
Write-Host ("  退出失败文案=豆包工作        : {0}" -f $(if ($text -match '豆包工作尚未退出') { '是(补丁)' } else { '否' }))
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
