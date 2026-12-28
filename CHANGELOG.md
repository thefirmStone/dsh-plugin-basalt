# Changelog

## 1.7.23 — 2026-12-28

### Fixed

- A keyed Basalt server with no `apiKey` on the plugin row now reports the 401
  instead of looking merely "unloaded": `basalt_status` shows the refused data
  route and a hint to set `apiKey`, and the settings page shows the actual
  stream error text (it used to render only the generic "reconnecting" line)
  plus `statusError` on the status card.
- `tests/check-apikey-server.mjs`: runs the plugin's `request()`, SSE proxies,
  snapshot, `basalt_status` and provider adapter against a real fake HTTP
  server in four combinations (keyed/unkeyed server × key/no key configured).

## 1.7.22 — 2026-12-28

### Added

- Opening Basalt's own monitor from the settings page now pre-fills the
  configured `apiKey`. The button appends `#basalt-key=...` — a URL fragment,
  never sent to the server or written to a log — and the plugin installs a
  small script into the monitor's `serve/web/index.html` that seeds Basalt's
  `sessionStorage['basalt.key']` before the page loads and then drops the
  fragment. The page unlocks without the key prompt; an unkeyed server is
  unchanged.
- The prefill script is installed idempotently on load when `apiKey` is set
  (and can be removed again with `removeMonitorKeyPrefill`). It contains no
  secret of its own.
- `tests/check-monitor-key.mjs` covers the patch (install, idempotence,
  removal, no secret in the file), the fragment script in a DOM, the snapshot
  field and the settings-page URL.

## 1.7.21 — 2026-12-28

### Removed

- The plugin-side Chinese monitor pages are gone: Basalt's original monitor now
  ships its own language selector (including Chinese), so the plugin no longer
  needs a translated copy.
  - Removed the `/plugin-basalt/monitor` route and `monitor.html`.
  - Removed the `/zh/` mount (`zh.html`, `zh-i18n.js`, `monitor-zh.html`,
    `scripts/mount-zh.mjs`) and its tests.
  - Removed the settings page's "Open Chinese monitor" button and the
    `live.openZh` locale key; the remaining button opens Basalt's own monitor
    page, which handles Chinese itself.

## 1.7.20 — 2026-12-28

### Fixed

- The live status and log views stopped updating (HTTP 401) when the Basalt
  server ran with `--api-key`: the SSE proxy routes
  (`/plugin-basalt/state-stream`, `/plugin-basalt/logs-stream`) now send the
  configured `Authorization: Bearer` header, and omit it entirely when no key
  is set. Both keyed and unkeyed servers work.
- An upstream 401 now reaches the settings page as an actionable message
  pointing at the row's `apiKey` instead of a bare `HTTP 401`.
- `apiKey` is trimmed and non-strings are treated as unset, so a pasted key
  with trailing whitespace works and an absent key never becomes
  `Bearer undefined`.
- The non-stream provider requests (model listing, model resolution, `/props`)
  now also carry the DSH 0.4 attribution `User-Agent`, as the adapter contract
  requires.
- `tests/check-apikey.mjs` pins both the keyed and unkeyed wire requests for
  the SSE proxies and the adapter.

## 1.7.19 — 2026-12-28

### Changed

- DSH 0.4 compatibility: `engines.dsh` widened to `>=0.4.0-rc.1 <0.5.0-0`.
- Every provider HTTP request now carries DSH 0.4's public app-attribution
  `User-Agent` (`attributionHeaders()` from `@deepseek-ai/dsh-llm`, resolved
  from the running host installation).
- `imageRequestTarget` returns `maxImageBytes` and `imageTargetBytes` required
  by the 0.4 attachment pipeline.
- `TokenUsage` follows 0.4's disjoint counting: cached tokens are subtracted
  from `inputTokens` and reported separately as `cacheReadTokens`.
- `tests/check-dsh-040.mjs` pins these contracts.

## 1.7.18 — 2026-12-24

### Security

- Hardened config-writing routes against batch command injection through model
  aliases (`writeStartBanner` interpolates aliases into `echo [start] routes`
  lines in `start-basalt.cmd`):
  - `writeStartBanner` strips cmd.exe metacharacters (`%&|<>^"`) and newlines
    from interpolated values, even if a hand-edited config file carries them.
  - `/plugin-basalt/current/save` validates `alias` (`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
    and returns 400 before touching disk when it does not match.
  - `/plugin-basalt/apply` now filters `settings` through the model-setting
    allowlist instead of merging arbitrary keys (or `__proto__`), and never lets
    `settings` override the catalog's `model` or `alias`.
- `tests/check-route-hardening.mjs` exercises the real HTTP handlers on a temp
  directory (no server restart) and pins these guarantees.

## 1.7.17 — 2026-12-20

### Fixed

- A stream aborted mid-read (the 10-minute request timeout, or the caller's
  AbortController) no longer lets `AbortError` escape the generator and become a
  `dsh: fatal load failure`. `stream()` now turns an aborted read into a terminal
  `finish` chunk: `aborted`/`ABORTED` when the caller cancelled, `error`/`TIMEOUT`
  when our own timeout fired, and `error`/`STREAM_ERROR` for any other read error.
- `readStream()`'s `reader.cancel()` rejection (when the stream is already
  errored) is swallowed instead of surfacing as an unhandled rejection.
- `tests/check-stream-abort.mjs` pins all four outcomes.

## 1.7.16 — 2026-12-18

### Fixed

- Slot disclosure labels `Drafting` / `Expert lookups` (and their companions
  `Draft`, `Drafts`, `accepted`, `Rejected`, `in VRAM`, `Avg window`,
  `Tokens / step`) are now translated to Chinese on `/zh/`.

## 1.7.15 — 2026-12-18

### Fixed

- Completed the translation dictionary for `/zh/`: live phase states
  (Thinking/Decoding/Reading/Waking up), slot and request detail labels
  (Output/Prompt/Elapsed/Cache hit/Avg window/Tokens per step), hardware and
  stats labels (Load/Power/Temp/VRAM/RAM/PCIe/Throttling/RAM bandwidth/Uptime),
  empty states (No slots in use/Queue empty/No GPU readings), and the support
  dialog. Numeric phrases such as "3 queued", "8 warn", "N lines" are now
  translated too. Model ids, paths and server-provided values stay untouched.

## 1.7.14 — 2026-12-18

### Changed

- The `/zh/` page is now a **faithful Chinese translation of Basalt's own
  monitor**, not a separate design: `zh.html` mirrors the original `index.html`
  and loads the same `app.css`/`app.js`/`logs.js`, so the layout and live charts
  are identical. A `<base href="/">` keeps the original relative API paths
  working under `/zh/`. `zh-i18n.js` translates the visible labels at runtime
  (header, tabs, hero, tooltips, tables, the pricing dialog), while leaving
  model ids, paths and server-provided values untouched.

### Fixed

- The mount now writes both `zh.html` and `zh-i18n.js` and removes both on
  unmount; `check-monitor-zh.mjs` checks structural parity with the installed
  `index.html` and exercises the translation layer in jsdom.

## 1.7.13 — 2026-12-18

### Fixed

- The Chinese monitor page now lives under **Basalt's own port** at
  `http://127.0.0.1:8080/zh/`, next to the original monitor, instead of on the
  DSH GUI port. The settings-page button opens that URL directly.
- The `/zh/` page reads Basalt's native `/api/state/stream`, `/api/logs/stream`
  and `/v1/status` directly (fetch streams with the shared session API key), so
  it no longer depends on DSH-side proxy routes.

### Added

- `scripts/mount-zh.mjs`: idempotent, reversible mount that writes
  `monitor-zh.html` into Basalt's `serve/web/` and adds one guarded `/zh` route
  to `handler.py`; keeps a backup and restores it byte-for-byte on unmount.
  Basalt must be restarted after mounting/unmounting.
- `tests/check-monitor-zh.mjs` (jsdom render of the /zh/ page) and
  `tests/check-mount-zh.mjs` (mount idempotence/reversibility on a temp tree).

## 1.7.12 — 2026-12-18

### Added

- **Chinese-language monitor page** served by the plugin at `/plugin-basalt/monitor`
  (Settings → Basalt → 打开中文监控页). It reuses the plugin's snapshot, state stream
  and logs stream routes, so the engine is never called directly, and keeps a link to
  the original English monitor page.

## 1.7.11 — 2026-12-17

### Added

- **Live state activity** in Settings → Basalt: busy slots (state, tok/s, generated tokens,
  context), queued requests and the last completed requests, from Basalt's own state stream.
- **Log tail panel**: Basalt's log stream is proxied by the Host (`/plugin-basalt/logs-stream`)
  and shown as a collapsible list (last 60 lines, warning count).
- **Glossary** for the field vocabulary: KV cache, expert placement, drafter, spec, n-gram table,
  image input, NVFP4, k8v5, sm_120, TTFT, KLD.
- **In-page confirmations** (role alertdialog) for apply, save-and-restart, stop and restart;
  applying a model lists the settings diff, and apply shows the live loading percentage.
- Restart-now action after saving the launch mode.
- Advanced model settings fold ("Show advanced settings", remembered in localStorage).
- Unsaved-draft count and a before-unload guard.

### Changed

- `client.js` is now generated from `ui/*.js` and `locale/*.json`
  (`npm run build` → `scripts/build-client.mjs`). The dictionaries have one source of truth.
- Added a server-render smoke test (`tests/check-ui-render.mjs`) plus build-sync test
  (`tests/check-client-build.mjs`).

### Fixed

- "Does not fit" uses the warning colour instead of the error colour.
- Confirm button uses its own verb label (确认 / Confirm) instead of the dialog title.
- The speed-source footer no longer prints `undefined` when `collected` is absent.
- Removed unused locale keys (dead keys) and the low-value detail-doc link.
