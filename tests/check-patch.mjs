/**
 * Parse the active profile patch and replay the compaction-basic load-time
 * validation, so a bad edit surfaces here instead of as a plugin that silently
 * refuses to mount (or a model switch that fails at compaction time).
 */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

/* This is a machine-local integration check: it replays the active profile's
 * compaction config. Locate the profile through the harness env vars rather
 * than baking one developer's paths into a public repo; skip when not running
 * inside a DSH profile. */
const DSH_HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
const PROFILE_DIR = process.env.DSH_PROFILE_DIR ?? join(DSH_HOME, 'profiles', process.env.DSH_PROFILE ?? 'desktop')
const file = join(PROFILE_DIR, 'cordis.patch.yml')
if (!existsSync(file)) {
  console.log(`check-patch: SKIP — no active profile patch at ${file}`)
  process.exit(0)
}

const require = createRequire(join(PROFILE_DIR, 'node_modules', 'package.json'))
const YAML = require('js-yaml')

const raw = readFileSync(file, 'utf8')

const out = []
const fails = []

let doc
try {
  doc = YAML.load(raw)
  out.push(`parsed ok — ${Array.isArray(doc) ? doc.length : typeof doc} top-level entries`)
} catch (err) {
  process.stdout.write(`FAIL: YAML does not parse: ${err.message}\n`)
  process.exitCode = 1
  process.exit(1)
}

if (raw.charCodeAt(0) === 0xFEFF) fails.push('file starts with a BOM; YAML loaders reject it')

const byId = new Map()
for (const entry of doc) {
  if (!entry || typeof entry !== 'object') { fails.push('a top-level entry is not a mapping'); continue }
  if (entry.id) byId.set(entry.id, entry)
}

/* --- the rows this fix depends on --- */
const defaults = byId.get('agent-default-model')
out.push(`agent-default-model: ${JSON.stringify(defaults?.config ?? null)}`)

const compaction = byId.get('compaction-basic')
if (!compaction) {
  fails.push('no compaction-basic row in the patch')
} else {
  if (compaction.name !== '@deepseek-ai/dsh-compaction-basic') {
    fails.push(`compaction-basic name must match the bundle row exactly, got ${JSON.stringify(compaction.name)}`)
  }
  const c = compaction.config ?? {}
  const KEYS = new Set(['thresholdRatio', 'headroomTokens', 'retainRatio', 'retainTokens',
    'summarizationProvider', 'summarizationModel', 'maxTokens', 'compactionRetries',
    'maxOverflowRetries', 'modelPolicies', 'auto'])
  for (const k of Object.keys(c)) if (!KEYS.has(k)) fails.push(`BasicCompactionConfig unknown key: ${k}`)

  const ALLOWED = ['provider', 'model', ...KEYS]
  for (const [i, p] of (c.modelPolicies ?? []).entries()) {
    for (const k of Object.keys(p)) if (!ALLOWED.includes(k)) fails.push(`modelPolicies[${i}] unknown key: ${k}`)
  }

  const headroom = c.headroomTokens ?? 65_536
  const maxTokens = c.maxTokens ?? headroom
  const thresholdRatio = c.thresholdRatio ?? 0.8
  const retainRatio = c.retainRatio ?? (c.retainTokens === undefined ? 0.16 : undefined)

  if (!(maxTokens > 0)) fails.push('maxTokens must be a positive integer')
  if (!(headroom >= 0)) fails.push('headroomTokens must be >= 0')
  if (c.retainTokens !== undefined && retainRatio !== undefined) fails.push('retainRatio and retainTokens are mutually exclusive')
  if (retainRatio !== undefined && retainRatio >= thresholdRatio) {
    fails.push(`retainRatio ${retainRatio} must be < thresholdRatio ${thresholdRatio}`)
  }
  if (c.retainTokens !== undefined && !(c.retainTokens < Math.floor(262_144 * thresholdRatio))) {
    fails.push('retainTokens must be below the resolved threshold')
  }

  const pair = (c.summarizationProvider ?? '') === '' && (c.summarizationModel ?? '') === ''
  if (pair) fails.push('summarization pair left empty: the summarizer follows the routed model again')
  if (!pair && !(c.summarizationProvider && c.summarizationModel)) {
    fails.push('summarizationProvider and summarizationModel must both be set')
  }

  /* Pressure-budget sanity across the routes this profile actually uses. */
  const routes = [
    ['basalt/qwen4-35b-a3b', 262_144, 0],
    ['workbuddy/deepseek-v4.1-flash', 1_000_000, 128_000],
    ['workbuddy/hy4flash-free', 960_000, 64_000],
    ['qoder-cn/qfmodel', 1_000_000, 0],
    ['ollama/small-window', 32_768, 0],
  ]
  for (const [key, W, O] of routes) {
    const messageBudget = W - O
    const pressureBudget = messageBudget - headroom
    const threshold = Math.floor(Math.min(W * thresholdRatio, pressureBudget))
    const retain = c.retainTokens ?? Math.floor(messageBudget * (retainRatio ?? 0.16))
    const bad = messageBudget <= 0 || pressureBudget <= 0 || !(retain < threshold)
    out.push(`  ${bad ? 'BAD ' : 'ok  '} ${key.padEnd(30)} threshold=${threshold} retain=${retain}`)
    if (bad) fails.push(`${key}: invalid pressure/retention budgets`)
  }

  out.push(`compaction-basic.config: ${JSON.stringify(c)}`)
}

const subagents = byId.get('subagent-model-selection-settings')
const allowed = subagents?.config?.allowedModels ?? []
const hasBasalt = allowed.some((m) => m.provider === 'basalt')
out.push(`subagent allowedModels: ${allowed.length} entries, basalt ${hasBasalt ? 'present' : 'ABSENT'}`)

/* --- the plugin's own row: a `name` that disagrees with the bundle's insert
 *     makes the loader warn and skip the whole row, silently losing config --- */
const bundlePatch = YAML.load(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'))
const inserted = (bundlePatch?.[0]?.insert ?? [])[0]
out.push(`bundle inserts row id=${inserted?.id} name=${inserted?.name}`)
const row = byId.get(inserted?.id)
if (!row) {
  fails.push(`no profile row for the plugin (id ${inserted?.id}); its config cannot be set`)
} else {
  if (row.name !== inserted?.name) fails.push(`row name ${JSON.stringify(row.name)} != bundle name ${JSON.stringify(inserted?.name)}; the loader would skip this row`)
  const c = row.config ?? {}
  if (typeof c.autoStart !== 'boolean') fails.push(`autoStart must be a boolean, got ${JSON.stringify(c.autoStart)}`)
  if (c.endpoint) out.push(`row config: endpoint=${c.endpoint} autoStart=${c.autoStart}`)
}

/* --- the pinned summarizer must name a model the route actually serves --- */
const { discoverInstall } = await import('../discovery.js')
const install = await discoverInstall()
/* discoverInstall() returns null when nothing is configured, running, on PATH,
 * or in a conventional directory — an environment without Basalt, which is
 * exactly when this cross-check cannot run. Treat that as a skip rather than
 * dereferencing null. */
if (!install || !install.configPath || !existsSync(install.configPath)) {
  console.log('check-patch: SKIP — no local basalt_config.json to cross-check')
  process.exit(0)
}
const basaltCfg = JSON.parse(readFileSync(install.configPath, 'utf8'))
const alias = basaltCfg?.models?.[0]?.alias
const maxCtx = Number(basaltCfg?.models?.[0]?.['max-context'])
out.push(`basalt_config: alias=${alias} max-context=${maxCtx}`)
const comp = byId.get('compaction-basic')?.config ?? {}
if (comp.summarizationModel && alias && comp.summarizationModel !== alias) {
  fails.push(`summarizationModel ${JSON.stringify(comp.summarizationModel)} != the served alias ${JSON.stringify(alias)}`)
}
if (alias && Number.isInteger(maxCtx) && maxCtx > 0 && comp.headroomTokens >= maxCtx) {
  fails.push(`headroomTokens ${comp.headroomTokens} leaves no pressure budget for a ${maxCtx} window`)
}
if (!hasBasalt) fails.push('basalt is missing from subagent allowedModels')

out.push('')
out.push(fails.length ? `FAIL (${fails.length}):` : 'PASS — patch parses and compaction config is load-safe')
for (const f of fails) out.push(`  ! ${f}`)

process.stdout.write(out.join('\n') + '\n')
process.exitCode = fails.length ? 1 : 0
