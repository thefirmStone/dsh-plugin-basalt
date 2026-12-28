/* check-monitor-key.mjs — opening Basalt's own monitor should not ask for the
 * key again.
 *
 * The monitor reads its key from sessionStorage on Basalt's origin, which a
 * page served by DSH cannot write. The plugin installs a small script into the
 * monitor's index.html that seeds that storage from the URL fragment
 * (#basalt-key=...; fragments are never sent to the server), and the settings
 * page opens the monitor with the configured apiKey in that fragment. These
 * checks cover the patch (idempotent, reversible, carries no secret), the
 * fragment script in a DOM, the snapshot field and the client URL.
 */
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import {
  apply,
  ensureMonitorKeyPrefill,
  removeMonitorKeyPrefill,
  basaltAppDir,
} from '../index.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const dir = mkdtempSync(join(tmpdir(), 'basalt-monitor-key-'))
const app = join(dir, 'app')
mkdirSync(join(app, 'serve', 'web'), { recursive: true })
const configPath = join(app, 'basalt_config.json')
const startScript = join(app, 'start-basalt.cmd')
writeFileSync(configPath, JSON.stringify({ server: { port: 8080 }, models: [] }), 'utf8')
writeFileSync(startScript, '@echo off\r\nbin\\basalt.exe serve --config basalt_config.json --api-key-file api_key.txt\r\n', 'utf8')
const indexPath = join(app, 'serve', 'web', 'index.html')
const original = [
  '<!doctype html>',
  '<html>',
  '<head>',
  '<meta charset="utf-8">',
  '<title>Basalt</title>',
  '<script defer src="web/lock.js"></script>',
  '</head>',
  '<body></body>',
  '</html>',
  '',
].join('\n')
writeFileSync(indexPath, original, 'utf8')

try {
  /* --- the patch itself --- */
  ok(basaltAppDir({ configPath }) === app, 'the app directory is the config file\'s directory')
  ok(await ensureMonitorKeyPrefill({ configPath }) === true, 'the first call installs the prefill')
  const patched = readFileSync(indexPath, 'utf8')
  ok(patched.includes('dsh-plugin-basalt:monitor-key-prefill'), 'the patch is marked')
  ok(patched.indexOf('basalt-key=') >= 0 &&
     patched.indexOf('basalt-key=') < patched.indexOf('web/lock.js'),
    'the prefill runs before the app scripts')
  ok(!patched.includes('test-key'), 'the installed script contains no key of its own')
  ok(await ensureMonitorKeyPrefill({ configPath }) === false &&
     readFileSync(indexPath, 'utf8') === patched,
    'a second call is a no-op')

  /* --- the injected script seeds Basalt-origin sessionStorage from the fragment --- */
  const dom = new JSDOM(patched, {
    url: 'http://127.0.0.1:8080/#basalt-key=test-key',
    runScripts: 'dangerously',
  })
  ok(dom.window.sessionStorage.getItem('basalt.key') === 'test-key',
    'the fragment seeds sessionStorage["basalt.key"]')
  ok(dom.window.location.hash === '', 'the fragment is removed from the address bar')
  const plain = new JSDOM(patched, {
    url: 'http://127.0.0.1:8080/',
    runScripts: 'dangerously',
  })
  ok(plain.window.sessionStorage.getItem('basalt.key') === null,
    'without a fragment nothing is written')

  /* --- reversible --- */
  ok(await removeMonitorKeyPrefill({ configPath }) === true &&
     readFileSync(indexPath, 'utf8') === original,
    'removal restores the original page')
  ok(await removeMonitorKeyPrefill({ configPath }) === false, 'removing twice is a no-op')
  ok(await ensureMonitorKeyPrefill({ configPath: join(dir, 'missing', 'basalt_config.json') }) === false,
    'a missing install is ignored, not an error')

  /* --- plugin load installs it only when a key is configured --- */
  function fakeCtx(routes) {
    return {
      tools: { register: () => () => {} },
      systemPrompt: { section: () => () => {} },
      logger: { warn: () => {}, info: () => {} },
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
          cb({
            llm: {
              registerAdapter: () => ({ dispose() {} }),
              registerConfigurableProviders: () => ({ dispose() {} }),
            },
            effect: (fn) => fn(),
          })
        }
      },
    }
  }

  const routes = new Map()
  await apply(fakeCtx(routes), {
    endpoint: 'http://127.0.0.1:1', configPath, startScript, apiKey: 'test-key',
  })
  ok(readFileSync(indexPath, 'utf8').includes('dsh-plugin-basalt:monitor-key-prefill'),
    'apply installs the prefill when apiKey is set')

  /* --- the snapshot carries the key for the monitor URL --- */
  function callRoute(path) {
    return new Promise((resolve) => {
      const res = {
        code: 0,
        headers: {},
        writeHead(c, h) { this.code = c; this.headers = h || {} },
        end(text) { resolve({ status: this.code, body: String(text ?? '') }) },
      }
      routes.get(path).handler({ method: 'GET' }, res)
    })
  }
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const u = String(url)
    const json = (o) => new Response(JSON.stringify(o), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
    if (u.endsWith('/health')) return json({ status: 'ok', loaded: true, model: 'm', api_key: true })
    if (u.endsWith('/v1/status')) return json({ loaded: true, model: 'm', models: [] })
    return json({})
  }
  try {
    const res = await callRoute('/plugin-basalt/snapshot')
    const snap = JSON.parse(res.body)
    ok(res.status === 200 && snap.reachable === true, 'the snapshot still answers with the normal report')
    ok(snap.apiKey === 'test-key', 'the snapshot carries the configured apiKey for the monitor URL')
  } finally {
    globalThis.fetch = realFetch
  }

  /* --- no key: nothing is installed and the snapshot has no key --- */
  const plainApp = join(dir, 'plain-app')
  mkdirSync(join(plainApp, 'serve', 'web'), { recursive: true })
  writeFileSync(join(plainApp, 'basalt_config.json'), '{"server":{"port":8080},"models":[]}', 'utf8')
  writeFileSync(join(plainApp, 'start-basalt.cmd'), '@echo off\r\n', 'utf8')
  writeFileSync(join(plainApp, 'serve', 'web', 'index.html'), original, 'utf8')
  const plainRoutes = new Map()
  await apply(fakeCtx(plainRoutes), {
    endpoint: 'http://127.0.0.1:1',
    configPath: join(plainApp, 'basalt_config.json'),
    startScript: join(plainApp, 'start-basalt.cmd'),
  })
  ok(readFileSync(join(plainApp, 'serve', 'web', 'index.html'), 'utf8') === original,
    'without an apiKey the monitor page is left untouched')

  /* --- the settings page puts the key in the fragment --- */
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  ok(client.includes("'#basalt-key=' + encodeURIComponent(snap.apiKey)"),
    'the settings page appends the key fragment to the monitor URL')
  ok(client.includes("window.open(monitorUrl, '_blank', 'noopener,noreferrer')"),
    'the monitor button still opens Basalt\'s own page')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures === 0
  ? '\ncheck-monitor-key: PASS — the monitor opens with the configured key pre-filled'
  : `\ncheck-monitor-key: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
