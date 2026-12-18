/* check-monitor-zh.mjs — the Chinese page mounted under Basalt's own port (/zh/).
 *
 * Unlike the DSH-side monitor, this page is served by Basalt itself, so it must
 * read Basalt's native API directly (state stream, logs stream, /v1/status),
 * send the shared session API key, and render Chinese without depending on any
 * /plugin-basalt/* route. This check renders it in jsdom with mocked streams.
 */
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const html = readFileSync(new URL('../monitor-zh.html', import.meta.url), 'utf8')

/* --- static guarantees -------------------------------------------------- */
ok(html.includes('lang="zh"') && html.includes('Basalt 本地推理监控 · 中文'), 'Chinese document and title')
ok(html.includes('/api/state/stream') && html.includes('/api/logs/stream') && html.includes('/v1/status'),
  'the page reads Basalt native API routes directly')
ok(!html.includes('/plugin-basalt/'), 'the page has no DSH-side route dependency')
ok(!html.includes('new EventSource('), 'the page uses fetch streams, so an Authorization header can be sent')
ok(html.includes('sessionStorage.getItem(\'basalt.key\')') && html.includes('Authorization: `Bearer ${apiKey}`'),
  'the page shares the session API key and sends it as a bearer token')
ok(html.includes("replace(/[&<>\"']/g"), 'rendered values are HTML-escaped')
ok(html.includes('href="/"'), 'the page links back to the original monitor at /')

/* --- render with mocked Basalt streams ---------------------------------- */
const stateFrame = {
  engine: { model: 'qwen4-35b-a3b', version: 'basalt 1.2.3', context: 524288,
    kv: 'int8', spec: 8, quant: 'NVFP4', expert_slots: 6229, vram_free_mib: 4096 },
  live: { state: 'generating', queued: 2, slots: { active: 3, total: 4 },
    queue: [{ prompt_tokens: 1200, waited_s: 4 }], tok_s: 61.2, prefill_tok_s_mean: 162, load: {} },
  slots: [{ id: 0, is_processing: true, state: 'decoding', tok_s: 58.1,
    generated: 420, ctx_used: 201000, n_ctx: 524288 }],
  requests: [{ time: 1797496442, path: '/v1/chat/completions', output_tokens: 443, decode_tok_s: 52.3, ttft_s: 5.11 }],
  totals: { requests: 128, written: 2500000, prompt: 4000000 },
  hardware: { gpus: [{ name: 'RTX 5070 Ti', mem_used: 61234567890, mem_total: 87960960384,
    util: 42.5, temp: 61, power: 168 }], ram_used: 12345678900, ram_total: 34000000000, cpu: 12.4 },
  experts_map: { tier: [0, 0, 1, 0] },
  best: { decode: { tok_s: 55 }, prefill: { tok_s: 160 } },
  models: [{ id: 'qwen4-35b-a3b' }],
}
const logsFrame = { lines: [{ id: 1, t: 1797496442, lvl: 'warn', msg: 'a warning line' }], next: 1 }

const dom = new JSDOM(html, { url: 'http://127.0.0.1:8080/zh/', runScripts: 'outside-only' })
const win = dom.window
win.TextDecoder = TextDecoder
win.AbortController = AbortController
win.ReadableStream = ReadableStream

const seenHeaders = []
const sseBody = (frame) => new ReadableStream({
  start(c) { c.enqueue(new TextEncoder().encode(`data:${JSON.stringify(frame)}\n\n`)) },
})
win.fetch = async (url, opts) => {
  seenHeaders.push({ url, headers: (opts && opts.headers) || {} })
  if (url.includes('/v1/status')) {
    return { status: 200, ok: true, json: async () => ({ uptime_s: 3725, api_key: false }) }
  }
  if (url.includes('state/stream')) return { status: 200, ok: true, body: sseBody(stateFrame) }
  if (url.includes('logs/stream')) return { status: 200, ok: true, body: sseBody(logsFrame) }
  return { status: 404, ok: false }
}
win.sessionStorage.setItem('basalt.key', 'testkey')

win.eval(html.split('<script>')[1].split('</script>')[0])
await new Promise((r) => setTimeout(r, 60))

const text = win.document.body.textContent
ok(text.includes('qwen4-35b-a3b') && text.includes('basalt 1.2.3'), 'rendered model and engine from the state frame')
ok(text.includes('RTX 5070 Ti') && text.includes('57.0 GiB'), 'rendered GPU name and VRAM')
ok(text.includes('3 / 4') && text.includes('排队请求'), 'rendered live slot occupancy and queue')
ok(text.includes('61.2 tok/s'), 'rendered the live decode speed')
ok(text.includes('/v1/chat/completions'), 'rendered recent requests')
ok(text.includes('1 小时'), 'rendered uptime from /v1/status')
ok(seenHeaders.length >= 3 && seenHeaders.every((h) => (h.headers.Authorization || '').includes('testkey')),
  'all three API calls carry the shared bearer key')
win.document.getElementById('log-toggle').click()
await new Promise((r) => setTimeout(r, 20))
ok(win.document.body.textContent.includes('a warning line'), 'log tail renders after expanding')

console.log(failures === 0
  ? '\ncheck-monitor-zh: PASS — the /zh/ page renders Chinese from Basalt native API'
  : `\ncheck-monitor-zh: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)