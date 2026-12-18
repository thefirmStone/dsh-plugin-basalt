/* check-mount-zh.mjs — the /zh/ mount script is idempotent and reversible.
 *
 * The mount writes zh.html into Basalt's web dir and adds one guarded route to
 * handler.py. It runs against a temp fake Basalt tree, so the real install is
 * never touched. This checks both passes of mount, unmount, and the guards. */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mountZh, unmountZh } from '../scripts/mount-zh.mjs'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const dir = mkdtempSync(join(tmpdir(), 'basalt-zh-mount-'))
const serve = join(dir, 'serve')
const web = join(serve, 'web')
mkdirSync(web, { recursive: true })
const original = [
  'from __future__ import annotations',
  'def do_GET(self):',
  '            if path == "/api-monitor":',
  '                pass',
  '            if path == "":',
  '                pass',
  '',
].join('\n')
const handler = join(serve, 'handler.py')
writeFileSync(handler, original, 'utf8')

const r1 = mountZh(dir)
ok(r1.mounted && !r1.already && r1.needsRestart, 'first mount writes the page and patches the handler')
ok(existsSync(join(web, 'zh.html')) && existsSync(join(web, 'zh-i18n.js')),
  'zh.html and zh-i18n.js are written into the web dir')
const patched = readFileSync(handler, 'utf8')
ok(patched.includes('if path == "/zh":') && patched.includes('zh.html'), 'the handler gained the /zh route')
ok(patched.includes('# >>> dsh-plugin-basalt:zh-mount') &&
   patched.includes('# <<< dsh-plugin-basalt:zh-mount'), 'the patch is guarded by marker comments')
ok(existsSync(handler + '.dsh-zh-backup'), 'the original handler is backed up')

const r2 = mountZh(dir)
ok(r2.already && !r2.needsRestart, 'a second mount is a no-op (idempotent)')
ok(readFileSync(join(web, 'zh.html'), 'utf8') === readFileSync(new URL('../zh.html', import.meta.url), 'utf8') &&
   readFileSync(join(web, 'zh-i18n.js'), 'utf8') === readFileSync(new URL('../zh-i18n.js', import.meta.url), 'utf8'),
  'a repeat mount refreshes zh.html and zh-i18n.js from the plugin source')

const r3 = unmountZh(dir)
ok(r3.unmounted && r3.needsRestart, 'unmount restores the original handler')
ok(readFileSync(handler, 'utf8') === original, 'the handler is byte-for-byte the original after unmount')
ok(!existsSync(join(web, 'zh.html')) && !existsSync(join(web, 'zh-i18n.js')),
  'zh.html and zh-i18n.js are removed on unmount')

/* A handler without the anchor must fail loudly rather than silently do nothing. */
writeFileSync(handler, 'def do_GET(self):\n    pass\n', 'utf8')
rmSync(handler + '.dsh-zh-backup', { force: true })
let threw = false
try { mountZh(dir) } catch (e) { threw = /anchor/.test(e.message) }
ok(threw, 'an unrecognised handler version fails with a clear anchor error')

rmSync(dir, { recursive: true, force: true })
console.log(failures === 0
  ? '\ncheck-mount-zh: PASS — the /zh/ mount is idempotent and reversible'
  : `\ncheck-mount-zh: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)