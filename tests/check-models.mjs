/**
 * Replay the exact validation DSH's llm registry applies to listModels() and
 * resolveModel(), against the live Basalt server, so a metadata shape error is
 * caught here instead of surfacing as "加载失败" in the model selector.
 */
import { BasaltAdapter, checkAdapter } from '../provider.js'

const PROVIDER = 'basalt'
const adapter = new BasaltAdapter({
  endpoint: 'http://127.0.0.1:8080',
  requestTimeoutMs: 60000,
  model: 'qwen4-35b-a3b',
  contextWindow: 262144,
})

const out = []
const fails = []

/* --- mirrored from app.asar LlmRegistry.listModels --- */
const models = await adapter.listModels(PROVIDER)
const seen = new Set()
for (const model of models) {
  if (typeof model.provider !== 'string' || model.provider !== PROVIDER) {
    fails.push(`model ${JSON.stringify(model.id)}: provider must be the string "${PROVIDER}", got ${JSON.stringify(model.provider)}`)
    continue
  }
  if (typeof model.id !== 'string' || model.id.length === 0) fails.push(`model id must be a non-empty string`)
  if (typeof model.name !== 'string' || model.name.length === 0) fails.push(`model ${model.id}: name must be a non-empty string`)
  if (model.description !== undefined && typeof model.description !== 'string') fails.push(`model ${model.id}: description must be a string when present`)
  if (seen.has(model.id)) fails.push(`model ${model.id}: duplicate id`)
  seen.add(model.id)
}

/* --- mirrored from normalizeModelInfo --- */
for (const id of seen) {
  const r = await adapter.resolveModel(PROVIDER, id)
  if (typeof r.provider !== 'string' || r.provider !== PROVIDER) fails.push(`resolveModel(${id}).provider must be "${PROVIDER}"`)
  if (typeof r.id !== 'string' || r.id !== id) fails.push(`resolveModel(${id}).id must equal the requested model id`)
  if (typeof r.name !== 'string' || r.name.length === 0) fails.push(`resolveModel(${id}).name must be non-empty`)
  if (r.description !== undefined && typeof r.description !== 'string') fails.push(`resolveModel(${id}).description must be a string`)
  if (r.context !== undefined) {
    if (!Number.isInteger(r.context.contextWindow) || r.context.contextWindow <= 0) {
      fails.push(`resolveModel(${id}).context.contextWindow must be a positive integer, got ${JSON.stringify(r.context.contextWindow)}`)
    }
  }
  if (r.defaultMaxTokens !== undefined && (!Number.isSafeInteger(r.defaultMaxTokens) || r.defaultMaxTokens <= 0)) {
    fails.push(`resolveModel(${id}).defaultMaxTokens must be a positive safe integer`)
  }
  /* normalizeModelInfo rejects an empty efforts list outright. */
  if (r.reasoning !== undefined) {
    if (!Array.isArray(r.reasoning.efforts) || r.reasoning.efforts.length === 0) {
      fails.push(`resolveModel(${id}).reasoning.efforts must be a non-empty list`)
    } else {
      for (const e of r.reasoning.efforts) {
        if (typeof e?.id !== 'string' || typeof e?.name !== 'string') fails.push(`resolveModel(${id}) effort needs id and name: ${JSON.stringify(e)}`)
      }
      if (r.reasoning.defaultEffort !== undefined
        && !r.reasoning.efforts.some((e) => e.id === r.reasoning.defaultEffort)) {
        fails.push(`resolveModel(${id}).reasoning.defaultEffort is not one of the declared efforts`)
      }
    }
  }
  /* resolveCallWithInfo throws UNSUPPORTED_REASONING_EFFORT for any request that
   * carries an effort when the model declared none — which is most agent turns. */
  if (r.reasoning === undefined) {
    fails.push(`resolveModel(${id}) declares no reasoning metadata: a request carrying any effort would be refused`)
  } else {
    for (const requested of ['off', 'low', 'high', 'max']) {
      if (!r.reasoning.efforts.some((e) => e.id === requested)) {
        fails.push(`resolveModel(${id}) does not accept effort "${requested}", which the composer can send`)
      }
    }
  }
}

/* --- checkAdapter must actually catch the failure this whole file exists for --- */
try {
  const stripped = Object.create(null)
  for (const key of ['providerInfo', 'providerRetryPolicy', 'imageRequestPricing', 'imageRequestTarget', 'listModels', 'resolveModel', 'stream']) {
    stripped[key] = adapter[key].bind(adapter)
  }
  checkAdapter(stripped)
  fails.push('checkAdapter accepted an adapter with no prepareCall; the guard is not covering the contract')
} catch (err) {
  if (!/prepareCall/.test(err.message)) fails.push(`checkAdapter rejected for the wrong reason: ${err.message}`)
  else out.push(`checkAdapter guard: "${err.message}"`)
}

/* --- providerInfo, as prepareRoutes validates it --- */
const info = adapter.providerInfo(PROVIDER)
if (typeof info.id !== 'string' || info.id !== PROVIDER) fails.push('providerInfo().id must equal the provider string')
if (typeof info.name !== 'string' || info.name.length === 0) fails.push('providerInfo().name must be non-empty')

/* --- the route must still declare a capacity when the server is stopped --- *
 * compaction-basic throws TargetPressureConfigError ("no context capacity for
 * <route>") whenever resolveModelInfo returns no `context`, which turns a
 * stopped local server into an unexplained model-switch failure. */
const offline = new BasaltAdapter({
  endpoint: 'http://127.0.0.1:1',
  requestTimeoutMs: 5000,
  model: 'qwen4-35b-a3b',
  contextWindow: 262144,
})
const offList = await offline.listModels(PROVIDER)
if (offList.length === 0) fails.push('offline listModels returned nothing; the selector would show no model')
const offModel = await offline.resolveModel(PROVIDER, 'qwen4-35b-a3b')
if (offModel.context?.contextWindow !== 262144) {
  fails.push(`offline resolveModel must still declare the configured capacity, got ${JSON.stringify(offModel.context)}`)
}
if (!Array.isArray(offModel.inputModalities) || !offModel.inputModalities.includes('text')) {
  fails.push('offline resolveModel must still declare inputModalities')
}
for (const m of [...models, ...offList, offModel]) {
  const bad = (m.inputModalities ?? []).filter((x) => x !== 'text' && x !== 'image')
  if (bad.length) fails.push(`${m.id}: modalities outside Harness's ModelModalityMap: ${bad.join(', ')}`)
}

out.push(`models: ${models.length}`)
for (const m of models) out.push(`  - ${m.id}  (provider=${m.provider})`)
for (const id of seen) {
  const r = await adapter.resolveModel(PROVIDER, id)
  out.push(`resolveModel ${id}: contextWindow=${r.context?.contextWindow ?? 'none'} modalities=${JSON.stringify(r.inputModalities ?? null)}`)
}
out.push(`providerInfo: ${JSON.stringify(info)}`)
out.push(`server stopped   : models=${offList.length} contextWindow=${offModel.context?.contextWindow ?? 'none'}`)
out.push('')
out.push(fails.length ? `FAIL (${fails.length}):` : 'PASS — every metadata field the registry validates is accepted')
for (const f of fails) out.push(`  ! ${f}`)

process.stdout.write(out.join('\n') + '\n')
process.exitCode = fails.length ? 1 : 0
