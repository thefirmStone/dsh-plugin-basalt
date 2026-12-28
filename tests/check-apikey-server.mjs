/* check-apikey-server.mjs — the plugin against a real HTTP server, keyed and
 * unkeyed. The other apiKey checks mock fetch; this one runs the plugin's own
 * request(), SSE proxy, snapshot and provider adapter against a fake Basalt
 * that enforces (or ignores) Authorization exactly like the real server.
 *
 * Four combinations:
 *   1. keyed server   + key configured     -> everything works
 *   2. unkeyed server + no key             -> everything works, no auth header
 *   3. unkeyed server + key configured     -> works (the header is ignored)
 *   4. keyed server   + no key configured  -> graceful 401, no crash
 */
import http from 'node:http'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { BasaltAdapter } from '../provider.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const temp = mkdtempSync(join(tmpdir(), 'basalt-apikey-server-'))
const app = join(temp, 'app')
mkdirSync(join(app, 'serve', 'web'), { recursive: true })
writeFileSync(join(app, 'serve', 'web', 'index.html'), '<!doctype html>\n<html><head></head><body></body></html>\n', 'utf8')
const configPath = join(app, 'basalt_config.json')
const startScript = join(app, 'start-basalt.cmd')
writeFileSync(configPath, JSON.stringify({ server: { port: 8080 }, models: [] }), 'utf8')
writeFileSync(startScript, '@echo off\r\nbin\\basalt.exe serve --config basalt_config.json --api-key-file api_key.txt\r\n', 'utf8')

const KEY = 'test-key-123'
const sse = 'data: ' + JSON.stringify({
  choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
}) + '\n\n'

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

function startFakeBasalt(apiKey) {
  const seen = []
  const server = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    seen.push({ path, auth: req.headers.authorization || null })
    /* /health is open on the real server; every other route we use needs the
     * bearer token when the server runs with --api-key. */
    if (apiKey && path !== '/health') {
      const auth = req.headers.authorization || ''
      const given = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : ''
      if (given !== apiKey) {
        json(res, 401, { error: { type: 'authentication_error', message: 'missing or wrong API key' } })
        return
      }
    }
    if (path === '/health') {
      return json(res, 200, { status: 'ok', loaded: true, model: 'm', images: true, api_key: Boolean(apiKey) })
    }
    if (path === '/v1/status') {
      return json(res, 200, {
        loaded: true, model: 'm',
        models: [{ id: 'm', status: { value: 'loaded' }, meta: { n_ctx: 4096 }, architecture: { input_modalities: ['text'] } }],
        context: { native: 4096 },
      })
    }
    if (path === '/metrics') {
      return json(res, 200, { hardware: { gpus: [{ mem_used: 1, mem_total: 2 }] } })
    }
    if (path === '/v1/models') {
      return json(res, 200, { data: [{ id: 'm', status: { value: 'loaded' }, architecture: { input_modalities: ['text'] } }] })
    }
    if (path === '/props') {
      return json(res, 200, { model_alias: 'm', modalities: { vision: false } })
    }
    if (path === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end(sse)
      return
    }
    if (path === '/api/state/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end('event: state\ndata: {"state":"idle","load":null}\n\n')
      return
    }
    if (path === '/api/logs/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end('event: logs\ndata: {"lines":[]}\n\n')
      return
    }
    json(res, 404, { error: { message: 'not found' } })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }))
  })
}

function fakeCtx(routes, tools) {
  return {
    tools: { register: (t) => { tools?.set(t.name, t); return () => {} } },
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

function callRoute(routes, path, method = 'GET') {
  return new Promise((resolve) => {
    const res = {
      code: 0,
      headers: {},
      chunks: [],
      writeHead(c, h) { this.code = c; this.headers = h || {} },
      write(chunk) { this.chunks.push(String(chunk)); return true },
      end(text) { if (text !== undefined) this.chunks.push(String(text)); resolve({ status: this.code, chunks: this.chunks, text: this.chunks.join('') }) },
    }
    routes.get(path).handler({ method, on() {}, off() {} }, res)
  })
}

async function runCase({ label, serverKey, cfgKey }) {
  const { server, port, seen } = await startFakeBasalt(serverKey)
  try {
    const endpoint = `http://127.0.0.1:${port}`
    const routes = new Map()
    const tools = new Map()
    await apply(fakeCtx(routes, tools), { endpoint, apiKey: cfgKey, configPath, startScript })

    /* snapshot: statusReport + routeInfo */
    const snap = await callRoute(routes, '/plugin-basalt/snapshot')
    const snapJson = JSON.parse(snap.text)
    ok(snap.status === 200 && snapJson.reachable === true, `${label}: the snapshot reaches the server`)
    ok(snapJson.apiKey === (cfgKey || ''), `${label}: the snapshot reports the configured key state`)

    /* SSE proxies */
    const state = await callRoute(routes, '/plugin-basalt/state-stream')
    const logs = await callRoute(routes, '/plugin-basalt/logs-stream')

    /* provider adapter: listing, resolution, stream */
    const adapter = new BasaltAdapter({ endpoint, model: 'm', apiKey: cfgKey || '' })
    const models = await adapter.listModels('basalt')
    const resolved = await adapter.resolveModel('basalt', 'm')
    const chunks = []
    for await (const c of adapter.stream({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })) chunks.push(c)

    if (serverKey && cfgKey) {
      ok(state.text.includes('event: state'), `${label}: the state stream proxy forwards data`)
      ok(logs.text.includes('event: logs'), `${label}: the logs stream proxy forwards data`)
      ok(models.some((m) => m.id === 'm'), `${label}: the adapter lists the model`)
      ok(resolved.context && resolved.context.contextWindow === 4096, `${label}: the adapter resolves the context`)
      ok(chunks.some((c) => c.type === 'finish' && c.reason.kind === 'stop'), `${label}: the stream finishes normally`)
      const statusText = await tools.get('basalt_status').execute({}, {})
      ok(!statusText.includes('(401)') && !statusText.includes('apiKey'),
        `${label}: basalt_status reports a clean status`)
      ok(seen.every((r) => r.path === '/health' || r.auth === `Bearer ${cfgKey}`),
        `${label}: every non-health request carried the Bearer key`)
    } else if (!serverKey && !cfgKey) {
      ok(state.text.includes('event: state'), `${label}: the state stream proxy forwards data`)
      ok(logs.text.includes('event: logs'), `${label}: the logs stream proxy forwards data`)
      ok(models.some((m) => m.id === 'm'), `${label}: the adapter lists the model`)
      ok(chunks.some((c) => c.type === 'finish' && c.reason.kind === 'stop'), `${label}: the stream finishes normally`)
      ok(seen.every((r) => r.auth === null), `${label}: no request sent an Authorization header`)
    } else if (!serverKey && cfgKey) {
      ok(state.text.includes('event: state') && logs.text.includes('event: logs'),
        `${label}: the unkeyed server ignores the configured key on the streams`)
      ok(models.some((m) => m.id === 'm'), `${label}: listing works with a stale configured key`)
      ok(chunks.some((c) => c.type === 'finish' && c.reason.kind === 'stop'),
        `${label}: the stream works with a stale configured key`)
      ok(seen.filter((r) => r.path !== '/health').every((r) => r.auth === `Bearer ${cfgKey}`),
        `${label}: the configured key is still sent (and ignored by the server)`)
    } else {
      /* keyed server, no key configured: degrade with clear 401s, never crash */
      ok(snapJson.reachable === true && typeof snapJson.statusError === 'string' && snapJson.statusError.includes('401'),
        `${label}: the snapshot reports the 401 instead of pretending to be loaded`)
      ok(state.text.includes('event: plugin-error') && state.text.includes('"status":401'),
        `${label}: the state stream reports a plugin-error 401`)
      ok(state.text.includes('apiKey'), `${label}: the 401 stream message points at apiKey`)
      ok(logs.text.includes('event: plugin-error') && logs.text.includes('"status":401'),
        `${label}: the logs stream reports a plugin-error 401`)
      ok(Array.isArray(models), `${label}: listModels falls back without throwing`)
      ok(resolved && resolved.id === 'm', `${label}: resolveModel falls back without throwing`)
      ok(chunks.some((c) => c.type === 'finish' && c.reason.kind === 'error' &&
        c.reason.failure && c.reason.failure.status === 401),
        `${label}: the stream ends with a 401 error chunk instead of throwing`)
      const statusText = await tools.get('basalt_status').execute({}, {})
      ok(statusText.includes('(401)'), `${label}: basalt_status shows the refused data route`)
      ok(statusText.includes('apiKey'), `${label}: basalt_status hints at apiKey`)
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

try {
  await runCase({ label: 'keyed server + key', serverKey: KEY, cfgKey: KEY })
  await runCase({ label: 'unkeyed server + no key', serverKey: '', cfgKey: '' })
  await runCase({ label: 'unkeyed server + stale key', serverKey: '', cfgKey: KEY })
  await runCase({ label: 'keyed server + no key', serverKey: KEY, cfgKey: '' })

  /* The settings page must show the actual error text, not only the generic
   * "reconnecting" line (the 401 hint lives in that text). */
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  ok(client.includes("liveError === 'reconnecting' ? t('live', 'error') : liveError"),
    'the live block renders the actual error message')
  ok(client.includes("snap.statusError"), 'the status card renders statusError')
} finally {
  rmSync(temp, { recursive: true, force: true })
}

console.log(failures === 0
  ? '\ncheck-apikey-server: PASS — keyed and unkeyed servers both work, missing keys degrade cleanly'
  : `\ncheck-apikey-server: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
