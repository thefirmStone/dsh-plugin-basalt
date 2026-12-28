# dsh-plugin-basalt

[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com/p/thefirmStone/dsh-plugin-basalt/)

English · [简体中文](README.zh.md)

A [DeepSeek Harness](https://github.com/deepseek-ai) bundle that connects a **local
[Basalt](https://basalt.jgulfo.com/) inference server** to DSH: it registers the server as a
model provider, exposes tools to inspect and control it, detects this machine's NVIDIA card, and
plans which Basalt model packs fit it at a chosen context.

Everything runs on this machine. No request leaves it.

## What it does

- **Registers `basalt` as a model provider.** The route appears in the model selector and the
  Models settings page like any other provider, with the model name and context window the server
  actually reports. Both registrations the runtime needs are made: the adapter (`registerAdapter`)
  and the provider directory entry (`registerConfigurableProviders`) — without the second, the
  adapter exists but nothing lists it.
- **Six agent tools.** `basalt_status`, `basalt_chat`, `basalt_config`, `basalt_control`,
  `basalt_hardware`, `basalt_models`.
- **A settings page of its own** (Settings → Basalt): server state with the VRAM/RAM expert split,
  this machine's GPU and VRAM, and a table of model packs that fit with their recommended
  settings, download commands, published scores and pack quality. The listen port and bind
  address are editable there too (default port 8080); saving restarts the server. A live state
  section streams Basalt's own `api/state/stream` through the Host, so model loading shows the real
  percent and GiB reported by the engine while it happens; a button opens Basalt's full monitor page,
  and a second button opens a **Chinese-language monitor page** served by this
  plugin. It is mounted under Basalt's own port at `http://127.0.0.1:8080/zh/`,
  next to the original monitor, and reads Basalt's native state/log streams
  directly (with the shared session API key) — no DSH-side route involved.
  The live section also lists the busy slots (state, tok/s, generated, context), queued requests and
  the last few completed requests, and a collapsible tail of Basalt's own log stream is proxied too.
  Model settings show the common fields first and hide the tuning knobs behind "Show advanced
  settings" (remembered across visits); a built-in glossary explains KV cache, expert placement,
  drafter, spec, n-gram table, image input and related terms. Destructive actions ask in an in-page
  confirmation, and unsaved drafts are counted and guarded before leaving.
- **Process control.** Start, stop and restart the server through the configured start script, and
  wait until `/health` answers.
- **Compaction-safe.** The route reports a per-alias context window read from the live server,
  then the config file, so the compaction backend can price a request while the server is stopped.

## Requirements

| | |
|---|---|
| DSH | `>=0.4.0-rc.1 <0.5.0-0` |
| OS | Windows. Process control spawns `cmd.exe` and `powershell.exe`; the paths and the start script are Windows-shaped. |
| GPU | An NVIDIA Blackwell card (sm_120) with enough VRAM for the pack you choose. `basalt_hardware` reports whether this machine qualifies. |
| Server | A Basalt server you installed yourself. This bundle is a client and a controller — it does not ship the engine or any model weights. |

## Install

```sh
dsh plugin add github:OWNER/dsh-plugin-basalt
```

Then add a row for it. **The two paths are optional**: with none configured, the plugin looks
for an installation — a running `basalt.exe`, one on `PATH`, `BASALT_HOME`, or a conventional
install directory — and fills them in.

```yaml
- id: basalt
  name: dsh-plugin-basalt
  config:
    endpoint: http://127.0.0.1:8080
    # configPath / startScript: found automatically; set them to pin a specific install
    autoStart: false
```

Restart DSH, then open Settings → Basalt and press **Refresh**. If the server is already running,
the page fills in; if not, **Start server** launches it through the detected start script.
`basalt_status` reports where the paths came from (`install ... (auto-detected)`).

## Configuration

Every key is optional. The two paths are found automatically when unset, and an explicit value
always wins over discovery.

| Key | Default | Meaning |
|---|---|---|
| `endpoint` | `http://127.0.0.1:8080` | Base URL of the Basalt server. If the server's listen port is changed from the settings page, update this too (it is read at DSH start). |
| `apiKey` | *(empty)* | Bearer token when the Basalt server is started with `--api-key`. Leave empty for an unkeyed server. Every plugin request (status, logs, model listing, chat) sends it only when set; the key stays in your DSH profile, never in the plugin. |
| `configPath` | *(auto-detected)* | The `basalt_config.json` this plugin reads and writes. Needed for `basalt_config` and for advertising aliases while the server is down. |
| `startScript` | *(auto-detected)* | The `.cmd` that launches the server. Needed for `basalt_control start` and for `autoStart`. |
| `requestTimeoutMs` | `600000` | Per-request timeout. |
| `contextWindow` | `0` | Capacity to advertise when neither the server nor the config file can be read. |
| `attachmentsDir` | `$DSH_HOME/attachments/v1` | Where the provider route reads image bytes from. |
| `autoStart` | `false` | Launch the server at mount when it is not answering. |
| `startMode` | `window` | How the server is launched. `window` keeps its own minimized console (visible logs, close-to-stop); `silent` launches with no window and appends the script's output to `<startScript>.log` beside it. Silent mode works through a generated `<startScript>.silent.vbs` launcher that starts the script under a hidden-console PowerShell — the console app inside the script would otherwise get a new visible console window. Set in the bundle patch, or pick it on the settings page (Settings → Basalt → How the server starts): the Host writes the row through its configEditor and hot-reloads the plugin, and the change takes effect on the next server start. |

### How discovery works

The engine lives in `<root>/app/bin/basalt.exe`, its config in `<root>/app/basalt_config.json`, its
start script beside that, and the model packs in `<root>/models`. Sources are tried in this order:

1. `configPath` / `startScript` from the row — one is enough, since the other is usually beside it
2. `BASALT_HOME` — an explicit pointer to an install
3. a running `basalt.exe` — its own path is the strongest evidence
4. `basalt.exe` on `PATH`
5. conventional directories: `%LOCALAPPDATA%\Basalt`, `~\Basalt`, `%ProgramFiles%\Basalt`,
   `C:\Basalt`, `D:\Basalt`

A row that still cannot be resolved loads, but warns: the tools work, `basalt_config` and
`basalt_control start` report which key is missing, and the settings page says so instead of
offering a download for a directory it does not know.

## Tools

| Tool | What it returns |
|---|---|
| `basalt_status` | Reachability, loaded model, context, VRAM/RAM split, expert placement, last request's throughput, and what this plugin managed to register. Read-only. |
| `basalt_chat` | One chat turn against the local model, with decode/prefill timing. |
| `basalt_config` | Read the config file, or write model/server keys and restart. |
| `basalt_control` | `start` / `stop` / `restart` / `status`. |
| `basalt_hardware` | GPU name, VRAM, compute capability, Blackwell check, driver, RAM. Read-only. |
| `basalt_models` | Which packs fit this card at a chosen context, which are downloaded, and the download command for the rest. Read-only. |

## Notes

- **One pack loads at a time.** A switch unloads the current pack and loads the next, about a
  minute. The route id follows the alias, so a profile setting naming the old alias must be updated
  too.
- **Nothing is guessed.** The model name and every context window come from the live server or the
  config file. A built-in constant would silently cap a conversation below what the model can hold,
  or promise more than it has.
- **The KV cost is measured, not assumed.** The KV pool grows with the conversation, so its
  bytes-per-token is a fact about the loaded pack. While the server is answering, the plan prices
  it from `vram_parts.kv` over `ctx_used`; the documented per-cell table is only a fallback, and on
  the machine this was written on it understates the real figure by about 15%. Both `basalt_models`
  and the settings page say which one was used.
- **The desktop's hold is one subtraction over one sample.** `nvidia-smi`'s `memory.used` is read
  bracketing the server's own figure, so `desktopGiB` is not the difference of two numbers taken
  seconds apart. The result records whether the floor applied, so a suspiciously round 0.5 GiB can
  be traced rather than guessed at.
- **`max-running` follows the card.** Each concurrent slot costs one more conversation's KV. One
  slot is always offered; a 16 GB card stays at one, a 32 GB card offers up to four, and a larger
  `max-context` costs slots.
- **A non-Blackwell card is called out first.** The fit numbers still describe the memory, so
  `basalt_models` and the settings page lead with the fact that the engine will refuse to start
  there, instead of leaving it to be discovered on start.
- **Community speed is fetched live, with GPU/quant filters.** The plan reads
  `basalt.jgulfo.com/api/runs` and offers dropdowns for context, **GPU**, **quant** and KV. Each
  defaults to the detected configuration (the running server's context, this machine's card) or to
  *all* when nothing was detected; a user pick wins over the default. The mean, range, sample count
  and date span are recomputed for the current filter. A 2x-GPU run is a different machine and is
  excluded from a single-card figure. When the site cannot be reached the row shows no speed rather
  than a stale number, and a failed fetch is reported as such.
- **A refused request is reported as a refusal.** Basalt's RAM guard answers a mid-stream
  `{"error": ...}` frame; the adapter turns that into an `error` finish carrying the server's
  message, instead of an empty assistant turn.

## Development

The browser page `client.js` is **generated**: its sources live in `ui/`
(`helpers.js`, `styles.js`, `net.js`, `page.js`, `apply.js`) and its two
dictionaries are produced from `locale/*.json`. After editing either, run:

```sh
npm install        # dev dependencies for the render smoke test only
npm run build      # rebuild client.js from ui/ + locale/*.json
```

`check-client-build.mjs` fails when the committed `client.js` differs from a
fresh build.

### Mounting the Chinese monitor under Basalt's port

Basalt serves its own port in-process from `serve/handler.py`, which has no `/zh`
route and whose `/web/` route only serves flat css/js/png files. To make
`http://127.0.0.1:8080/zh/` work, the mount writes `zh.html` and `zh-i18n.js`
into Basalt's web directory and adds one guarded route to `handler.py`. The
page mirrors Basalt's own `index.html` and loads the same `app.css`/`app.js`,
so it is visually identical to the original monitor; `zh-i18n.js` translates
the visible strings at runtime.

```sh
node scripts/mount-zh.mjs --app-dir E:/AISpace/basalt/app
# restart Basalt afterwards — the handler is loaded at startup
node scripts/mount-zh.mjs --app-dir E:/AISpace/basalt/app --unmount
```

Both operations are idempotent, keep a backup of the original `handler.py`, and
restore it byte-for-byte on unmount. The test suite exercises this against a
temporary fake tree, never the real install.

```sh
node tests/check-banner.mjs     # the start-script banner follows the config
node tests/check-models.mjs     # adapter metadata the registry validates
node tests/check-patch.mjs      # cordis.patch.yml parses; compaction config is load-safe
node tests/check-rank.mjs       # model ranking: installed first, unrunnable last
node tests/check-scores.mjs     # benchmark/quant tables: keys valid, no mutation
node tests/check-community.mjs  # run matching and aggregation (offline fixtures)
node tests/check-community-live.mjs  # the live API's shape (skips when offline)
node tests/check-kv.mjs         # KV cost: the measured slope beats the table
node tests/check-slots.mjs      # max-running follows VRAM, context and model size
node tests/check-discovery.mjs  # an unconfigured row finds its installation
node tests/check-stream.mjs     # SSE → Harness StreamChunk contract (needs a running server)
node tests/check-switch.mjs     # the download and switch path
node tests/check-port.mjs       # port-edit validation and endpoint rebuild
node tests/check-startmode.mjs  # silent vs windowed launch wiring
node tests/check-silent-launch.mjs  # hidden wscript launcher, unicode paths
node tests/check-locale-parity.mjs  # client dictionaries == locale/*.json
node tests/check-live-stream.mjs    # Host SSE proxy wiring for state + logs
node tests/check-ui-a11y.mjs        # accessibility, confirmations, glossary
node tests/check-client-build.mjs   # client.js == fresh build of ui/ + locale/
node tests/check-ui-render.mjs      # client.js renders (SSR) in en + zh
node tests/check-stream-abort.mjs   # aborted streams end in a finish chunk, never throw
node tests/check-route-hardening.mjs # write routes: allowlists and batch metacharacter safety
node tests/check-monitor.mjs        # the DSH-side Chinese monitor page
node tests/check-monitor-zh.mjs     # /zh/ mirrors the original page and translates its strings
node tests/check-mount-zh.mjs       # the /zh/ mount is idempotent and reversible
```

The live-server checks need a running server; the rest run offline. Each script
prints its own `PASS`/`FAIL` summary and exits non-zero on failure.

## License

MIT
