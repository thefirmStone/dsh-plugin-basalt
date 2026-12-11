/**
 * The live community fetch, when the network allows it.
 *
 * This is the only test that leaves the machine. It skips (exit 0) when the
 * site cannot be reached, so an offline run does not fail the suite; when it
 * does reach the site it asserts the shape the plugin depends on.
 */
import { fetchRuns, speedTable, clearCache, COMMUNITY_API } from '../community.js'
import { CATALOG } from '../catalog.js'

let failures = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg)
  else { failures++; console.log('  FAIL ' + msg) }
}

clearCache()
const first = await fetchRuns({ timeoutMs: 20000, force: true })

if (first.error && !first.runs) {
  console.log(`  skip  ${COMMUNITY_API} unreachable (${first.error}); live checks not run`)
  console.log('\ncheck-community-live: SKIP — no network')
  process.exit(0)
}

ok(Array.isArray(first.runs), 'the API returned a runs array')
ok(first.runs.length > 0, `the API returned runs (${first.runs.length})`)

const sample = first.runs[0]
for (const key of ['model', 'gpus', 'decode_tps', 'quant', 'date']) {
  ok(Object.hasOwn(sample, key), `a run carries "${key}"`)
}
ok(Array.isArray(sample.gpus) && sample.gpus.length > 0, 'a run names its GPUs')
ok(typeof sample.gpus[0].name === 'string', 'a GPU has a name')

/* Every catalog entry that claims a community model must use a name the site
 * actually publishes; otherwise the row silently reports no speed forever. */
const published = new Set(first.runs.map((r) => r.model))
for (const model of CATALOG) {
  if (!model.communityModel) {
    ok(true, `${model.id}: no community model declared (reports no speed)`)
    continue
  }
  ok(published.has(model.communityModel),
    `${model.id}: "${model.communityModel}" is a name the site publishes`)
}

/* The second call within the cache window must not refetch. */
const second = await fetchRuns({ timeoutMs: 20000 })
ok(second.cached === true, 'a second call inside the window reuses the cache')

/* Keying to a card the site has never seen yields an empty table, not an error. */
clearCache()
const ghost = await speedTable(CATALOG, 'NVIDIA GeForce RTX 9999 Ti', { timeoutMs: 20000, force: true })
ok(ghost.error === null, 'a real fetch for an unknown card does not error')
ok(ghost.matchedRuns === 0, 'an unknown card matches no runs')
ok(Object.keys(ghost.byId).length === 0, 'and produces no speed entries')

/* A card the site does have runs for must produce entries. */
const real = await speedTable(CATALOG, 'NVIDIA GeForce RTX 5060 Ti', { timeoutMs: 20000, force: true })
ok(real.matchedRuns > 0, `5060 Ti matches runs (${real.matchedRuns})`)
ok(Object.keys(real.byId).length > 0,
  `and yields speed entries for ${Object.keys(real.byId).join(', ')}`)
for (const [id, s] of Object.entries(real.byId)) {
  ok(Number.isFinite(s.decodeMean) && s.decodeMean > 0, `${id}: decode mean is a positive number`)
  ok(s.n > 0, `${id}: at least one run backs the mean`)
}

console.log(failures === 0
  ? '\ncheck-community-live: PASS — the live API matches the plugin\'s expectations'
  : `\ncheck-community-live: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
