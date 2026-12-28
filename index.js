/**
 * Basalt local inference — Host half.
 *
 * Talks to a running Basalt server over its HTTP API (OpenAI-compatible plus
 * the server's own /health, /v1/status and /metrics endpoints), manages the
 * server process through the configured start script, detects this machine's
 * card, and plans which Basalt models fit it.
 *
 * Tools registered: basalt_status, basalt_chat, basalt_config, basalt_control,
 * basalt_hardware, basalt_models.
 */
import { readFile, writeFile, access } from 'node:fs/promises'
import { readFileSync, statSync } from 'node:fs'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { constants as FS } from 'node:fs'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, dirname, isAbsolute, resolve } from 'node:path'
import { detectMachine, detectGpu, readGpuUsedMib } from './hardware.js'
import { discoverInstall } from './discovery.js'
import { CATALOG, fit, kvGiB, recommendSettings, renderPlan, rankModels } from './catalog.js'
import { withScores, scoresLine, SPEED_SOURCE } from './scores.js'
import { speedTable } from './community.js'
import { BasaltAdapter, checkAdapter, attributionHeaders } from './provider.js'

export const name = 'dsh-plugin-basalt'

/** Defaults; every value is overridable from the bundle row's `config`. */
const DEFAULTS = {
  endpoint: 'http://127.0.0.1:8080',
  /* Bearer token for a Basalt server started with --api-key. Empty by default;
   * configure it on the bundle row when the server listens on 0.0.0.0. */
  apiKey: '',
  /* No built-in paths: where the config file and the start script live is a
   * property of the machine, not of this plugin. An `E:\...` default would
   * point every other install at a disk that does not exist, and the failure
   * would surface as an ENOENT instead of "this row is not configured yet". */
  configPath: '',
  startScript: '',
  requestTimeoutMs: 600000,
  /* No default capacity, and no default model name: those belong to the server
   * and its config file, and a built-in guess would go stale the moment either
   * changes. `contextWindow` here is an operator override for the case where
   * both sources are silent (server stopped and config unreadable). */
  contextWindow: 0,
  /* Where the Harness stores normalized attachments; empty = $DSH_HOME or
   * ~/.dsh. The provider route reads image bytes from here. */
  attachmentsDir: '',
  autoStart: false,
  /* How the server is launched: 'window' keeps its own minimized console
   * (visible logs, close-to-stop); 'silent' launches with no window and
   * appends the script's output to <startScript>.log. */
  startMode: 'window',
}

/* ------------------------------------------------------------------ */
/* config                                                              */
/* ------------------------------------------------------------------ */

function normalizeConfig(raw) {
  const cfg = { ...DEFAULTS, ...(raw || {}) }
  if (typeof cfg.endpoint !== 'string' || !cfg.endpoint.trim()) {
    cfg.endpoint = DEFAULTS.endpoint
  }
  cfg.endpoint = cfg.endpoint.trim().replace(/\/+$/, '')
  /* YAML accepts a string here, and a row that says "false" must not start a
   * 25 GB server. */
  cfg.autoStart = cfg.autoStart === true || String(cfg.autoStart).toLowerCase() === 'true'
  /* Only the two documented launch modes are honoured; anything else (or a
   * typo) falls back to the windowed default rather than silently doing
   * nothing on start. */
  cfg.startMode = cfg.startMode === 'silent' ? 'silent' : 'window'
  /* Bearer token for a server started with --api-key. Trim surrounding
   * whitespace (a YAML block scalar or a copy-pasted line usually adds it) and
   * treat any non-string as unset, so an absent key never turns into an
   * `Authorization: Bearer undefined` header. */
  cfg.apiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : ''
  return cfg
}

/** The log file the silent launch mode appends the server's output to. */
function startLogPath(cfg) {
  const script = typeof cfg.startScript === 'string' ? cfg.startScript.trim() : ''
  return script ? script + '.log' : ''
}

/** What to tell the user when the server did not answer after a start: the
 *  windowed mode has a console window to look at, the silent mode has its log. */
function startFailureHint(cfg) {
  return cfg.startMode === 'silent'
    ? `The server did not answer in time; check the start log ${startLogPath(cfg)} (silent mode has no console window).`
    : 'The server did not answer in time; check the console window it opened.'
}

/** Launch the configured start script under the row's `startMode`. Every
 *  caller that starts or restarts the server goes through here, so the mode
 *  and its log path are decided in one place. */
function startServer(cfg) {
  return runDetached(cfg.startScript, dirname(cfg.startScript), {
    mode: cfg.startMode,
    logPath: startLogPath(cfg),
  })
}

/** The configured config path, or a message naming the missing row key. */
function requireConfigPath(cfg) {
  if (typeof cfg.configPath !== 'string' || !cfg.configPath.trim()) {
    throw new Error('configPath is not set on this plugin\'s row in the bundle patch')
  }
  return cfg.configPath
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

class BasaltError extends Error {
  constructor(message, { status, body } = {}) {
    super(message)
    this.name = 'BasaltError'
    this.status = status
    this.body = body
  }
}

async function request(cfg, path, { method = 'GET', body, timeoutMs } = {}) {
  const url = cfg.endpoint + path
  const ms = timeoutMs ?? cfg.requestTimeoutMs
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    const init = {
      method,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
        ...attributionHeaders(),
      },
    }
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    const res = await fetch(url, init)
    const text = await res.text()
    if (!res.ok) {
      let detail = text
      try {
        const parsed = JSON.parse(text)
        detail = parsed?.error?.message || parsed?.message || text
      } catch { /* keep raw text */ }
      throw new BasaltError(`${method} ${path} failed (${res.status}): ${detail}`, {
        status: res.status,
        body: text,
      })
    }
    if (!text) return null
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new BasaltError(`${method} ${path} timed out after ${Math.round(ms / 1000)}s`)
    }
    if (err instanceof BasaltError) throw err
    throw new BasaltError(
      `cannot reach the Basalt server at ${cfg.endpoint}: ${err.message}`,
    )
  } finally {
    clearTimeout(timer)
  }
}

/** Reachability plus the load state, tolerating an unloaded or absent server. */
async function probe(cfg) {
  try {
    const health = await request(cfg, '/health', { timeoutMs: 8000 })
    return { reachable: true, health }
  } catch (err) {
    return { reachable: false, error: err.message }
  }
}

/* ------------------------------------------------------------------ */
/* process control                                                     */
/* ------------------------------------------------------------------ */

/**
 * Build the silent-launch launcher: a VBScript that runs the start script
 * through PowerShell with `WindowStyle Hidden`.
 *
 * Why this shape: launching the script with plain `spawn('cmd.exe', ['/c',
 * script], { windowsHide: true })` gives the cmd no console at all, and the
 * console-subsystem engine inside the script then gets a **new visible
 * console** window. Windows allocates the console for a console app when its
 * parent has none — the process hid, the window did not. The launcher sidesteps
 * this by giving the PowerShell wrapper a console that is *created hidden*
 * (STARTF_USESHOWWINDOW / SW_HIDE via the VBS `Run(..., 0, ...)` state): the
 * script, its cmd and the engine then inherit that hidden console and never
 * ask for a new one.
 *
 * The script's output is captured with `*>&1 | Out-File -Append -Encoding utf8`
 * — every stream into one UTF-8 log, appended across restarts. (`*>>` would
 * work too, but Windows PowerShell 5.1 writes that as UTF-16, which makes the
 * log awkward to read with ordinary tools.) A path containing a single quote
 * would break PowerShell's single-quoted literal, so single quotes are doubled
 * the PowerShell way.
 *
 * The returned text must be written as **UTF-16LE with a BOM** (see
 * runDetached). WScript reads a .vbs in the system ANSI code page unless the
 * file carries that BOM, so a UTF-8 launcher breaks as soon as the install
 * path contains a non-ASCII character (e.g. a Chinese user name): the path
 * gets mis-decoded and the launch silently does nothing.
 */
export function silentLaunchScript(script, logPath) {
  const psPath = script.replace(/'/g, "''")
  const psLog = (logPath || '').replace(/'/g, "''")
  const capture = psLog ? ` *>&1 | Out-File -FilePath '${psLog}' -Append -Encoding utf8` : ''
  const ps = `& '${psPath}'${capture}`
  return [
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run "powershell -NoProfile -WindowStyle Hidden -Command ""${ps}""", 0, False`,
  ].join('\r\n') + '\r\n'
}

/**
 * Launch the start script detached from this process.
 *
 * Two modes, chosen by the row's `startMode`:
 *  - 'window' (default): `cmd /c start "" /min <script>` — the server runs in
 *    its own minimized console window, so its logs are visible and the user can
 *    close it to stop the server. This is what every caller has always done.
 *  - 'silent': `wscript` runs a generated launcher that wraps the script in a
 *    hidden-console PowerShell, so no window appears and the script's output
 *    is appended to `<startScript>.log` beside it. See silentLaunchScript().
 *
 * `startMode` is read from `cfg` by the callers, which pass the resolved mode
 * here; a falsy mode means 'window'.
 */
function runDetached(script, cwd, { mode = 'window', logPath = '' } = {}) {
  return new Promise((resolve, reject) => {
    /* Every caller reaches this with the row's `startScript`; an empty one has
     * nothing to launch, and spawning `cmd /c start "" /min ""` would print a
     * usage error to a hidden console and then look like a 4-minute timeout. */
    if (typeof script !== 'string' || !script.trim()) {
      reject(new Error('startScript is not set on this plugin\'s row in the bundle patch'))
      return
    }
    if (mode !== 'silent') {
      const child = spawn('cmd.exe', ['/c', 'start', '""', '/min', script], {
        cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.on('error', reject)
      child.on('spawn', () => {
        child.unref()
        resolve()
      })
      return
    }
    /* Silent mode. The launcher and its log sit beside the script, where the
     * script's own `%~dp0` puts it. A missing directory fails the launch with a
     * clear error rather than a silent no-start.
     *
     * The launcher is written as UTF-16LE with a BOM: WScript reads .vbs in the
     * system ANSI code page otherwise, and a non-ASCII install path (a Chinese
     * user name, say) would be mis-decoded and the launch would do nothing. */
    const launcher = `${script}.silent.vbs`
    writeFile(launcher, '\uFEFF' + silentLaunchScript(script, logPath), 'utf16le')
      .then(() => {
        const ws = spawn('wscript.exe', ['//nologo', launcher], {
          cwd,
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        })
        ws.on('error', reject)
        ws.on('spawn', () => {
          ws.unref()
          resolve()
        })
      })
      .catch(reject)
  })
}

async function listBasaltPids() {
  return new Promise((resolve) => {
    const ps = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='basalt.exe'\" | Select-Object -ExpandProperty ProcessId",
      ],
      { windowsHide: true },
    )
    let out = ''
    ps.stdout.on('data', (d) => { out += d.toString() })
    ps.on('error', () => resolve([]))
    ps.on('close', () => {
      const pids = out
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => /^\d+$/.test(s))
        .map(Number)
      resolve(pids)
    })
  })
}

async function killBasalt() {
  const pids = await listBasaltPids()
  if (pids.length === 0) return 0
  await new Promise((resolve) => {
    const ps = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Stop-Process -Id ${pids.join(',')} -Force -ErrorAction SilentlyContinue`,
      ],
      { windowsHide: true },
    )
    ps.on('close', resolve)
    ps.on('error', resolve)
  })
  return pids.length
}

/** Wait until /health answers, or the deadline passes. */
async function waitReachable(cfg, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const p = await probe(cfg)
    if (p.reachable) return p
    await new Promise((r) => setTimeout(r, 1500))
  }
  return probe(cfg)
}

/* ------------------------------------------------------------------ */
/* config file                                                         */
/* ------------------------------------------------------------------ */

async function readConfigFile(cfg) {
  const text = await readFile(requireConfigPath(cfg), 'utf8')
  return JSON.parse(text)
}

async function writeConfigFile(cfg, doc) {
  const text = JSON.stringify(doc, null, 2) + '\n'
  await writeFile(requireConfigPath(cfg), text, 'utf8')
}

/* ------------------------------------------------------------------ */
/* start script                                                        */
/* ------------------------------------------------------------------ */

/**
 * Rewrite the start script's banner to describe the configuration that will
 * actually load.
 *
 * The script's `basalt.exe serve --config …` line already reads every model
 * setting from the config file, so what it runs always matches the config.
 * Its banner, though, is static text: after a switch it kept announcing the
 * previous model, which read as "the restart ignored my selection". So every
 * config write that goes through this plugin also regenerates the three
 * banner lines from `doc.models[0]` — model file, context, KV — plus a
 * fourth line listing every configured alias. Nothing else in the script is
 * touched (PATH, python path, the serve line, argument passthrough), and a
 * script missing or shaped differently is left alone rather than clobbered:
 * the banner is cosmetic, and guessing at an unknown layout could break a
 * working start script.
 *
 * `cfg.startScript` must name the .cmd; missing key or unreadable file is a
 * silent no-op.
 */
/** A model alias is interpolated into a batch `echo` line by writeStartBanner,
 * so it may only be a plain identifier: no cmd metacharacters, no newlines. */
const SAFE_ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export function isValidAlias(value) {
  return typeof value === 'string' && SAFE_ALIAS_RE.test(value)
}

/** Keys a client may change in `basalt_config.json` (never `model`/`alias` via apply settings). */
const MODEL_SETTING_KEYS = [
  'max-context', 'kv', 'max-running', 'ple-io', 'resident-experts',
  'drafter', 'spec', 'vram-reserve-mib', 'ram-reserve-mib',
  'checkpoint-pool-mib', 'conversation-cache-mib',
  'conversation-cache-disk-mib', 'vision', 'gpu',
]

/** Strip cmd.exe metacharacters and newlines before interpolating into an `echo` line. */
function cleanEcho(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[%&|<>^"]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function writeStartBanner(cfg, doc) {
  if (!cfg?.startScript) return false
  const entry = doc && Array.isArray(doc.models) ? doc.models[0] : null
  if (!entry) return false
  let text
  try {
    text = await readFile(cfg.startScript, 'utf8')
  } catch {
    return false
  }
  const modelFile = entry.model || ''
  const ctxK = entry['max-context'] != null
    ? `${Math.round(entry['max-context'] / 1024)}K ctx`
    : 'ctx n/a'
  const kv = entry.kv ? `${entry.kv} KV` : 'KV default'
  const quantTag = (modelFile.match(/\b(?:nvfp4|fp4|fp8|int8|mx8|qat)\b/i) || [''])[0]
  const quant = quantTag ? ` (${quantTag.toUpperCase()})` : ''
  const port = (doc.server && Number.isFinite(doc.server.port)) ? doc.server.port : 8080
  const aliases = doc.models
    .map((m) => cleanEcho(m.alias || (m.model || '').split(/[\\/]/).pop() || '?'))
    .join(', ')
  const modelLine =
    cleanEcho(`echo [start] model : ${modelFile}${quant} ${ctxK}, ${kv}`)
  const routesLine = `echo [start] routes : ${aliases}`
  const apiLine = `echo [start] API   : http://127.0.0.1:${port}/v1`
  const uiLine = `echo [start] UI    : http://127.0.0.1:${port}/`
  /* Targeted per-line replaces ([^\r\n]* so each line keeps its own ending;
   * \b instead of " ?:" because the real prefixes pad with several spaces):
   * the static "Basalt <version>" banner line above them is left untouched. */
  const esc = (s) => s.replace(/\$/g, '$$')
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'
  let next = text
    .replace(/^echo \[start\] model\b[^\r\n]*/m, esc(modelLine))
    .replace(/^echo \[start\] API\b[^\r\n]*/m, esc(apiLine))
    .replace(/^echo \[start\] UI\b[^\r\n]*/m, esc(uiLine))
  /* The static "Basalt <version> + <old model>" line is the one that kept
   * announcing the previous model after a switch — strip its model claim and
   * keep only the version parsed from the line itself (never hardcoded). */
  const verMatch = next.match(/^echo \[start\] Basalt\s+([0-9][^\s+]*)\s*\+/m)
  if (verMatch) {
    next = next.replace(/^echo \[start\] Basalt\b[^\r\n]*/m,
      esc(`echo [start] Basalt ${verMatch[1]}`))
  }
  if (/^echo \[start\] routes\b/m.test(next)) {
    next = next.replace(/^echo \[start\] routes\b[^\r\n]*/m, esc(routesLine))
  } else {
    next = next.replace(/^(echo \[start\] model\b[^\r\n]*(?:\r?\n))/m,
      `$1${esc(routesLine)}${eol}`)
  }
  if (next !== text) {
    await writeFile(cfg.startScript, next, 'utf8')
    return true
  }
  return false
}

/* ------------------------------------------------------------------ */
/* Basalt's own monitor: pre-fill its API key from the URL fragment    */
/* ------------------------------------------------------------------ */

/* The monitor keeps the key it was given in sessionStorage on Basalt's own
 * origin. A page served by DSH cannot write another origin's storage, so the
 * plugin installs this small script into the monitor's index.html instead:
 * it takes the key from the URL fragment (fragments never reach the server or
 * a log), seeds that storage before the app loads, and drops the fragment from
 * the address bar. The installed script carries no secret of its own. */
const MONITOR_KEY_MARK = '<!-- dsh-plugin-basalt:monitor-key-prefill -->'
const MONITOR_KEY_SCRIPT = '<script>(function(){try{var m=/[#&]basalt-key=([^&]+)/.exec(location.hash);if(!m)return;var k=decodeURIComponent(m[1]);if(k)sessionStorage.setItem(\'basalt.key\',k);history.replaceState(null,\'\',location.pathname+location.search)}catch(_){}})();</script>'

/** The directory that holds the Basalt app (its config file lives there). */
export function basaltAppDir(cfg) {
  if (typeof cfg?.configPath === 'string' && cfg.configPath.trim()) return dirname(cfg.configPath)
  if (typeof cfg?.startScript === 'string' && cfg.startScript.trim()) return dirname(cfg.startScript)
  return null
}

/**
 * Install the monitor key-prefill into `<appDir>/serve/web/index.html`.
 * Idempotent; returns true when the file was changed, false when the script is
 * already there or the install does not look like a Basalt app.
 */
export async function ensureMonitorKeyPrefill(cfg) {
  const appDir = basaltAppDir(cfg)
  if (!appDir) return false
  const file = join(appDir, 'serve', 'web', 'index.html')
  let html
  try {
    html = await readFile(file, 'utf8')
  } catch {
    return false
  }
  if (html.includes(MONITOR_KEY_MARK)) return false
  const head = /<head[^>]*>/i.exec(html)
  if (!head) return false
  const at = head.index + head[0].length
  await writeFile(file, html.slice(0, at) + '\n' + MONITOR_KEY_MARK + MONITOR_KEY_SCRIPT + html.slice(at), 'utf8')
  return true
}

/** Remove the monitor key-prefill again, leaving the rest of the page intact. */
export async function removeMonitorKeyPrefill(cfg) {
  const appDir = basaltAppDir(cfg)
  if (!appDir) return false
  const file = join(appDir, 'serve', 'web', 'index.html')
  let html
  try {
    html = await readFile(file, 'utf8')
  } catch {
    return false
  }
  const markerAt = html.indexOf(MONITOR_KEY_MARK)
  if (markerAt < 0) return false
  const scriptAt = html.indexOf(MONITOR_KEY_SCRIPT, markerAt)
  if (scriptAt < 0) return false
  let start = markerAt
  if (html[start - 1] === '\n') start -= 1
  const next = html.slice(0, start) + html.slice(scriptAt + MONITOR_KEY_SCRIPT.length)
  await writeFile(file, next, 'utf8')
  return true
}

/**
 * Where a catalog pack's weights would sit on disk.
 *
 * Config entries name the file relative to the config file's own directory
 * (`../models/x.basalt`), so the same rule resolves a catalog entry: the
 * catalog is what a switch promises, and a switch to a pack that was never
 * downloaded would leave the server unable to start and the provider route
 * pointing at nothing.
 */
/** The directory packs live in: one level above the config file, per its `../models/` paths.
 *  `null` when no config path is configured: resolving one out of an empty string yields
 *  `<cwd>/../models`, which is some unrelated directory, and reporting packs from there
 *  would tell a fresh install that everything is downloaded — or that nothing is. */
export function packDir(cfg) {
  if (typeof cfg?.configPath !== 'string' || !cfg.configPath.trim()) return null
  return resolve(dirname(cfg.configPath), '..', 'models')
}

/** Where one pack's weights sit. A null file still resolves to the directory. */
export function packPathFor(cfg, file) {
  const dir = packDir(cfg)
  if (dir === null) return null
  return file ? resolve(dir, file) : dir
}

/** Whether one pack's weights are present, with the size actually on disk. */
export function packPresence(cfg, file) {
  const path = packPathFor(cfg, file)
  /* No config path: the answer is unknown, not "absent". A caller that shows an
   * install state has to be able to tell those apart. */
  if (path === null) return { present: false, path: null, bytes: 0, unknown: true }
  if (!file) return { present: false, path, bytes: 0 }
  try {
    const st = statSync(path)
    return { present: st.isFile(), path, bytes: st.size }
  } catch {
    return { present: false, path, bytes: 0 }
  }
}

/**
 * The command that fetches one pack, aimed at this install's model directory.
 *
 * `--local-dir` keeps the repo's layout under the given directory, and every
 * pack here is a single file at the repo root, so the downloaded name matches
 * the `../models/<file>` the config expects.
 */
export function downloadCommand(entry, cfg) {
  /* The model directory is derived from the config file, not from the entry: an
   * entry without a published pack (or one that names no file yet) still has a
   * directory to be told to put a converted pack in. */
  const dir = packDir(cfg)
  if (dir === null) {
    return 'set configPath on this plugin\'s row first: the model directory is derived from it'
  }
  if (!entry?.repo) {
    return `no published pack for ${entry?.name ?? entry?.id}: convert it locally, then place the .basalt file in ${dir}`
  }
  if (!entry.file) {
    return `no default pack named for ${entry.name ?? entry.id}: list ${entry.repo} on the Hub and download one .basalt file into ${dir}`
  }
  return [
    `hf download ${entry.repo} ${entry.file} --local-dir "${dir}"`,
    `# a direct connection to huggingface.co is often throttled here; the mirror usually is not:`,
    `$env:HF_ENDPOINT='https://hf-mirror.com'; hf download ${entry.repo} ${entry.file} --local-dir "${dir}"`,
  ].join('\n')
}

/** Ask the running server how much VRAM it holds, so the plan can subtract it. */
async function basaltVramGiB(cfg) {
  try {
    const m = await request(cfg, '/metrics', { timeoutMs: 8000 })
    const used = m?.hardware?.gpus?.[0]?.mem_used
    return typeof used === 'number' ? used / 1024 ** 3 : 0
  } catch {
    return 0
  }
}

/**
 * The engine's own KV cost per token, measured from the running server.
 *
 * The pool is not purely proportional to the conversation: it holds a fixed
 * baseline (about 50 MiB here) plus a per-token slope. A single quotient
 * `vram_parts.kv / ctx_used` therefore divides a baseline by a small number and
 * reports nonsense while the conversation is short — at 169 tokens it says
 * 322639 bytes/token, 27x the real figure, which would price every model out of
 * the card.
 *
 * So this keeps the two most recent distinct samples and fits a line through
 * them. One sample is not enough to separate baseline from slope, and a caller
 * with only one has to fall back to the table; `samples` reports how many were
 * usable so the caller can say which happened.
 *
 * Returns `{ bytesPerToken, source, kvGiB, ctxUsed, samples }`, or null when the
 * server is not answering.
 */
let kvSamples = []

async function measureKv(cfg) {
  let metrics
  let slots
  try {
    [metrics, slots] = await Promise.all([
      request(cfg, '/metrics', { timeoutMs: 8000 }),
      request(cfg, '/slots', { timeoutMs: 8000 }),
    ])
  } catch {
    return null
  }
  const kvBytes = metrics?.hardware?.gpus?.[0]?.vram_parts?.kv
  const ctxUsed = Array.isArray(slots)
    ? slots.reduce((max, s) => Math.max(max, Number(s?.ctx_used) || 0), 0)
    : 0
  if (!Number.isFinite(kvBytes) || kvBytes <= 0 || ctxUsed <= 0) {
    return null
  }

  /* Keep samples far enough apart that their difference is slope, not rounding.
   * A 4k-token gap puts the baseline's share well under the noise. */
  const last = kvSamples[kvSamples.length - 1]
  if (!last || Math.abs(ctxUsed - last.ctxUsed) >= 4096) {
    kvSamples.push({ ctxUsed, kvBytes })
    if (kvSamples.length > 8) kvSamples = kvSamples.slice(-8)
  }

  const fitted = fitKvSlope(kvSamples)
  return {
    /* The fitted slope when two samples allow it, else the naive quotient —
     * which `samples` marks as unreliable so the caller can ignore it. */
    bytesPerToken: fitted ? fitted.slope : kvBytes / ctxUsed,
    baselineBytes: fitted ? fitted.baseline : 0,
    source: fitted ? 'server-fit' : 'server-quotient',
    kvGiB: kvBytes / 1024 ** 3,
    ctxUsed,
    samples: kvSamples.length,
    reliable: fitted !== null,
  }
}

/**
 * Least squares over the KV samples, as `{ slope, baseline }`.
 *
 * Returns null until there are two samples far enough apart for the difference
 * to mean something: one point cannot separate a fixed baseline from a
 * per-token cost, and a near-identical second point would divide by ~0.
 */
export function fitKvSlope(samples) {
  if (!Array.isArray(samples) || samples.length < 2) return null
  const xs = samples.map((s) => s.ctxUsed)
  const ys = samples.map((s) => s.kvBytes)
  const span = Math.max(...xs) - Math.min(...xs)
  if (!(span >= 4096)) return null
  const n = xs.length
  const sx = xs.reduce((a, b) => a + b, 0)
  const sy = ys.reduce((a, b) => a + b, 0)
  const sxy = xs.reduce((a, x, i) => a + x * ys[i], 0)
  const sxx = xs.reduce((a, x) => a + x * x, 0)
  const denom = n * sxx - sx * sx
  if (denom === 0) return null
  const slope = (n * sxy - sx * sy) / denom
  const baseline = (sy - slope * sx) / n
  /* A negative slope means the pool shrank between samples (a conversation was
   * dropped); that is not a cost, so refuse it rather than report a discount. */
  if (!Number.isFinite(slope) || slope <= 0) return null
  return { slope, baseline }
}

/**
 * Read `nvidia-smi`'s `memory.used` at the same instant as Basalt's own figure.
 *
 * `detectMachine` subtracts one from the other to price the desktop's hold. Two
 * samples taken seconds apart carry that gap as noise, so this brackets the
 * server's figure with a reading on either side and keeps the nearer edge.
 */
async function sampleUsedMibNear(gpu, serverMib) {
  if (!gpu?.found || !Number.isFinite(serverMib)) return null
  const read = async () => {
    try {
      const out = await readGpuUsedMib(gpu.smi)
      return Number.isFinite(out) ? out : null
    } catch {
      return null
    }
  }
  const before = await read()
  const after = await read()
  if (before === null && after === null) return null
  if (before === null) return after
  if (after === null) return before
  const lo = Math.min(before, after)
  const hi = Math.max(before, after)
  if (serverMib >= lo && serverMib <= hi) return serverMib
  return Math.abs(before - serverMib) <= Math.abs(after - serverMib) ? before : after
}

/** Detect the machine with any running Basalt server's footprint excluded. */
async function machineForPlan(cfg) {
  const [basaltGiB, kv, serverMetrics] = await Promise.all([
    basaltVramGiB(cfg),
    measureKv(cfg),
    request(cfg, '/metrics', { timeoutMs: 8000 }).catch(() => null),
  ])
  const serverMib = serverMetrics?.hardware?.gpus?.[0]?.mem_used
  const gpu = await detectGpu()
  const usedMib = await sampleUsedMibNear(gpu, serverMib)
  const machine = await detectMachine({ basaltGiB, basaltUsedMib: usedMib })
  /* A single sample cannot separate the pool's fixed baseline from its slope,
   * and dividing one by a short conversation reports the baseline as if it were
   * per-token cost. Only a fitted slope is worth pricing against. */
  const usableKv = kv && kv.reliable ? kv : null
  return { ...machine, kv: usableKv, kvRaw: kv ?? null }
}

/* ------------------------------------------------------------------ */
/* tools                                                               */
/* ------------------------------------------------------------------ */

function textResult(text) {
  return [{ type: 'text', text }]
}

function fmtGiB(bytes) {
  if (!Number.isFinite(bytes)) return '?'
  return (bytes / 1024 ** 3).toFixed(2) + ' GiB'
}

function fmtPct(n) {
  return Number.isFinite(n) ? n.toFixed(1) + '%' : '?'
}

function fmtUptime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '?'
  const s = Math.floor(seconds)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

/** Summarize /v1/status plus /metrics into one bounded report. */
async function statusReport(cfg, { includeExperts = false } = {}) {
  const probeResult = await probe(cfg)
  if (!probeResult.reachable) {
    return {
      reachable: false,
      endpoint: cfg.endpoint,
      error: probeResult.error,
    }
  }
  const out = { reachable: true, endpoint: cfg.endpoint }

  try {
    const st = await request(cfg, '/v1/status', { timeoutMs: 15000 })
    out.loaded = !!st.loaded
    out.loading = !!st.loading
    out.model = st.model
    out.engine = st.engine
    out.uptimeSeconds = st.uptime_s
    out.context = st.context?.native ?? st.cache_max_tokens
    out.maxPositions = st.context?.max_positions
    out.elasticKvCeiling = st.context?.elastic_kv_ceiling
    out.concurrency = st.concurrency
    out.activity = st.activity
    out.vision = st.vision
    out.machine = st.machine
    out.lastTimings = st.last_timings
    out.structuredOutput = st.structured_output
  } catch (err) {
    out.statusError = err.message
  }

  try {
    const m = await request(cfg, '/metrics', { timeoutMs: 15000 })
    const gpu = m.hardware?.gpus?.[0]
    if (gpu) {
      out.gpu = {
        name: out.machine?.gpu?.name,
        memUsed: gpu.mem_used,
        memTotal: gpu.mem_total,
        util: gpu.util,
        temp: gpu.temp,
        power: gpu.power,
        powerLimit: gpu.power_limit,
        smClock: gpu.sm_clock,
        memClock: gpu.mem_clock,
        throttle: gpu.throttle,
        expertSlots: gpu.expert_slots,
        vramParts: gpu.vram_parts,
        pcieGen: gpu.pcie_gen,
        pcieWidth: gpu.pcie_width,
      }
    }
    if (m.hardware) {
      out.cpuUtil = m.hardware.cpu
      out.ramUsed = m.hardware.ram_used
      out.ramTotal = m.hardware.ram_total
      out.diskReadMB = m.hardware.disk_read_mb
    }
    out.engine = out.engine ?? m.engine?.version
    out.expertSlots = m.engine?.expert_slots
    out.quant = m.engine?.quant
    out.kv = m.engine?.kv
    out.spec = m.engine?.spec
    out.conversationCache = m.conversation
    out.live = m.live
    out.totals = m.totals

    if (includeExperts && m.experts_map) {
      const em = m.experts_map
      const tiers = em.tier || []
      const counts = { vram: 0, peer: 0, ram: 0, file: 0 }
      const names = ['vram', 'peer', 'ram', 'file']
      for (const t of tiers) {
        const key = names[t]
        if (key) counts[key] += 1
      }
      const sampled = tiers.length || 1
      out.experts = {
        total: em.total,
        sampled,
        vram: counts.vram,
        peer: counts.peer,
        ram: counts.ram,
        file: counts.file,
        vramPct: (100 * counts.vram) / sampled,
        ramPct: (100 * counts.ram) / sampled,
      }
    }
  } catch (err) {
    out.metricsError = err.message
  }

  return out
}

function renderStatus(r) {
  if (!r.reachable) {
    return [
      `Basalt is not reachable at ${r.endpoint}.`,
      r.error ? `Reason: ${r.error}` : '',
      'Start it with the basalt_control tool (action "start"), or run the start script.',
    ].filter(Boolean).join('\n')
  }
  const lines = []
  lines.push(`Basalt ${r.engine ?? ''} at ${r.endpoint}`.trim())
  lines.push(`  model      ${r.model ?? '?'}  (${r.quant ?? '?'} weights, kv=${r.kv ?? '?'})`)
  lines.push(`  state      ${r.loaded ? 'loaded' : r.loading ? 'loading' : 'unloaded'}` +
    (r.uptimeSeconds != null ? `, up ${fmtUptime(r.uptimeSeconds)}` : ''))
  /* /health is open even on a keyed server, so a refused data route (401)
   * would otherwise leave a plausible-looking "unloaded" line with no reason. */
  if (r.statusError) lines.push(`  status     ${r.statusError}`)
  if (r.metricsError) lines.push(`  metrics    ${r.metricsError}`)
  if (/\(401\)/.test(`${r.statusError || ''} ${r.metricsError || ''}`)) {
    lines.push('  hint       the server requires an API key: set apiKey on this plugin\'s row in the profile patch')
  }
  if (r.context) {
    lines.push(`  context    ${r.context} tokens` +
      (r.elasticKvCeiling && r.elasticKvCeiling !== r.context
        ? ` (elastic ceiling ${r.elasticKvCeiling})` : ''))
  }
  if (r.gpu) {
    lines.push(`  GPU        ${r.gpu.name ?? ''} ${fmtGiB(r.gpu.memUsed)} / ${fmtGiB(r.gpu.memTotal)}` +
      `  util ${r.gpu.util ?? '?'}%  ${r.gpu.temp ?? '?'}C  ${r.gpu.power != null ? r.gpu.power.toFixed(0) : '?'}W` +
      (r.gpu.throttle ? `  throttle: ${r.gpu.throttle}` : ''))
    if (r.gpu.vramParts) {
      const p = r.gpu.vramParts
      lines.push(`  VRAM split experts ${fmtGiB(p.experts)}  kv ${fmtGiB(p.kv)}  other ${fmtGiB(p.other)}`)
    }
    if (r.expertSlots != null) lines.push(`  expert slots in VRAM  ${r.expertSlots}`)
  }
  if (r.ramTotal) {
    lines.push(`  RAM        ${fmtGiB(r.ramUsed)} / ${fmtGiB(r.ramTotal)}`)
  }
  if (r.experts) {
    lines.push(`  experts    ${r.experts.total} total; sampled ${r.experts.sampled}: ` +
      `${r.experts.vram} VRAM (${fmtPct(r.experts.vramPct)}), ` +
      `${r.experts.ram} RAM (${fmtPct(r.experts.ramPct)})` +
      (r.experts.file ? `, ${r.experts.file} on disk` : ''))
  }
  const t = r.lastTimings
  if (t && t.prompt_n) {
    lines.push(`  last req   prompt ${t.prompt_n} tok @ ${(t.prompt_per_second || 0).toFixed(0)} tok/s, ` +
      `decode ${t.predicted_n} tok @ ${(t.predicted_per_second || 0).toFixed(1)} tok/s` +
      (t.draft_n ? `, drafts ${t.draft_n_accepted}/${t.draft_n}` : ''))
  } else {
    lines.push('  last req   none yet')
  }
  if (r.live && r.live.state && r.live.state !== 'idle') {
    lines.push(`  live       ${r.live.state}` +
      (r.live.tok_s ? ` at ${r.live.tok_s.toFixed(1)} tok/s` : ''))
  }
  if (r.conversationCache) {
    lines.push(`  conv cache ${r.conversationCache.parked} parked, ${fmtGiB(r.conversationCache.bytes)}`)
  }
  return lines.join('\n')
}

/**
 * Fill in the two machine paths this plugin needs, if the row does not name them.
 *
 * A fresh install has a row with no `configPath` and no `startScript`, and
 * those are facts about the machine. Rather than leave the plugin half-dead,
 * look for the installation: a running `basalt.exe`, one on PATH, or a
 * conventional install directory. Whatever is found is reported, so the user
 * can see where the plugin decided to look.
 */
async function resolveInstall(ctx, cfg) {
  const configured = {
    configPath: typeof cfg.configPath === 'string' && cfg.configPath.trim(),
    startScript: typeof cfg.startScript === 'string' && cfg.startScript.trim(),
  }
  let found = null
  try {
    found = await discoverInstall({
      configPath: configured.configPath,
      startScript: configured.startScript,
    })
  } catch (err) {
    ctx.logger?.warn?.(`basalt: install discovery failed: ${err.message}`)
  }
  if (found) {
    cfg.configPath = found.configPath ?? ''
    cfg.startScript = found.startScript ?? ''
    pluginState.install = {
      configPath: cfg.configPath,
      startScript: cfg.startScript,
      root: found.root,
      source: found.source,
      discovered: !configured.configPath || !configured.startScript,
    }
    if (pluginState.install.discovered) {
      ctx.logger?.info?.(
        `basalt: found a Basalt installation via ${found.source} — `
        + `config ${cfg.configPath || '(none)'}`
        + (cfg.startScript ? `, start script ${cfg.startScript}` : ''),
      )
    }
  } else {
    pluginState.install = { configPath: '', startScript: '', root: null, source: null, discovered: false }
  }
  /* Nothing to launch means nothing to auto-launch. */
  if (!cfg.startScript) cfg.autoStart = false
  if (!cfg.configPath) {
    ctx.logger?.warn?.('basalt: configPath is not set on this plugin\'s row and no Basalt '
      + 'installation was found; basalt_config and the model install state need it')
  }
  if (!cfg.startScript) {
    ctx.logger?.warn?.('basalt: startScript is not set on this plugin\'s row and no Basalt '
      + 'installation was found; basalt_control cannot start or restart the server')
  }
}

export async function apply(ctx, rawConfig) {
  const cfg = normalizeConfig(rawConfig)
  await resolveInstall(ctx, cfg)
  /* Opening Basalt's own monitor from the settings page passes the configured
   * key in the URL fragment; the page needs the small prefill script to read
   * it (see ensureMonitorKeyPrefill). Installed on load, idempotent, and only
   * when a key is configured — the fragment is never sent to the server. */
  if (cfg.apiKey) {
    try {
      if (await ensureMonitorKeyPrefill(cfg)) {
        ctx.logger?.info?.('basalt: installed the monitor key prefill in the Basalt app')
      }
    } catch (err) {
      ctx.logger?.warn?.(`basalt: monitor key prefill not installed: ${err.message}`)
    }
  }
  const disposers = []
  ctx.effect(() => {
    return () => {
      for (const dispose of disposers.splice(0)) {
        try { dispose() } catch { /* ignore */ }
      }
    }
  })

  /* ---- basalt_status ---- */
  disposers.push(ctx.tools.register({
    name: 'basalt_status',
    description:
      'Report the local Basalt inference server: whether it is reachable, the loaded model, ' +
      'context size, GPU VRAM split, RAM use, expert placement across VRAM and RAM, and the ' +
      'last request\'s throughput. Read-only.',
    parameters: {
      type: 'object',
      properties: {
        includeExperts: {
          type: 'boolean',
          description: 'Include the sampled expert placement histogram.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const report = await statusReport(cfg, { includeExperts: args.includeExperts === true, signal: exec?.signal })
      const text = renderStatus(report)
      const p = pluginState.provider
      const providerLines = [
        '',
        `plugin     dsh-plugin-basalt v${pluginState.version ?? '?'}`,
        `provider   ${p.id} — adapter ${p.registered ? 'registered' : 'NOT registered'}, ` +
        `directory ${p.listed ? 'listed' : 'NOT listed'}`,
      ]
      /* Where the paths came from. A user who wonders why the plugin points at
       * a particular install should not have to read the source to find out. */
      const inst = pluginState.install
      if (inst?.configPath || inst?.startScript) {
        providerLines.push(
          `install    ${inst.source ?? 'configured'}` +
          (inst.discovered ? ' (auto-detected)' : ''),
        )
        if (inst.configPath) providerLines.push(`  config    ${inst.configPath}`)
        if (inst.startScript) providerLines.push(`  start     ${inst.startScript}`)
      }
      /* Read the route live rather than from what this plugin saw at load: the
       * model name and its capacity are settings, and the answer has to be the
       * current one or it contradicts the very config change being checked. */
      const route = await routeInfo(cfg)
      providerLines.push(
        `route      ${p.id}/${route.model ?? '?'} — declared context ${
          route.contextWindow ? `${route.contextWindow} tokens` : 'NONE'}` +
        ` (from ${route.source})`)
      if (route.aliases.length > 1) {
        /* Several packs configured on one server: the selector lists them all and
         * the request's model field picks which one the router loads. */
        providerLines.push(`aliases    ${route.aliases.map((a) => `${a}=${route.capacities[a] ?? '?'}`).join(', ')} ` +
          '— one loaded at a time, a switch reloads')
      }
      if (!route.contextWindow) {
        providerLines.push('  Without a declared contextWindow the compaction backend refuses this '
          + 'route, so switching to it fails with "no context capacity".')
      }
      if (p.error) providerLines.push(`  error: ${p.error}`)
      if (!p.registered || !p.listed) {
        providerLines.push('  The model selector reads the provider directory, so it shows ' +
          'Basalt only when both registrations succeeded.')
      }
      return text + providerLines.join('\n')
    },
  }))

  /* ---- basalt_chat ---- */
  disposers.push(ctx.tools.register({
    name: 'basalt_chat',
    description:
      'Send one chat turn to the local Basalt model and return its reply with timing. ' +
      'Useful to check the model\'s speed or quality without leaving the session.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'The user message to send.',
        },
        system: {
          type: 'string',
          description: 'Optional system instruction.',
        },
        maxTokens: {
          type: 'integer',
          description: 'Most tokens to generate (default 512).',
        },
        temperature: {
          type: 'number',
          description: 'Sampling temperature; 0 is greedy (default 0).',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const messages = []
      if (args.system) messages.push({ role: 'system', content: args.system })
      messages.push({ role: 'user', content: args.prompt })
      const started = Date.now()
      try {
        const r = await request(cfg, '/v1/chat/completions', {
          method: 'POST',
          body: {
            messages,
            max_tokens: args.maxTokens ?? 512,
            temperature: args.temperature ?? 0,
          },
          timeoutMs: cfg.requestTimeoutMs,
        })
        const choice = r?.choices?.[0]
        const msg = choice?.message ?? {}
        const t = r?.timings ?? {}
        const lines = [msg.content ?? '(empty reply)']
        if (msg.reasoning_content) {
          lines.push('', '--- reasoning ---', msg.reasoning_content)
        }
        lines.push('')
        lines.push(
          `decode ${(t.predicted_per_second ?? 0).toFixed(1)} tok/s over ` +
          `${t.predicted_n ?? r?.usage?.completion_tokens ?? '?'} tokens; ` +
          `prompt ${t.prompt_n ?? r?.usage?.prompt_tokens ?? '?'} tokens @ ` +
          `${(t.prompt_per_second ?? 0).toFixed(0)} tok/s; ` +
          `wall ${((Date.now() - started) / 1000).toFixed(2)}s`)
        if (t.draft_n) {
          lines.push(`drafts accepted ${t.draft_n_accepted}/${t.draft_n}`)
        }
        return lines.join('\n')
      } catch (err) {
        return `Basalt chat failed: ${err.message}`
      }
    },
  }))

  /* ---- basalt_config ---- */
  disposers.push(ctx.tools.register({
    name: 'basalt_config',
    description:
      'Read or change the Basalt configuration file. A change rewrites the JSON and, unless ' +
      'applyNow is false, restarts the server so the new settings take effect. Restarting ' +
      'unloads the model and reloads it, which takes about 40 seconds.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['read', 'set'],
          description: '"read" returns the current file; "set" writes changes.',
        },
        model: {
          type: 'object',
          additionalProperties: true,
          description:
            'For "set": keys to change in the first model entry, such as ' +
            '{"max-context": 131072, "kv": "int8", "max-running": 4}. ' +
            'A null value removes the key.',
        },
        server: {
          type: 'object',
          additionalProperties: true,
          description: 'For "set": keys to change in the "server" block, such as {"port": 8080}.',
        },
        applyNow: {
          type: 'boolean',
          description: 'For "set": restart the server afterwards (default true).',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => textResult(value),
    },
    async execute(args) {
      try {
        if (args.action === 'read') {
          const doc = await readConfigFile(cfg)
          return `Configuration at ${cfg.configPath}:\n` + JSON.stringify(doc, null, 2)
        }
        const doc = await readConfigFile(cfg)
        const changed = []
        if (args.server && typeof args.server === 'object') {
          doc.server = doc.server || {}
          for (const [k, v] of Object.entries(args.server)) {
            if (v === null) delete doc.server[k]
            else if (k === 'port') {
              const n = Number(v)
              if (!Number.isInteger(n) || n < 1 || n > 65535) {
                return 'server.port must be an integer between 1 and 65535.'
              }
              doc.server[k] = n
            } else doc.server[k] = v
            changed.push(`server.${k}`)
          }
        }
        if (args.model && typeof args.model === 'object') {
          if (!Array.isArray(doc.models) || doc.models.length === 0) {
            return 'The configuration has no models entry.'
          }
          const entry = doc.models[0]
          for (const [k, v] of Object.entries(args.model)) {
            if (v === null) delete entry[k]
            else entry[k] = v
            changed.push(`models[0].${k}`)
          }
        }
        if (changed.length === 0) return 'No keys changed.'

        await writeConfigFile(cfg, doc)
        await writeStartBanner(cfg, doc)
        const lines = [`Changed: ${changed.join(', ')}`]

        /* A changed listen address means this plugin's probes must follow it. */
        if (changed.some((c) => c.startsWith('server.'))) {
          const host = doc.server?.host || '127.0.0.1'
          const port = Number.isFinite(doc.server?.port) ? doc.server.port : 8080
          cfg.endpoint = `http://${host}:${port}`.replace(/\/+$/, '')
          lines.push(`Endpoint is now ${cfg.endpoint}`)
        }

        if (args.applyNow !== false) {
          await killBasalt()
          await new Promise((r) => setTimeout(r, 1500))
          await startServer(cfg)
          const p = await waitReachable(cfg, 240000)
          lines.push(`Server restarted; reachable: ${p.reachable ? 'yes' : 'no'}`)
          if (!p.reachable) {
            lines.push(startFailureHint(cfg))
          }
        } else {
          lines.push('Server not restarted (applyNow was false).')
        }
        return lines.join('\n')
      } catch (err) {
        return `Basalt config failed: ${err.message}`
      }
    },
  }))

  /* ---- basalt_control ---- */
  disposers.push(ctx.tools.register({
    name: 'basalt_control',
    description:
      'Start, stop, or restart the local Basalt server process. Starting loads the model, ' +
      'which takes about 40 seconds and needs roughly 15 GB of VRAM and 25 GB of RAM.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['start', 'stop', 'restart', 'status'],
          description: 'What to do.',
        },
        waitSeconds: {
          type: 'integer',
          description: 'How long to wait for the server to answer after starting (default 240).',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => textResult(value),
    },
    async execute(args) {
      try {
        const action = args.action
        const waitMs = Math.max(15, args.waitSeconds ?? 240) * 1000
        if (action === 'status') {
          const pids = await listBasaltPids()
          const p = await probe(cfg)
          return [
            `action: status`,
            `running: ${pids.length > 0 ? 'yes' : 'no'}${pids.length ? ` (pid ${pids.join(', ')})` : ''}`,
            `reachable: ${p.reachable ? 'yes' : 'no'}`,
          ].join('\n')
        }
        let killed = 0
        if (action === 'stop' || action === 'restart') {
          killed = await killBasalt()
          await new Promise((r) => setTimeout(r, 1500))
        }
        if (action === 'stop') {
          const pids = await listBasaltPids()
          const p = await probe(cfg)
          announceProvider()
          return [
            `action: stop`,
            killed ? `stopped ${killed} process(es)` : 'no process was running',
            `running: ${pids.length > 0 ? 'yes' : 'no'}`,
            `reachable: ${p.reachable ? 'yes' : 'no'}`,
          ].join('\n')
        }
        await startServer(cfg)
        const p = await waitReachable(cfg, waitMs)
        const pids = await listBasaltPids()
        announceProvider()
        const lines = [`action: ${action}`]
        if (killed) lines.push(`stopped ${killed} process(es)`)
        lines.push(`running: ${pids.length > 0 ? 'yes' : 'no'}${pids.length ? ` (pid ${pids.join(', ')})` : ''}`)
        lines.push(`reachable: ${p.reachable ? 'yes' : 'no'}`)
        if (!p.reachable) {
          lines.push(startFailureHint(cfg))
        }
        return lines.join('\n')
      } catch (err) {
        return `Basalt control failed: ${err.message}`
      }
    },
  }))

  /* ---- basalt_hardware ---- */
  disposers.push(ctx.tools.register({
    name: 'basalt_hardware',
    description:
      'Detect this machine\'s NVIDIA card and memory: GPU name, VRAM, compute capability, ' +
      'whether it is Blackwell (sm_120, which Basalt requires), driver version, and RAM. ' +
      'Read-only.',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => textResult(value),
    },
    async execute() {
      try {
        const m = await machineForPlan(cfg)
        if (!m.gpu?.found) {
          return `No NVIDIA GPU detected: ${m.gpu?.reason ?? 'unknown reason'}`
        }
        const lines = []
        lines.push(`GPU        ${m.gpu.name}`)
        lines.push(`  VRAM     ${m.vramGiB.toFixed(2)} GiB total, ${m.vramFreeGiB.toFixed(2)} GiB free, ` +
          `${m.desktopGiB.toFixed(2)} GiB held by the desktop`)
        lines.push(`  compute  ${m.gpu.computeCap ?? '?'} (sm_${Math.round((m.gpu.computeCap ?? 0) * 10)})` +
          (m.gpu.blackwell === true
            ? ' — Blackwell, which Basalt requires'
            : m.gpu.blackwell === false
              ? ' — not Blackwell; Basalt needs sm_120'
              : ''))
        lines.push(`  driver   ${m.gpu.driver ?? '?'}`)
        lines.push(`RAM        ${m.ramGiB} GiB total, ${m.ramFreeGiB} GiB free`)
        lines.push('')
        lines.push('VRAM usable for a model: ' +
          `${(m.vramGiB - m.desktopGiB - 1).toFixed(2)} GiB ` +
          '(total minus the desktop and a 1 GiB reserve)')
        return lines.join('\n')
      } catch (err) {
        return `Hardware detection failed: ${err.message}`
      }
    },
  }))

  /* ---- basalt_models ---- */
  disposers.push(ctx.tools.register({
    name: 'basalt_models',
    description:
      'List the Basalt models this machine can run, with the recommended settings for each ' +
      'at a chosen context. Uses the detected GPU and RAM to compute what fits in VRAM and ' +
      'what spills to RAM. Reports which packs are already downloaded, and gives the download ' +
      'command for the ones that fit but are missing. Read-only.',
    parameters: {
      type: 'object',
      properties: {
        context: {
          type: 'integer',
          description:
            'Context to plan for (default: each model\'s own recommendation). ' +
            'A larger context costs KV cache and leaves less VRAM for experts.',
        },
        kv: {
          type: 'string',
          enum: ['int8', 'fp16', 'nvfp4', 'k8v5'],
          description: 'KV cache precision (default int8, which halves VRAM against fp16).',
        },
        model: {
          type: 'string',
          description: 'Plan only this model id, such as "qwen4-35b-a3b".',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => textResult(value),
    },
    async execute(args) {
      try {
        const machine = await machineForPlan(cfg)
        if (!machine.gpu?.found) {
          return `No NVIDIA GPU detected: ${machine.gpu?.reason ?? 'unknown reason'}`
        }
        const list = args.model
          ? CATALOG.filter((m) => m.id === args.model)
          : CATALOG
        if (list.length === 0) {
          return `No catalog entry matches "${args.model}". Known ids: ` +
            CATALOG.map((m) => m.id).join(', ')
        }
        const kv = args.kv ?? 'int8'
        const lines = []
        lines.push(`${machine.gpu.name}, ${machine.vramGiB.toFixed(1)} GiB VRAM, ` +
          `${machine.ramGiB} GiB RAM — planning for kv=${kv}`)
        /* A card that cannot run the engine makes every verdict below moot, and
         * the fit numbers still look plausible, so say it first and plainly. */
        if (machine.gpu.blackwell === false) {
          lines.push('')
          lines.push(`! This card reports compute capability ${machine.gpu.computeCap}, not the`)
          lines.push('  sm_120 (Blackwell) Basalt requires. The plans below describe what would')
          lines.push('  fit the memory; the engine will refuse to start on this card.')
          lines.push('')
        }
        /* Say which KV figure the numbers below use: a fitted slope from the
         * running engine, or the documented table when there is not enough
         * evidence yet. The distinction matters — the table runs ~15% low. */
        if (machine.kv) {
          lines.push(`KV cost fitted from the running server: ${Math.round(machine.kv.bytesPerToken)} bytes/token ` +
            `(baseline ${(machine.kv.baselineBytes / 1024 ** 2).toFixed(1)} MiB, ` +
            `${machine.kv.samples} samples up to ${machine.kv.ctxUsed} tokens)`)
        } else if (machine.kvRaw) {
          lines.push('KV cost from the documented table: the server has only one usable sample so far,')
          lines.push(`  and one sample cannot separate the pool's ${(machine.kvRaw.kvGiB).toFixed(2)} GiB baseline ` +
            'from its per-token slope.')
          lines.push('  Run a longer conversation and refresh to get a measured figure.')
        } else {
          lines.push('KV cost from the documented table (the server is not answering, so it could not be measured)')
        }
        lines.push('')
        /* Community speed is fetched live and keyed to this machine's card, so
         * the figures below describe runs on the hardware actually here. A
         * failed fetch is reported rather than silently replaced by a stale
         * table. */
        const speeds = await speedTable(CATALOG, machine.gpu.name)
        if (speeds.error) {
          lines.push(`Community speed unavailable (${speeds.error}); no speed figures shown.`)
        } else if (speeds.matchedRuns === 0) {
          lines.push(`No community runs on ${machine.gpu.name}; no speed figures shown.`)
        } else {
          lines.push(`Community runs on ${machine.gpu.name}: ${speeds.matchedRuns} single-GPU run(s) ` +
            `of ${speeds.totalRuns} total, fetched ${new Date(speeds.fetchedAt).toISOString().slice(0, 16).replace('T', ' ')}Z`)
        }
        lines.push('')
        /* Build rows first, then rank: installed first, then by recommendation,
         * unrunnable last (same order the settings page uses). */
        const rows = list.map((model) => {
          const r = fit(model, machine, {
            context: args.context,
            kv,
            kvBytesPerToken: machine.kv?.bytesPerToken,
          })
          const onDisk = packPresence(cfg, model.file)
          return { model, fit: r, installed: onDisk.present, onDisk }
        })
        const order = rankModels(rows)
        const fitted = []
        const notDownloaded = []
        for (const row of order) {
          const { model, fit: r, installed, onDisk } = row
          fitted.push(r)
          lines.push(`${renderPlan(r)}  [${installed ? `on disk: ${onDisk.path}` : 'NOT downloaded'}]`)
          /* Pack quality, published scores and the live community speed. */
          const sc = scoresLine(model.id, speeds.byId[model.id])
          if (sc) lines.push(`  scores: ${sc}`)
          if (!installed) {
            notDownloaded.push(model)
            /* Only spell the command out for the models this machine can actually
             * run, so the list stays the shortlist rather than every pack on HF. */
            if (r.fits) lines.push(`  download: ${downloadCommand(model, cfg).split('\n')[0]}`)
          }
          lines.push('')
        }
        const viable = fitted.filter((r) => r.fits)
        if (viable.length > 1) {
          const best = viable.reduce((a, b) =>
            (b.expertSharePct > a.expertSharePct ? b : a))
          lines.push(`Best expert residency on this card: ${best.name} ` +
            `(${best.expertSharePct}% in VRAM).`)
        }
        /* Speed comparison across the models that fit, from the live community
         * table for this machine's card. */
        const withSpeed = order
          .map((row) => ({ row, sp: speeds.byId[row.model.id] }))
          .filter((x) => x.sp && x.row.fit.fits)
        if (withSpeed.length > 1) {
          const sorted = [...withSpeed].sort((a, b) => b.sp.decodeMean - a.sp.decodeMean)
          lines.push(`Community decode speed on ${machine.gpu.name}: ` +
            sorted.map((x) => `${x.row.model.name} ${x.sp.decodeMean} tok/s (n=${x.sp.n})`).join(', ') + '.')
        }
        const here = CATALOG
          .map((m) => ({ m, onDisk: packPresence(cfg, m.file) }))
          .filter((x) => x.onDisk.present)
        lines.push(`Downloaded here: ${here.map((x) => `${x.m.id} (${(x.onDisk.bytes / 1024 ** 3).toFixed(1)} GiB)`).join(', ') || 'none'}`)
        const served = (await routeInfo(cfg)).model
        if (served) lines.push(`Currently served by the running server: ${served}`)
        if (notDownloaded.length) {
          lines.push(`Not downloaded yet: ${notDownloaded.map((m) => m.id).join(', ')}`)
        }
        /* One model is loaded at a time, and RAM parking is refused on Windows, so
         * a switch means unloading the current pack and loading the next: about a
         * minute, with any in-RAM conversation history written to disk first. */
        lines.push('')
        lines.push('To switch: download the pack, then either use the Basalt page\'s apply action ' +
          'or edit models[0] in the config file (model, alias, plus the settings above) and restart ' +
          'the server through basalt_control. The route id follows the alias, so any profile setting ' +
          'naming the old alias must be updated too.')
        return lines.join('\n')
      } catch (err) {
        return `Model planning failed: ${err.message}`
      }
    },
  }))

  /* ---- a system-prompt hint so the model knows the server exists ---- */
  const systemPrompt = typeof ctx.get === 'function' ? ctx.get('systemPrompt') : ctx.systemPrompt
  if (systemPrompt && typeof systemPrompt.section === 'function') {
    disposers.push(systemPrompt.section({
      name: 'basalt',
      order: 5000,
      text:
        `A local Basalt inference server may be running at ${cfg.endpoint}. ` +
        'Use the basalt_status tool to check it, basalt_chat to try the model, ' +
        'basalt_config to change its settings, and basalt_control to start or stop it. ' +
        'basalt_hardware detects this machine\'s card and basalt_models plans which ' +
        'Basalt models fit it.',
    }))
  }

  /* ---- Host routes the Web settings page reads through ----
   * The page cannot call the Basalt server directly: it is a different origin
   * and its CORS list does not include the GUI. These routes proxy what the
   * panel needs and add the hardware and model-plan data.
   *
   * The routes are registered through `ctx.inject`, not a synchronous service
   * read: at `apply` time the web server may not be mounted yet, and a null
   * lookup would silently leave the page with a route that 404s.
   */
  const registerRoutes = (child) => {
    const server = child.webServer
    if (!server || typeof server.register !== 'function') return
    child.effect(() => server.register({
      path: '/plugin-basalt/snapshot',
      kind: 'exact',
      async handler(req, res) {
        try {
          const report = await statusReport(cfg, { includeExperts: true })
          /* What the row is still missing, so the page can name it instead of
           * showing a Download button for a pack whose directory is unknown. */
          report.configured = {
            configPath: Boolean(cfg.configPath),
            startScript: Boolean(cfg.startScript),
          }
          /* The page shows where the plugin found the installation, so the
           * user can correct it without reading the source. */
          report.install = { ...pluginState.install }
          report.provider = {
            ...pluginState.provider,
            version: pluginState.version,
            /* Resolved per request: the page must show the capacity and alias the
             * route has now, not the ones this plugin saw when it mounted. */
            ...(await routeInfo(cfg)),
          }
          /* The launch mode, so the card can show whether this start was silent
           * without opening the settings section. A row config, read here. */
          report.startMode = cfg.startMode
          report.startLogPath = cfg.startMode === 'silent' ? startLogPath(cfg) : ''
          /* The settings page appends this to the monitor URL as a fragment so
           * Basalt's own page can unlock itself (the fragment is not sent to
           * the server). The snapshot already belongs to the authenticated
           * DSH session and is served with no-store. */
          report.apiKey = cfg.apiKey
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          res.end(JSON.stringify(report))
        } catch (err) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ reachable: false, endpoint: cfg.endpoint, error: err.message, apiKey: cfg.apiKey }))
        }
      },
    }), 'basalt: snapshot route')

    /* Basalt's own web page reads Server-Sent Events streams for live state and
     * logs. The DSH settings page cannot call 127.0.0.1:8080 directly (different
     * origin), so proxy those streams through the Host under the plugin's own
     * authenticated routes. Frames are forwarded verbatim, including the
     * `event: state` / `event: logs` names the client listens for. */
    const registerEventProxy = (routePath, upstreamPath, label) => {
      child.effect(() => server.register({
        path: routePath,
        kind: 'exact',
        async handler(req, res) {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ error: 'GET only' }))
            return
          }
          const ac = new AbortController()
          const abort = () => ac.abort()
          req.on('close', abort)
          try {
            const upstream = await fetch(`${cfg.endpoint}${upstreamPath}`, {
              signal: ac.signal,
              headers: {
                Accept: 'text/event-stream',
                ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
                ...attributionHeaders(),
              },
            })
            if (!upstream.ok || !upstream.body) {
              res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                Connection: 'keep-alive',
              })
              res.write(`event: plugin-error\ndata: ${JSON.stringify({
              status: upstream.status,
              ...(upstream.status === 401
                ? { error: 'Basalt rejected the request (HTTP 401) — set apiKey on the plugin row if the server runs with --api-key' }
                : {}),
            })}\n\n`)
              res.end()
              return
            }
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
              'X-Accel-Buffering': 'no',
            })
            const reader = upstream.body.getReader()
            const decoder = new TextDecoder()
            while (!ac.signal.aborted) {
              const { value, done } = await reader.read()
              if (done) break
              const chunk = decoder.decode(value, { stream: true })
              if (!chunk) continue
              /* Respect backpressure so a slow browser cannot grow an unbounded
               * buffer while the engine emits a 20 KB snapshot every second. */
              if (!res.write(chunk)) await once(res, 'drain')
            }
          } catch (err) {
            if (!ac.signal.aborted) {
              try {
                res.write(`event: plugin-error\ndata: ${JSON.stringify({ error: err.message })}\n\n`)
              } catch { /* the browser may already be gone */ }
            }
          } finally {
            req.off('close', abort)
            try { res.end() } catch { /* already closed */ }
          }
        },
      }), label)
    }

    registerEventProxy('/plugin-basalt/state-stream', '/api/state/stream', 'basalt: state stream route')
    registerEventProxy('/plugin-basalt/logs-stream', '/api/logs/stream', 'basalt: logs stream route')

    child.effect(() => server.register({
      path: '/plugin-basalt/plan',
      kind: 'exact',
      async handler(req, res) {
        try {
          const url = new URL(req.url, 'http://localhost')
          const contextParam = Number(url.searchParams.get('context'))
          const kvParam = url.searchParams.get('kv') || 'int8'
          const context = Number.isFinite(contextParam) && contextParam > 0 ? contextParam : undefined
          /* Speed filters. `all` means "do not narrow"; a concrete value comes
           * from a select in the page. */
          const gpuParam = url.searchParams.get('gpu') || 'all'
          const quantParam = url.searchParams.get('quant') || 'all'

          const machine = await machineForPlan(cfg)
          if (!machine.gpu?.found) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({
              machine,
              error: `No NVIDIA GPU detected: ${machine.gpu?.reason ?? 'unknown reason'}`,
              models: [],
            }))
            return
          }
          /* "installed" comes from the disk, not from the catalog's static flag:
           * the page is the thing that decides whether a switch is safe to offer,
           * and a hand-downloaded or hand-deleted pack must show up honestly. */
          /* Speed is fetched live, narrowed by the page's filters, so each row
           * carries the figure that matches what the user asked for. */
          const speeds = await speedTable(CATALOG, machine.gpu.name, {
            gpu: gpuParam,
            quant: quantParam,
          })
          const rows = CATALOG.map((m) => {
            const r = fit(m, machine, {
              context,
              kv: kvParam,
              kvBytesPerToken: machine.kv?.bytesPerToken,
            })
            const onDisk = packPresence(cfg, m.file)
            /* withScores attaches the published benchmark table and the live
             * community speed (both keyed by catalog id) without mutating the
             * catalog entry. */
            return withScores({
              id: m.id,
              name: m.name,
              params: m.params,
              context: m.context,
              images: m.images,
              video: m.video,
              drafter: m.drafter,
              quant: m.quant,
              repo: m.repo,
              file: m.file,
              installed: onDisk.present,
              installUnknown: onDisk.unknown === true,
              packPath: onDisk.path,
              packBytes: onDisk.bytes,
              download: onDisk.present ? null : downloadCommand(m, cfg),
              notes: m.notes,
              packGiB: m.packGiB,
              fit: r,
            }, speeds.byId)
          })
          /* Installed first, then by recommendation, unrunnable last. */
          const models = rankModels(rows)
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          res.end(JSON.stringify({
            machine,
            models,
            /* Where the KV figure came from: the running engine, or the table. */
            kv: machine.kv ?? null,
            /* The live community-speed fetch: what the page can offer as
             * filter choices, what it picked, and when the runs were read. */
            community: {
              gpuName: speeds.gpuName,
              gpu: speeds.gpu,
              quant: speeds.quant,
              matchedRuns: speeds.matchedRuns,
              totalRuns: speeds.totalRuns,
              fetchedAt: speeds.fetchedAt,
              error: speeds.error,
              gpus: speeds.gpus,
              quants: speeds.quants,
            },
            /* A card that is not sm_120 cannot run the engine at all. The fit
             * rows still describe the memory, so the page has to say why they
             * are moot rather than leaving the user to discover it on start. */
            engineSupported: machine.gpu.blackwell !== false,
            engineNote: machine.gpu.blackwell === false
              ? `This card reports compute capability ${machine.gpu.computeCap}, not the sm_120 `
                + '(Blackwell) Basalt requires. The plans below describe what would fit the '
                + 'memory; the engine will refuse to start on this card.'
              : null,
            /* The model directory comes from configPath; without it every row
             * above carries installUnknown instead of an install state. */
            configured: { configPath: Boolean(cfg.configPath) },
            speedSource: SPEED_SOURCE,
            /* Base-model capability scores come from the publishers' own model
             * cards on hf-mirror.com. The jesdga pack cards' top-1/KLD metric
             * measures quantization fidelity, not model quality. */
            benchNote: 'base model capability scores from publisher model cards (hf-mirror.com)',
            quantNote: 'top-1 agreement with the reference BF16 release (jesdga pack cards)',
          }))
        } catch (err) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: err.message, models: [] }))
        }
      },
    }), 'basalt: plan route')

    child.effect(() => server.register({
      path: '/plugin-basalt/apply',
      kind: 'exact',
      async handler(req, res) {
        const send = (obj, code = 200) => {
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(obj))
        }
        if (req.method !== 'POST') return send({ error: 'POST only' }, 405)
        try {
          let raw = ''
          for await (const chunk of req) {
            raw += chunk
            if (raw.length > 1_000_000) return send({ error: 'body too large' }, 413)
          }
          const body = JSON.parse(raw || '{}')
          const entry = CATALOG.find((m) => m.id === body.model)
          if (!entry) return send({ error: `unknown model ${body.model}` }, 400)

          /* Refuse before touching anything: writing a config that points at a
           * missing pack takes the server down at the next start, and the
           * provider route would then advertise a model that cannot load. */
          const onDisk = packPresence(cfg, entry.file)
          if (!onDisk.present) {
            return send({
              error: `${entry.name} is not downloaded yet: no ${entry.file} in ${dirname(onDisk.path)}`,
              missingPath: onDisk.path,
              download: downloadCommand(entry, cfg),
            }, 409)
          }

          const doc = await readConfigFile(cfg)
          if (!Array.isArray(doc.models) || doc.models.length === 0) {
            return send({ error: 'the configuration has no models entry' }, 400)
          }
          const settings = body.settings && typeof body.settings === 'object' ? body.settings : {}
          const first = doc.models[0]
          const previousAlias = first.alias
          first.model = `../models/${entry.file}`
          first.alias = entry.id
          /* Rebuild the entry for the new pack instead of merging into it:
           * keys tuned for the previous model (ple-io, resident-experts,
           * drafter…) are not valid for every pack — an Inkling 2 entry that
           * kept --ple-io from a Qwen4 setup makes the engine refuse the
           * whole config ("unknown argument"). The panel posts the catalog's
           * recommended settings for the new model, so those define the
           * recipe; gpu is machine state that carries across switches. */
          for (const k of Object.keys(first)) {
            if (k !== 'model' && k !== 'alias' && k !== 'gpu' && !(k in settings)) {
              delete first[k]
            }
          }
          const allowedSetting = new Set(MODEL_SETTING_KEYS)
          for (const [k, v] of Object.entries(settings)) {
            if (allowedSetting.has(k)) first[k] = v
          }
          /* The engine refuses to start when two entries share one alias
           * ("--config: 'x' names two models: give each its own alias"), and
           * entries left over from earlier edits have done exactly that,
           * bricking the next start. The switched-to model owns its alias:
           * drop any other entry that would name it too. Entries with
           * different aliases are intentional multi-model setups and stay. */
          doc.models = [first, ...doc.models.slice(1).filter((e) =>
            (e.alias || e.model) !== entry.id)]
          await writeConfigFile(cfg, doc)
          await writeStartBanner(cfg, doc)

          await killBasalt()
          await new Promise((r) => setTimeout(r, 1500))
          await startServer(cfg)
          const p = await waitReachable(cfg, 300000)
          /* The advertised model id just changed (and its capacity may have too),
           * so every resident model directory has to re-pull this provider. */
          announceProvider()
          return send({
            applied: true,
            reachable: p.reachable,
            model: entry.id,
            previousModel: previousAlias,
            file: entry.file,
            settings,
            /* Anything in the profile patch that names the old alias now points
             * at a route the server no longer serves. */
            pinsToCheck: previousAlias !== entry.id
              ? ['agent-default-model.config.model', 'compaction-basic.config.summarizationModel', 'subagent-model-selection-settings.config.allowedModels']
              : [],
          })
        } catch (err) {
          return send({ error: err.message }, 500)
        }
      },
    }), 'basalt: apply route')

    child.effect(() => server.register({
      path: '/plugin-basalt/current',
      kind: 'exact',
      async handler(req, res) {
        const send = (obj, code = 200) => {
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(obj))
        }
        try {
          /* The saved entry and the values the engine actually runs with. Two
           * different sources: the file is what will load next, `/metrics`
           * is what is loaded now. Showing both makes a stale restart visible. */
          let config = null
          let configError = null
          try {
            config = await readConfigFile(cfg)
          } catch (err) {
            configError = err.message
          }

          let live = null
          let status = null
          try {
            const m = await request(cfg, '/metrics', { timeoutMs: 12000 })
            live = m?.engine || null
          } catch { /* server may be down */ }
          try {
            status = await request(cfg, '/v1/status', { timeoutMs: 8000 })
          } catch { /* server may be down */ }

          const entry = config && Array.isArray(config.models) ? config.models[0] || null : null

          /* The editable settings, with the values a restart would use. */
          const SETTING_KEYS = [
            'max-context', 'kv', 'max-running', 'ple-io', 'resident-experts',
            'drafter', 'spec', 'vram-reserve-mib', 'ram-reserve-mib',
            'checkpoint-pool-mib', 'conversation-cache-mib',
            'conversation-cache-disk-mib', 'vision', 'gpu', 'alias',
          ]
          const settings = {}
          if (entry) {
            for (const k of SETTING_KEYS) {
              if (entry[k] !== undefined) settings[k] = entry[k]
            }
          }

          /* What the engine reports, in the same vocabulary where it maps. */
          const effective = live ? {
            'max-context': live.context ?? live.max_context,
            kv: live.kv,
            'max-running': live.batch_slots,
            spec: live.spec,
            'conversation-cache-mib': live.conversation_cache_mib,
            quant: live.quant,
            expertSlots: live.expert_slots,
            expertCacheMiB: live.expert_cache_mib,
            vramFreeMiB: live.vram_free_mib,
            ramExpertsMiB: live.ram_experts_mib,
            poolWorkers: live.pool_workers,
            engine: live.engine,
            commit: live.commit,
          } : null

          /* Flag keys where the running engine disagrees with the file, which
           * means a restart is pending. */
          const pendingRestart = []
          if (settings && effective) {
            for (const k of ['max-context', 'kv', 'max-running', 'spec']) {
              const a = settings[k]
              const b = effective[k]
              if (a !== undefined && b !== undefined && String(a) !== String(b)) {
                pendingRestart.push({ key: k, config: a, running: b })
              }
            }
          }

          return send({
            configPath: cfg.configPath,
            configError,
            model: entry?.model ?? null,
            alias: entry?.alias ?? null,
            settings,
            effective,
            pendingRestart,
            server: config?.server ?? null,
            /* The launch mode is a row config, not a server key: the page shows
             * which one is active so a silent install is visible, but changing
             * it belongs in the bundle patch (the config editor is not always
             * mounted in a profile). */
            startMode: cfg.startMode,
            startLogPath: cfg.startMode === 'silent' ? startLogPath(cfg) : '',
            live: !!live,
            context: status?.context ?? null,
            uptimeSeconds: status?.uptime_s ?? null,
          })
        } catch (err) {
          return send({ error: err.message }, 500)
        }
      },
    }), 'basalt: current route')

    /* Save settings for the model that is configured now, and optionally
     * restart so they take effect. Only keys the panel edits are accepted. */
    child.effect(() => server.register({
      path: '/plugin-basalt/current/save',
      kind: 'exact',
      async handler(req, res) {
        const send = (obj, code = 200) => {
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(obj))
        }
        if (req.method !== 'POST') return send({ error: 'POST only' }, 405)
        try {
          let raw = ''
          for await (const chunk of req) {
            raw += chunk
            if (raw.length > 200_000) return send({ error: 'body too large' }, 413)
          }
          const body = JSON.parse(raw || '{}')
          const patch = body.settings && typeof body.settings === 'object' ? body.settings : null
          const serverPatch = body.server && typeof body.server === 'object' ? body.server : null
          if (!patch && !serverPatch) return send({ error: 'settings object required' }, 400)

          const ALLOWED = new Set([...MODEL_SETTING_KEYS, 'alias'])
          const doc = await readConfigFile(cfg)
          if (!Array.isArray(doc.models) || doc.models.length === 0) {
            return send({ error: 'the configuration has no models entry' }, 400)
          }
          const first = doc.models[0]
          const changed = []
          if (patch) {
            for (const [k, v] of Object.entries(patch)) {
              if (!ALLOWED.has(k)) continue
              if (k === 'alias' && v !== null && !isValidAlias(v)) {
                return send({ error: 'alias may only contain letters, digits, dot, underscore and hyphen' }, 400)
              }
              if (v === null) { delete first[k]; changed.push(k); continue }
              first[k] = v
              changed.push(k)
            }
          }
          /* The server block carries the listen port (and bind address). The port
           * is validated here because a bad value bricks the next start; the
           * endpoint this plugin probes is rebuilt from the saved file below. */
          let serverChanged = false
          if (serverPatch) {
            doc.server = doc.server || {}
            for (const [k, v] of Object.entries(serverPatch)) {
              if (k !== 'port' && k !== 'host') continue
              if (v === null) { delete doc.server[k]; serverChanged = true; continue }
              if (k === 'port') {
                const n = Number(v)
                if (!Number.isInteger(n) || n < 1 || n > 65535) {
                  return send({ error: 'server.port must be an integer between 1 and 65535' }, 400)
                }
                doc.server.port = n
              } else {
                if (typeof v !== 'string' || !v.trim()) {
                  return send({ error: 'server.host must be a non-empty string' }, 400)
                }
                doc.server.host = v.trim()
              }
              serverChanged = true
              changed.push(`server.${k}`)
            }
          }
          if (changed.length === 0) return send({ changed: [], applied: false })
          /* Same duplicate-alias guard as the apply route: the engine refuses
           * a config where two entries share one alias, which would brick the
           * next start. */
          const finalAlias = first.alias || first.model
          doc.models = [first, ...doc.models.slice(1).filter((e) =>
            (e.alias || e.model) !== finalAlias)]
          await writeConfigFile(cfg, doc)
          await writeStartBanner(cfg, doc)

          /* The port may have just changed: this plugin probes `cfg.endpoint`,
           * which was fixed at load time. Rebuild it from the file that was
           * just written so probes and the restart wait hit the new address. */
          if (serverChanged) {
            const host = doc.server?.host || '127.0.0.1'
            const port = Number.isFinite(doc.server?.port) ? doc.server.port : 8080
            cfg.endpoint = `http://${host}:${port}`.replace(/\/+$/, '')
          }

          let reachable = null
          if (body.applyNow !== false) {
            await killBasalt()
            await new Promise((r) => setTimeout(r, 1500))
            await startServer(cfg)
            const p = await waitReachable(cfg, 300000)
            reachable = p.reachable
          }
          return send({ changed, applied: body.applyNow !== false, reachable, endpoint: cfg.endpoint })
        } catch (err) {
          return send({ error: err.message }, 500)
        }
      },
    }), 'basalt: save current route')

    /* Change how the server is launched (windowed console vs silent with no
     * window). This is a property of the plugin's own row in the profile patch,
     * not of the Basalt engine's config, so it is persisted through the Host's
     * configEditor: it rewrites just this row's config, keeps the rest of the
     * patch (comments, other rows, !!js expressions) intact, and reconciles the
     * Loader, which hot-reloads this plugin with the new value. The change is
     * saved for the next start; the running server is left alone, since the
     * launch mode only affects a process that is being spawned. */
    child.effect(() => server.register({
      path: '/plugin-basalt/startmode',
      kind: 'exact',
      async handler(req, res) {
        const send = (obj, code = 200) => {
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(obj))
        }
        if (req.method !== 'POST') return send({ error: 'POST only' }, 405)
        try {
          let raw = ''
          for await (const chunk of req) {
            raw += chunk
            if (raw.length > 10_000) return send({ error: 'body too large' }, 413)
          }
          const body = JSON.parse(raw || '{}')
          const mode = body.mode
          if (mode !== 'window' && mode !== 'silent') {
            return send({ error: 'mode must be "window" or "silent"' }, 400)
          }
          /* The row is the plugin's own Loader entry. `ctx.get` is the strict
           * service lookup; the configEditor is a core profile service, but a
           * composition without it reports a clear reason instead of a crash. */
          const editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : ctx.configEditor
          if (!editor || typeof editor.edit !== 'function') {
            return send({ error: 'configEditor is not available in this profile' }, 503)
          }
          const entry = ctx.fiber?.entry ?? child.fiber?.entry
          if (!entry) {
            return send({ error: 'the plugin row could not be located' }, 500)
          }
          await editor.edit(entry, (current) => ({ ...current, startMode: mode }))
          /* `edit` reconciles the Loader, which reloads this plugin with the
           * new config. The in-memory cfg of this (old) instance is no longer
           * the one serving requests, so report the value that was written. */
          return send({ ok: true, startMode: mode })
        } catch (err) {
          return send({ error: err.message }, 500)
        }
      },
    }), 'basalt: start mode route')

    /* Start, stop, or restart the server from the page. The panel uses this to
     * bring the server back when it has exited, without leaving DSH. */
    child.effect(() => server.register({
      path: '/plugin-basalt/control',
      kind: 'exact',
      async handler(req, res) {
        const send = (obj, code = 200) => {
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(obj))
        }
        if (req.method !== 'POST') return send({ error: 'POST only' }, 405)
        try {
          let raw = ''
          for await (const chunk of req) {
            raw += chunk
            if (raw.length > 100_000) return send({ error: 'body too large' }, 413)
          }
          const body = JSON.parse(raw || '{}')
          const action = body.action
          if (!['start', 'stop', 'restart', 'status'].includes(action)) {
            return send({ error: `unknown action ${action}` }, 400)
          }
          const waitMs = Math.min(600, Math.max(10, Number(body.waitSeconds) || 240)) * 1000

          if (action === 'status') {
            const pids = await listBasaltPids()
            const p = await probe(cfg)
            return send({ action, running: pids.length > 0, pids, reachable: p.reachable })
          }

          let killed = 0
          if (action === 'stop' || action === 'restart') {
            killed = await killBasalt()
            await new Promise((r) => setTimeout(r, 1500))
          }
          if (action === 'stop') {
            const pids = await listBasaltPids()
            const p = await probe(cfg)
            announceProvider()
            return send({ action, killed, running: pids.length > 0, pids, reachable: p.reachable })
          }

          await startServer(cfg)
          const p = await waitReachable(cfg, waitMs)
          const pids = await listBasaltPids()
          announceProvider()
          return send({
            action,
            killed: killed || undefined,
            running: pids.length > 0,
            pids,
            reachable: p.reachable,
          })
        } catch (err) {
          return send({ error: err.message }, 500)
        }
      },
    }), 'basalt: control route')
  }

  /* The service is optional: a composition without it keeps the tools working
   * and simply has no Web page data. */
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (child) => {
        try {
          registerRoutes(child)
        } catch (err) {
          ctx.logger?.warn?.(`basalt: route registration failed: ${err.message}`)
        }
      })
    } catch (err) {
      ctx.logger?.warn?.(`basalt: webServer unavailable: ${err.message}`)
    }
  }

  /* Record what the LLM registration achieved, so `basalt_status` can report
   * it: a provider that exists but is not listed looks identical to one that
   * failed, and only this distinguishes them. */
  pluginState.provider = {
    id: BASALT_PROVIDER_ID,
    registered: false,
    listed: false,
    error: null,
    model: null,
    contextWindow: null,
    aliases: [],
  }

  /* ---- Register the local server as an LLM provider ----
   * Two separate registrations are needed for the model selector to show it:
   *   registerAdapter               gives the route a wire implementation
   *   registerConfigurableProviders adds it to the provider directory the
   *                                 Models page and the selector read
   * Without the second, the adapter exists but nothing lists it.
   */
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['llm'], (child) => {
        try {
          pluginState.llm = child
          /* The adapter resolves the route on every use, so a `max-context` edit,
           * a new alias, or an added model entry reaches DSH without a restart or
           * a re-registration. The config file seeds it for the offline case, and
           * there is no built-in model name or capacity anywhere in this path. */
          const seed = configuredModels(cfg)
          const adapter = checkAdapter(new BasaltAdapter({
            endpoint: cfg.endpoint,
            requestTimeoutMs: cfg.requestTimeoutMs,
            apiKey: cfg.apiKey,
            route: () => routeInfo(cfg),
            model: seed.name,
            contextWindow: seed.contextWindow ?? (Number(cfg.contextWindow) > 0 ? Number(cfg.contextWindow) : undefined),
            capacities: seed.capacities,
            attachmentsDir: cfg.attachmentsDir,
          }))
          const providers = [BASALT_PROVIDER_ID]

          /* The directory entry: this is what makes the provider visible.
           * The settings namespace names this plugin's own row, as the built-in
           * adapters do, so DSH has a place to store connection facts. */
          const settingsNs = ctx.fiber?.entry?.options?.id ?? name
          child.effect(() => {
            const handle = child.llm.registerConfigurableProviders([{
              provider: BASALT_PROVIDER_ID,
              displayName: 'Basalt (local)',
              settingsNs,
              settingsPath: [],
            }])
            pluginState.provider.listed = true
            return () => {
              pluginState.provider.listed = false
              try { handle?.dispose?.() } catch { /* ignore */ }
            }
          }, 'basalt: provider directory')

          /* The wire implementation behind that route. */
          child.effect(() => {
            const registration = child.llm.registerAdapter(providers, adapter)
            pluginState.provider.registered = true
            pluginState.provider.error = null
            return () => {
              pluginState.provider.registered = false
              try { registration?.dispose?.() } catch { /* ignore */ }
            }
          }, 'basalt: llm adapter')

          /* Announce the catalog so the selector refreshes once the server is
           * reachable; the adapter answers from /v1/models when asked. */
          setTimeout(announceProvider, 3000)
        } catch (err) {
          pluginState.provider.error = err.message
          ctx.logger?.warn?.(`basalt: llm registration failed: ${err.message}`)
        }
      })
    } catch (err) {
      pluginState.provider.error = err.message
      ctx.logger?.warn?.(`basalt: llm service unavailable: ${err.message}`)
    }
  }

  /* ---- optional auto-start ----
   * A profile that pins compaction summarization to this route depends on the
   * server answering: with it stopped, every model switch and /compact fails.
   * Launch it at mount so the route is not silently dead. Off by default:
   * starting the server costs ~15 GB of VRAM and ~25 GB of RAM for about 40
   * seconds, which a host should not spend unless it was asked to.
   */
  if (cfg.autoStart) {
    setTimeout(() => {
      (async () => {
        try {
          const p = await probe(cfg)
          if (p.reachable) return
          ctx.logger?.info?.('basalt: autoStart is on and the server is down, launching it')
          await startServer(cfg)
          const r = await waitReachable(cfg, 300000)
          announceProvider()
          if (!r.reachable) ctx.logger?.warn?.(`basalt: autoStart could not reach ${cfg.endpoint}`)
        } catch (err) {
          ctx.logger?.warn?.(`basalt: autoStart failed: ${err.message}`)
        }
      })()
    }, 2000)
  }
}

/** The provider route this plugin owns. */
const BASALT_PROVIDER_ID = 'basalt'

/** What this plugin managed to register, for `basalt_status` to report. */
const pluginState = {
  provider: {
    id: BASALT_PROVIDER_ID,
    registered: false,
    listed: false,
    error: null,
    model: null,
    contextWindow: null,
    aliases: [],
  },
  llm: null,
  /* Where the installation was found, and whether the plugin found it or the
   * row named it. `basalt_status` reports it so a user can see what the plugin
   * decided without reading its source. */
  install: {
    configPath: '',
    startScript: '',
    root: null,
    source: null,
    discovered: false,
  },
  /* The version this process imported. A linked plugin's files change underneath
   * a running host, so a file timestamp cannot prove which build is live — this
   * can, and it is reported by `basalt_status` and the page snapshot. */
  version: readImportedVersion(),
}

/** Read this plugin's own package.json version, from beside this module. */
function readImportedVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : null
  } catch {
    return null
  }
}

/**
 * Tell every resident model directory to re-pull this provider's catalog.
 * Needed because the advertised list changes with the server: while it is down
 * the adapter answers from the config file, and once it is up it answers from
 * `/v1/models`. A selector that only fetched at load would keep the old shape.
 */
function announceProvider() {
  try { pluginState.llm?.emit?.('llm/models-updated', BASALT_PROVIDER_ID) } catch { /* no emit */ }
}

/**
 * Read the model entries out of the Basalt config this plugin manages, so the
 * advertised routes match the server's own aliases and windows even while the
 * server is stopped. Several packs may share one server — only one is loaded at
 * a time, and the request's `model` picks which — so every alias contributes its
 * own `max-context`; the first entry is the one that loads at start.
 */
export function configuredModels(cfg) {
  try {
    const doc = JSON.parse(readFileSync(cfg.configPath, 'utf8'))
    const entries = Array.isArray(doc.models) ? doc.models : []
    const capacities = {}
    for (const entry of entries) {
      const alias = entry.alias || entry.model
      const ctx = Number(entry['max-context'])
      if (alias && Number.isFinite(ctx) && ctx > 0) capacities[alias] = Math.trunc(ctx)
    }
    const first = entries[0]
    return {
      name: first ? (first.alias || first.model) : null,
      contextWindow: first ? capacities[first.alias || first.model] : undefined,
      capacities,
    }
  } catch {
    return { capacities: {} }
  }
}

/**
 * The provider route as it is *right now*, resolved on every lookup rather than
 * cached: the live server first (it knows the model it actually loaded and the
 * capacity it allocated), then the config file (what the next start will use),
 * then an operator override.
 *
 * Nothing here may be a built-in constant. A cached or guessed capacity is not
 * cosmetic: the compaction backend prices every request against it, so a value
 * left over from an earlier `max-context` silently caps the conversation below
 * what the model can hold — or promises more than it has.
 */
async function routeInfo(cfg) {
  const fromConfig = configuredModels(cfg)
  let live = null
  try {
    const st = await request(cfg, '/v1/status', { timeoutMs: 4000 })
    const loaded = st?.model
    if (loaded) {
      const capacities = { ...fromConfig.capacities }
      for (const row of (Array.isArray(st?.models) ? st.models : [])) {
        const ctx = Number(row?.meta?.n_ctx)
        if (row?.id && Number.isFinite(ctx) && ctx > 0) capacities[row.id] = Math.trunc(ctx)
      }
      const native = Number(st?.context?.native ?? st?.cache_max_tokens)
      live = { model: loaded, capacities, native: Number.isFinite(native) && native > 0 ? native : undefined }
    }
  } catch { /* server not answering: the config file still describes the route */ }

  const model = live?.model || fromConfig.name || null
  const capacities = live?.capacities || {}
  const override = Number(cfg.contextWindow) > 0 ? Number(cfg.contextWindow) : null
  return {
    model,
    capacities,
    aliases: Object.keys(capacities),
    contextWindow: (model && capacities[model]) || live?.native || fromConfig.contextWindow || override || null,
    /* Which source answered, so a stale config and a live server are told apart. */
    source: live ? (capacities[model] ? 'server' : 'server-partial') : (fromConfig.name ? 'config' : 'none'),
  }
}

/**
 * No `Config` export: the row's `config` reaches `apply` as a plain object and
 * `normalizeConfig` fills the defaults, so the plugin needs no schema package
 * from the DSH installation. Every key below can be set in the bundle patch.
 *
 *   endpoint         base URL of the Basalt server
 *   configPath       the basalt_config.json this plugin reads and writes
 *   startScript      the .cmd that launches the server
 *   requestTimeoutMs per-request timeout
 *   contextWindow    capacity advertised when the config file cannot be read
 *   attachmentsDir   Harness attachment store root (default: $DSH_HOME/attachments)
 *   autoStart        launch the server at mount when it is not answering
 */

export const inject = ['tools']
