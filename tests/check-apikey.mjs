/* check-apikey.mjs — keyed and unkeyed Basalt servers.
 *
 * The server can run with --api-key. Every request the plugin makes must send
 * `Authorization: Bearer <apiKey>` only when a key is configured, and none at
 * all when it is not. The SSE proxy that feeds the live status and log views
 * used to omit the header, so the settings page showed nothing but HTTP 401.
 * This pins both cases on the wire through the real route handler with fetch
 * mocked, plus the 401 message the UI surfaces.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { BasaltAdapter } from '../provider.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const dir = mkdtempSync(join(tmpdir(), 'basalt-apikey-'))
const configPath = join(dir, 'basalt_config.json')
const startScript = join(dir, 'start-basalt.cmd')
writeFileSync(configPath, JSON.stringify({
  server: { port: 8080, host: '127.0.0.1' },
  models: [{ model: 'a.basalt', alias: 'm', kv: 'int8' }],
}), 'utf8')
writeFileSync(startScript, '@echo off\r\nbin\\basalt.exe serve\r\n', 'utf8')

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

async function openStream(routes, path) {
  const route = routes.get(path)
  ok(!!route && typeof route.handler === 'function', `${path} is registered`)
  const res = {
    code: 0,
    headers: {},
    chunks: [],
    ended: false,
    writeHead(c, h) { this.code = c; this.headers = h || {}; return this },
    write(chunk) { this.chunks.push(String(chunk)); return true },
    end() { this.ended = true },
  }
  const req = { method: 'GET', on() {}, off() {} }
  await route.handler(req, res)
  return res
}

function sseOk() {
  return {
    ok: true,
    status: 200,
    body: { getReader: () => ({ read: async () => ({ done: true, value: undefined }) }) },
  }
}

async function withMockFetch(impl, fn) {
  const real = globalThis.fetch
  globalThis.fetch = impl
  try { return await fn() } finally { globalThis.fetch = real }
}

try {
  /* --- keyed server: whitespace around the key is trimmed before sending --- */
  const routesKeyed = new Map()
  await apply(fakeCtx(routesKeyed), {
    endpoint: 'http://127.0.0.1:1', configPath, startScript, apiKey: '  test-key-123  ',
  })
  let seen = []
  await withMockFetch(async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers || {} })
    return sseOk()
  }, async () => {
    const res = await openStream(routesKeyed, '/plugin-basalt/state-stream')
    ok(res.code === 200 && /text\/event-stream/.test(res.headers['Content-Type'] || ''),
      'the keyed state stream still opens an SSE response')
  })
  ok(seen.length === 1 && seen[0].url === 'http://127.0.0.1:1/api/state/stream',
    `the proxy calls the upstream state stream (got: ${seen[0]?.url})`)
  const h = seen[0]?.headers || {}
  ok(h.Authorization === 'Bearer test-key-123', 'a configured apiKey is trimmed and sent as a Bearer token')
  ok(h.Accept === 'text/event-stream', 'the proxy asks for the event stream')
  ok(typeof h['user-agent'] === 'string' && /^deepseek-harness\//.test(h['user-agent']),
    'the proxy carries the DSH attribution User-Agent')

  seen = []
  await withMockFetch(async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers || {} })
    return sseOk()
  }, async () => { await openStream(routesKeyed, '/plugin-basalt/logs-stream') })
  ok(seen[0]?.url === 'http://127.0.0.1:1/api/logs/stream' &&
     seen[0]?.headers?.Authorization === 'Bearer test-key-123',
    'the logs stream proxy sends the same key')

  /* --- unkeyed server: no Authorization header at all --- */
  const routesPlain = new Map()
  await apply(fakeCtx(routesPlain), { endpoint: 'http://127.0.0.1:1', configPath, startScript })
  seen = []
  await withMockFetch(async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers || {} })
    return sseOk()
  }, async () => { await openStream(routesPlain, '/plugin-basalt/state-stream') })
  ok(seen.length === 1 && !('Authorization' in seen[0].headers),
    'without an apiKey no Authorization header is sent at all')
  ok(/^deepseek-harness\//.test(seen[0]?.headers?.['user-agent'] || ''),
    'the unkeyed proxy still carries attribution')

  /* --- a non-string key must not become "Bearer undefined" --- */
  const routesBad = new Map()
  await apply(fakeCtx(routesBad), {
    endpoint: 'http://127.0.0.1:1', configPath, startScript, apiKey: 12345,
  })
  seen = []
  await withMockFetch(async (url, init) => {
    seen.push({ headers: init?.headers || {} })
    return sseOk()
  }, async () => { await openStream(routesBad, '/plugin-basalt/state-stream') })
  ok(seen.length === 1 && !('Authorization' in seen[0].headers),
    'a non-string apiKey is ignored rather than serialized')

  /* --- an upstream 401 becomes an actionable plugin-error frame --- */
  await withMockFetch(async () => ({ ok: false, status: 401, body: null }), async () => {
    const res = await openStream(routesPlain, '/plugin-basalt/state-stream')
    const frame = res.chunks.join('')
    ok(/event: plugin-error/.test(frame) && /"status":401/.test(frame),
      'an upstream 401 becomes a plugin-error frame with status 401')
    ok(/apiKey/.test(frame), 'the 401 frame tells the user to check apiKey')
  })

  /* --- provider adapter: every request path carries the key, and only then --- */
  const sse = 'data: ' + JSON.stringify({
    choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }],
  }) + '\n\n'
  const keyed = new BasaltAdapter({ endpoint: 'http://127.0.0.1:1', model: 'm', apiKey: 'test-key-123' })
  seen = []
  await withMockFetch(async (url, init) => {
    const u = String(url)
    seen.push({ url: u, headers: init?.headers || {} })
    if (u.endsWith('/v1/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'm', status: { value: 'loaded' } }] }), { status: 200 })
    }
    if (u.endsWith('/v1/status')) return new Response(JSON.stringify({ models: [] }), { status: 200 })
    if (u.endsWith('/props')) return new Response(JSON.stringify({ model_alias: 'm' }), { status: 200 })
    if (u.endsWith('/v1/chat/completions')) return new Response(sse, { status: 200 })
    return new Response('{}', { status: 404 })
  }, async () => {
    await keyed.listModels('basalt')
    await keyed.resolveModel('basalt', 'm')
    for await (const _chunk of keyed.stream({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })) {
      /* drain */
    }
  })
  for (const suffix of ['/v1/models', '/v1/status', '/props', '/v1/chat/completions']) {
    ok(seen.some((r) => r.url.endsWith(suffix)), `the adapter called ${suffix}`)
  }
  ok(seen.length >= 4 && seen.every((r) => r.headers.Authorization === 'Bearer test-key-123'),
    `every adapter request sends the Bearer key (${seen.length} requests)`)
  ok(seen.every((r) => /^deepseek-harness\//.test(r.headers['user-agent'] || '')),
    'every adapter request carries the attribution User-Agent')

  const plain = new BasaltAdapter({ endpoint: 'http://127.0.0.1:1', model: 'm' })
  seen = []
  await withMockFetch(async (url) => {
    seen.push({ url: String(url) })
    return new Response(JSON.stringify({ data: [], models: [] }), { status: 200 })
  }, async () => {
    await plain.listModels('basalt')
    await plain.props()
  })
  ok(seen.length >= 2 && seen.every((r) => !('Authorization' in r)), 'unkeyed adapter requests send no Authorization header')

  /* --- static: the SSE proxy is where the header lives --- */
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const proxy = src.slice(
    src.indexOf('const registerEventProxy'),
    src.indexOf("registerEventProxy('/plugin-basalt/state-stream'"),
  )
  ok(proxy.includes('...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {})'),
    'the SSE proxy adds Authorization only when a key is configured')
  ok(proxy.includes('...attributionHeaders()'), 'the SSE proxy carries the attribution header')
  ok(src.includes("cfg.apiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : ''"),
    'normalizeConfig trims the key and ignores non-strings')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures === 0
  ? '\ncheck-apikey: PASS — keyed and unkeyed servers both reach the live streams'
  : `\ncheck-apikey: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
