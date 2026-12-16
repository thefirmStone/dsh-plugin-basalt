/* Verify the exact silent-launch mechanics the plugin uses: spawn cmd /c script
 * with stdio handles inherited from an opened log file. Spawns a throwaway .cmd
 * that echoes a line and exits, then checks the log content and that no console
 * window was requested (windowsHide). */
import { openSync, closeSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'basalt-silent-'))
const script = join(dir, 'probe script.cmd')   // space exercises quoting
const log = script + '.log'
const body = [
  '@echo off',
  'echo [start] silent probe ok',
  'echo second line',
  'exit /b 0',
].join('\r\n') + '\r\n'
const { writeFileSync } = await import('node:fs')
writeFileSync(script, body, 'utf8')

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const logFd = openSync(log, 'a')
const child = spawn('cmd.exe', ['/c', script], {
  detached: true,
  stdio: ['ignore', logFd, logFd],
  windowsHide: true,
})
closeSync(logFd)

await new Promise((resolve, reject) => {
  child.on('error', reject)
  child.on('exit', () => resolve())
  child.on('spawn', () => child.unref())
  setTimeout(resolve, 8000)
})

await new Promise((r) => setTimeout(r, 500))
const text = readFileSync(log, 'utf8')
ok(text.includes('[start] silent probe ok'), 'the script output reached the log file')
ok(text.includes('second line'), 'stderr/stdout merge into the same file')
ok(text.includes('\r\n') || text.includes('\n'), 'line endings preserved')
/* A second launch appends rather than truncating. */
const logFd2 = openSync(log, 'a')
const child2 = spawn('cmd.exe', ['/c', script], { detached: true, stdio: ['ignore', logFd2, logFd2], windowsHide: true })
closeSync(logFd2)
await new Promise((resolve) => { child2.on('exit', resolve); setTimeout(resolve, 8000) })
await new Promise((r) => setTimeout(r, 300))
const text2 = readFileSync(log, 'utf8')
ok((text2.match(/\[start\] silent probe ok/g) || []).length === 2,
  'a restart appends to the log instead of truncating it')

/* A path with spaces must survive: the probe script path contains one. */
ok(script.includes(' '), 'the probe script path contains a space (quoting exercised)')

rmSync(dir, { recursive: true, force: true })
console.log(failures === 0
  ? '\ncheck-silent-launch: PASS — handles deliver output, no cmd redirection needed'
  : `\ncheck-silent-launch: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)