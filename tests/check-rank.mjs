/* Rank test: installed first, then recommendation, unrunnable last.
 * Ties break on expert residency (higher first), then pack size (smaller first). */
import { rankModels } from '../catalog.js'

let failures = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg)
  else { failures++; console.log('  FAIL ' + msg) }
}

const row = (id, { installed = false, fits = true, share = 50, pack = 20 } = {}) => ({
  id, installed, packGiB: pack,
  fit: { fits, expertSharePct: share },
})

/* --- tier order --- */
{
  const rows = [
    row('unrunnable', { fits: false, share: 90 }),
    row('good-not-installed', { share: 80 }),
    row('installed-low', { installed: true, share: 10 }),
    row('best-not-installed', { share: 95 }),
  ]
  const ids = rankModels(rows).map((r) => r.id)
  ok(ids[0] === 'installed-low', 'installed ranks first even with low residency')
  ok(ids[1] === 'best-not-installed', 'highest residency not-installed ranks above lower')
  ok(ids[2] === 'good-not-installed', 'lower residency not-installed after higher')
  ok(ids[3] === 'unrunnable', 'unrunnable ranks last regardless of residency')
}

/* --- tie-break: residency --- */
{
  const rows = [row('a', { share: 40 }), row('b', { share: 70 })]
  ok(rankModels(rows).map((r) => r.id).join(',') === 'b,a', 'higher expert residency ranks first')
}

/* --- tie-break: pack size when residency equal --- */
{
  const rows = [row('big', { share: 50, pack: 30 }), row('small', { share: 50, pack: 15 })]
  ok(rankModels(rows).map((r) => r.id).join(',') === 'small,big', 'smaller pack ranks first on equal residency')
}

/* --- missing fit fields do not crash --- */
{
  const rows = [row('x', {}), { id: 'bare', installed: true }]
  const ids = rankModels(rows).map((r) => r.id)
  ok(ids[0] === 'bare', 'row without fit still sorts (installed first)')
}

/* --- input not mutated --- */
{
  const rows = [row('z', { installed: true }), row('y', {})]
  const snapshot = rows.map((r) => r.id).join(',')
  rankModels(rows)
  ok(rows.map((r) => r.id).join(',') === snapshot, 'rankModels does not mutate its input')
}

if (failures) {
  console.log(`\ncheck-rank: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ncheck-rank: PASS — installed first, recommendation second, unrunnable last')