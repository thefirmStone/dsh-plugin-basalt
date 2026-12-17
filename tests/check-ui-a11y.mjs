/* check-ui-a11y.mjs — the design-pass invariants of the Basalt settings page.
 *
 * Locks in the improvements from the 2026-12-17 critique: status messages are
 * announced, loading progress exposes a progressbar, model rows are real
 * buttons, destructive actions confirm in-panel, the settings table is split
 * into common and advanced groups, and the terms/documentation entry exists.
 * These are static checks over client.js; no browser is required.
 */
import { readFileSync } from 'node:fs'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))

/* --- announcements and error distinction ------------------------------ */
ok(client.includes("role: kind === 'ok' ? 'status' : 'alert'") &&
   client.includes("'aria-live': kind === 'ok' ? 'polite' : 'assertive'"),
  'result notices are announced (status/alert + aria-live)')
ok(client.includes("role: 'progressbar'") && client.includes("'aria-valuenow'"),
  'the loading bar is a progressbar with aria-valuenow')
ok(client.includes("error: { fontSize: '12px', color: '#f85149' }") &&
   client.includes("warn: { fontSize: '12px', color: '#d29922' }"),
  'errors and warnings no longer share a colour')
ok(client.includes("errorPrefix") && client.includes("t('card', 'errorPrefix')"),
  'errors are prefixed with a translated word, not colour alone')

/* --- model row is keyboard accessible -------------------------------- */
ok(client.includes("'aria-expanded': isSelected ? 'true' : 'false'") &&
   client.includes("onClick: select") && client.includes("style: { ...S.buttonSmall, padding: '0 4px', fontWeight: 500 }"),
  'each model row has a real button with aria-expanded')
ok(!/h\('tr', \{\s*\n\s*key: m\.id,\s*\n\s*onClick: select/.test(client),
  'the row itself no longer relies on a tr click handler')
ok(client.includes("'detailsHide' : 'detailsShow'") && client.includes("'aria-label': `${m.name} — ${t('models'"),
  'the model disclosure has a visible label, not a hover-only title')
ok(client.includes('m.id === recommendedId') && client.includes("t('models', 'recommended')"),
  'the top runnable installed model carries the recommended badge')

/* --- progressive disclosure and dirty count --------------------------- */
ok(client.includes('const commonFields = [') && client.includes('const advancedFields = ['),
  'model settings are split into common and advanced groups')
ok(client.includes("t('current', 'showAdvanced')") && client.includes("t('current', 'hideAdvanced')"),
  'advanced settings are behind an explicit toggle')
ok(client.includes("dirtyCount") && client.includes("t('current', 'unsavedCount')"),
  'unsaved sections are counted and shown')
ok(!client.includes("startmode-cell"),
  'the duplicate read-only launch-mode cell was removed from the header')

/* --- in-panel confirmation, no window.confirm ------------------------- */
ok(!client.includes('window.confirm'), 'no native window.confirm remains')
ok(client.includes("askConfirm('saveRestart'") || client.includes("askConfirm('apply'"),
  'save-and-restart and apply ask through the in-panel confirmation')
ok(client.includes("role: 'alertdialog'") && client.includes("t('confirm', 'cancel')"),
  'the in-panel confirmation has a dialog role and a cancel action')

/* --- i18n, help, and smaller fixes ------------------------------------ */
ok(!client.includes("setServerMsg({ kind: 'err', text: 'Port must be an integer") &&
   !client.includes("setServerMsg({ kind: 'err', text: 'Nothing to save.')"),
  'the two hard-coded English errors now go through the locale service')
ok(client.includes("t('current', 'invalidPort')") && client.includes("t('current', 'nothingToSave')"),
  'invalidPort and nothingToSave are used')
ok(client.includes("t('help', 'open')") && client.includes("t('help', 'close')") &&
   !client.includes("t('help', 'doc')"),
  'the glossary toggle is rendered; the low-value detail-doc link is gone')
ok(client.includes("const helpKeys = ['kv', 'expert', 'drafter', 'spec', 'ple', 'vision', 'nvfp4', 'k8v5', 'sm120', 'ttft', 'kld']") &&
   client.includes("t('help', k)"),
  'the glossary explains KV cache and expert placement')
ok(client.includes("t('models', 'filterDisabled')"),
  'disabled speed filters explain why they are disabled')
ok(client.includes("whiteSpace: 'pre-wrap'") && !client.includes('textOverflow: \'ellipsis\''),
  'command output keeps newlines and the subtitle no longer truncates the endpoint')
ok(client.includes("t('current', 'startModeReloading')"),
  'saving the launch mode reports that the page is reloading')
ok(client.includes("plan && plan.speedSource && plan.speedSource.collected") &&
   !client.includes('${plan.speedSource.collected}'),
  'the speed-source footer does not print undefined when collected is absent')

/* --- next pass: persisted disclosure, leave guard, diff, progress ----- */
ok(client.includes("localStorage.getItem('basalt.settings.advanced')") &&
   client.includes('toggleAdvanced'),
  'the advanced-settings toggle is remembered across visits')
ok(client.includes("addEventListener('beforeunload'") && client.includes('dirtyCount === 0'),
  'a dirty form warns before leaving the page')
ok(client.includes("t('current', 'restartNow')"),
  'after saving the launch mode there is a restart-now action')
ok(client.includes('settingsDiff') && client.includes("askConfirm('apply', doApply"),
  'apply confirmation lists the settings diff')
ok(client.includes("livePercent !== null") && client.includes("t('models', 'applying')"),
  'the apply progress shows the live loading percentage')
ok(['nvfp4', 'k8v5', 'sm120', 'ttft', 'kld'].every((k) => client.includes(`'${k}'`)),
  'the glossary includes nvfp4, k8v5, sm_120, TTFT and KLD')

/* --- locale keys exist on both sides ---------------------------------- */
for (const k of ['invalidPort', 'nothingToSave', 'showAdvanced', 'hideAdvanced', 'unsavedCount', 'startModeReloading']) {
  ok(en.current && zh.current && en.current[k] && zh.current[k], `current.${k} translated in both locales`)
}
for (const k of ['title', 'cancel', 'ok', 'apply', 'saveRestart', 'stop', 'restart']) {
  ok(en.confirm && zh.confirm && en.confirm[k] && zh.confirm[k], `confirm.${k} translated in both locales`)
}
ok(client.includes("t('confirm', 'ok')"), 'the confirm button has its own verb label, not the dialog title')
ok(client.includes("f.fits ? S.ok : S.warn"),
  '"does not fit" is a warning colour, not the error colour')
for (const k of ['title', 'open', 'close', 'kv', 'expert', 'drafter', 'spec', 'ple', 'vision']) {
  ok(en.help && zh.help && en.help[k] && zh.help[k], `help.${k} translated in both locales`)
}

console.log(failures === 0
  ? '\ncheck-ui-a11y: PASS — accessibility, confirmation, disclosure and help are wired'
  : `\ncheck-ui-a11y: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)