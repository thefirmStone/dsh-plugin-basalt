/* check-banner.mjs — writeStartBanner: rewrites the start script's model/API/UI
 * lines from the config, adds/updates routes, keeps everything else byte-exact,
 * and is a no-op on missing files or malformed configs. */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeStartBanner } from '../index.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok' : 'FAIL'}  ${msg}`)
  if (!cond) failures++
}

const dir = mkdtempSync(join(tmpdir(), 'basalt-banner-'))
const cmdPath = join(dir, 'start-basalt.cmd')

/* A copy of the real script, with CRLF endings like the live file. */
const realScript = [
  '@echo off',
  'REM ===================================================================',
  'REM  Basalt + Qwen4-35B-A3B on an RTX 5060 Ti 16 GB, 256K context.',
  'REM  Run this from anywhere; it cd\'s into the install folder itself.',
  'REM ===================================================================',
  'setlocal',
  'cd /d "%~dp0"',
  '',
  'REM The CUDA 13 runtime DLLs live in bin\\x64 and are not on PATH by default.',
  'set "PATH=C:\\Program Files\\NVIDIA GPU Computing Toolkit\\CUDA\\v13.3\\bin\\x64;%PATH%"',
  '',
  'set "BASALT_PY=%~dp0.venv\\Scripts\\python.exe"',
  '',
  'echo [start] Basalt 0.7.1 + Qwen4-35B-A3B (NVFP4, 256K ctx, int8 KV)',
  'echo [start] model : ../models/Qwen4-35B-A3B-NVFP4.basalt',
  'echo [start] API   : http://127.0.0.1:8080/v1',
  'echo [start] UI    : http://127.0.0.1:8080/',
  'echo.',
  '',
  'bin\\basalt.exe serve --config basalt_config.json --python "%BASALT_PY%" %*',
  '',
  'endlocal',
].join('\r\n') + '\r\n'

const cfg = { configPath: join(dir, 'basalt_config.json'), startScript: cmdPath }

/* --- 1. switches the banner to the configured model ------------------- */
writeFileSync(cmdPath, realScript, 'utf8')
const inklingDoc = {
  server: { port: 8080 },
  models: [{
    model: '../models/Inkling-2-Mini-NVFP4-MX8.basalt',
    alias: 'inkling2',
    kv: 'int8',
    'max-context': 524288,
  }],
}
const changed = await writeStartBanner(cfg, inklingDoc)
ok(changed === true, 'returns true when the banner changes')
const out = readFileSync(cmdPath, 'utf8')
ok(out.includes('echo [start] model : ../models/Inkling-2-Mini-NVFP4-MX8.basalt (NVFP4) 512K ctx, int8 KV'),
  `model line rewritten (got: ${out.match(/^echo \[start\] model ?:.*$/m)?.[0]})`)
ok(out.includes('echo [start] routes : inkling2'), 'routes line inserted after model line')
ok(out.includes('echo [start] API   : http://127.0.0.1:8080/v1'), 'API line kept')
ok(out.includes('echo [start] UI    : http://127.0.0.1:8080/'), 'UI line kept')
ok(out.includes('echo [start] Basalt 0.7.1'), 'static banner line stripped to version only')
ok(!/echo \[start\] Basalt[^\r\n]*Qwen4/.test(out), 'static banner no longer names a model')
ok(out.includes('bin\\basalt.exe serve --config basalt_config.json'), 'serve line untouched')
ok(out.includes('set "PATH='), 'PATH line untouched')
ok(/\r\n/.test(out), 'CRLF endings preserved')
ok(!/(?<!\r)\n/.test(out), 'no bare LF inside the script')

/* --- 2. idempotent second run: routes updated, not duplicated --------- */
const doc2 = {
  server: { port: 8080 },
  models: [{
    model: '../models/Qwen4-35B-A3B-NVFP4.basalt',
    alias: 'qwen4-35b-a3b',
    kv: 'int8',
    'max-context': 524288,
  }],
}
await writeStartBanner(cfg, doc2)
const out2 = readFileSync(cmdPath, 'utf8')
ok(out2.includes('echo [start] model : ../models/Qwen4-35B-A3B-NVFP4.basalt (NVFP4) 512K ctx, int8 KV'),
  'second run switches back to qwen4')
ok((out2.match(/echo \[start\] routes ?:/g) || []).length === 1, 'routes line updated, not duplicated')
ok(out2.includes('echo [start] routes : qwen4-35b-a3b'), 'routes line names the new alias')

/* --- 3. no-ops -------------------------------------------------------- */
const before3 = readFileSync(cmdPath, 'utf8')
ok(await writeStartBanner(cfg, { models: [] }) === false, 'empty models array: no-op')
ok(await writeStartBanner(cfg, null) === false, 'null doc: no-op')
ok(await writeStartBanner({}, doc2) === false, 'missing startScript key: no-op')
ok(await writeStartBanner({ startScript: join(dir, 'nope.cmd') }, doc2) === false,
  'missing script file: no-op')
ok(readFileSync(cmdPath, 'utf8') === before3, 'file untouched by the no-op cases')

/* --- 4. script without banner lines is left alone --------------------- */
const bare = '@echo off\r\nbin\\basalt.exe serve\r\n'
writeFileSync(cmdPath, bare, 'utf8')
const changed4 = await writeStartBanner(cfg, doc2)
ok(changed4 === false, 'script without banner lines: no rewrite (returns false)')
ok(readFileSync(cmdPath, 'utf8') === bare, 'bare script byte-identical')

console.log(`\ncheck-banner: ${failures} failure(s)`)
if (failures) process.exit(1)
console.log('check-banner: PASS — banner follows the config, rest of script untouched')
