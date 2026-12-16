/* check-silent-launch.mjs — the silent launch path end to end, minus the
 * engine.
 *
 * The real start script takes ~40 s and ~25 GB to load, so this check runs a
 * throwaway script that only echoes. It exercises the exact machinery the
 * plugin uses: the generated VBS launcher (silentLaunchScript), a wscript
 * spawn with windowsHide, the PowerShell hidden wrapper, and the `*>>` log
 * capture. Asserts:
 *   - the launcher is well-shaped (hidden PowerShell, window state 0, log
 *     redirect present)
 *   - the launch actually produces output in the log
 *   - the log appends across launches
 */
import { readFileSync, writeFileSync, mkdtempSync, existsSync, rmSync } from 'node:fs'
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
writeFileSync(script + '.silent.vbs', silentLaunchScript(script, log), 'utf8')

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

rmSync(dir, { recursive: true, force: true })
console.log(failures === 0
  ? '\ncheck-silent-launch: PASS — hidden launch with log capture works'
  : `\ncheck-silent-launch: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)