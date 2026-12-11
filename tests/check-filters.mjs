/**
 * The page's filters: GPU and quant narrow the runs a speed figure is based on.
 *
 * `all` means no filter. A concrete GPU requires a single-GPU run on exactly
 * that card, so a 2x rig is never pooled into a 1x figure.
 */
import { normalizeGpu, runMatchesGpu, runMatchesFilters, listGpuNames, listQuants } from '../community.js'

let failures = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg)
  else { failures++; console.log('  FAIL ' + msg) }
}

const runs = [
  { model: 'A', gpus: [{ name: 'RTX 5060 Ti', vram_gib: 16 }], quant: 'NVFP4', date: '2026-12-01', decode_tps: 100 },
  { model: 'A', gpus: [{ name: 'RTX 5060 Ti', vram_gib: 16 }], quant: 'IQ3_S', date: '2026-12-02', decode_tps: 120 },
  { model: 'A', gpus: [{ name: 'RTX 5090', vram_gib: 32 }], quant: 'NVFP4', date: '2026-12-03', decode_tps: 400 },
  { model: 'A', gpus: [{ name: 'RTX 5060 Ti', vram_gib: 16 }, { name: 'RTX 5060 Ti', vram_gib: 16 }], quant: 'NVFP4', date: '2026-12-04', decode_tps: 800 },
  { model: 'B', gpus: [{ name: 'RTX 5080', vram_gib: 16 }], quant: 'Q4_K_XL', date: '2026-12-05', decode_tps: 200 },
]

/* --- `all` passes every run --- */
{
  ok(runs.every((r) => runMatchesFilters(r, { gpu: 'all', quant: 'all' })),
    'both filters on "all" keeps every run')
  ok(runs.every((r) => runMatchesFilters(r, {})), 'missing filters default to all')
}

/* --- GPU narrowing --- */
{
  const mine = runs.filter((r) => runMatchesFilters(r, { gpu: 'RTX 5060 Ti' }))
  ok(mine.length === 2, `a GPU filter keeps only single 5060 Ti runs (${mine.length})`)
  ok(!mine.some((r) => r.gpus.length > 1), 'and excludes the 2x rig')

  const normalized = runs.filter((r) => runMatchesFilters(r, { gpu: 'NVIDIA GeForce RTX 5060 Ti' }))
  ok(normalized.length === 2, 'a full nvidia-smi name matches the short community name')
}

/* --- quant narrowing --- */
{
  const nv = runs.filter((r) => runMatchesFilters(r, { quant: 'NVFP4' }))
  ok(nv.length === 3, `a quant filter keeps only that quant (${nv.length})`)

  const both = runs.filter((r) => runMatchesFilters(r, { gpu: 'RTX 5060 Ti', quant: 'IQ3_S' }))
  ok(both.length === 1, 'GPU and quant compose as an AND')
  ok(both[0].decode_tps === 120, 'and the right run survives')
}

/* --- a filter nobody has produces no data, not borrowed data --- */
{
  const none = runs.filter((r) => runMatchesFilters(r, { gpu: 'GTX 1080' }))
  ok(none.length === 0, 'an unknown card matches nothing')
}

/* --- the option lists --- */
{
  const gpus = listGpuNames(runs)
  ok(gpus[0] === 'RTX 5090', 'GPUs are ordered by VRAM, largest first')
  ok(gpus[1] === 'RTX 5060 Ti' && gpus[2] === 'RTX 5080',
    'equal-VRAM cards fall back to name order')
  ok(gpus.includes('RTX 5090') && gpus.includes('RTX 5080'), 'every card appears once')
  ok(new Set(gpus).size === gpus.length, 'no duplicate GPU entries')

  /* The machine's own card is pinned first, even when it has less VRAM. */
  const pinned = listGpuNames(runs, 'NVIDIA GeForce RTX 5060 Ti')
  ok(pinned[0] === 'RTX 5060 Ti', 'this machine\'s card is pinned to the top')
  ok(pinned[1] === 'RTX 5090', 'and the VRAM order is preserved after it')

  const allQuants = listQuants(runs)
  ok(allQuants.join(',') === 'IQ3_S,NVFP4,Q4_K_XL', `quants are sorted (${allQuants.join(',')})`)

  const mineQuants = listQuants(runs, 'RTX 5060 Ti')
  ok(mineQuants.join(',') === 'IQ3_S,NVFP4', `a GPU filter narrows the quant choices (${mineQuants.join(',')})`)
  ok(!mineQuants.includes('Q4_K_XL'), 'a quant used only on another card is not offered')
}

/* --- runMatchesGpu is still the single-card gate --- */
{
  ok(runMatchesGpu(runs[0], 'rtx 5060 ti'), 'normalisation applies to the card filter too')
  ok(!runMatchesGpu(runs[3], 'RTX 5060 Ti'), 'a 2x run is not this machine')
  ok(normalizeGpu(null) === '', 'a null name is safe')
}

console.log(failures === 0
  ? '\ncheck-filters: PASS — GPU and quant narrow the runs before averaging'
  : `\ncheck-filters: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
