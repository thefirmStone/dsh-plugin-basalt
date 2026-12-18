#!/usr/bin/env node
/**
 * Mount (or unmount) the Chinese monitor page under Basalt's own HTTP port.
 *
 * Basalt serves 8080 in-process from serve/handler.py. It has no /zh route and
 * its /web/ route only serves flat css/js/svg/png files, so a page written to
 * the web directory alone is not reachable. To get http://127.0.0.1:8080/zh/
 * this script does two things, both idempotent and reversible:
 *
 *   1. writes zh.html and zh-i18n.js into <appDir>/serve/web/ (the Chinese page
 *      reuses Basalt's own index.html structure and app.css, so it looks
 *      identical; zh-i18n.js translates the visible strings at runtime)
 *   2. adds one `/zh` branch to <appDir>/serve/handler.py, guarded by marker
 *      comments, keeping a backup of the original file for unmount
 *
 * Basalt must be restarted after mounting/unmounting: handler.py is loaded into
 * the running process at startup. Nothing here touches the plugin's own files.
 *
 *   node scripts/mount-zh.mjs --app-dir E:/AISpace/basalt/app
 *   node scripts/mount-zh.mjs --app-dir E:/AISpace/basalt/app --unmount
 */
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BEGIN = '# >>> dsh-plugin-basalt:zh-mount'
const END = '# <<< dsh-plugin-basalt:zh-mount'
const BACKUP_SUFFIX = '.dsh-zh-backup'
const ANCHOR = '            if path == "/api-monitor":'

const BLOCK = [
  '            ' + BEGIN,
  '            if path == "/zh":',
  '                try:',
  '                    _zh = (ROOT / "serve" / "web" / "zh.html").read_bytes()',
  '                    self.send_response(200)',
  '                    self.send_header("Content-Type", "text/html; charset=utf-8")',
  '                    self.send_header("Cache-Control", "no-cache")',
  '                    self.send_header("Content-Length", str(len(_zh)))',
  '                    self.end_headers()',
  '                    self.wfile.write(_zh)',
  '                except OSError:',
  '                    self._json(404, {"error": {"message": "not found"}})',
  '                return',
  '            ' + END,
  '',
].join('\n')

/** Apply the mount. Returns a status object; never throws for an already-mounted state. */
export function mountZh(appDir) {
  const webDir = join(appDir, 'serve', 'web')
  const handler = join(appDir, 'serve', 'handler.py')
  const zh = join(webDir, 'zh.html')
  const i18n = join(webDir, 'zh-i18n.js')
  if (!existsSync(handler)) throw new Error(`handler.py not found under ${appDir}`)
  if (!existsSync(webDir)) throw new Error(`serve/web directory not found under ${appDir}`)

  const alreadyMounted = readFileSync(handler, 'utf8').includes(BEGIN)
  const backup = handler + BACKUP_SUFFIX
  if (!existsSync(backup) && !alreadyMounted) {
    writeFileSync(backup, readFileSync(handler, 'utf8'), 'utf8')
  }

  /* The Chinese page reuses Basalt's own index.html structure and app.css, so
   * it stays visually identical. zh-i18n.js translates DOM strings at runtime. */
  writeFileSync(zh, readFileSync(join(PLUGIN_ROOT, 'zh.html'), 'utf8'), 'utf8')
  writeFileSync(i18n, readFileSync(join(PLUGIN_ROOT, 'zh-i18n.js'), 'utf8'), 'utf8')

  if (alreadyMounted) return { mounted: true, already: true, zh, i18n, handler, needsRestart: false }
  let py = readFileSync(handler, 'utf8')
  if (!py.includes(ANCHOR)) {
    throw new Error('the /api-monitor anchor is missing; this Basalt version may need a different patch')
  }
  py = py.replace(ANCHOR, BLOCK + ANCHOR)
  writeFileSync(handler, py, 'utf8')
  return { mounted: true, already: false, zh, i18n, handler, needsRestart: true }
}

/** Remove the patch and the page. Restores the saved original handler.py. */
export function unmountZh(appDir) {
  const handler = join(appDir, 'serve', 'handler.py')
  const zh = join(appDir, 'serve', 'web', 'zh.html')
  const i18n = join(appDir, 'serve', 'web', 'zh-i18n.js')
  const backup = handler + BACKUP_SUFFIX
  let removed = false
  if (existsSync(backup)) {
    writeFileSync(handler, readFileSync(backup, 'utf8'), 'utf8')
    rmSync(backup, { force: true })
    removed = true
  } else if (existsSync(handler) && readFileSync(handler, 'utf8').includes(BEGIN)) {
    const py = readFileSync(handler, 'utf8').replace(BLOCK, '')
    writeFileSync(handler, py, 'utf8')
    removed = true
  }
  if (existsSync(zh)) rmSync(zh, { force: true })
  if (existsSync(i18n)) rmSync(i18n, { force: true })
  return { unmounted: removed, handler, zh, i18n, needsRestart: removed }
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invoked) {
  const args = process.argv.slice(2)
  const appDir = (() => {
    const i = args.indexOf('--app-dir')
    return i >= 0 ? args[i + 1] : undefined
  })()
  if (!appDir) {
    console.error('usage: node scripts/mount-zh.mjs --app-dir <basalt app dir> [--unmount]')
    process.exit(2)
  }
  try {
    const result = args.includes('--unmount') ? unmountZh(appDir) : mountZh(appDir)
    console.log(JSON.stringify(result, null, 2))
    if (result.needsRestart) console.log('Basalt must be restarted for the change to take effect.')
  } catch (err) {
    console.error('mount failed: ' + err.message)
    process.exit(1)
  }
}
