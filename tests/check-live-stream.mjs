/* check-live-stream.mjs — the settings page's live Basalt state stream.
 *
 * Basalt's own web page reads /api/state/stream (SSE) for sub-second loading
 * progress. The DSH client cannot call 127.0.0.1:8080 directly (different
 * origin), so the plugin must proxy that stream through a Host route and turn
 * the `event: state` frames into a small progress UI. This check pins that
 * wiring; the live API itself is not available in every test environment.
 */
import { readFileSync } from 'node:fs'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/* --- Host routes ------------------------------------------------------- */
ok(host.includes("path: routePath") &&
   host.includes("registerEventProxy('/plugin-basalt/state-stream', '/api/state/stream'"),
  'a Host route proxies Basalt state to the settings page')
ok(host.includes('fetch(`${cfg.endpoint}${upstreamPath}`') &&
   host.includes("Accept: 'text/event-stream'"),
  'the route fetches Basalt state stream from the configured endpoint')
ok(host.includes("registerEventProxy('/plugin-basalt/logs-stream', '/api/logs/stream'"),
  'a second Host route proxies Basalt logs')
ok(host.includes("'Content-Type': 'text/event-stream; charset=utf-8'") &&
   host.includes("'Cache-Control': 'no-cache, no-transform'"),
  'the route sends SSE headers without caching or transformation')
ok(host.includes("event: plugin-error"),
  'upstream failures are reported as an SSE error event instead of a blank page')
ok(host.includes("if (!res.write(chunk)) await once(res, 'drain')"),
  'the proxy respects backpressure for the large state snapshots')
ok(host.includes("req.on('close', abort)") && host.includes("req.off('close', abort)"),
  'the upstream fetch is aborted when the browser disconnects')

/* --- Client consumption ------------------------------------------------ */
ok(client.includes("new EventSource('/plugin-basalt/state-stream')"),
  'the client opens the proxied state stream')
ok(client.includes("addEventListener('state', onState)") &&
   client.includes('JSON.parse(e.data)'),
  'the client parses Basalt state frames')
ok(client.includes("livePercent = liveLoad && Number.isFinite(liveLoad.percent)") &&
   client.includes("liveGiB = liveLoad && Number.isFinite(liveLoad.gib)"),
  'the client reads percent and GiB only when the engine actually reports them')
ok(client.includes("currentLiveState === 'loading'") && client.includes("style: S.bar"),
  'a progress bar is shown only while the engine is loading')
ok(client.includes("t('live', 'weights')"),
  'an indeterminate loading state says it is preparing weights, without a fake percent')
ok(client.includes("window.open(monitorUrl, '_blank', 'noopener,noreferrer')"),
  'a button opens Basalt\'s own monitor page for the full detail')
ok(client.includes("liveError\n            ? h('div'"),
  'a broken stream is reported without hiding the rest of the page')

/* --- richer live activity and logs ------------------------------------- */
ok(client.includes("new EventSource('/plugin-basalt/logs-stream')") &&
   client.includes("addEventListener('logs', onLogs)"),
  'the client opens the proxied Basalt log stream')
ok(client.includes("activeSlots") && client.includes("slotInfo") &&
   client.includes("t('live', 'slot')"),
  'the live block shows busy slots and per-slot progress')
ok(client.includes("t('live', 'recent')") && client.includes("data.requests.slice(0, 5)"),
  'the live block shows the recent requests tail')
ok(client.includes("t('live', 'logsShow')") && client.includes("role: 'log'"),
  'the log tail is a collapsible log region')

/* --- Locale keys ------------------------------------------------------- */
const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))
for (const k of ['title', 'state', 'loading', 'weights', 'gib', 'open', 'error', 'aria']) {
  ok(en.live && zh.live && en.live[k] && zh.live[k], `live.${k} is translated in both locales`)
}

console.log(failures === 0
  ? '\ncheck-live-stream: PASS — Basalt live state is proxied and shown honestly'
  : `\ncheck-live-stream: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)