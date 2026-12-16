/* check-startmode.mjs — the launch mode the plugin honours.
 *
 * `startMode` is a row config ('window' default, 'silent' optional). This check
 * pins the behaviours a refactor could silently drop:
 *   1. normalizeConfig maps anything unrecognised back to 'window', so a typo
 *      never turns into "start does nothing".
 *   2. Silent mode launches through the VBS hidden-console launcher: the
 *      windowed path stays `cmd /c start "" /min <script>`, the silent path
 *      writes a launcher beside the script and spawns wscript (windowed launches
 *      are unchanged).
 *   3. Every start/restart call site goes through startServer(cfg), so the row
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

/* --- 2. windowed and silent launch paths are both present ------------ */
ok(src.includes("spawn('cmd.exe', ['/c', 'start', '\"\"', '/min', script]"),
  'the windowed launch still uses start "" /min')
ok(src.includes('spawn(\'wscript.exe\', [\'//nologo\', launcher]'),
  'the silent launch spawns wscript with the generated launcher')
ok(src.includes('writeFile(launcher, silentLaunchScript(script, logPath)'),
  'the launcher file is written from silentLaunchScript')
ok(!/openSync\(logPath|logFd/.test(src),
  'silent mode no longer uses raw log handles (the VBS/PS wrapper owns the redirect)')

/* --- 3. startServer threads mode + log path from cfg ----------------- */
ok(src.includes('function startServer(cfg)'), 'a single startServer(cfg) helper exists')
ok(src.includes('mode: cfg.startMode') && src.includes('logPath: startLogPath(cfg)'),
  'startServer passes the row mode and the derived log path')
ok((src.match(/await startServer\(cfg\)/g) || []).length >= 6,
  'every start/restart call site goes through startServer')
ok(!/runDetached\(cfg\.startScript, dirname\(cfg\.startScript\)\)/.test(src),
  'no call site bypasses startServer with the old two-arg form')

/* --- 4. the log path sits beside the script -------------------------- */
ok(src.includes("return script ? script + '.log' : ''"),
  'the silent log file is <startScript>.log beside the script')

console.log(failures === 0
  ? '\ncheck-startmode: PASS — the launch mode is honoured and launched window-free'
  : `\ncheck-startmode: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)