/* check-monitor-zh.mjs — the Chinese monitor is the original page, translated.
 *
 * zh.html must mirror Basalt's index.html structure and reference the same
 * app.css/app.js, so the layout is identical. A small runtime layer (zh-i18n.js)
 * translates the visible strings. This check compares the two pages and runs
 * the translation layer in jsdom against a real-ish DOM to catch untranslated
 * labels. It runs offline against the copies in this repo.
 */
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const zh = readFileSync(new URL('../zh.html', import.meta.url), 'utf8')
const i18n = readFileSync(new URL('../zh-i18n.js', import.meta.url), 'utf8')
const upstream = readFileSync('E:/AISpace/basalt/app/serve/web/index.html', 'utf8')

/* --- structure parity with the original page -------------------------- */
const ids = (s) => [...s.matchAll(/id="([^"]+)"/g)].map((m) => m[1]).sort()
const zhIds = ids(zh), upIds = ids(upstream)
const missing = upIds.filter((x) => !zhIds.includes(x))
ok(missing.length === 0, `the Chinese page keeps every original element id (missing: ${missing.join(',') || 'none'})`)
ok(zh.includes('class="top"') && zh.includes('class="hero"') && zh.includes('class="panel"') &&
   zh.includes('class="tail"') && zh.includes('class="pane logs"'),
  'the Chinese page keeps the original top/hero/panel/tail structure')
ok(zh.includes('/web/app.css') && zh.includes('/web/app.js') && zh.includes('/web/logs.js'),
  'the Chinese page loads the original stylesheet and scripts')
ok(zh.includes('zh-i18n.js'), 'the translation layer is loaded')
ok(zh.includes('<base href="/">'), 'a base href keeps app.js relative API paths working under /zh/')
ok(!zh.includes('href="web/') && !zh.includes('src="web/'), 'asset paths are absolute, not /zh/-relative')

/* --- translation coverage in jsdom ------------------------------------ */
const dom = new JSDOM(zh, { url: 'http://127.0.0.1:8080/zh/', runScripts: 'outside-only' })
const win = dom.window
win.eval(i18n)
const doc = win.document

ok(doc.title === 'Basalt 本地推理监控', `page title is Chinese (got: ${doc.title})`)
ok(doc.getElementById('unload').textContent === '卸载', 'the unload button is translated')
ok(doc.getElementById('state').textContent === '连接中', 'the connect state is translated')
ok(doc.getElementById('log-status').textContent === '连接中', 'the log status is translated')

/* simulate app.js injecting dynamic labels, then let the observer translate */
doc.getElementById('dec-k').textContent = 'Decode'
doc.getElementById('pre-k').innerHTML = 'Prefill<span>last request</span>'
doc.getElementById('tabs').innerHTML =
  '<button role="tab">Requests</button><button role="tab">Slots</button>' +
  '<button role="tab">Hardware</button><button role="tab">Logs</button>'
const tooltip = doc.createElement('div')
tooltip.title = 'Best 162.0 tok/s (r_1, 443 tokens, 12:30)'
doc.body.append(tooltip)
await new Promise((r) => setTimeout(r, 30))

ok(doc.getElementById('dec-k').textContent === '生成', 'dynamic "Decode" is translated')
ok(doc.getElementById('pre-k').textContent.includes('预填充'), 'dynamic "Prefill" is translated')
ok(doc.getElementById('pre-k').textContent.includes('最近请求'), '"last request" phrase is translated')
const tabs = [...doc.querySelectorAll('#tabs button')].map((b) => b.textContent)
ok(tabs.join('/') === '请求/槽位/硬件/日志', `dynamic tab labels are translated (got: ${tabs.join('/')})`)
ok(tooltip.title.includes('最佳 162.0 tok/s'), `tooltip phrase is translated (got: ${tooltip.title})`)

/* more labels that app.js injects at runtime */
const more = doc.createElement('div')
more.innerHTML =
  '<span>Thinking</span><span>Decoding</span><span>Running</span><span>Weights</span>' +
  '<span>Cache hit</span><span>Queue empty · no request is waiting</span><span>No GPU readings.</span>' +
  '<span>Load failed</span><span>RAM bandwidth</span><span>Tokens written</span>' +
  '<span>Drafting</span><span>Expert lookups</span><span>Draft 1.8</span>' +
  '<button>Requests<span>3 queued</span></button>'
doc.body.append(more)
await new Promise((r) => setTimeout(r, 30))
const moreText = more.textContent
ok(!/\b(Thinking|Decoding|Running|Weights|Load failed|RAM bandwidth|Tokens written|No GPU readings|Drafting|Expert lookups|Draft 1\.8)\b/.test(moreText),
  `runtime-injected labels are translated (got: ${moreText})`)
ok(moreText.includes('缓存命中') && moreText.includes('队列为空') && moreText.includes('无显卡读数') &&
   moreText.includes('草稿生成') && moreText.includes('专家查找') && moreText.includes('草稿 1.8'),
  'the newly injected labels use Chinese')

/* things that must NOT be translated */
const host = doc.createElement('span')
host.textContent = 'qwen4-35b-a3b'
doc.body.append(host)
const path = doc.createElement('span')
path.textContent = 'E:/AISpace/basalt/app'
doc.body.append(path)
await new Promise((r) => setTimeout(r, 20))
ok(host.textContent === 'qwen4-35b-a3b' && path.textContent === 'E:/AISpace/basalt/app',
  'model ids and paths are left untouched')

console.log(failures === 0
  ? '\ncheck-monitor-zh: PASS — Chinese page mirrors the original and translates its strings'
  : `\ncheck-monitor-zh: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)