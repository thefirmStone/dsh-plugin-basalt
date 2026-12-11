/**
 * Finding a Basalt installation on this machine.
 *
 * The two paths this plugin needs — the server's config file and the script
 * that starts it — are facts about a machine, not about the plugin, and no
 * fixed default can be right for everyone. A row with no paths used to be
 * simply unusable, so this module looks for an installation instead:
 *
 *   1. a running `basalt.exe` (its path is the strongest evidence there is)
 *   2. `basalt.exe` on PATH
 *   3. the conventional install directories
 *
 * A Basalt installation keeps the engine in `<root>/app/bin/basalt.exe`, its
 * config in `<root>/app/basalt_config.json`, its start script beside that, and
 * the model packs in `<root>/models` — one level up from `app`, which is why
 * `packDir()` resolves the config file's directory's parent plus `models`.
 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname, basename, delimiter } from 'node:path'

/** Run a command and collect its output; resolves to null on any failure. */
function run(file, args, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      resolve(value)
    }
    let child
    try {
      child = spawn(file, args, { windowsHide: true })
    } catch {
      return finish(null)
    }
    let out = ''
    child.stdout?.on('data', (d) => { out += d.toString() })
    child.on('error', () => finish(null))
    child.on('close', (code) => {
      if (code !== 0 && !out.trim()) return finish(null)
      finish(out)
    })
    setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      finish(out || null)
    }, timeoutMs)
  })
}

/** The executable path of every running basalt.exe, newest first. */
async function runningBasaltExe() {
  const out = await run('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Process -Filter "Name=\'basalt.exe\'" | '
    + 'Select-Object -ExpandProperty ExecutablePath',
  ])
  if (!out) return []
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
}

/** Every basalt.exe on PATH. */
function pathBasaltExe() {
  const pathVar = process.env.PATH || ''
  const exts = (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';')
  const hits = []
  for (const dir of pathVar.split(delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const candidate = join(dir, `basalt${ext.toLowerCase()}`)
      if (existsSync(candidate)) hits.push(candidate)
      const upper = join(dir, `basalt${ext}`)
      if (existsSync(upper)) hits.push(upper)
    }
  }
  return hits
}

/** Where a Basalt installation usually lives, as `<root>` candidates. */
function conventionalRoots(env = process.env) {
  const home = homedir()
  const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
  const programFiles = env.ProgramFiles || 'C:\\Program Files'
  return [
    join(local, 'Basalt'),
    join(local, 'Programs', 'Basalt'),
    join(home, 'Basalt'),
    join(home, 'basalt'),
    join(programFiles, 'Basalt'),
    'C:\\Basalt',
    'C:\\basalt',
    'D:\\Basalt',
  ]
}

/** The layout under one `<root>`: the engine's own `app/`, or the root itself. */
function installIn(root) {
  for (const appDir of [join(root, 'app'), root]) {
    const config = configIn(appDir)
    const script = startScriptIn(appDir)
    if (config || script) return { configPath: config, startScript: script, root }
  }
  return null
}

/**
 * The application directory of one installation.
 *
 * `basalt.exe` sits in `<root>/app/bin`, so the application directory is two
 * levels up from the executable. A directory that already holds the config
 * file is accepted as-is, so an unusual layout still resolves.
 */
function appDirFor(exePath) {
  const binDir = dirname(exePath)
  if (basename(binDir).toLowerCase() === 'bin') return dirname(binDir)
  return binDir
}

/** The config file inside one application directory. */
function configIn(appDir) {
  const exact = join(appDir, 'basalt_config.json')
  if (existsSync(exact)) return exact
  /* A directory can hold several variants (`basalt_config.32k-8slots.json`).
   * The unsuffixed one is the live config; a suffixed sibling is a preset. */
  try {
    const names = readdirSync(appDir).filter((n) => /^basalt_config.*\.json$/i.test(n))
    const plain = names.find((n) => /^basalt_config\.json$/i.test(n))
    if (plain) return join(appDir, plain)
  } catch { /* not readable; fall through */ }
  return null
}

/** The start script inside one application directory. */
function startScriptIn(appDir) {
  const exact = join(appDir, 'start-basalt.cmd')
  if (existsSync(exact)) return exact
  try {
    const names = readdirSync(appDir).filter((n) => /^start.*\.cmd$/i.test(n))
    if (names.length) return join(appDir, names.sort()[0])
  } catch { /* not readable; fall through */ }
  return null
}

/**
 * Look for a Basalt installation.
 *
 * Returns `{ configPath, startScript, root, source }` with whichever parts were
 * found, or null when nothing was. `source` names the evidence, so the plugin
 * can say why it picked what it picked.
 */
export async function discoverInstall({ configPath = '', startScript = '' } = {}) {
  const found = {
    configPath: typeof configPath === 'string' && configPath.trim() ? configPath.trim() : null,
    startScript: typeof startScript === 'string' && startScript.trim() ? startScript.trim() : null,
    root: null,
    source: null,
  }

  /* A configured path is the operator's answer and is never overridden. The
   * other half is still worth looking for: a config file usually sits beside
   * its start script, so one of them is enough to find the other. */
  if (found.configPath && !found.startScript) {
    const dir = dirname(found.configPath)
    const script = startScriptIn(dir)
    if (script) {
      found.startScript = script
      found.source = 'configPath'
    }
  }
  if (found.startScript && !found.configPath) {
    const dir = dirname(found.startScript)
    const config = configIn(dir)
    if (config) {
      found.configPath = config
      found.source = 'startScript'
    }
  }
  if (found.configPath && found.startScript) {
    found.source = found.source ?? 'configured'
    return found
  }

  /* Nothing configured: look for the engine. An explicit BASALT_HOME is the
   * operator pointing at an install, so it outranks every inference — including
   * a running process, which may be a different install than the one meant. */
  const declaredHome = process.env.BASALT_HOME
  if (typeof declaredHome === 'string' && declaredHome.trim()) {
    const declared = installIn(declaredHome.trim())
    if (declared) {
      found.configPath = found.configPath ?? declared.configPath
      found.startScript = found.startScript ?? declared.startScript
      found.root = declared.root
      found.source = 'BASALT_HOME'
      if (found.configPath && found.startScript) return found
    }
  }

  const candidates = []
  for (const exe of await runningBasaltExe()) candidates.push({ exe, source: 'running process' })
  for (const exe of pathBasaltExe()) candidates.push({ exe, source: 'PATH' })

  for (const { exe, source } of candidates) {
    const appDir = appDirFor(exe)
    const config = configIn(appDir)
    const script = startScriptIn(appDir)
    if (!config && !script) continue
    found.configPath = found.configPath ?? config
    found.startScript = found.startScript ?? script
    found.root = dirname(appDir)
    found.source = source
    break
  }

  if (!found.configPath && !found.startScript) {
    /* No engine anywhere. A conventional layout may still hold the config and
     * the script (an installed server that is not running right now). */
    for (const root of conventionalRoots()) {
      const declared = installIn(root)
      if (!declared) continue
      found.configPath = found.configPath ?? declared.configPath
      found.startScript = found.startScript ?? declared.startScript
      found.root = declared.root
      found.source = 'conventional directory'
      break
    }
  }

  if (!found.configPath && !found.startScript) return null
  return found
}
