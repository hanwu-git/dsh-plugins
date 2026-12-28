# @local/composer-buttons

ONE row under the composer holding every enabled button side by side, replacing
the separate prompt-polish row and the second quick-actions row that stacked
below it (the dock slot renders each entry on its own line, so separate plugins
can never share a line — merging is the only way).

| **Button** | **Action** | **Confirmation** |
|---|---|---|
| 润色提示词 | Single click: light polish. Double click: rewrite as a structured prompt. Uses the session's selected model. | None; Undo for 8 s after a change. |
| ▶ 继续 | Fills `继续执行` into the composer and sends it immediately as a new message. | None. Refuses a non-empty draft. |
| ↺ 重试 | Puts the session's **last user message**, including images/files, back into the composer. Fill only — never sends. | None. Disabled when the transcript has no user message; refuses a non-empty draft. |
| ⟳ 刷新 | `location.reload()` — instant page reload. | None. |
| ⏻ 重启 | Fully restarts the DSH desktop app. On DSH 0.4+ the app is first asked to quit gracefully — the same teardown the official restart uses — and is force-stopped only if that does not finish in time. | Yes — in-flight turns abort. |

## Graceful restart first (0.3.5)

On DSH 0.4 and later, **重启** no longer jumps straight to a forced stop:

1. The helper locates the Desktop shell as *the process of this executable that
   owns the app's visible window*. The Host is a grandchild of the shell, so
   neither `process.ppid` nor the innermost parent identifies it.
2. It posts `WM_ENDSESSION` then `WM_CLOSE` at those windows. The synthetic
   session-end is what makes the shell's close handler really close instead of
   hiding to the tray, and what makes `before-quit` skip the quit
   confirmation, so `finishQuit()` runs: backend close, journal drain, service
   dispose, `app.quit()`.
3. It waits for the processes to exit on their own, then relaunches the app
   with the command line it captured beforehand, so flags such as `--updated`
   survive.

The forced path (kill the process tree, wait, relaunch) remains the fallback:
a missing shell window, a wait that exceeds `gracefulTimeoutMs`, or a shell
below 0.4 all fall through to it. Both paths stamp
`%TEMP%\composer-buttons-phases.txt` (`g1-*` graceful, `s2-*` forced), so which
one ran can be verified after the restart. Settings expose `gracefulRestart`
(default on) and `gracefulTimeoutMs` (default 6000, range 1000–60000).

## Continue vs. the shipped "continue" button

DSH already renders a primary **继续生成** button, but only while the last turn
ended in a retryable failure — it calls `retry(failureSeq)` with an empty
composer. This row's **继续** is unconditional: it sends `继续执行` as an ordinary
new message, appending to the conversation instead of resuming a failed turn.
Neither of them rolls context back.

## How Retry reads the transcript

`conversation.input.dock` is session-scoped, so the component receives the
standard `useChat` selector hook that ui-chat contributes
(`ctx.uiSession.provide({ hooks: ['chat'], … })`). Retry selects two narrow
values — `snapshot.nodes` (identity-stable keyed reader) and `snapshot.order` —
so streamed tokens never re-render the button row, then walks `order` backwards
for the last `user` / `steering` node carrying text **or** attachments.

For attachments it reads the durable references back: images via
`session.readAttachment(ref)` (gateway-authorized), files via the Host route
`POST /composer-buttons/attachment-bytes` (opaque `attachmentId` plus a valid
`bytes`, behind the connection trust fence, 50 MB cap chosen for the base64/JSON
round-trip, 30 s timeout). The bytes are rebuilt into browser `File` objects,
registered with `conversation.createDrafts(...)` and
`inputActions.addAttachments(ids)`, so the composer shows the restored image
and file cards. Text is still filled with `setDraft`, and nothing is sent
automatically. A failed attachment is skipped with a non-blocking notice; text
is always restored. If the `conversation`/`sessions` services are unavailable,
images cannot be restored (files still can, via the Host route); the button
degrades to whatever attachments it can rebuild, never losing the text.

## Settings

The plugin settings card (Settings → Plugins → 输入框按钮组) lists every button
with:

- **↑ / ↓ reorder controls** — the card order IS the left-to-right order of the
  buttons under the composer. The order persists in `order` and applies
  immediately; when it differs from the shipped order a **恢复默认顺序** button
  appears at the bottom of the card.
- a **switch** that shows or hides the button (hidden buttons are not rendered
  at all, so a hidden restart cannot be triggered accidentally);
- the button's fixed **description** (what it does and what it costs);
- an editable **note** field whose text is appended to the button's tooltip —
  use it for personal reminders like "restart before leaving work".

Order is sanitized on read (`normalizeOrder`): unknown ids are dropped,
duplicates collapse, and any button missing from a partial or stale `order` is
appended in the shipped sequence. A missing or malformed `order` therefore
still renders every button — only `visible: false` hides one.

## Why merged

`conversation.input.dock` is a `list` slot rendered inside a column flex
container (`composerStack`): each entry gets a full-width seat on its own line.
Two plugins therefore stack two rows no matter what widths they claim. One
plugin owning the whole row is the only way to keep the buttons horizontal.

## Restart mechanics

The browser cannot relaunch the app: DSH exposes no restart API to plugins
(verified against 0.2.2-rc.5). The Host route spawns a **detached PowerShell
helper** that outlives DSH:

1. ~800 ms after the HTTP ack, kill every process whose image path equals
   `exePath` **per PID** (not `/T`: the helper itself lives inside the DSH
   process tree, and a tree kill would terminate the helper before the
   relaunch).
2. Wait `delayMs` (default 3000) for locks to release.
3. `Start-Process` the exe again.

## Configuration (cordis.patch.yml)

| **Field** | **Default** | **Meaning** |
|---|---|---|
| `timeoutMs` | `45000` | Polish model call timeout (1000–600000). |
| `maxOutputTokens` | `1500` | Polish output cap (64–32000). |
| `exePath` | `D:\Program Files\DHS\DeepSeek Harness.exe` | The executable the restart helper relaunches. |
| `delayMs` | `3000` | Milliseconds between the kill and the relaunch (1000–30000). |
| `order` | `['polish','goOn','retry','refresh','restart']` | Left-to-right button order; the settings card's ↑/↓ writes here. |
| `(attachment route)` | `POST /composer-buttons/attachment-bytes` | Restores one durable file's bytes for Retry; opaque `attachmentId` only, 50 MB cap. |
| `buttons.*.visible` | `true` | Per-button switch (settings card writes here). |
| `buttons.*.note` | `''` | Per-button tooltip note (settings card writes here). |

## Security

Both routes sit behind the connection trust fence (`connection.requestRejection`),
the same pattern prompt-polish shipped with.

## Dev notes (pitfalls)

- **A live-editable field MUST be `.volatile()`.** DSH builds the settings form
  from volatile nodes only (`dsh-settings/src/schema.ts` → `volatileForm`), so a
  non-volatile field is silently absent from `configForms.get(ns)
  .getSnapshot().value`, and any write to it throws `Config field "x" is not
  volatile`. `order` shipped without the marker in 0.2.5 and snapped back to the
  default on every render. Verify with `scripts/diagnose-order.cjs`.
- **`mutate()` resolves to a boolean.** `false` means the Host refused the write
  and reloaded its own state; awaiting it without checking makes a refused write
  look successful and then "revert" on the next read. Check it, roll the local
  value back, and show a message.
- **Normalized config objects are new references.** `normalizeOrder` /
  `normalizeButtons` always allocate, so storing them unconditionally re-renders
  on every unrelated config notification. Compare first (`sameOrder` /
  `sameButtons`) and keep the previous reference when equal.
- **configForms namespaces are patch row ids.** The Host settings provider
  serves each active row's config under `ns: entry.options.id` — the `id`
  field of the row in `cordis.patch.yml`. `ctx.configForms.get('<ns>')` must
  pass that exact id (`composer-buttons-host` here), not an invented name;
  a wrong key silently returns a form that never has a value.
- **Settings surfaces.** `settings.plugin.item` is NOT a generic "plugin card"
  slot on the Built-in plugins page — it belongs to the Models settings area.
  Per-button switches live in (1) `plugins.row.config` keyed
  `<package>#<rowId>` (Plugins page row detail) and (2) a self-owned
  `settings.section` nav page, the unified-model-center pattern, wrapped in
  `configForms.whileServed([...])` so registration waits for the namespace.
