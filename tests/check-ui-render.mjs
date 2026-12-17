/* check-ui-render.mjs — render the settings page (server render) so that a
 * syntax-level edit to the generated client.js cannot ship a broken component.
 *
 * It loads client.js exactly the way the browser does (window.__ModuleLoader__
 * .load), calls the exported apply() with a tiny slot/locale stub, and renders
 * the registered settings section to static HTML in English and Chinese. No
 * network is touched: the first render has no snapshot yet, which is also the
 * state a user sees while the page is connecting.
 */
import { JSDOM } from 'jsdom'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  runScripts: 'outside-only',
})
const win = dom.window
let captured = null
win.__ModuleLoader__ = { load(def) { captured = def } }
win.eval(readFileSync(new URL('../client.js', import.meta.url), 'utf8'))

ok(captured && captured.id === 'dsh-plugin-basalt', 'client.js registers the basalt module')
const exportsObj = captured.factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected external require: ${name}`)
})
ok(Array.isArray(exportsObj.inject) && exportsObj.inject.includes('slots') && exportsObj.inject.includes('locale'),
  'the module exports inject=[slots, locale] and apply()')
ok(typeof exportsObj.apply === 'function', 'apply() is exported')

const flatten = (obj, prefix = '', out = {}) => {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object') flatten(v, key, out)
    else out[key] = String(v)
  }
  return out
}
const en = flatten(JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8')))
const zh = flatten(JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8')))

/** Mount the exported plugin into a fake ctx and render the settings section. */
function renderPage(lang) {
  const dict = lang === 'zh' ? zh : en
  const registered = []
  const ctx = {
    locale: {
      bind: () => (key) => dict[key] ?? key,
      register: () => () => {},
    },
    slots: {
      inject: (_name, cb) => { cb(); return () => {} },
      register: (def, render) => { registered.push({ def, render }); return () => {} },
    },
    effect: (fn) => { const d = fn(); return d },
    get: () => undefined,
    systemPrompt: undefined,
  }
  exportsObj.apply(ctx)
  const section = registered.find((r) => r.def && r.def.name === 'settings.section')
  const icon = registered.find((r) => r.def && r.def.name === 'settings.section.icon')
  return { section, icon, registered }
}

let enOut, zhOut, enMounted, zhMounted
try {
  enMounted = renderPage('en')
  enOut = renderToStaticMarkup(enMounted.section.render({}))
  zhMounted = renderPage('zh')
  zhOut = renderToStaticMarkup(zhMounted.section.render({}))
  ok(true, 'the settings page renders in both languages without throwing')
} catch (err) {
  ok(false, `render threw: ${err && err.stack ? err.stack.split('\n').slice(0, 4).join(' | ') : err}`)
}

if (enOut) {
  ok(enMounted.section && enMounted.section.def.id === 'basalt', 'a settings.section with id basalt is registered')
  ok(enMounted.icon && enMounted.icon.def.id === 'basalt', 'the matching settings.section.icon is registered')
  ok(enOut.includes('Basalt local inference'), 'English title is rendered')
  ok(enOut.includes('Start server') || enOut.includes('Reachable'), 'the connection status / start action is rendered')
  ok(enOut.includes('Show terms and docs'), 'the glossary toggle is rendered')
  ok(enOut.includes('type="button"'), 'interactive controls render as buttons')
  ok(enOut.startsWith('<div'), 'the section renders a single root element')
}
if (zhOut) {
  ok(zhOut.includes('Basalt 本地推理'), 'Chinese title is rendered')
  ok(zhOut.includes('显示术语与文档'), 'Chinese glossary toggle is rendered')
}

console.log(failures === 0
  ? '\ncheck-ui-render: PASS — client.js mounts and renders (server render) in en + zh'
  : `\ncheck-ui-render: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)