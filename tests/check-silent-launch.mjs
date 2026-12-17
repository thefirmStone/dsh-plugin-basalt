/* check-silent-launch.mjs — the silent launch path end to end, minus the
 * engine.
 *
 * The real start script takes ~40 s and ~25 GB to load, so this check runs a
 * throwaway script that only echoes. It exercises the exact machinery the
 * plugin uses: the generated VBS launcher (silentLaunchScript), a wscript
 * spawn with windowsHide, the PowerShell hidden wrapper, and the Out-File log
 * capture. Asserts:
 *   - the launcher is well-shaped (hidden PowerShell, window state 0, log
 *     redirect present)
 *   - the launch actually produces output in the log
 *   - the log appends across launches
 *   - a non-ASCII install path still works: the launcher must be written as
 *     UTF-16LE with a BOM, because WScript reads .vbs in the ANSI code page
 *     otherwise and a UTF-8 launcher silently does nothing on a Chinese path
 */
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { silentLaunchScript } from '../index.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

/* --- 1. the launcher content ---------------------------------------- */
const fakeScript = join(tmpdir(), 'basalt fake ctx', 'start.cmd')
const fakeLog = fakeScript + '.log'
const vbs = silentLaunchScript(fakeScript, fakeLog)
ok(vbs.includes('CreateObject("WScript.Shell")'), 'the launcher is a WScript.Shell script')
ok(vbs.includes('powershell -NoProfile -WindowStyle Hidden -Command'),
  'the script runs through a hidden PowerShell')
ok(vbs.includes(', 0, False'), 'the launch window state is 0 (hidden)')
ok(vbs.includes(`& '${fakeScript}' *>&1 | Out-File -FilePath '${fakeLog}' -Append -Encoding utf8`),
  'the script output streams redirect to a UTF-8 append log')
ok(silentLaunchScript(fakeScript, '').includes(`& '${fakeScript}'`) &&
   !silentLaunchScript(fakeScript, '').includes('Out-File'),
  'a missing log path omits the redirect')

/* --- 2. a real launch through wscript -------------------------------- */
const dir = mkdtempSync(join(tmpdir(), 'basalt-silent-'))
const script = join(dir, 'start.cmd')
const log = script + '.log'
writeFileSync(script, [
  '@echo off',
  'echo [start] silent launch probe',
  'echo second line',
  'exit /b 0',
].join('\r\n') + '\r\n', 'utf8')
/* Same encoding the plugin uses: UTF-16LE with a BOM. */
writeFileSync(script + '.silent.vbs', '\uFEFF' + silentLaunchScript(script, log), 'utf16le')

const launch = () => new Promise((resolve, reject) => {
  const ws = spawn('wscript.exe', ['//nologo', script + '.silent.vbs'], {
    cwd: dir,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  ws.on('error', reject)
  ws.on('spawn', () => { ws.unref(); resolve() })
})

await launch()
/* PowerShell startup is not instantaneous; poll for the output rather than
 * assuming one fixed delay is enough. */
const waitFor = async (pred, ms = 20000) => {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (existsSync(log)) {
      const t = readFileSync(log, 'utf8')
      if (pred(t)) return t
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return existsSync(log) ? readFileSync(log, 'utf8') : ''
}
let text = await waitFor((t) => t.includes('[start] silent launch probe'))
ok(existsSync(log), 'a silent launch creates the log file')
ok(text.includes('[start] silent launch probe'), 'the script output reached the log')
ok(text.includes('second line'), 'both lines landed in the log')

/* --- 3. a second launch appends ------------------------------------- */
await launch()
text = await waitFor((t) => (t.match(/\[start\] silent launch probe/g) || []).length >= 2)
ok((text.match(/\[start\] silent launch probe/g) || []).length === 2,
  'a second silent launch appends rather than truncates')

/* --- 4. a non-ASCII path (Chinese user name / install dir) ----------- */
const uniDir = join(dir, '中文 路径')
mkdirSync(uniDir, { recursive: true })
const uniScript = join(uniDir, 'start.cmd')
const uniLog = uniScript + '.log'
writeFileSync(uniScript, '@echo off\r\necho unicode path ok\r\nexit /b 0\r\n', 'ascii')
writeFileSync(uniScript + '.silent.vbs', '\uFEFF' + silentLaunchScript(uniScript, uniLog), 'utf16le')
await new Promise((resolve, reject) => {
  const ws = spawn('wscript.exe', ['//nologo', uniScript + '.silent.vbs'], {
    cwd: uniDir, detached: true, stdio: 'ignore', windowsHide: true,
  })
  ws.on('error', reject)
  ws.on('spawn', () => { ws.unref(); resolve() })
})
let uniText = ''
{
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (existsSync(uniLog)) {
      uniText = readFileSync(uniLog, 'utf8')
      if (uniText.includes('unicode path ok')) break
    }
    await new Promise((r) => setTimeout(r, 250))
  }
}
ok(uniText.includes('unicode path ok'),
  'a launcher on a non-ASCII path runs (UTF-16LE + BOM encoding)')
/* The plugin's own write must use that encoding. */
const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
ok(src.includes("'\\uFEFF' + silentLaunchScript(script, logPath), 'utf16le'"),
  'the plugin writes the launcher as UTF-16LE with a BOM')

/* The hidden PowerShell can still hold a handle for a moment after the probe
 * finishes; retry the cleanup and never fail the check over a temp dir. */
try { rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) }
catch { /* a transient handle on Windows; the OS cleans the temp dir later */ }
console.log(failures === 0
  ? '\ncheck-silent-launch: PASS — hidden launch with log capture works'
  : `\ncheck-silent-launch: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)