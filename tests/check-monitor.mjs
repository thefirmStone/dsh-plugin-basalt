/* check-monitor.mjs — the plugin's Chinese monitor page.
 *
 * The page is a wrapper around Basalt's own monitoring data: it is served by
 * the plugin's Host route so it can reach the same authenticated routes the
 * settings page uses (snapshot, state stream, logs stream) without a second
 * implementation. This check pins the route, the file, and the entry button.
 */
import { readFileSync, existsSync } from 'node:fs'
import { JSDOM } from 'jsdom'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const root = new URL('../', import.meta.url)
const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const page = readFileSync(new URL('../ui/page.js', import.meta.url), 'utf8')
const htmlPath = new URL('../monitor.html', import.meta.url)
ok(existsSync(htmlPath), 'monitor.html exists in the bundle')
const html = existsSync(htmlPath) ? readFileSync(htmlPath, 'utf8') : ''
const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))

/* --- Host route -------------------------------------------------------- */
ok(host.includes("path: '/plugin-basalt/monitor'") &&
   host.includes("'text/html; charset=utf-8'"),
  'a Host route serves the Chinese monitor page as HTML')
ok(host.includes("readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'monitor.html')"),
  'the route reads monitor.html from the bundle directory')
ok(host.includes("req.method === 'HEAD' ? undefined : html"),
  'HEAD answers without a body')

/* --- page -------------------------------------------------------------- */
ok(html.includes('<title>Basalt 本地推理监控</title>'), 'the page title is Chinese')
ok(html.includes('lang="zh"'), 'the document language is zh')
ok(html.includes('/plugin-basalt/snapshot') &&
   html.includes('/plugin-basalt/state-stream') &&
   html.includes('/plugin-basalt/logs-stream'),
  'the page consumes the plugin own snapshot, state stream and logs stream routes')
ok(!html.includes('/api/state/stream') && !html.includes('/api/logs/stream'),
  'the page never calls Basalt directly; it goes through the plugin routes')
ok(!html.includes('http://') && !html.includes('https://'),
  'the page has no hard-coded engine URL (the native link is filled from the snapshot)')
ok(html.includes('const esc = ') && html.includes('replace(/[&<>"\']/g'),
  'all values rendered into HTML are escaped')
ok(html.includes("addEventListener('state'") && html.includes("addEventListener('logs'"),
  'the page subscribes to both SSE streams')
ok(html.includes('setInterval(loadSnapshot, 8000'),
  'the page polls the snapshot as a fallback')
ok(html.includes('打开原文监控页'),
  'the page keeps a link to the original English monitor')

/* --- entry point ------------------------------------------------------- */
ok(page.includes("window.open('/plugin-basalt/monitor', '_blank', 'noopener,noreferrer')"),
  'the settings page opens the Chinese monitor page in a new tab')
ok(en.live && en.live.openZh && zh.live && zh.live.openZh, 'live.openZh is translated in both locales')

/* --- real render in jsdom with mocked plugin routes -------------------- */
const snapshot = {
  reachable: true,
  endpoint: 'http://127.0.0.1:8080',
  model: 'qwen4-35b-a3b',
  engine: 'basalt 1.2.3',
  context: 524288,
  uptimeSeconds: 3725,
  loading: false,
  loaded: true,
  conversationCache: 4096,
  vision: 'dynamic',
  structuredOutput: true,
  gpu: { name: 'RTX 5070 Ti', memUsed: 61234567890, memTotal: 87960960384, util: 42.5, temp: 61, power: 168 },
  ramUsed: 12345678900,
  ramTotal: 34000000000,
  cpuUtil: 12.4,
  expertSlots: 6229,
  kv: 'int8',
  spec: 8,
  quant: 'NVFP4',
  totals: { requests: 128, written: 2500000, prompt: 4000000 },
  machine: { gpu: { name: 'RTX 5070 Ti' } },
}
const stateFrame = {
  live: { state: 'generating', queued: 2, slots: { active: 3, total: 4, queue_depth: 2 },
    queue: [{ prompt_tokens: 1200, waited_s: 4 }], tok_s: 61.2, prefill_tok_s_mean: 162.0 },
  slots: [{ id: 0, is_processing: true, state: 'decoding', tok_s: 58.1, generated: 420, ctx_used: 201000, n_ctx: 524288 }],
  requests: [{ time: 1797496442, path: '/v1/chat/completions', output_tokens: 443, decode_tok_s: 52.3, ttft_s: 5.11 }],
}
const logsFrame = { lines: [{ id: 1, t: 1797496442, lvl: 'warn', msg: 'a warning line' }] }

const dom = new JSDOM(html, { url: 'http://localhost/plugin-basalt/monitor', runScripts: 'outside-only' })
const win = dom.window
win.fetch = async (url) => ({ ok: true, status: 200, json: async () => (url.includes('snapshot') ? snapshot : {}) })
const capturedState = { value: null }
const capturedLogs = { value: null }
win.EventSource = class {
  constructor(url) { this.url = url }
  addEventListener(type, cb) {
    if (this.url.includes('state-stream') && type === 'state') capturedState.value = cb
    if (this.url.includes('logs-stream') && type === 'logs') capturedLogs.value = cb
  }
  set onerror(_) {}
  close() {}
}
win.eval(html.split('<script>')[1].split('</script>')[0])
capturedState.value({ data: JSON.stringify(stateFrame) })
capturedLogs.value({ data: JSON.stringify(logsFrame) })
await new Promise((r) => setTimeout(r, 30))

const text = win.document.body.textContent
ok(text.includes('Basalt 本地推理监控'), 'rendered title is Chinese')
ok(text.includes('qwen4-35b-a3b') && text.includes('basalt 1.2.3'), 'rendered snapshot model and engine')
ok(text.includes('57.0 GiB') && text.includes('RTX 5070 Ti'), 'rendered GPU and VRAM from the metrics')
ok(text.includes('占用槽位') && text.includes('3 / 4'), 'rendered live slot occupancy')
ok(text.includes('61.2 tok/s'), 'rendered the live decode speed')
ok(text.includes('/v1/chat/completions'), 'rendered the recent requests')
ok(win.document.getElementById('native').href.includes('127.0.0.1:8080'),
  'the native monitor link is filled from the snapshot endpoint')
win.document.getElementById('logs-toggle').click()
await new Promise((r) => setTimeout(r, 10))
ok(win.document.body.textContent.includes('a warning line'), 'the log tail renders after expanding')

console.log(failures === 0
  ? '\ncheck-monitor: PASS — the Chinese monitor page is served and linked'
  : `\ncheck-monitor: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)