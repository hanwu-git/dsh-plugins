/**
 * @local/composer-buttons — Host half.
 *
 * Two routes behind the connection trust fence:
 * - POST /composer-buttons/rewrite — the prompt-polish model call, migrated
 *   from prompt-polish unchanged (same request/response wire).
 * - POST /composer-buttons/restart — spawns the detached PowerShell helper
 *   that relaunches the desktop app, migrated from dsh-quick-actions.
 *
 * The Config schema declares the per-button switches the settings card edits;
 * the browser half reads them through configForms and hides disabled buttons.
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { writeFile, mkdir } from 'node:fs/promises'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'

export const REWRITE_PATH = '/composer-buttons/rewrite'
export const RESTART_PATH = '/composer-buttons/restart'
export const DOUBAO_CHECK_PATH = '/composer-buttons/doubao-check'
export const DOUBAO_FIX_PATH = '/composer-buttons/doubao-fix'
export const REPORT_PATH = '/composer-buttons/report'
export const ATTACHMENT_PATH = '/composer-buttons/attachment-bytes'
export const MODELS_PATH = '/composer-buttons/models'

/** The bundled doubao-dock-unstuck helper, located relative to this module. */
const DOUBAO_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'scripts', 'doubao-dock-unstuck.ps1')
const DOUBAO_CHECK_TIMEOUT_MS = 30_000

export const inject = ['webServer', 'connection', 'llm', 'attachments']

/** Defaults, also used when the row omits them. */
const DEFAULT_EXE_PATH = 'D:\\Program Files\\DHS\\DeepSeek Harness.exe'
const DEFAULT_DELAY_MS = 3000
const DEFAULT_TIMEOUT_MS = 45000
const DEFAULT_MAX_OUTPUT_TOKENS = 1500
const MAX_BODY_BYTES = 64 * 1024
const MAX_PROMPT_CHARS = 12000
/**
 * Upper bound for one restored file attachment (bytes). The bytes travel back
 * as base64 inside a JSON response, which peaks at ~4x the raw size in memory
 * (raw chunks + base64 + JSON string), so this cap is deliberately lower than
 * the Host's 200 MB store limit.
 */
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024

/**
 * The config schema Cordis validates the row against. Declared with the
 * harness schema library (`@deepseek-ai/schemastery`, resolved from the
 * profile's node_modules like unified-model-center does): the Host settings
 * provider only surfaces a row whose runtime Config carries `toJSON`, so a
 * hand-rolled Standard Schema validator (the prompt-polish pattern) never
 * appears in Settings and its configForms namespace is never served.
 */
export const Config = z.object({
  /** Polish model-call timeout in milliseconds. */
  timeoutMs: z.number().default(DEFAULT_TIMEOUT_MS).volatile(),
  /** Polish output token cap. */
  maxOutputTokens: z.number().default(DEFAULT_MAX_OUTPUT_TOKENS).volatile(),
  /** Executable the restart helper relaunches. */
  exePath: z.string().default(DEFAULT_EXE_PATH),
  /** Milliseconds between the kill and the relaunch. */
  delayMs: z.number().default(DEFAULT_DELAY_MS),
  /** Per-button switch and tooltip note. */
  buttons: z.object({
    polish: z.object({
      visible: z.boolean().default(true).volatile(),
      note: z.string().default('').volatile(),
      /**
       * Per-button LLM route (plan A, 2026-12-18): every button that calls a
       * model carries the same pair. Empty BOTH = follow the session model;
       * both set = independent route; exactly one set = refused (never mix).
       * New model-calling buttons add these fields for free — only the
       * client's MODEL_BUTTONS list needs updating.
       */
      provider: z.string().default('').volatile(),
      model: z.string().default('').volatile(),
    }),
    /** Continue: fill "继续执行" and send it as a new message. */
    goOn: z.object({
      visible: z.boolean().default(true).volatile(),
      note: z.string().default('').volatile(),
      provider: z.string().default('').volatile(),
      model: z.string().default('').volatile(),
    }),
    /** Retry: put the last user message back into the composer (fill only). */
    retry: z.object({
      visible: z.boolean().default(true).volatile(),
      note: z.string().default('').volatile(),
      provider: z.string().default('').volatile(),
      model: z.string().default('').volatile(),
    }),
    refresh: z.object({
      visible: z.boolean().default(true).volatile(),
      note: z.string().default('').volatile(),
      provider: z.string().default('').volatile(),
      model: z.string().default('').volatile(),
    }),
    restart: z.object({
      visible: z.boolean().default(true).volatile(),
      note: z.string().default('').volatile(),
      provider: z.string().default('').volatile(),
      model: z.string().default('').volatile(),
    }),
    /** Doubao plugin read-only check: `powershell.exe -File doubao-dock-unstuck.ps1 -CheckOnly`. */
    doubaoCheck: z.object({
      visible: z.boolean().default(true).volatile(),
      note: z.string().default('').volatile(),
      provider: z.string().default('').volatile(),
      model: z.string().default('').volatile(),
    }),
    /** Doubao plugin one-click fix: `powershell.exe -File doubao-dock-unstuck.ps1 -AutoRestart`. */
    doubaoFix: z.object({
      visible: z.boolean().default(true).volatile(),
      note: z.string().default('').volatile(),
      provider: z.string().default('').volatile(),
      model: z.string().default('').volatile(),
    }),
  }),
  /**
   * Left-to-right order of the buttons under the composer. The settings card
   * writes here with ↑/↓; the browser half appends any id missing from a
   * partial or stale list, so an old profile still renders every button.
   *
   * `.volatile()` is REQUIRED, not cosmetic: DSH's settings projection builds
   * the editable form from volatile nodes only (`dsh-settings/src/schema.ts`
   * `volatileForm`), so a non-volatile field never reaches
   * `configForms.get(ns).getSnapshot().value` and any `mutate()` on it throws
   * `Config field "order" is not volatile`. Without it the card read
   * `undefined` on every render and snapped back to the default order
   * (reported 2026-12-08).
   */
  order: z.array(z.string()).default(['polish', 'goOn', 'retry', 'refresh', 'restart', 'doubaoCheck', 'doubaoFix']).volatile(),
})

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

/** Read one bounded JSON body; null when over the cap. */
async function readBoundedBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/* ------------------------------------------------------------------ *
 * Polish: model call, migrated from prompt-polish.
 * ------------------------------------------------------------------ */

const REPORT_LOG = join(tmpdir(), 'composer-buttons-report.log')
const REPORTS = []

function logLine(stage, extra = {}) {
  const record = { at: new Date().toISOString(), stage, ...extra }
  REPORTS.push(record)
  if (REPORTS.length > 200) REPORTS.shift()
  try {
    appendFileSync(REPORT_LOG, JSON.stringify(record) + '\n')
  } catch {
    // Diagnostics must never fail the feature.
  }
}

/** Normalize the model route the browser reported. */
function parseRoute(route) {
  if (typeof route !== 'object' || route === null) return undefined
  const { provider, model, reasoningEffort } = route
  if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return undefined
  return {
    provider,
    model,
    ...(typeof reasoningEffort === 'string' && reasoningEffort !== '' ? { reasoningEffort } : {}),
  }
}

/**
 * Pick the route for a polish call. The button's own config carries the
 * independent route (plan A: per-button provider/model). Both empty keeps the
 * old behaviour (follow the session); a half-filled pair is rejected, never
 * silently mixed.
 */
export function resolvePolishRoute(route, config) {
  const button = config?.buttons?.polish
  const provider = typeof button?.provider === 'string' ? button.provider.trim() : ''
  const model = typeof button?.model === 'string' ? button.model.trim() : ''
  if (provider !== '' || model !== '') {
    if (provider === '' || model === '') return { error: 'incomplete-polish-route' }
    return { route: { provider, model } }
  }
  return { route }
}

/** Resolve a provider call with a deadline so a logged-out channel cannot hang Settings. */
function deadline(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms)
    Promise.resolve(promise).then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}

/**
 * Parse one attachment-bytes request body. Accepts only a durable, opaque file
 * reference: `{ ref: { attachmentId, name?, bytes? } }`. No filesystem path is
 * ever accepted from the wire.
 * @returns the normalized ref, or null when malformed.
 */
function parseAttachmentBody(text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const ref = parsed.ref
  if (typeof ref !== 'object' || ref === null) return null
  if (typeof ref.attachmentId !== 'string' || ref.attachmentId.trim() === '') return null
  const name = typeof ref.name === 'string' && ref.name !== '' ? ref.name.slice(0, 255) : 'attachment'
  // DSH verifies ref.bytes against the stored object; a missing/invalid value
  // would fail integrity and silently skip the attachment. Require it up front.
  if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0) return null
  return { attachmentId: ref.attachmentId, name, bytes: ref.bytes }
}

/** Parse one polish body; null when malformed. */
function parsePolishBody(text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const prompt = parsed.prompt
  const mode = parsed.mode
  if (typeof prompt !== 'string' || prompt.trim() === '') return null
  if (mode !== 'light' && mode !== 'rewrite') return null
  return { prompt, mode, route: parseRoute(parsed.route) }
}

const PROMPTS = {
  light: [
    'You polish a prompt that a user is about to send to an AI assistant.',
    'Fix grammar, remove ambiguity, tighten the wording, and keep the original intent and approximate length.',
    'Do NOT answer the prompt. Do NOT add requirements the user did not write.',
    'Return only the polished prompt as plain text.',
  ].join('\n'),
  rewrite: [
    'You rewrite a rough prompt into a structured prompt for an AI assistant.',
    'Produce sections: goal, context, requirements, expected output. Keep every requirement the user wrote; you may clarify wording.',
    "Do NOT answer the prompt. Write in the user's language.",
    'Return only the rewritten prompt as plain text.',
  ].join('\n'),
}

/** Collect one LLM text stream. */
function makeCollector(onDelta) {
  const parts = []
  let terminal
  return {
    add(delta) {
      if (typeof delta === 'string' && delta !== '') {
        parts.push(delta)
        onDelta(delta)
      }
    },
    end(reason) {
      terminal = reason
    },
    text() {
      return parts.join('')
    },
    finish() {
      return terminal
    },
  }
}

function unwrap(text) {
  let t = String(text).trim()
  // Tolerate one fenced code block: the model sometimes wraps the result.
  const fence = t.match(/^```[a-zA-Z]*\n([\s\S]*?)\n```$/)
  if (fence) t = fence[1].trim()
  // Tolerate one level of surrounding quotes.
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('“') && t.endsWith('”'))) {
    t = t.slice(1, -1).trim()
  }
  return t
}

/* ------------------------------------------------------------------ *
 * Restart: detached helper, migrated from dsh-quick-actions.
 * ------------------------------------------------------------------ */

/**
 * Two-stage WMI escape used by BOTH the restart button and the Doubao fix button.
 * Stage 1 (inside the DSH job) only asks WMI to create stage 2 and exits.
 * Stage 2 is parented by WmiPrvSE.exe (a Windows service), outside the DSH job,
 * so killing the DSH main process cannot terminate it before it relaunches DSH.
 * See the 2026-11-29 job-collapse analysis in CHANGELOG.
 */
export async function writeWmiEscape(stage2Body, { label = '', exePath = null } = {}) {
  const token = createHash('sha256').update(label + String(Date.now()) + String(Math.random())).digest('hex').slice(0, 12)
  const dir = join(tmpdir(), 'composer-buttons-' + (label ? label.replace(/[^a-z0-9-]/gi, '') + '-' : '') + token)
  await mkdir(dir, { recursive: true })
  const stage1 = [
    '# Generated by @local/composer-buttons - stage 1: hand off to WMI.',
    '$ErrorActionPreference = "Stop"',
    "$phases = Join-Path $env:TEMP 'composer-buttons-phases.txt'",
    "$stamp = { param($s) Add-Content -Path $phases -Value ((Get-Date -Format o) + ' ' + $s) }",
    ...(exePath
      ? ["Add-Content -Path (Join-Path $env:TEMP 'composer-buttons-last-run.txt') -Value ((Get-Date -Format o) + ' ' + '" + exePath + "')"]
      : []),
    "& $stamp '" + label + "s1-start'",
    '$stage2 = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) \'restart-kill.ps1\'',
    '$quoted = \'"\' + $stage2 + \'"\'',
    // Hand the actual work to WMI: WmiPrvSE (a Windows service) becomes the
    // parent of stage 2, placing it outside the DSH job.
    "$cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ' + $quoted",
    '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }',
    "if ($r.ReturnValue -ne 0) { & $stamp ('" + label + "s1-wmi-failed-rc-' + $r.ReturnValue); exit 1 }",
    "& $stamp '" + label + "s1-wmi-ok'",
    '',
  ].join('\n')
  const stage2 = [
    '# Generated by @local/composer-buttons - stage 2: kill, wait, relaunch.',
    '# Runs as a child of WmiPrvSE.exe (Windows service), OUTSIDE the DSH job,',
    '# so killing the DSH main process cannot take this script down.',
    '$ErrorActionPreference = "Stop"',
    "$phases = Join-Path $env:TEMP 'composer-buttons-phases.txt'",
    "$stamp = { param($s) Add-Content -Path $phases -Value ((Get-Date -Format o) + ' ' + $s) }",
    "& $stamp '" + label + "s2-start'",
    // Windows Terminal can still show a console for a WMI-created PowerShell
    // despite -WindowStyle Hidden. Hide the console window explicitly; logs
    // still go to file via Write-Host / phases.txt.
    'try {',
    "  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class ComposerButtonsConsole { [DllImport(\"kernel32.dll\")] public static extern IntPtr GetConsoleWindow(); [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); }' -ErrorAction Stop",
    '  $h = [ComposerButtonsConsole]::GetConsoleWindow()',
    '  if ($h -ne [IntPtr]::Zero) { [void][ComposerButtonsConsole]::ShowWindow($h, 0) }',
    '} catch { }',
    '# Let the caller finish sending the HTTP response before the processes die.',
    'Start-Sleep -Milliseconds 800',
    "& $stamp '" + label + "s2-after-sleep'",
    ...stage2Body,
    "& $stamp '" + label + "s2-done'",
    '',
  ].join('\n')
  const f1 = join(dir, 'restart.ps1')
  const f2 = join(dir, 'restart-kill.ps1')
  await writeFile(f1, stage1, 'utf8')
  await writeFile(f2, stage2, 'utf8')
  return f1
}

async function writeHelper(exePath, delayMs) {
  const stage2Body = [
    "$procs = Get-Process | Where-Object { $_.Path -eq '" + exePath + "' }",
    '& $stamp ("s2-procs-found=" + @($procs).Count)',
    '$killed = 0',
    'foreach ($p in $procs) {',
    // Kill via .NET, not taskkill: under $ErrorActionPreference=Stop EVERY
    // taskkill form (pipe AND >$null 2>&1 redirect) wraps a dead-PID stderr
    // into a terminating error that killed stage 2 mid-loop (2026-11-29
    // 17:15 evidence: two kills logged, third PID already cascade-dead,
    // phases stopped, no relaunch). .NET Kill() on a stale object throws,
    // guarded by Refresh + HasExited.
    '  $p.Refresh()',
    '  if ($p.HasExited) { & $stamp ("s2-skip-dead-" + $p.Id); continue }',
    '  try { $p.Kill(); $killed = $killed + 1; & $stamp ("s2-kill-pid-" + $p.Id) }',
    '  catch { & $stamp ("s2-kill-failed-" + $p.Id) }',
    '}',
    '& $stamp ("s2-killed=" + $killed)',
    'Start-Sleep -Milliseconds ' + String(Math.max(1000, delayMs)),
    '& $stamp s2-after-delay',
    "Start-Process -FilePath '" + exePath + "'",
    '& $stamp s2-relaunch-issued',
  ]
  return writeWmiEscape(stage2Body, { exePath })
}

function launchHelper(scriptFile) {
  // 2026-11-29 root cause (see docs/DSH重启按钮与托盘重启项分析-v1.0):
  // spawning powershell.exe directly with detached:true makes the child die
  // in ~150-450 ms with exit code 0 and no stderr — the script never runs
  // (verified: the last-run marker file never appeared across 7 attempts).
  // cmd.exe as an intermediate wrapper survives detached spawns AND outlives
  // the dying host (T7 test: host process.exit at +2 s, script still ran to
  // completion), so the helper chain is cmd.exe -> powershell.exe.
  const args = ['/c', 'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptFile]
  const child = spawn('cmd.exe', args, {
    detached: true,
    // stdio 'ignore': with a detached helper nobody is left to pump pipe
    // buffers once the host dies; 'ignore' also sidesteps the powershell
    // detached+pipe instant-exit quirk. Diagnostics rely on the marker file
    // the script writes (%TEMP%\composer-buttons-last-run.txt) instead.
    stdio: 'ignore',
    windowsHide: true,
  })
  child.on('error', (error) => {
    logLine('helper-spawn-error', { message: String(error?.message ?? error).slice(0, 300) })
  })
  child.unref()
  return child.pid
}

/**
 * Parse the `-CheckOnly` log lines into one short Chinese verdict for the
   * composer row. The script prints `[time] state: {...}`, `[time] dbridge:
   * {...}` and `[time] gencheck: {...}`; anything else is only kept as a short
   * detail string.
 * Exported so the offline harness can verify every branch deterministically.
 */
export function summarizeDoubaoCheck(output) {
  const lines = String(output ?? '').split(/\r?\n/).map(line => line.trim())
  let state
  let gencheck
  let bridge
  let errorLine
  for (const line of lines) {
    const match = /^(?:\[[^\]]*\]\s*)?(state|gencheck|dbridge):\s*(\{.*\})\s*$/.exec(line)
    if (match !== null) {
      try {
        const value = JSON.parse(match[2])
        if (match[1] === 'state') state = value
        else if (match[1] === 'dbridge') bridge = value
        else gencheck = value
      } catch { /* ignore malformed log line */ }
    }
    const err = /^(?:\[[^\]]*\]\s*)?(ERROR:[^\r\n]+)/.exec(line)
    if (err !== null) errorLine = err[1]
  }
  const detail = lines.filter(line => line.includes('state:') || line.includes('gencheck:') || line.includes('dbridge:') || line.startsWith('ERROR:')).join('\n').slice(0, 600)
  if (errorLine !== undefined) return { ok: false, summary: errorLine.slice(0, 200), detail }
  if (state === undefined || typeof state !== 'object') {
    return { ok: false, summary: '检查未完成：未读到 state.json 状态', detail }
  }
  const barrierCount = Array.isArray(state.barriers) ? state.barriers.length : 0
  const intentCount = Array.isArray(state.intents) ? state.intents.length : 0
  if (bridge?.port === 'closed') {
    const base = bridge.process === true
      ? '豆包在运行但调试端口 9222 未开放，签名桥不可用'
      : '豆包官方客户端未运行，签名桥不可用'
    const locks = barrierCount === 0 && intentCount === 0 ? '' : `；另有 ${barrierCount} 个 barrier / ${intentCount} 个 intent 待清`
    return { ok: true, summary: base + locks + '，可点「修复」处理', detail }
  }
  const generating = gencheck?.generating === true
  if (generating) {
    return { ok: true, summary: '豆包仍在生成中，请等完成后再修复', detail }
  }
  if (barrierCount === 0 && intentCount === 0) {
    const cdpNote = gencheck && gencheck.check !== 'ok' ? '（CDP 生成状态不可用）' : ''
    return { ok: true, summary: `检查通过：无待清锁，豆包未在生成${cdpNote}`, detail }
  }
  return { ok: true, summary: `发现 ${barrierCount} 个 barrier / ${intentCount} 个 intent，可点「修复」清理`, detail }
}

/** Run `-CheckOnly` synchronously inside the host (it never kills DSH). */
export function runDoubaoCheck(script = DOUBAO_SCRIPT, timeoutMs = DOUBAO_CHECK_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false
    let timer
    const finish = (value) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolve(value)
    }
    let child
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-CheckOnly'], {
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      })
    } catch (error) {
      finish({ ok: false, summary: '检查启动失败：' + String(error?.message ?? error).slice(0, 200) })
      return
    }
    let output = ''
    const collect = (chunk) => {
      output += chunk.toString('utf8')
      if (output.length > 32_768) output = output.slice(-32_768)
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    timer = setTimeout(() => {
      try { child.kill() } catch { /* already gone */ }
      finish({ ok: false, summary: '检查超时（30 秒），请查看日志' })
    }, timeoutMs)
    child.on('error', (error) => {
      finish({ ok: false, summary: '检查启动失败：' + String(error?.message ?? error).slice(0, 200) })
    })
    child.on('close', (code) => {
      const result = summarizeDoubaoCheck(output)
      finish({ ok: code === 0 && result.ok, summary: result.summary, detail: result.detail, exitCode: code })
    })
  })
}

/**
 * Launch `-AutoRestart` through the SAME two-stage WMI escape as the restart
 * button. The fix script kills DSH's main process; a single-stage helper would
 * be killed with the DSH Windows Job before it could relaunch DSH.
 * Stage 2 invokes the script directly (no nested powershell.exe): a nested
 * console allocates a visible Windows Terminal window, and DSH relaunched from
 * inside that console inherits its process group — closing the window then
 * kills DSH too.
 */
async function launchDoubaoFix(script = DOUBAO_SCRIPT) {
  const f1 = await writeWmiEscape([
    "$ErrorActionPreference = 'Continue'",
    "& '" + script + "' -AutoRestart",
  ], { label: 'fix-' })
  return launchHelper(f1)
}

/**
 * Register both routes behind the connection trust fence.
 * @param {object} ctx - the Cordis context carrying `webServer`, `connection`, `llm`.
 * @param {object} config - the validated row config.
 */
export function apply(ctx, config) {
  logLine('apply-ran')
  const rejected = (req, res) => {
    const rejection = ctx.connection?.requestRejection?.(req)
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }

  // Catalog for the independent polish channel/model picker. POST only,
  // behind the same connection fence as every other route in this plugin.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: MODELS_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const llm = ctx.llm
      if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
        sendJson(res, 502, { code: 'no-llm', message: 'the Host LLM catalog service is unavailable' })
        return
      }
      try {
        const providers = await deadline(llm.listProviders(), 8000, 'catalog-timeout')
        const entries = Array.from(providers ?? [])
        const groups = await Promise.all(entries.map(async (p) => {
          const pid = p?.id ?? p?.providerId ?? p?.name
          if (pid === undefined || pid === null || String(pid) === '') return null
          const id = String(pid)
          let models = []
          try {
            const listed = await deadline(llm.listModels(pid), 8000, 'models-timeout')
            const seen = new Set()
            for (const m of Array.isArray(listed) ? listed : []) {
              const mid = m?.id ?? m?.model
              if (typeof mid !== 'string' || mid === '' || seen.has(mid)) continue
              seen.add(mid)
              models.push({ id: mid, name: typeof m?.name === 'string' && m.name !== '' ? m.name : mid })
            }
          } catch (error) {
            // A logged-out provider may fail or never settle. Keep the group
            // visible with no models instead of failing the whole catalog.
            logLine('models-provider-failed', { provider: id, message: String(error?.message ?? error).slice(0, 200) })
          }
          return {
            id,
            label: typeof p?.label === 'string' && p.label !== '' ? p.label : (typeof p?.name === 'string' && p.name !== '' ? p.name : id),
            models,
          }
        }))
        sendJson(res, 200, { groups: groups.filter(Boolean) })
      } catch (error) {
        logLine('models-catalog-failed', { message: String(error?.message ?? error).slice(0, 200) })
        sendJson(res, 502, { code: 'catalog-failed', message: String(error?.message ?? error).slice(0, 300) })
      }
    },
  }), 'composer-buttons: POST models')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REWRITE_PATH,
    handler: (req, res) => (async () => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const essence = String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
      if (essence !== 'application/json') {
        sendJson(res, 415, { code: 'unsupported-media-type', message: 'content-type must be application/json' })
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large', message: 'request body is too large' })
        return
      }
      const parsed = parsePolishBody(text)
      if (parsed === null) {
        sendJson(res, 400, { code: 'bad-request', message: 'body must carry a non-empty prompt and a known mode' })
        return
      }
      if (parsed.prompt.length > MAX_PROMPT_CHARS) {
        sendJson(res, 413, {
          code: 'prompt-too-long',
          message: `prompt is ${parsed.prompt.length} characters, over the ${MAX_PROMPT_CHARS} limit`,
        })
        return
      }

      const chosen = resolvePolishRoute(parsed.route, config)
      if (chosen.error) {
        logLine('polish-route-invalid', { mode: parsed.mode, error: chosen.error })
        sendJson(res, 409, {
          code: 'polish-route-invalid',
          message: 'the independent polish channel and model must both be selected',
        })
        return
      }

      const llm = ctx.llm
      if (typeof llm?.prepareCall !== 'function') {
        sendJson(res, 502, { code: 'no-llm', message: 'the Host LLM service is unavailable' })
        return
      }
      let call
      try {
        call = llm.prepareCall({ provider: chosen.route?.provider, model: chosen.route?.model, reasoningEffort: chosen.route?.reasoningEffort })
      } catch (error) {
        sendJson(res, 502, {
          code: 'no-adapter',
          message: error instanceof Error ? error.message.slice(0, 400) : String(error).slice(0, 400),
        })
        return
      }

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('timeout')), config.timeoutMs)
      const collector = makeCollector(() => {})
      try {
        const stream = await call({ messages: [{ role: 'user', content: parsed.prompt }], systemPrompt: PROMPTS[parsed.mode] }, { signal: controller.signal })
        for await (const event of stream) {
          if (event.type === 'text-delta') collector.add(event.delta)
          else if (event.type === 'error') collector.end(event)
        }
        const polished = unwrap(collector.text())
        if (polished === '') {
          logLine('empty-result', { mode: parsed.mode })
          sendJson(res, 502, { code: 'empty-result', message: 'the model returned no usable text' })
          return
        }
        if (polished === parsed.prompt) {
          sendJson(res, 200, { prompt: polished, mode: parsed.mode, unchanged: true })
          return
        }
        logLine('ok', { mode: parsed.mode, chars: polished.length, provider: chosen.route?.provider ?? '', model: chosen.route?.model ?? '' })
        sendJson(res, 200, { prompt: polished, mode: parsed.mode })
      } catch (error) {
        const aborted = controller.signal.aborted
        logLine('model-failed', {
          mode: parsed.mode,
          aborted,
          name: error instanceof Error ? error.name : typeof error,
          message: error instanceof Error ? error.message.slice(0, 400) : String(error).slice(0, 400),
        })
        sendJson(res, aborted ? 504 : 502, {
          code: aborted ? 'timeout' : 'model-failed',
          message: aborted ? `the model call exceeded ${config.timeoutMs} ms` : String(error?.message ?? error).slice(0, 400),
        })
      } finally {
        clearTimeout(timer)
      }
    })().catch((error) => {
      logLine('handler-threw', {
        name: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message.slice(0, 400) : String(error).slice(0, 400),
      })
      try {
        if (res.headersSent) res.destroy()
        else sendJson(res, 500, { code: 'internal-error', message: String(error?.message ?? error).slice(0, 400) })
      } catch { /* socket gone */ }
    }),
  }), 'composer-buttons: POST rewrite')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: RESTART_PATH,
    handler: (req, res) => (async () => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      try {
        const exePath = String(config.exePath || '')
        const delayMs = Number(config.delayMs) || 3000
        if (!exePath) {
          sendJson(res, 500, { ok: false, error: 'exePath is not configured' })
          return
        }
        const script = await writeHelper(exePath, delayMs)
        const pid = launchHelper(script)
        logLine('restart-requested', { pid })
        sendJson(res, 200, { ok: true, pid })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error && error.message || error) })
      }
    })().catch((error) => {
      try {
        if (res.headersSent) res.destroy()
        else sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
      } catch { /* socket gone */ }
    }),
  }), 'composer-buttons: POST restart')

  // Doubao plugin read-only check: runs `-CheckOnly` in the host and returns
  // one short verdict line. Never restarts DSH, never accepts a script path.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: DOUBAO_CHECK_PATH,
    handler: (req, res) => (async () => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      try {
        const result = await runDoubaoCheck()
        logLine('doubao-check', { ok: result.ok, summary: result.summary })
        sendJson(res, result.ok ? 200 : 500, result)
      } catch (error) {
        sendJson(res, 500, { ok: false, summary: '检查失败：' + String(error?.message ?? error).slice(0, 300) })
      }
    })().catch((error) => {
      try {
        if (res.headersSent) res.destroy()
        else sendJson(res, 500, { ok: false, summary: String(error?.message ?? error).slice(0, 300) })
      } catch { /* socket gone */ }
    }),
  }), 'composer-buttons: POST doubao-check')

  // Doubao plugin one-click fix: detached helper running `-AutoRestart`
  // (clears state.json barriers and relaunches DSH, ~30 s). Must outlive the
  // host process — awaiting it here would die with the killed DSH.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: DOUBAO_FIX_PATH,
    handler: (req, res) => (async () => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      try {
        const pid = await launchDoubaoFix()
        logLine('doubao-fix-requested', { pid })
        sendJson(res, 200, { ok: true, pid })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error?.message ?? error).slice(0, 300) })
      }
    })().catch((error) => {
      try {
        if (res.headersSent) res.destroy()
        else sendJson(res, 500, { ok: false, error: String(error?.message ?? error).slice(0, 300) })
      } catch { /* socket gone */ }
    }),
  }), 'composer-buttons: POST doubao-fix')

  // Restore a durable file attachment's bytes so the browser can rebuild a
  // File draft on retry. Behind the same connection trust fence; accepts only
  // an opaque attachmentId, never a path. Streamed with a hard byte cap.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ATTACHMENT_PATH,
    handler: (req, res) => (async () => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const essence = String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
      if (essence !== 'application/json') {
        sendJson(res, 415, { code: 'unsupported-media-type', message: 'content-type must be application/json' })
        return
      }
      const text = await readBoundedBody(req)
      if (text === null) {
        sendJson(res, 413, { code: 'payload-too-large', message: 'request body is too large' })
        return
      }
      const ref = parseAttachmentBody(text)
      if (ref === null) {
        sendJson(res, 400, { code: 'bad-request', message: 'body must carry a durable file reference' })
        return
      }
      if (ref.bytes > MAX_ATTACHMENT_BYTES) {
        sendJson(res, 413, { code: 'attachment-too-large', message: 'attachment exceeds the size limit' })
        return
      }
      const attachments = ctx.get('attachments')
      if (typeof attachments?.readFileStream !== 'function') {
        sendJson(res, 502, { code: 'no-attachment-store', message: 'the Host attachment store is unavailable' })
        return
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('timeout')), 30000)
      try {
        const chunks = []
        let size = 0
        for await (const chunk of attachments.readFileStream(
          { attachmentId: ref.attachmentId, name: ref.name, bytes: ref.bytes },
          controller.signal,
        )) {
          size += chunk.length
          if (size > MAX_ATTACHMENT_BYTES) {
            sendJson(res, 413, { code: 'attachment-too-large', message: 'attachment exceeds the size limit' })
            return
          }
          chunks.push(Buffer.from(chunk))
        }
        const data = Buffer.concat(chunks).toString('base64')
        logLine('attachment-bytes-ok', { bytes: size })
        sendJson(res, 200, { data, name: ref.name, bytes: size })
      } catch (error) {
        const aborted = controller.signal.aborted
        logLine('attachment-bytes-failed', {
          aborted,
          message: String(error?.message ?? error).slice(0, 300),
        })
        sendJson(res, aborted ? 504 : 502, {
          code: aborted ? 'timeout' : 'attachment-read-failed',
          message: aborted ? 'attachment read timed out' : String(error?.message ?? error).slice(0, 300),
        })
      } finally {
        clearTimeout(timer)
      }
    })().catch((error) => {
      logLine('attachment-route-threw', { message: String(error?.message ?? error).slice(0, 300) })
      try {
        if (res.headersSent) res.destroy()
        else sendJson(res, 500, { code: 'internal-error', message: String(error?.message ?? error).slice(0, 300) })
      } catch { /* socket gone */ }
    }),
  }), 'composer-buttons: POST attachment-bytes')

  // Diagnostics mirror (same shape as prompt-polish's report route).
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REPORT_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.end()
        return
      }
      const body = await readBoundedBody(req)
      try {
        logLine('client', { body: (body ?? '').slice(0, 300) })
      } catch { /* diagnostics only */ }
      res.statusCode = 200
      res.setHeader('content-type', 'application/json')
      res.end('{"ok":true}')
    },
  }), 'composer-buttons: POST report')
}
