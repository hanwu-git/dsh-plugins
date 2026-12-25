# doubao-dock-unstuck.ps1
# Fix dsh-doubao-dock GENERATION_UNCONFIRMED lock:
#   1. Check (via CDP :9222) that the Doubao client is NOT still generating.
#   2. Backup state.json, clear requestBarriers + requestIntents.
#   3. With -AutoRestart: stop DeepSeek Harness, clear, relaunch, verify.
# Usage:
#   Check only (no changes):  powershell.exe -File doubao-dock-unstuck.ps1 -CheckOnly
#   Full fix with DSH restart:  powershell.exe -File doubao-dock-unstuck.ps1 -AutoRestart
#   Clear file only (no restart):  powershell.exe -File doubao-dock-unstuck.ps1
# Notes:
#   - Clearing the file alone only takes effect after DSH fully restarts.
#   - Backups: state.json.backup_<timestamp> in the same folder.
#   - With -AutoRestart, if Doubao runs without the CDP port, it is restarted with one.
param(
    [switch]$AutoRestart,
    [switch]$CheckOnly,
    [switch]$NoGenCheck,
    [int]$Delay = 0,
    [string]$StatePath = (Join-Path $env:APPDATA 'dsh-doubao-dock\state.json'),
    [string]$DshExe = 'D:\Program Files\DHS\DeepSeek Harness.exe',
    [string]$DoubaoExe = 'D:\Program Files\DoubaoWork\app\DoubaoWork.exe',
    [string]$NodeModulesBase = (Join-Path $env:USERPROFILE '.dsh\profiles\desktop\node_modules\'),
    [int]$CdpPort = 9222,
    [string]$LogPath = (Join-Path $PSScriptRoot 'doubao-dock-unstuck.log')
)
$ErrorActionPreference = 'Stop'

function Log([string]$m) {
    $line = '[{0:yyyy-MM-dd HH:mm:ss}] {1}' -f (Get-Date), $m
    try { Add-Content -Path $LogPath -Value $line -Encoding UTF8 } catch { }
    Write-Host $line
}

function Test-CdpPort([int]$Port) {
    $client = New-Object Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        if ($iar.AsyncWaitHandle.WaitOne(1500) -and $client.Connected) { return $true }
        return $false
    } catch {
        return $false
    } finally {
        try { $client.Close() } catch { }
    }
}

function Get-BridgeState {
    $running = $false
    try { $running = [bool](Get-Process 'DoubaoWork' -ErrorAction SilentlyContinue) } catch { }
    $port = if (Test-CdpPort $CdpPort) { 'open' } else { 'closed' }
    return (@{ port = $port; process = $running } | ConvertTo-Json -Compress)
}

function Restart-DoubaoWithPort {
    Log ('Doubao is running without the CDP debug port. Restarting it with port ' + $CdpPort + '...')
    if (-not (Test-Path $DoubaoExe)) { Log ('ERROR: DoubaoWork exe not found: ' + $DoubaoExe); return $false }
    $killed = 0
    Get-Process 'DoubaoWork' -ErrorAction SilentlyContinue | ForEach-Object {
        try { $_.Refresh(); if (-not $_.HasExited) { $_.Kill(); $killed++ } } catch { }
    }
    Log ('Killed ' + $killed + ' DoubaoWork process(es).')
    Start-Sleep -Seconds 2
    Get-Process 'DoubaoWork' -ErrorAction SilentlyContinue | ForEach-Object {
        try { $_.Refresh(); if (-not $_.HasExited) { $_.Kill() } } catch { }
    }
    Start-Process -FilePath $DoubaoExe -ArgumentList @('--remote-debugging-address=127.0.0.1', ('--remote-debugging-port=' + $CdpPort))
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Seconds 1
        if (Test-CdpPort $CdpPort) { Log ('Doubao CDP port is up after ' + ($i + 1) + 's.'); return $true }
    }
    Log 'WARN: Doubao CDP port did not open within 15s; continuing anyway.'
    return $false
}

$helper = @'
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
const [mode, a1, a2] = process.argv.slice(2);
if (mode === 'read' || mode === 'clear') {
    const raw = fs.readFileSync(a1, 'utf8');
    const j = JSON.parse(raw);
    const barriers = Object.keys(j.requestBarriers || {});
    const intents = Object.keys(j.requestIntents || {});
    const codes = Object.values(j.requestBarriers || {}).map(b => b.code);
    if (mode === 'read') {
        console.log(JSON.stringify({ ok: true, barriers, intents, codes }));
        process.exit(0);
    }
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const backup = a1 + '.backup_' + stamp;
    fs.copyFileSync(a1, backup);
    j.requestBarriers = {};
    j.requestIntents = {};
    const tmp = a1 + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(j, null, 2), 'utf8');
    fs.renameSync(tmp, a1);
    const j2 = JSON.parse(fs.readFileSync(a1, 'utf8'));
    const clean = Object.keys(j2.requestBarriers || {}).length === 0 && Object.keys(j2.requestIntents || {}).length === 0;
    console.log(JSON.stringify({ ok: clean, backup, barriers, intents, codes }));
    process.exit(0);
}
if (mode === 'gencheck') {
    const out = { check: 'unavailable', generating: null };
    const portOpen = await new Promise((resolve) => {
        const s = net.connect({ host: '127.0.0.1', port: Number(a2) || 9222 });
        const done = (v) => { try { s.destroy(); } catch (e) { } resolve(v); };
        s.setTimeout(2000, () => done(false));
        s.once('connect', () => done(true));
        s.once('error', () => done(false));
    });
    out.port = portOpen ? 'open' : 'closed';
    if (!portOpen) {
        out.check = 'port-closed';
        console.log(JSON.stringify(out));
        process.exit(0);
    }
    try {
        const req = createRequire(a1);
        const { chromium } = req('playwright-core');
        const browser = await chromium.connectOverCDP('http://127.0.0.1:' + a2);
        const ctx = browser.contexts()[0];
        const chat = ctx.pages().find(p => (p.url() || '').includes('doubaowork-chat'));
        if (!chat) {
            out.check = 'no-chat-page';
        } else {
            const grab = () => chat.evaluate(() => {
                const el = document.querySelector('main') || document.body;
                return {
                    len: (el.innerText || '').length,
                    stop: !!document.querySelector('[data-testid*="stop" i], button[aria-label*="stop" i], button[aria-label*="\u505c\u6b62"]')
                };
            });
            const s1 = await grab();
            await new Promise(r => setTimeout(r, 4000));
            const s2 = await grab();
            out.check = 'ok';
            out.generating = s2.len > s1.len || s2.stop;
            out.sampleLen = [s1.len, s2.len];
        }
        await browser.close();
    } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 300);
    }
    console.log(JSON.stringify(out));
    process.exit(0);
}
console.log(JSON.stringify({ ok: false, error: 'unknown mode ' + mode }));
process.exit(1);
'@

if ($Delay -gt 0) { Start-Sleep -Seconds $Delay }
Log ("=== doubao-dock-unstuck start | AutoRestart={0} CheckOnly={1} ===" -f $AutoRestart, $CheckOnly)

if (-not (Test-Path $StatePath)) { Log ("ERROR: state.json not found: " + $StatePath); exit 1 }
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Log 'ERROR: node not found on PATH'; exit 1 }
$tmpMjs = Join-Path $env:TEMP 'doubao-dock-unstuck-helper.mjs'
Set-Content -Path $tmpMjs -Value $helper -Encoding UTF8

# --- 1. read current barrier state ---
$readJson = (& $node $tmpMjs read $StatePath | Select-Object -Last 1)
Log ("state: " + $readJson)
if ($CheckOnly) {
    if (-not $NoGenCheck) {
        Log ("dbridge: " + (Get-BridgeState))
        $g = (& $node $tmpMjs gencheck $NodeModulesBase $CdpPort | Select-Object -Last 1)
        Log ("gencheck: " + $g)
    }
    Log '=== CheckOnly done, no changes made. ==='
    exit 0
}

$readState = $readJson | ConvertFrom-Json
if (-not $readState.barriers -and -not $readState.intents) {
    Log 'Nothing to clear: no barriers or intents in state.json. If DSH still reports the lock, it is held in memory of a running plugin; use -AutoRestart.'
    if (-not $AutoRestart) { exit 0 }
}

# --- 2. verify the Doubao client is not generating ---
if (-not $NoGenCheck) {
    try {
        $g = (& $node $tmpMjs gencheck $NodeModulesBase $CdpPort | Select-Object -Last 1)
    } catch { $g = '{"check":"unavailable","error":"' + ($_.Exception.Message -replace '"', "'") + '"}' }
    Log ("gencheck: " + $g)
    $gj = $null
    try { $gj = $g | ConvertFrom-Json } catch { }
    if ($gj -and $gj.generating -eq $true) {
        Log 'ABORT: Doubao client is still generating. Wait for it to finish, then re-run.'
        exit 2
    }
    if (-not $gj -or $gj.check -ne 'ok') {
        Log 'WARN: could not verify generation state via CDP; continuing anyway (change is reversible via backup).'
    }
}

# --- 2b. with -AutoRestart: if Doubao runs without the CDP port, restart it with the port ---
if ($AutoRestart) {
    $bridgeState = Get-BridgeState | ConvertFrom-Json
    if ($bridgeState.process -and $bridgeState.port -eq 'closed') {
        $null = Restart-DoubaoWithPort
    } elseif (-not $bridgeState.process) {
        Log 'Doubao is not running; the dock bridge will start it with the port when needed.'
    }
}

# --- 3. stop DSH first (plugin holds the barrier in memory and would rewrite the file) ---
if ($AutoRestart) {
    if (-not (Test-Path $DshExe)) { Log ("ERROR: DSH exe not found: " + $DshExe); exit 1 }
    Log 'Stopping DeepSeek Harness...'
    Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne 0 } |
        ForEach-Object { $null = $_.CloseMainWindow() }
    Start-Sleep -Seconds 3
    $left = Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue
    if ($left) {
        Log ('Force killing ' + $left.Count + ' DSH process(es)...')
        foreach ($p in @($left)) {
            try { $p.Refresh(); if (-not $p.HasExited) { $p.Kill() } } catch { Log ('WARN: kill DSH pid ' + $p.Id + ': ' + $_.Exception.Message) }
        }
    }
    for ($i = 0; $i -lt 30; $i++) {
        if (-not (Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Seconds 1
    }
    if (Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue) {
        Log 'ERROR: DSH did not exit; aborting without touching state.json.'
        exit 3
    }
    Log 'DSH stopped.'
}

# --- 4. backup + clear ---
$clearJson = (& $node $tmpMjs clear $StatePath | Select-Object -Last 1)
Log ("clear: " + $clearJson)
$cj = $clearJson | ConvertFrom-Json
if (-not $cj.ok) { Log 'ERROR: clear failed verification; check backup and report.'; exit 4 }
Log ("Cleared. Backup: " + $cj.backup)

# --- 5. relaunch DSH and verify ---
if ($AutoRestart) {
    Log 'Relaunching DeepSeek Harness...'
    # Launch via WMI so DSH is parented by WmiPrvSE (outside this helper's
    # console and Windows Job). Otherwise DSH inherits the console handle:
    # closing the helper's black window sends CTRL_CLOSE_EVENT and kills DSH.
    $launch = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine = ('"' + $DshExe + '"')
        CurrentDirectory = (Split-Path -Parent $DshExe)
    }
    if ($launch.ReturnValue -ne 0) { Log ("ERROR: WMI relaunch failed rc=" + $launch.ReturnValue); exit 5 }
    Log ('Relaunched DSH pid ' + $launch.ProcessId)
    Start-Sleep -Seconds 15
    $after = (& $node $tmpMjs read $StatePath | Select-Object -Last 1)
    Log ("verify-after-restart: " + $after)
    $aj = $after | ConvertFrom-Json
    if (@($aj.barriers).Count -eq 0 -and @($aj.intents).Count -eq 0) {
        Log 'SUCCESS: DSH restarted with clean state. Doubao dock should accept requests again (retry the original task).'
        exit 0
    } else {
        Log 'WARN: state has entries again after restart (a new generation may have gone uncertain). Re-run if the lock reappears.'
        exit 0
    }
}
else {
    Log 'Cleared file only. DSH is still running, so the change takes effect only after a full DSH restart (or re-run with -AutoRestart).'
    exit 0
}
