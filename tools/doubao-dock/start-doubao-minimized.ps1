#!/usr/bin/env pwsh
<#
.SYNOPSIS
    启动「豆包工作」并最小化，同时开启签名桥所需的调试端口。

.DESCRIPTION
    背景：dsh-doubao-dock 的签名桥需要客户端带 --remote-debugging-port=9222 启动，
    但这样启动会弹出前台窗口，打断当前工作。

    实测结论（2026-12-08）：
      --start-minimized / --hidden / --silent  均无效
      --minimized                             不稳定（偶发有效，连测多失败）
    => 客户端本身没有可靠的最小化启动参数。

    本脚本改用「启动后立即调 Win32 ShowWindow(SW_MINIMIZE)」：
    实测窗口成功最小化（IsIconic=True），且 9222 端口保持可用，签名桥不受影响。

.PARAMETER Port
    调试端口，默认 9222（与插件 DEFAULT_BRIDGE_PORT 一致）。

.PARAMETER Exe
    客户端路径。默认自动探测常见位置。

.PARAMETER Restart
    已在运行时先退出再重启（否则直接复用现有实例）。

.EXAMPLE
    .\start-doubao-minimized.ps1
    启动（或复用）并最小化。
#>
[CmdletBinding()]
param(
    [int]$Port = 9222,
    [string]$Exe,
    [switch]$Restart,
    [int]$TimeoutSeconds = 40
)

$ErrorActionPreference = 'Stop'

# ---- 定位客户端 ----
if (-not $Exe) {
    $candidates = @(
        "$env:LOCALAPPDATA\DoubaoWork\app\DoubaoWork.exe",
        "$env:LOCALAPPDATA\DoubaoWork\DoubaoWork.exe",
        "$env:ProgramFiles\DoubaoWork\app\DoubaoWork.exe",
        "$env:ProgramFiles\DoubaoWork\DoubaoWork.exe",
        'D:\Program Files\DoubaoWork\app\DoubaoWork.exe',
        'D:\Program Files\DoubaoWork\DoubaoWork.exe'
    )
    $Exe = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $Exe -or -not (Test-Path $Exe)) {
    throw '找不到豆包工作可执行文件，请用 -Exe 指定完整路径。'
}
Write-Host "客户端: $Exe"

# ---- Win32 互操作 ----
if (-not ('DoubaoWin' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class DoubaoWin {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
'@
}
$SW_MINIMIZE = 6

function Test-BridgePort([int]$p) {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $task = $c.ConnectAsync('127.0.0.1', $p)
        $ok = $task.Wait(1200) -and $c.Connected
        $c.Close()
        return $ok
    } catch { return $false }
}

function Get-MainWindow([string]$procName) {
    return Get-Process -Name $procName -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
}

# ---- 已在运行？ ----
$running = Get-Process -Name 'DoubaoWork' -ErrorAction SilentlyContinue
$portUp = Test-BridgePort $Port

if ($running -and $portUp -and -not $Restart) {
    Write-Host '豆包工作已在运行且调试端口可用，直接复用。' -ForegroundColor Green
    $w = Get-MainWindow 'DoubaoWork'
    if ($w) {
        [DoubaoWin]::ShowWindow($w.MainWindowHandle, $SW_MINIMIZE) | Out-Null
        Write-Host '已最小化现有窗口。'
    }
    exit 0
}

if ($running -and $Restart) {
    Write-Host '正在退出现有豆包工作…'
    $running | ForEach-Object { try { $_.Kill() } catch { } }
    Start-Sleep -Seconds 4
} elseif ($running -and -not $portUp) {
    Write-Host '豆包工作已在运行但未开调试端口。' -ForegroundColor Yellow
    Write-Host '调试端口只能在启动时开启，需先退出再重启。加 -Restart 可自动处理。' -ForegroundColor Yellow
    exit 2
}

# ---- 启动（带端口）----
Write-Host "启动中（调试端口 $Port）…"
$proc = Start-Process -FilePath $Exe -ArgumentList @(
    '--remote-debugging-address=127.0.0.1',
    "--remote-debugging-port=$Port"
) -PassThru
Write-Host "已启动 PID $($proc.Id)"

# ---- 等端口就绪 ----
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$ready = $false
while ((Get-Date) -lt $deadline) {
    if (Test-BridgePort $Port) { $ready = $true; break }
    Start-Sleep -Milliseconds 500
}

if ($ready) {
    Write-Host "调试端口 $Port 已就绪。" -ForegroundColor Green
} else {
    Write-Warning "等待 $TimeoutSeconds 秒后端口仍未就绪，签名桥可能不可用。"
}

# ---- 最小化主窗口 ----
# 窗口可能比端口晚就绪，轮询到出现为止再最小化。
$winDeadline = (Get-Date).AddSeconds(15)
$win = $null
while ((Get-Date) -lt $winDeadline) {
    $win = Get-MainWindow 'DoubaoWork'
    if ($win) { break }
    Start-Sleep -Milliseconds 500
}

if ($win) {
    [DoubaoWin]::ShowWindow($win.MainWindowHandle, $SW_MINIMIZE) | Out-Null
    Start-Sleep -Milliseconds 600
    if ([DoubaoWin]::IsIconic($win.MainWindowHandle)) {
        Write-Host '窗口已最小化，不占前台。' -ForegroundColor Green
    } else {
        # 少数情况下窗口刚创建完还会被应用自己激活，再试一次。
        [DoubaoWin]::ShowWindow($win.MainWindowHandle, $SW_MINIMIZE) | Out-Null
        Start-Sleep -Milliseconds 600
        if ([DoubaoWin]::IsIconic($win.MainWindowHandle)) {
            Write-Host '窗口已最小化（重试后成功）。' -ForegroundColor Green
        } else {
            Write-Warning '最小化未生效；请手动最小化一次。签名桥不受影响。'
        }
    }
} else {
    Write-Warning '未找到主窗口；客户端可能仍在初始化。签名桥不受影响。'
}

Write-Host ''
Write-Host "签名桥端口 $Port : $(if (Test-BridgePort $Port) { '可用' } else { '不可用' })"
