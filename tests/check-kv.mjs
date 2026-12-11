/**
 * KV cost: the measured figure must beat the documented table.
 *
 * The pool grows with the conversation, so the bytes one token costs is a
 * property of the loaded pack, not of the `kv` name. `fit()` accepts the
 * engine's own measurement and must prefer it; the table is a fallback for a
 * stopped server, and the result has to say which one it used.
 */
import { fit, kvGiB, kvBytesPerToken } from '../catalog.js'

let failures = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg)
  else { failures++; console.log('  FAIL ' + msg) }
}

const machine = { vramGiB: 15.93, desktopGiB: 0.5, ramGiB: 63.7, ramReserveGiB: 4 }
const model = {
  id: 'test-moe',
  name: 'Test MoE',
  context: 524288,
  defaultContext: 524288,
  denseGiB: 3.0,
  expertGiB: 18.0,
  ngramGiB: 11.0,
  images: true,
  drafter: 'DFlash 2',
}

/* --- the table is the fallback, and is labelled as such --- */
{
  const table = kvGiB(524288, 'int8')
  ok(Math.abs(table - (524288 * 10560) / 1024 ** 3) < 0.01,
    `table: 524288 tokens at 10560 B/token = ${table.toFixed(2)} GiB`)

  const r = fit(model, machine, { context: 524288, kv: 'int8' })
  ok(r.kvMeasured === false, 'without a measurement the result says so')
  ok(r.kvBytesPerToken === 10560, `table figure is reported (${r.kvBytesPerToken})`)
}

/* --- a measurement wins over the table --- */
{
  const measured = 12123
  const r = fit(model, machine, { context: 524288, kv: 'int8', kvBytesPerToken: measured })
  ok(r.kvMeasured === true, 'a measurement is recorded as measured')
  ok(r.kvBytesPerToken === measured, `measured figure is reported (${r.kvBytesPerToken})`)
  ok(Math.abs(r.kvGiB - (524288 * measured) / 1024 ** 3) < 0.01,
    `KV cost uses the measured slope (${r.kvGiB} GiB)`)

  const table = fit(model, machine, { context: 524288, kv: 'int8' })
  ok(r.kvGiB > table.kvGiB,
    `the measured cost is higher than the table's (${r.kvGiB} > ${table.kvGiB} GiB)`)
  ok(r.expertSharePct < table.expertSharePct,
    `and fewer experts fit in VRAM (${r.expertSharePct}% < ${table.expertSharePct}%)`)
}

/* --- a nonsense measurement falls back instead of poisoning the plan --- */
{
  for (const bad of [0, -1, NaN, undefined, null]) {
    const r = fit(model, machine, { context: 524288, kv: 'int8', kvBytesPerToken: bad })
    ok(r.kvMeasured === false && r.kvBytesPerToken === 10560,
      `kvBytesPerToken=${String(bad)} falls back to the table`)
  }
}

/* --- the kv name still picks the table entry when nothing is measured --- */
{
  ok(kvBytesPerToken('fp16') === 20480, 'fp16 table entry is 20480 B/token')
  ok(kvBytesPerToken('nvfp4') === 5280, 'nvfp4 table entry is 5280 B/token')
  ok(kvBytesPerToken('nonexistent') === 10560, 'an unknown kv name falls back to int8')
  /* A measurement overrides the name entirely: the engine knows the pack. */
  const r = fit(model, machine, { context: 524288, kv: 'fp16', kvBytesPerToken: 12123 })
  ok(r.kvBytesPerToken === 12123, 'a measurement overrides the kv-name table entry')
}

console.log(failures === 0
  ? '\ncheck-kv: PASS — the measured KV cost is preferred, the table is a labelled fallback'
  : `\ncheck-kv: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
