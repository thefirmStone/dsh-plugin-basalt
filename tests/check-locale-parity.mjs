/* check-locale-parity.mjs — the inline client dictionaries must stay in step
 * with locale/*.json.
 *
 * client.js keeps its own `en` / `zh` object literals (the same dictionaries it
 * exports in locale/*.json) and feeds them to the Client locale service. A key
 * added to one side and not the other makes `t()` fall back to returning the
 * raw key path, which renders as visible garbage like `current.startModeSilent`
 * on the page. This check catches that drift in both directions.
 *
 * The literals live inside the module-loader factory, so they are extracted
 * by brace matching and evaluated with `new Function` (their content is
 * authored, not user input).
 */
import { readFileSync } from 'node:fs'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** Extract the object literal assigned to `const NAME = { ... }` by brace
 *  matching, starting at the first occurrence. */
function extractObject(text, name) {
  const marker = `const ${name} = {`
  const start = text.indexOf(marker)
  if (start < 0) throw new Error(`no ${marker}`)
  let i = start + marker.length - 1
  let depth = 0
  let inStr = null
  let quote = ''
  for (; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      if (c === '\\') { i++; continue }          /* backslash escape */
      if (c === quote) {
        inStr = null
      }
      continue
    }
    if (c === '"' || c === "'" || c === '`') { inStr = true; quote = c; continue }
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) break }
  }
  /* include the opening `{` and the matching closing `}` so the slice is a
   * complete object literal, evaluable as `return ({ ... })`. */
  const body = text.slice(start + marker.length - 1, i + 1)
  return new Function(`return (${body})`)()
}

/** Flatten nested object to dot keys. */
function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object') flatten(v, key, out)
    else out[key] = String(v)
  }
  return out
}

function readJson(name) {
  return JSON.parse(readFileSync(new URL(`../locale/${name}.json`, import.meta.url), 'utf8'))
}

const enInline = flatten(extractObject(src, 'en'))
const zhInline = flatten(extractObject(src, 'zh'))
const enFile = flatten(readJson('en'))
const zhFile = flatten(readJson('zh'))

/* --- English: both directions ----------------------------------------- */
/* `meta.*` lives in the Host's locale file for the plugin card and the detail
 * document; the client never renders it, so it is not mirrored in the inline
 * dictionaries. Only UI keys are compared. */
const ui = (flat) => Object.keys(flat).filter((k) => !k.startsWith('meta.'))
const enOnlyInline = ui(enInline).filter((k) => !(k in enFile))
const enOnlyFile = ui(enFile).filter((k) => !(k in enInline))
ok(enOnlyInline.length === 0, `en: no keys only in client.js (${enOnlyInline.join(', ') || 'none'})`)
ok(enOnlyFile.length === 0, `en: no keys only in locale/en.json (${enOnlyFile.join(', ') || 'none'})`)
/* values too, so a reworded translation does not silently mismatch */
const enDiff = ui(enInline).filter((k) => enInline[k] !== enFile[k])
ok(enDiff.length === 0, `en: values match locale/en.json (${enDiff.join(', ') || 'none'})`)

/* --- Chinese: same ---------------------------------------------------- */
const zhOnlyInline = ui(zhInline).filter((k) => !(k in zhFile))
const zhOnlyFile = ui(zhFile).filter((k) => !(k in zhInline))
ok(zhOnlyInline.length === 0, `zh: no keys only in client.js (${zhOnlyInline.join(', ') || 'none'})`)
ok(zhOnlyFile.length === 0, `zh: no keys only in locale/zh.json (${zhOnlyFile.join(', ') || 'none'})`)
const zhDiff = ui(zhInline).filter((k) => zhInline[k] !== zhFile[k])
ok(zhDiff.length === 0, `zh: values match locale/zh.json (${zhDiff.join(', ') || 'none'})`)

/* --- the launch-mode keys specifically, the ones that drifted ---------- */
const launchKeys = ['startMode', 'startModeSilent', 'startModeWindow', 'startTitle', 'startModeHint', 'startLogNote']
for (const k of launchKeys) {
  ok(enInline[`current.${k}`] != null && zhInline[`current.${k}`] != null,
    `launch-mode key current.${k} present in both inline dictionaries`)
}

console.log(failures === 0
  ? '\ncheck-locale-parity: PASS — client dictionaries and locale/*.json agree'
  : `\ncheck-locale-parity: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)