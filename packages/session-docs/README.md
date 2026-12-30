# @local/session-docs

Profile-level plugin for DeepSeek Harness 0.3.0-rc.4+. At the end of each
completed turn it adds a **session cumulative delivered-files** list beside
the official delivery cards.

## What it does

- Lists files declared with the `present` tool in the current session plus
  files recorded as changed by `workspace/changes` in the same session. Each
  row is marked `Delivered`, `Changed`, or `Delivered · Changed`. User
  attachments are not listed. This is the user-approved scope (v0.2.0), a
  deliberate extension of the original plan's present-only rule.
- **File-tool edit fallback (v0.2.3)**: successful `write` / `edit` /
  `apply_patch` tool calls inside the session cwd are durably folded from
  `tool/call` + `tool/result` events into the projection. When the official
  `workspace/changes` summary is unavailable (e.g. after session reload) or
  missed a turn, these folded edits fill in as `Changed` files; turns already
  covered by a readable official summary are skipped to avoid duplicates and
  ignored-file noise.
- **Deleted scratch files are dropped (v0.2.4)**: a row that exists only
  because of the fallback edits is removed from the list once its file is gone,
  so a deleted temp script does not linger as `File missing`. Rows from a
  `present` declaration or an official `workspace/changes` record keep their
  `missing` entry, so a removed deliverable is still reported.
- Each item renders as a file card — document-type glyph, filename, size
  (e.g. `8.1 MB`) and modification time — with an inline preview button and a
  primary open button. Cards are laid out **two per row** (v0.2.1); the first
  four cards are shown, and a **View all deliverables (N)** link expands the
  rest.
- Right-clicking a card opens the shared DSH file context menu (the same one
  official delivery cards use), and the **⋯** button opens that menu on left
  click. Both use the `{ kind: 'file', value: { sessionId, path } }` target.
- Deduplicates by normalized path (latest declaration wins) and sorts by file
  modification time (`mtime`) descending, with present-event time as a
  fallback for missing files.
- Primary click opens the file with the operating system default application
  through the official `api/present.open` protocol. When the desktop host is
  unavailable (422 / metadata says unavailable), it falls back to the slot's
  sidebar preview and shows a message.
- Renders only on the last completed turn (latest-only), so scrolling back
  does not produce a growing stack of cumulative lists.
- The official per-turn delivery cards are untouched and still shown.

## Data flow

1. A host-only `ctx.sessionProjections` unit folds `deliverables/presented`
   events into a deduplicated file map, and folds file-tool `tool/call` +
   `tool/result` pairs (write/edit/apply_patch, cwd-scoped, success only) into
   a durable `edits` map as a fallback for `workspace/changes`. The fold is
   synchronous and pure; DSH persists and checkpoints the state. No session
   log is parsed by this plugin.
2. `POST /session-docs/list` (authenticated, accepts only `sessionId`) stats
   each recorded file with `fs.stat`, classifies status, sorts by mtime, and
   returns a serializable response. No arbitrary path is accepted.
3. The client tail entry queries the route on mount / session change / new
   closing seq, discards stale responses by request token, and opens files
   through the official relative routes.

## Files

- `index.js` — Host: projection registration + read-only list route.
- `client.js` — Client: turn-tail component, default-open and preview fallback.
- `src/host/records.js` — presentation + file-tool edit fold, dedup, path normalization (pure).
- `src/host/list.js` — stat classification and deterministic ordering (pure).

## Tests

```
node tools/session-docs-logic-test.cjs    # 77 cases: fold/dedup/stat/size/sort/change-merge/edit-fallback/deleted-filter/buildList
node tools/session-docs-client-test.cjs   # 14 cases: routes/URL/latest/size/fmt/slot/locale
```

## Install

Install this directory through **Plugins → Add plugin** (local directory), then
confirm the `@local/session-docs` row is active in the Plugins page. Client
changes reach open pages through Client HMR; a full restart plus `Ctrl+Shift+R`
is only needed if the row does not activate.

## Rollback

Disable or remove the bundle in the Plugins page and restart. No DSH
installation files are modified; no session log or other persistent state is
written by this plugin.

## Known limitations

- `.md` files may have no OS default application on some Windows machines; the
  primary click will fall back to preview if the default-open call returns 422.
- External file edits are reflected on the next refresh (next completed turn),
  not live.
- When the running DSH version is not 0.3.0-rc.4+, re-check the
  `conversation.chat.turnTail` slot props, the `deliverables/presented` event
  shape, and the `api/present.*` routes before relying on it.
