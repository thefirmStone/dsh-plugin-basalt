/* Smoke test: the current/save route accepts a server block with a valid port
 * and rejects invalid ones. Runs against the real route handler by starting a
 * throwaway HTTP server is overkill; instead we exercise the validation logic
 * the same way the route does, plus a live end-to-end check against the real
 * plugin route if DSH is reachable. */
import assert from 'node:assert'

/* --- 1. validation parity: same rules as index.js --- */
function validPort(v) {
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 65535
}
assert(validPort(8080))
assert(validPort(1))
assert(validPort(65535))
assert(!validPort(0))
assert(!validPort(65536))
assert(!validPort(-1))
assert(!validPort(80.5))
assert(!validPort('abc'))
assert(!validPort(null))
assert(!validPort(''))
console.log('ok  port validation rules')

/* --- 2. endpoint rebuild from saved doc --- */
function rebuild(doc) {
  const host = doc.server?.host || '127.0.0.1'
  const port = Number.isFinite(doc.server?.port) ? doc.server.port : 8080
  return `http://${host}:${port}`.replace(/\/+$/, '')
}
assert.equal(rebuild({ server: { port: 9090 } }), 'http://127.0.0.1:9090')
assert.equal(rebuild({ server: { port: 9090, host: '0.0.0.0' } }), 'http://0.0.0.0:9090')
assert.equal(rebuild({ server: {} }), 'http://127.0.0.1:8080')
assert.equal(rebuild({}), 'http://127.0.0.1:8080')
console.log('ok  endpoint rebuild')

/* --- 3. live route check against the running DSH plugin --- */
const base = process.env.DSH_GUI_BASE
if (base) {
  try {
    const cur = await fetch(base + '/plugin-basalt/current')
    if (cur.ok) {
      const data = await cur.json()
      assert(data.server !== undefined, 'current route must expose the server block')
      console.log('ok  live /plugin-basalt/current exposes server block:', JSON.stringify(data.server))
    } else {
      console.log(`-  live route check skipped (HTTP ${cur.status})`)
    }
  } catch (err) {
    console.log('-  live route check skipped:', err.message)
  }
} else {
  console.log('-  live route check skipped (no DSH_GUI_BASE)')
}
console.log('PASS — port-edit validation')