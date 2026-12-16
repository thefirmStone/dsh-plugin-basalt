/* check-startmode.mjs — the launch mode the plugin honours.
 *
 * `startMode` is a row config ('window' default, 'silent' optional). This check
 * pins the behaviours a refactor could silently drop:
 *   1. normalizeConfig maps anything unrecognised back to 'window', so a typo
 *      never turns into "start does nothing".
 *   2. Silent mode passes the script's output to the log through inherited
 *      stdio handles (not a `>>` redirection in the command line): cmd's /c
 *      quote rule strips the outermost quote pair when redirection is mixed
 *      with quoted paths, which broke a silent launch during testing.
 *   3. The windowed command line is unchanged.
 *   4. Every start/restart call site goes through startServer(cfg), so the row
 *      mode and the derived log path are decided in one place.
 */
import { readFileSync } from 'node:fs'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

/* --- 1. normalizeConfig honours only the two modes ------------------- */
ok(src.includes("cfg.startMode = cfg.startMode === 'silent' ? 'silent' : 'window'"),
  "normalizeConfig maps 'silent' to silent and everything else to window")

/* --- 2. silent mode uses inherited handles, not cmd redirection ------ */
ok(src.includes("silent ? ['/c', script] : ['/c', 'start', '\"\"', '/min', script]"),
  'silent mode spawns cmd with only the script; windowed keeps start /min')
ok(src.includes('stdio: silent ? [\'ignore\', logFd, logFd] : \'ignore\''),
  'silent mode routes stdout/stderr through the log handle')
ok(!src.includes('>> "${logPath}"'),
  'no cmd `>>` redirection remains in the silent path')
ok(src.includes("openSync(logPath, 'a')"),
  'the log is opened in append mode so restarts accumulate')

/* --- 3. the windowed command is unchanged ---------------------------- */
ok(src.includes("['/c', 'start', '\"\"', '/min', script]"),
  'the windowed launch still uses start "" /min')

/* --- 4. startServer threads mode + log path from cfg ----------------- */
ok(src.includes('function startServer(cfg)'), 'a single startServer(cfg) helper exists')
ok(src.includes('mode: cfg.startMode') && src.includes('logPath: startLogPath(cfg)'),
  'startServer passes the row mode and the derived log path')
ok((src.match(/await startServer\(cfg\)/g) || []).length >= 6,
  'every start/restart call site goes through startServer')
ok(!/runDetached\(cfg\.startScript, dirname\(cfg\.startScript\)\)/.test(src),
  'no call site bypasses startServer with the old two-arg form')

/* --- 5. the log path sits beside the script -------------------------- */
ok(src.includes("return script ? script + '.log' : ''"),
  'the silent log file is <startScript>.log beside the script')

console.log(failures === 0
  ? '\ncheck-startmode: PASS — the launch mode is honoured and logs are redirect-safe'
  : `\ncheck-startmode: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)