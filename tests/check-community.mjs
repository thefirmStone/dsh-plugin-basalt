/**
 * Community speed is fetched live and keyed to this machine's card.
 *
 * The network is not available in CI, so the matching and aggregation logic is
 * tested against fixtures built from the real API's shape. The live fetch is
 * exercised separately by `check-community-live.mjs`, which skips when offline.
 */
import { normalizeGpu, runMatchesGpu, aggregate } from '../community.js'

let failures = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg)
  else { failures++; console.log('  FAIL ' + msg) }
}

/* --- GPU name normalisation --- */
{
  ok(normalizeGpu('NVIDIA GeForce RTX 5060 Ti') === 'rtx 5060 ti',
    'the vendor prefixes are stripped')
  ok(normalizeGpu('RTX 5060 Ti') === normalizeGpu('NVIDIA GeForce RTX 5060 Ti'),
    'nvidia-smi\'s full name matches the community\'s short one')
  ok(normalizeGpu('  RTX   5060   Ti  ') === 'rtx 5060 ti', 'whitespace collapses')
  ok(normalizeGpu('RTX 5090 Laptop GPU') !== normalizeGpu('RTX 5090'),
    'a laptop variant is NOT the desktop card')
  ok(normalizeGpu('RTX 5060 Ti') !== normalizeGpu('RTX 5060'),
    'a different tier is not confused')
  ok(normalizeGpu('') === '' && normalizeGpu(null) === '', 'empty input is safe')
}

/* --- one run matches only a single-GPU rig on the same card --- */
{
  const single = { gpus: [{ name: 'RTX 5060 Ti', vram_gib: 16 }] }
  const dual = { gpus: [{ name: 'RTX 5060 Ti' }, { name: 'RTX 5060 Ti' }] }
  const other = { gpus: [{ name: 'RTX 5090', vram_gib: 32 }] }
  const none = { gpus: [] }

  ok(runMatchesGpu(single, 'NVIDIA GeForce RTX 5060 Ti'), 'single 5060 Ti matches')
  ok(!runMatchesGpu(dual, 'NVIDIA GeForce RTX 5060 Ti'),
    'a 2x run is a different machine and is excluded')
  ok(!runMatchesGpu(other, 'NVIDIA GeForce RTX 5060 Ti'), 'another card does not match')
  ok(!runMatchesGpu(none, 'NVIDIA GeForce RTX 5060 Ti'), 'a run with no GPU is excluded')
  ok(!runMatchesGpu(null, 'RTX 5060 Ti'), 'null is safe')
}

/* --- aggregation --- */
{
  const runs = [
    { decode_tps: 100, prefill_16k_tps: 1000, prefill_64k_tps: 800, quant: 'NVFP4', date: '2026-12-01' },
    { decode_tps: 200, prefill_16k_tps: 2000, prefill_64k_tps: 1600, quant: 'NVFP4', date: '2026-12-05' },
    { decode_tps: 300, prefill_16k_tps: 3000, prefill_64k_tps: 2400, quant: 'IQ3_S', date: '2026-12-03' },
  ]
  const a = aggregate(runs)
  ok(a.n === 3, 'counts every run with a decode figure')
  ok(a.decodeMean === 200, `decode mean is the arithmetic mean (${a.decodeMean})`)
  ok(a.decodeMin === 100 && a.decodeMax === 300, 'min and max are reported')
  ok(a.prefill16kMean === 2000, 'prefill 16K mean')
  ok(a.prefill64kMean === 1600, 'prefill 64K mean')
  ok(a.quants.join(',') === 'IQ3_S,NVFP4', `quants are deduped and sorted (${a.quants.join(',')})`)
  ok(a.firstDate === '2026-12-01' && a.lastDate === '2026-12-05', 'the date span is reported')
}

/* --- runs missing a field are skipped, not zeroed --- */
{
  const a = aggregate([
    { decode_tps: 150, quant: 'NVFP4', date: '2026-12-01' },
    { decode_tps: null, prefill_16k_tps: 9999, quant: 'X', date: '2026-12-02' },
    { quant: 'Y', date: '2026-12-03' },
  ])
  ok(a.n === 1, 'only the run with a real decode figure counts')
  ok(a.decodeMean === 150, 'a null decode does not become zero')
  /* Prefill is averaged over whichever runs reported it, independently of the
   * decode count: a run with no decode figure can still carry a prefill one. */
  ok(a.prefill16kMean === 9999, 'prefill uses the runs that reported it, even without a decode')
  const noPrefill = aggregate([{ decode_tps: 150, quant: 'NVFP4', date: '2026-12-01' }])
  ok(noPrefill.prefill16kMean === undefined, 'prefill is absent when no run reported it')
}

/* --- nothing usable means no figure at all --- */
{
  ok(aggregate([]) === null, 'an empty list yields null')
  ok(aggregate([{ quant: 'X' }]) === null, 'runs with no numbers yield null')
  ok(aggregate([{ decode_tps: 0 }]) === null, 'a zero decode is not a speed')
  ok(aggregate([{ decode_tps: -5 }]) === null, 'a negative decode is not a speed')
}

console.log(failures === 0
  ? '\ncheck-community: PASS — runs are matched to this card and aggregated honestly'
  : `\ncheck-community: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
