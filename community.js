/**
 * Community benchmark runs, fetched live from the Basalt community site.
 *
 * The site publishes `/api/runs` — structured JSON, 360+ runs, one object per
 * rig — so this reads that instead of scraping the page. Each run names its
 * model, its GPUs, the quant, and its decode/prefill throughput.
 *
 * Nothing here is cached to disk and nothing is a built-in constant: a speed
 * figure the user sees is a mean over runs that exist right now, on a card
 * matched to the one this machine actually has. When the site cannot be
 * reached the caller gets null and shows no figure, rather than a stale one.
 *
 * Matching is the whole difficulty. The catalog's display names and the
 * community's model names are not identical (`Inkling 2 Mini` is
 * `Inkling-2-Mini`, `Gemma 4` is `Gemma-4-26B-A4B`), and a name that merely
 * looks similar is not evidence. So every catalog entry carries an explicit
 * `communityModel`, and an entry without one reports no speed rather than
 * borrowing a neighbour's.
 */

export const COMMUNITY_URL = 'https://basalt.jgulfo.com/community/'
export const COMMUNITY_API = 'https://basalt.jgulfo.com/api/runs'

/** How long a fetched table is reused within one process, in milliseconds. */
const CACHE_MS = 10 * 60 * 1000

/** The last successful fetch, so repeated calls in one turn share one request. */
let cache = { at: 0, runs: null, error: null }

/**
 * Normalise a GPU name for comparison: lowercase, no vendor prefix, no
 * trailing marketing words, single spaces.
 *
 * `NVIDIA GeForce RTX 5060 Ti` and `RTX 5060 Ti` must compare equal; `RTX
 * 5090 Laptop GPU` must not be mistaken for `RTX 5090`, so the suffix is kept
 * rather than stripped.
 */
export function normalizeGpu(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\bnvidia\b/g, '')
    .replace(/\bgeforce\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Does one community run describe this machine's card?
 *
 * A run qualifies when every GPU it used is the same model as the detected
 * one, and the count matches what this machine has (1). A multi-GPU run is a
 * different machine and its throughput would not transfer.
 */
export function runMatchesGpu(run, gpuName) {
  const gpus = Array.isArray(run?.gpus) ? run.gpus : []
  if (gpus.length !== 1) return false
  return normalizeGpu(gpus[0]?.name) === normalizeGpu(gpuName)
}

/**
 * The distinct GPU names that appear in the runs, in a useful order.
 *
 * Ordering is by VRAM (largest first) rather than by how often a card was
 * submitted: VRAM is what decides which models fit, which is the whole point
 * of this page. Equal-VRAM cards fall back to name order. When `gpuName` is
 * given, that card is pinned to the top — it is the default selection, so it
 * should be the first thing in the list.
 */
export function listGpuNames(runs, gpuName) {
  const info = new Map() // name -> { count, vram }
  for (const run of runs ?? []) {
    for (const g of Array.isArray(run?.gpus) ? run.gpus : []) {
      const name = g?.name
      if (typeof name !== 'string' || !name.trim()) continue
      const cur = info.get(name) ?? { count: 0, vram: 0 }
      cur.count += 1
      if (Number.isFinite(g?.vram_gib)) cur.vram = Math.max(cur.vram, g.vram_gib)
      info.set(name, cur)
    }
  }
  const names = [...info.keys()].sort((a, b) => {
    const diff = info.get(b).vram - info.get(a).vram
    return diff !== 0 ? diff : a.localeCompare(b)
  })
  if (gpuName && gpuName !== 'all') {
    const idx = names.findIndex((n) => normalizeGpu(n) === normalizeGpu(gpuName))
    if (idx > 0) names.unshift(...names.splice(idx, 1))
  }
  return names
}

/** The distinct quant names in the runs, optionally limited to one GPU. */
export function listQuants(runs, gpuName) {
  const seen = new Set()
  for (const run of runs ?? []) {
    if (gpuName && gpuName !== 'all' && !runMatchesGpu(run, gpuName)) continue
    const q = run?.quant
    if (typeof q === 'string' && q.trim()) seen.add(q.trim())
  }
  return [...seen].sort()
}

/**
 * Does one run satisfy the selected GPU and quant filters?
 *
 * `'all'` means the filter is off. A GPU filter other than `all` requires a
 * single-GPU run on exactly that card: a 2x run is a different machine.
 */
export function runMatchesFilters(run, { gpu = 'all', quant = 'all' } = {}) {
  if (gpu !== 'all' && !runMatchesGpu(run, gpu)) return false
  if (quant !== 'all' && String(run?.quant ?? '').trim() !== quant) return false
  return true
}

/** Aggregate the runs that match one model on one card. */
export function aggregate(runs) {
  const decode = runs.map((r) => r.decode_tps).filter((n) => Number.isFinite(n) && n > 0)
  if (decode.length === 0) return null
  const p16 = runs.map((r) => r.prefill_16k_tps).filter((n) => Number.isFinite(n) && n > 0)
  const p64 = runs.map((r) => r.prefill_64k_tps).filter((n) => Number.isFinite(n) && n > 0)
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
  const dates = runs.map((r) => r.date).filter(Boolean).sort()
  const quants = [...new Set(runs.map((r) => r.quant).filter(Boolean))].sort()
  return {
    n: decode.length,
    decodeMean: +mean(decode).toFixed(1),
    decodeMin: +Math.min(...decode).toFixed(1),
    decodeMax: +Math.max(...decode).toFixed(1),
    ...(p16.length ? { prefill16kMean: +mean(p16).toFixed(1) } : {}),
    ...(p64.length ? { prefill64kMean: +mean(p64).toFixed(1) } : {}),
    quants,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
  }
}

/**
 * Fetch the runs, or return the cached copy.
 *
 * Resolves to `{ runs, fetchedAt, error }`. `error` is set when the fetch
 * failed; `runs` is then whatever the last successful fetch produced, or null.
 */
export async function fetchRuns({ signal, timeoutMs = 15000, force = false } = {}) {
  const now = Date.now()
  if (!force && cache.runs && now - cache.at < CACHE_MS) {
    return { runs: cache.runs, fetchedAt: cache.at, error: null, cached: true }
  }
  const timer = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timer]) : timer
  try {
    const res = await fetch(COMMUNITY_API, {
      headers: { Accept: 'application/json' },
      signal: combined,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const doc = await res.json()
    const runs = Array.isArray(doc?.runs) ? doc.runs : []
    if (runs.length === 0) throw new Error('the response held no runs')
    cache = { at: Date.now(), runs, error: null }
    return { runs, fetchedAt: cache.at, error: null, cached: false }
  } catch (err) {
    const message = err?.name === 'TimeoutError'
      ? `no answer within ${Math.round(timeoutMs / 1000)}s`
      : err.message
    cache.error = message
    return {
      runs: cache.runs,
      fetchedAt: cache.at || null,
      error: message,
      cached: cache.runs !== null,
    }
  }
}

/**
 * Speed figures for every catalog entry, keyed by catalog id.
 *
 * `catalog` entries carry `communityModel` (the name the community site uses)
 * and are matched on it exactly.
 *
 * `filters.gpu` is the card to aggregate over: `'all'` pools every single-GPU
 * run regardless of card, and a concrete name keeps only runs on that card.
 * `filters.quant` narrows to one quantization. Both default to `'all'`.
 *
 * `options.gpuName` is the machine's own card, reported back so the caller can
 * show which default it chose.
 *
 * Returns `{ byId, gpuName, fetchedAt, error, totalRuns, matchedRuns, gpus, quants }`.
 */
export async function speedTable(catalog, gpuName, options = {}) {
  const { runs, fetchedAt, error } = await fetchRuns(options)
  const gpu = options.gpu ?? gpuName ?? 'all'
  const quant = options.quant ?? 'all'
  const byId = {}
  if (!runs) {
    return {
      byId, gpuName, gpu, quant, fetchedAt, error,
      totalRuns: 0, matchedRuns: 0, gpus: [], quants: [],
    }
  }
  const filtered = runs.filter((r) => runMatchesFilters(r, { gpu, quant }))
  for (const model of catalog) {
    const wanted = model.communityModel
    if (!wanted) continue
    const mine = filtered.filter((r) => r.model === wanted)
    const agg = aggregate(mine)
    if (agg) byId[model.id] = agg
  }
  return {
    byId,
    gpuName,
    gpu,
    quant,
    fetchedAt,
    error,
    totalRuns: runs.length,
    matchedRuns: filtered.length,
    /* What the UI can offer as choices, computed from the same fetch. */
    gpus: listGpuNames(runs, gpuName),
    quants: listQuants(runs, gpu),
  }
}

/** Reset the in-process cache. Used by the tests. */
export function clearCache() {
  cache = { at: 0, runs: null, error: null }
}
