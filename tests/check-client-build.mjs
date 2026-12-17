/* check-client-build.mjs — client.js must match a fresh build of ui/ + locale/.
 *
 * The browser bundle is generated (scripts/build-client.mjs) from the small
 * source parts in ui/ and the two locale JSON files. Editing the generated
 * client.js directly, or editing a source without rebuilding, would silently
 * drift; this check compares the committed file with a fresh build.
 */
import { readFileSync, existsSync } from 'node:fs'
import { buildClientText } from '../scripts/build-client.mjs'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

for (const part of ['ui/helpers.js', 'ui/styles.js', 'ui/net.js', 'ui/page.js', 'ui/apply.js', 'scripts/build-client.mjs']) {
  ok(existsSync(new URL('../' + part, import.meta.url)), `source part exists: ${part}`)
}

const built = buildClientText()
const actual = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
ok(built === actual, 'client.js equals a fresh build of ui/*.js and locale/*.json')
if (built !== actual) {
  const a = actual.split('\n'); const b = built.split('\n')
  const n = Math.max(a.length, b.length)
  let shown = 0
  for (let i = 0; i < n && shown < 3; i++) {
    if (a[i] !== b[i]) { console.log(`  first diff line ${i + 1}:\n    client: ${String(a[i]).slice(0, 120)}\n    build : ${String(b[i]).slice(0, 120)}`); shown++ }
  }
}
ok(actual.includes('GENERATED FILE'), 'client.js names itself as generated')
ok(actual.includes('generated from locale/*.json'), 'the dictionaries come from locale/*.json')

console.log(failures === 0
  ? '\ncheck-client-build: PASS — client.js is in sync with ui/ and locale/'
  : `\ncheck-client-build: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)