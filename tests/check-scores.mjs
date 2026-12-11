/* Scores test: withScores attaches bench/quant/live-speed by catalog id without
 * mutating the input; scoresLine summarizes; keys match CATALOG ids.
 *
 * Speed is no longer a static table in scores.js — it is fetched live by
 * community.js and keyed to this machine's card — so this test passes a
 * stand-in speed table and checks that withScores/scoresLine thread it through
 * rather than reading a frozen constant. */
import { BENCH, QUANT, withScores, scoresLine } from '../scores.js'
import { CATALOG } from '../catalog.js'

let failures = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg)
  else { failures++; console.log('  FAIL ' + msg) }
}

/* A stand-in for what community.js produces for one card. */
const SPEED = {
  inkling2: {
    n: 5,
    decodeMean: 165.8,
    decodeMin: 138.6,
    decodeMax: 180.9,
    prefill16kMean: 3893.9,
    quants: ['NVFP4', 'v3'],
    firstDate: '2026-11-29',
    lastDate: '2026-12-08',
  },
}

/* --- every key is a real catalog id --- */
{
  const ids = new Set(CATALOG.map((m) => m.id))
  for (const k of Object.keys(BENCH)) ok(ids.has(k), `BENCH key "${k}" is a catalog id`)
  for (const k of Object.keys(SPEED)) ok(ids.has(k), `SPEED key "${k}" is a catalog id`)
  for (const k of Object.keys(QUANT)) ok(ids.has(k), `QUANT key "${k}" is a catalog id`)
}

/* --- every catalog entry declares its community name, or deliberately none --- */
{
  let good = true
  for (const m of CATALOG) {
    if (m.communityModel === undefined) { good = false; continue }
    if (m.communityModel !== null && typeof m.communityModel !== 'string') good = false
  }
  ok(good, 'every catalog entry has an explicit communityModel (a name or null)')
  ok(CATALOG.find((m) => m.id === 'glm53-flash').communityModel === null,
    'glm53-flash declares null: it has no published runs')
  ok(CATALOG.find((m) => m.id === 'inkling2').communityModel === 'Inkling-2-Mini',
    'inkling2 maps to the hyphenated community name')
}

/* --- withScores attaches and does not mutate --- */
{
  const row = { id: 'inkling2', name: 'Inkling 2 Mini' }
  const out = withScores(row, SPEED)
  ok(out !== row, 'withScores returns a new object')
  ok(out.bench === BENCH.inkling2, 'bench attached for inkling2')
  ok(out.quant === QUANT.inkling2, 'quant attached for inkling2')
  ok(out.speed === SPEED.inkling2, 'speed attached from the table it was given')
  ok(row.bench === undefined && row.quant === undefined && row.speed === undefined,
    'input row not mutated')

  const unknown = withScores({ id: 'no-such-model' }, SPEED)
  ok(unknown.bench === null && unknown.quant === null && unknown.speed === null,
    'unknown id gets null bench/quant/speed, no crash')

  const noTable = withScores({ id: 'inkling2' })
  ok(noTable.speed === null, 'with no speed table the row reports no speed, not a stale one')
}

/* --- bench entries are well formed --- */
{
  let good = true
  for (const [id, b] of Object.entries(BENCH)) {
    if (!Array.isArray(b.scores)) { good = false; continue }
    if (typeof b.source !== 'string' || !b.source) good = false
    for (const s of b.scores) {
      if (typeof s.name !== 'string' || typeof s.value !== 'number' || !isFinite(s.value)) good = false
    }
    /* summary must equal the mean of the model's own scores (empty table -> null) */
    if (b.scores.length === 0) {
      if (b.summary != null) good = false
    } else if (b.summary != null) {
      const mean = b.scores.reduce((a, s) => a + s.value, 0) / b.scores.length
      if (Math.abs(mean - b.summary) > 0.05) good = false
    }
    /* compare names must exist in the model's own scores */
    for (const name of b.compare || []) {
      if (!b.scores.some((s) => s.name === name)) good = false
    }
  }
  ok(good, 'every BENCH entry has source + numeric scores + consistent summary/compare')
}

/* --- quant entries are well formed --- */
{
  let good = true
  for (const q of Object.values(QUANT)) {
    if (!(q.top1Pct > 0 && q.top1Pct <= 100)) good = false
    if (!(q.kld > 0)) good = false
    if (typeof q.sourceUrl !== 'string' || !q.sourceUrl.startsWith('https://hf-mirror.com/jesdga/')) good = false
  }
  ok(good, 'every QUANT entry has top1/KLD and a jesdga hf-mirror source')
}

/* --- scoresLine --- */
{
  const line = scoresLine('qwen4-35b-a3b')
  ok(typeof line === 'string' && /93\.67/.test(line) && /DeepSWE v1\.1 61\.8/.test(line),
    'qwen4 line has transcribed bench head + quant top-1')
  ok(!/\| mean /.test(line), 'qwen4 line has no summary mean (mixed scales)')
  ok(scoresLine('glm53-flash') === null, 'model with no data returns null')

  const ink = scoresLine('inkling2', SPEED.inkling2)
  ok(/SWE-bench Verified 79\.2/.test(ink) && /97\.83/.test(ink),
    'inkling2 line has bench head + quant')
  ok(/165\.8/.test(ink) && /5 run/.test(ink), 'inkling2 line carries the live speed figure')
  ok(/138\.6-180\.9/.test(ink), 'and its range')
  ok(/NVFP4\/v3/.test(ink), 'and the quants it was measured at')

  const q36 = scoresLine('qwen36-35b-a3b')
  ok(/MMLU-Pro 85\.2/.test(q36) && /mean 74\.4/.test(q36),
    'qwen36 line has bench head + summary mean')
  ok(!/community decode/.test(q36), 'a model with no live runs shows no speed claim')
}

if (failures) {
  console.log(`\ncheck-scores: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ncheck-scores: PASS — keys valid, data well formed, no mutation')
