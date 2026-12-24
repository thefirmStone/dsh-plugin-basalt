/* check-route-hardening.mjs — banner command injection and settings allowlists.
 *
 * The write routes sit behind DSH's authenticated, Origin-checked web server,
 * but defense in depth still matters: a config value or an `alias` must never
 * become extra batch commands in start-basalt.cmd when `apply` restarts the
 * server right after writing the banner. All writes here go to a temp dir.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeStartBanner, isValidAlias, apply } from '../index.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const dir = mkdtempSync(join(tmpdir(), 'basalt-hardening-'))
try {
  const cmdPath = join(dir, 'start-basalt.cmd')
  writeFileSync(cmdPath, '@echo off\r\necho [start] model : old\r\necho [start] API   : http://127.0.0.1:8080/v1\r\nbin\\basalt.exe serve\r\n', 'utf8')

  /* --- banner: hostile alias and model cannot break out of the echo line --- */
  await writeStartBanner({ configPath: join(dir, 'basalt_config.json'), startScript: cmdPath }, {
    server: { port: 8080 },
    models: [{
      model: '../models/a&calc.basalt',
      alias: 'x & calc.exe\r\n& shutdown /s\r\nrem ',
      kv: 'int8',
      'max-context': 262144,
    }],
  })
  const out = readFileSync(cmdPath, 'utf8')
  const lines = out.split(/\r?\n/)
  const routesLines = lines.filter((l) => l.startsWith('echo [start] routes'))
  ok(routesLines.length === 1, 'routes line stays a single line')
  ok(!/[&|<>^"%]/.test(routesLines[0]),
    `no command metacharacters survive in routes line (got: ${routesLines[0]})`)
  const modelLines = lines.filter((l) => l.startsWith('echo [start] model'))
  ok(modelLines.length === 1 && !modelLines[0].includes('&'),
    'model line strips & metacharacters')
  ok(!lines.some((l) => l.startsWith('& ') || l.trim() === '& shutdown /s'),
    'no injected command lines were written into the script')

  /* --- alias validation --- */
  ok(isValidAlias('qwen4-35b-a3b') && isValidAlias('my_model.1'), 'normal aliases pass isValidAlias')
  ok(!isValidAlias('a&b') && !isValidAlias('a b') && !isValidAlias('a\r\nb') &&
     !isValidAlias('') && !isValidAlias('a'.repeat(65)),
     'metacharacters, spaces, newlines and oversized aliases fail isValidAlias')

  /* --- real HTTP route: current/save rejects a bad alias before touching disk --- */
  const configPath = join(dir, 'basalt_config.json')
  const doc = { server: { port: 8080, host: '127.0.0.1' }, models: [{ model: '../models/a.basalt', alias: 'safe-alias', kv: 'int8' }] }
  writeFileSync(configPath, JSON.stringify(doc), 'utf8')
  const before = readFileSync(configPath, 'utf8')
  const beforeScript = readFileSync(cmdPath, 'utf8')

  const routes = new Map()
  const fakeCtx = {
    tools: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    logger: { warn: () => {} },
    effect: (fn) => fn(),
    on: () => () => {},
    fiber: { entry: { id: 'x' } },
    get: () => undefined,
    inject(names, cb) {
      if (names.includes('webServer')) {
        cb({
          webServer: { register: (r) => { routes.set(r.path, r); return () => {} } },
          effect: (fn) => fn(),
        })
      }
      if (names.includes('llm')) {
        cb({ llm: { registerAdapter: () => ({ dispose() {} }), registerConfigurableProviders: () => ({ dispose() {} }) }, effect: (fn) => fn() })
      }
    },
  }
  await apply(fakeCtx, { configPath, startScript: cmdPath, endpoint: 'http://127.0.0.1:1' })

  async function callSave(body) {
    const res = await new Promise((resolve) => {
      const req = (async function* () { yield Buffer.from(JSON.stringify(body)) })()
      req.method = 'POST'
      routes.get('/plugin-basalt/current/save').handler(req, {
        writeHead(code) { this.code = code },
        end(text) { resolve({ status: this.code, body: JSON.parse(text) }) },
      })
    })
    return res
  }

  const bad = await callSave({ settings: { alias: 'ok & calc' }, applyNow: false })
  ok(bad.status === 400 && bad.body.error, `a hostile alias is refused with 400 (got ${bad.status})`)
  ok(readFileSync(configPath, 'utf8') === before, 'the config file was not written on a refused alias')
  ok(readFileSync(cmdPath, 'utf8') === beforeScript, 'the start script was not rewritten on a refused alias')

  const good = await callSave({ settings: { alias: 'good-alias-2' }, applyNow: false })
  ok(good.status === 200 && good.body.applied === false, 'a clean alias is accepted with applyNow false (no restart)')

  /* apply route: settings may only set allowlisted keys (static check on source) */
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  ok(src.includes('if (allowedSetting.has(k)) first[k] = v') && !src.includes('Object.entries(settings)) first[k] = v'),
    'the apply route filters settings through the allowlist')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures === 0
  ? '\ncheck-route-hardening: PASS — banner metacharacters stripped and write routes enforce allowlists'
  : `\ncheck-route-hardening: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
