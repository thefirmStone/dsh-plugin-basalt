/**
 * Validate the download-and-switch path: that pack detection follows the same
 * relative-to-config-file rule Basalt itself uses, that the switch guard would
 * refuse a pack that is not on disk, that the download command targets the
 * directory the config can actually read, and that each configured alias keeps
 * its own context capacity.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { CATALOG } from '../catalog.js'
import { packPathFor, packPresence, downloadCommand, configuredModels } from '../index.js'
import { BasaltAdapter } from '../provider.js'
import { discoverInstall } from '../discovery.js'

const install = await discoverInstall()
/* discoverInstall() returns null when there is no installation to find (no
 * running basalt.exe, no BASALT_HOME, nothing conventional) — skip then. */
if (!install || !install.configPath || !existsSync(install.configPath)) {
  console.log('check-switch: SKIP — no local Basalt config to test against')
  process.exit(0)
}

const cfg = {
  configPath: install.configPath,
  endpoint: 'http://127.0.0.1:8080',
}

const out = []
const fails = []

/* --- 1. the resolver must agree with what the config file itself points at --- */
const doc = JSON.parse(readFileSync(cfg.configPath, 'utf8'))
const entry = doc.models[0]
const configResolved = resolve(dirname(cfg.configPath), entry.model)
const viaCatalog = packPathFor(cfg, entry.model.split('/').pop())
out.push(`config entry  : ${entry.model}  alias=${entry.alias}  max-context=${entry['max-context']}`)
out.push(`resolved      : ${configResolved}`)
out.push(`catalog rule  : ${viaCatalog}`)
if (configResolved !== viaCatalog) {
  fails.push('the catalog path rule disagrees with the config file: a switch would write a path the server cannot read')
}
if (!existsSync(configResolved)) fails.push(`the configured pack is missing on disk: ${configResolved}`)

/* --- 2. presence detection over the whole catalog --- */
const present = []
const missing = []
for (const m of CATALOG) {
  const p = packPresence(cfg, m.file)
  ;(p.present ? present : missing).push(m.id)
  if (p.present && (!Number.isInteger(p.bytes) || p.bytes <= 0)) fails.push(`${m.id}: present but no size`)
}
out.push(`downloaded    : ${present.join(', ') || 'none'}`)
out.push(`not there     : ${missing.length} packs (the switch guard refuses these until downloaded)`)
if (!present.length) fails.push('no catalog pack resolves on disk; the guard would block every switch')
if (present.includes(...missing)) fails.push('presence detection is inconsistent')

/* --- 3. download commands --- */
const withRepo = CATALOG.find((m) => m.repo && !packPresence(cfg, m.file).present)
if (withRepo) {
  const cmd = downloadCommand(withRepo, cfg)
  const target = dirname(packPathFor(cfg, withRepo.file))
  out.push(`download cmd  : ${cmd.split('\n')[0]}`)
  if (!cmd.includes(withRepo.repo) || !cmd.includes(withRepo.file)) fails.push('download command lost the repo or file')
  if (!cmd.includes(target)) fails.push(`download command would not land in ${target}`)
  if (!/hf-mirror/.test(cmd)) fails.push('no mirror variant offered (a direct huggingface.co connection is throttled here)')
} else {
  out.push('download cmd  : no missing pack with a published repo to check')
}
const noRepo = CATALOG.find((m) => !m.repo)
if (noRepo && !/no published pack/.test(downloadCommand(noRepo, cfg))) {
  fails.push('a catalog entry without a repo must say so instead of emitting a broken command')
}

/* --- 3b. the catalog's own claims must match what the Hub actually serves.
 *     Every size and file name here was verified against the API on 2026-12-09;
 *     an earlier table was wrong by up to 8x (Flash-Next listed at 30 GiB, really
 *     122.64) and named files that do not exist, which would send a download to a
 *     404 and plan VRAM against a pack that is not the one being fetched. --- */
const VERIFIED = {
  'qwen4-35b-a3b': ['Qwen4-35B-A3B-NVFP4.basalt', 32.02],
  'qwen38-flash-next': ['Qwen3.8-FN-NVFP4-DQ6_K.basalt', 122.64],
  'qwen38-27b': ['Qwen3.8-27B-QUASAR-NVFP4.basalt', 19.7],
  'qwen36-35b-a3b': ['Qwen3.6-35B-A3B-NVFP4.basalt', 21.09],
  'deepseek41': ['DeepSeek-V4.1-Flash-1017-UD-IQ1_M.basalt', 242.12],
  'hy4-flash': ['Hy4-flash-NVFP4.basalt', 147.84],
  'inkling2': ['Inkling-2-Mini-NVFP4-MX8.basalt', 18.26],
  'ernie55': ['ERNIE-5.5-Flash-Preview-MXFP4.basalt', 155.27],
  'gemma4': ['Gemma-4-26B-A4B-it-NVFP4-F8.basalt', 17.15],
}
for (const [id, [file, gib]] of Object.entries(VERIFIED)) {
  const m = CATALOG.find((c) => c.id === id)
  if (!m) { fails.push(`catalog lost the ${id} entry`); continue }
  if (m.file !== file) fails.push(`${id}: catalog file ${JSON.stringify(m.file)} != the Hub's ${JSON.stringify(file)}`)
  if (Math.abs(m.packGiB - gib) > 0.05) fails.push(`${id}: catalog packGiB ${m.packGiB} != the measured ${gib} GiB`)
}
if (CATALOG.find((c) => c.id === 'glm53-flash')?.file) {
  fails.push('glm53-flash has no published pack, so it must not name a file to download')
}
out.push(`catalog verified: ${Object.keys(VERIFIED).length} packs match the Hub (file name and size)`)

/* --- 4. every configured alias keeps its own capacity --- */
const models = configuredModels(cfg)
out.push(`configuredModels: name=${models.name} capacity=${models.contextWindow} aliases=[${Object.keys(models.capacities).join(', ')}]`)
if (models.name !== entry.alias) fails.push('the default route alias must be the config\'s first entry')
if (models.capacities[entry.alias] !== entry['max-context']) {
  fails.push(`capacity for ${entry.alias} should be ${entry['max-context']}, got ${models.capacities[entry.alias]}`)
}

/* A second alias that the server does not have loaded must still be priced by the
 * config, never by the loaded model's window: that number drives compaction. */
const adapter = new BasaltAdapter({
  endpoint: 'http://127.0.0.1:1', /* offline: only the config can answer */
  model: entry.alias,
  contextWindow: entry['max-context'],
  capacities: { ...models.capacities, 'other-pack': 131072 },
})
const other = await adapter.resolveModel('basalt', 'other-pack')
out.push(`offline other alias: contextWindow=${other.context?.contextWindow ?? 'none'}`)
if (other.context?.contextWindow !== 131072) {
  fails.push('a non-loaded alias must report its own configured capacity')
}
const self = await adapter.resolveModel('basalt', entry.alias)
if (self.context?.contextWindow !== entry['max-context']) {
  fails.push('the configured default alias lost its capacity when the server is offline')
}

out.push('')
out.push(fails.length ? `FAIL (${fails.length}):` : 'PASS — the download and switch path is coherent')
for (const f of fails) out.push(`  ! ${f}`)

process.stdout.write(out.join('\n') + '\n')
process.exitCode = fails.length ? 1 : 0
