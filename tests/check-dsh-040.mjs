/* check-dsh-040.mjs — the DSH 0.4 adapter contract additions.
 *
 * 0.4 requires attributionHeaders() (public User-Agent) on every provider HTTP
 * request, imageRequestTarget with maxImageBytes + imageTargetBytes, and
 * disjoint TokenUsage counts (cached hits subtracted out of inputTokens).
 */
import { BasaltAdapter, attributionHeaders } from '../provider.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const headers = attributionHeaders()
ok(headers && typeof headers['user-agent'] === 'string' && /^deepseek-harness\//.test(headers['user-agent']),
  `attributionHeaders returns a public DSH User-Agent (got: ${headers['user-agent']})`)
ok(!/C:\\Users|E:\\AISpace|sk-|ghp_/.test(headers['user-agent']),
  'the User-Agent contains no path or secret')

const adapter = new BasaltAdapter({ endpoint: 'http://127.0.0.1:8080', model: 'm' })

const target = adapter.imageRequestTarget('basalt', 'm', { width: 1000, height: 800, bytes: 1500000 })
ok(target.maxImageBytes === 1500000 && target.imageTargetBytes === 1500000 &&
   target.width === 1000 && target.height === 800,
  `imageRequestTarget returns maxImageBytes and imageTargetBytes (got: ${JSON.stringify(target)})`)

const sse = 'data: ' + JSON.stringify({
  choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120,
    prompt_tokens_details: { cached_tokens: 60 }, completion_tokens_details: { reasoning_tokens: 5 } },
}) + '\n\n'
const realFetch = globalThis.fetch
let seenHeaders = null
globalThis.fetch = async (_url, init) => {
  seenHeaders = init.headers
  return new Response(sse, { status: 200 })
}
const chunks = []
try {
  for await (const c of adapter.stream({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })) chunks.push(c)
} finally { globalThis.fetch = realFetch }
const usage = chunks.find((c) => c.type === 'usage')
ok(seenHeaders && seenHeaders['user-agent'] === headers['user-agent'],
  'the stream request carries the attribution User-Agent header')
ok(usage && usage.usage.inputTokens === 40 && usage.usage.cacheReadTokens === 60 &&
   usage.usage.outputTokens === 20 && usage.usage.totalTokens === 120 &&
   usage.usage.reasoningTokens === 5,
  `usage counts are disjoint (got: ${JSON.stringify(usage?.usage)})`)

console.log(failures === 0
  ? '\ncheck-dsh-040: PASS — 0.4 attribution, image target and disjoint usage contracts'
  : `\ncheck-dsh-040: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
