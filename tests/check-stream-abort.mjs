/* check-stream-abort.mjs — stream() must never let an AbortError escape.
 *
 * The 2026-12-18 host crash was:
 *   dsh: fatal load failure: DOMException [AbortError]: This operation was aborted
 *     at Timeout._onTimeout (provider.js:664)   ← the request timeout aborted the fetch
 * The reader.read() in readStream() then rejected, and stream() only had a
 * `finally`, so the AbortError escaped the generator into the host. These
 * cases pin the terminal finish chunk instead of a thrown error.
 */
import { BasaltAdapter } from '../provider.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const realFetch = globalThis.fetch
const enc = new TextEncoder()
const SSE_OK = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'

function bodyFrom(parts) {
  return new ReadableStream({
    start(c) {
      for (const p of parts) {
        if (p instanceof Error) { c.error(p); return }
        else if (typeof p === 'function') p(c)
        else c.enqueue(enc.encode(p))
      }
      c.close()
    },
  })
}

async function collect(adapter, options) {
  const chunks = []
  let thrown = null
  try {
    for await (const c of adapter.stream({ model: 'm', messages: [{ role: 'user', content: 'x' }], ...options })) {
      chunks.push(c)
    }
  } catch (err) {
    thrown = err
  }
  return { chunks, thrown }
}

const finishes = (chunks) => chunks.filter((c) => c.type === 'finish')

/* --- 1. the real crash: the timeout timer aborts a hanging stream --------- */
{
  const adapter = new BasaltAdapter({ endpoint: 'http://127.0.0.1:1', requestTimeoutMs: 40, model: 'm' })
  /* Like a real fetch, aborting the request signal errors the body reader. */
  globalThis.fetch = async (url, init) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(SSE_OK))
      init.signal.addEventListener('abort', () => c.error(new DOMException('This operation was aborted', 'AbortError')))
    },
  }), { status: 200 })
  const { chunks, thrown } = await collect(adapter, {})
  globalThis.fetch = realFetch
  ok(thrown === null, 'a timed-out stream does not throw out of stream()')
  const fin = finishes(chunks)
  ok(fin.length === 1 && fin[0].reason.kind === 'error' && fin[0].reason.failure.code === 'TIMEOUT',
    `the timeout ends with one error/TIMEOUT finish chunk (got: ${JSON.stringify(fin[0]?.reason)})`)
  ok(chunks.some((c) => c.type === 'text-delta' && c.text === 'hi'),
    'the text received before the timeout is still delivered')
}

/* --- 2. caller abort: aborted kind, ABORTED code -------------------------- */
{
  const ac = new AbortController()
  const adapter = new BasaltAdapter({ endpoint: 'http://127.0.0.1:1', requestTimeoutMs: 600000, model: 'm' })
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(c) { ac.signal.addEventListener('abort', () => c.error(new DOMException('This operation was aborted', 'AbortError'))) },
  }), { status: 200 })
  const pending = collect(adapter, { signal: ac.signal })
  setTimeout(() => ac.abort(), 20)
  const { chunks, thrown } = await pending
  globalThis.fetch = realFetch
  ok(thrown === null, 'a caller-aborted stream does not throw out of stream()')
  const fin = finishes(chunks)
  ok(fin.length === 1 && fin[0].reason.kind === 'aborted' && fin[0].reason.failure.code === 'ABORTED',
    `a caller abort ends with one aborted/ABORTED finish chunk (got: ${JSON.stringify(fin[0]?.reason)})`)
}

/* --- 3. a mid-stream read error: error/STREAM_ERROR ----------------------- */
{
  const adapter = new BasaltAdapter({ endpoint: 'http://127.0.0.1:1', requestTimeoutMs: 600000, model: 'm' })
  globalThis.fetch = async () => new Response(bodyFrom([SSE_OK, new Error('boom')]), { status: 200 })
  const { chunks, thrown } = await collect(adapter, {})
  globalThis.fetch = realFetch
  ok(thrown === null, 'a mid-stream read error does not throw out of stream()')
  const fin = finishes(chunks)
  ok(fin.length === 1 && fin[0].reason.kind === 'error' && fin[0].reason.failure.code === 'STREAM_ERROR',
    `a read error ends with one error/STREAM_ERROR finish chunk (got: ${JSON.stringify(fin[0]?.reason)})`)
}

/* --- 4. the normal path still finishes once with stop --------------------- */
{
  const adapter = new BasaltAdapter({ endpoint: 'http://127.0.0.1:1', requestTimeoutMs: 600000, model: 'm' })
  globalThis.fetch = async () => new Response(bodyFrom([
    'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\n',
    'data: [DONE]\n\n',
  ]), { status: 200 })
  const { chunks, thrown } = await collect(adapter, {})
  globalThis.fetch = realFetch
  const fin = finishes(chunks)
  ok(thrown === null && fin.length === 1 && fin[0].reason.kind === 'stop',
    'a normal stream still ends with exactly one stop finish chunk')
}

console.log(failures === 0
  ? '\ncheck-stream-abort: PASS — AbortError and stream read errors become terminal finish chunks'
  : `\ncheck-stream-abort: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
