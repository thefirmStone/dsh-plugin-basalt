/**
 * Per-model quality scores, plus the source note for live community speed.
 *
 * Two static data blocks, keyed by catalog model id:
 *
 *  - `BENCH` — base-model capability scores from the publishers' own model
 *    cards on hf-mirror.com (collected 2026-12-09): Qwen4 (text-utility suite:
 *    IFBench, MultiChallenge, IFBench-RU, SciCode + math set from the pack
 *    card), Qwen3.6 (knowledge/reasoning/coding suite), Gemma 4 (knowledge/
 *    reasoning/coding/multimodal), Inkling 2 Mini (TML's agentic/coding
 *    suite). `summary` is the arithmetic mean of each model's own scores —
 *    indicative only, because the cards do not share one benchmark set.
 *  - `QUANT` — the pack's own quantization quality, from the jesdga model
 *    cards on hf-mirror.com (collected 2026-12-09): top-1 agreement with the
 *    reference BF16 release and mean KLD. This is the scale jesdga publishes
 *    for every pack, so it is the one number that is directly comparable
 *    across packs here (how faithfully the quantized pack reproduces the
 *    base model — NOT how good the model itself is). Qwen4's card quotes the
 *    same quality-suite figures (top-1 93.67%, KLD 0.0711) under "Quality".
 *
 * Speed is deliberately NOT here: it is fetched live by `community.js`, keyed
 * to the card this machine actually has. These two blocks describe published
 * measurements of a model, which do not change with the machine; a speed
 * figure does, so freezing one would be wrong on any other box.
 *
 * Do not interpolate missing values.
 */

/** Quantization quality of the Basalt pack, keyed by catalog id. */
export const QUANT = {
  'qwen4-35b-a3b': {
    top1Pct: 93.67,
    kld: 0.0711,
    note: 'Quality suite, 205,459 tokens; chat/multilingual are the weak spot (~91% top-1), code/reasoning above 97%.',
    sourceUrl: 'https://hf-mirror.com/jesdga/Qwen4-35B-A3B-Basalt',
  },
  'qwen36-35b-a3b': {
    top1Pct: 96.82,
    kld: 0.0119,
    note: 'Quality suite, 190,794 tokens, greedy, thinking off.',
    sourceUrl: 'https://hf-mirror.com/jesdga/Qwen3.6-35B-A3B-Basalt',
  },
  gemma4: {
    top1Pct: 96.25,
    kld: 0.0293,
    note: 'Quality suite, 410 conversations, vs vLLM BF16.',
    sourceUrl: 'https://hf-mirror.com/jesdga/Gemma-4-Basalt',
  },
  inkling2: {
    top1Pct: 97.83,
    kld: 0.00297,
    note: 'Wikitext-2 vs the official release with experts dequantized to BF16; the reference is not a true BF16 model, so its KLD is not comparable with the other cards\'.',
    sourceUrl: 'https://hf-mirror.com/jesdga/Inkling-2-Mini-Basalt',
  },
  /* glm53-flash has no published pack and no card; the page shows "-". */
}

/**
 * Capability scores from the publishers' model cards, keyed by catalog id.
 * Each score: { name, value (0–100 scale as published), unit, note? }.
 * `summary` is the arithmetic mean of `scores` for that model.
 */
/**
 * Base-model capability scores from the publishers' own cards, keyed by
 * catalog id. Each score: { name, value (0–100 scale as published), unit,
 * note? }. `summary` is the arithmetic mean of `scores` for that model.
 *
 * Values transcribed 2026-12-09 from the user-supplied Qwen4 Benchmark
 * Results chart (bars print their numbers) and the Qwen3.6 / Gemma 4 /
 * Inkling 2 Mini hf-mirror cards. The cards do not share one benchmark set,
 * so summaries are indicative, not a ranking.
 */
export const BENCH = {
  'qwen4-35b-a3b': {
    source: 'Qwen/Qwen4-35B-A3B model card Benchmark Results (chart, hf-mirror.com)',
    sourceUrl: 'https://hf-mirror.com/Qwen/Qwen4-35B-A3B',
    summary: null,
    compare: [],
    note: 'All 12 panels transcribed from the official chart image (bars print values); first value of each panel is Qwen4-35B-A3B. The AA-Briefcase panel is on an Elo scale (1486), so no single mean is computed across mixed scales; see the per-benchmark values.',
    scores: [
      { name: 'DeepSWE v1.1', value: 61.8, unit: '%' },
      { name: 'Terminal-Bench 4.1', value: 21.2, unit: '%' },
      { name: 'FrontierCode-AA 2.0', value: 16.1, unit: '%' },
      { name: 'NL2Repo', value: 51.7, unit: '%' },
      { name: 'Work360', value: 42.9, unit: '%' },
      { name: 'APEX Agents v1.1', value: 59.0, unit: '%' },
      { name: 'AA-Briefcase v1.1 (Elo)', value: 1486, unit: '', note: 'Elo scale, excluded from any mean' },
      { name: 'AutomationBench-AA', value: 57.9, unit: '%' },
      { name: 'HealthBench Professional', value: 47.4, unit: '%' },
      { name: 'GPQA', value: 86.9, unit: '%' },
      { name: 'Chartography', value: 27.8, unit: '%' },
      { name: 'VideoIndex', value: 52.9, unit: '%' },
    ],
  },
  'qwen36-35b-a3b': {
    source: 'Qwen/Qwen3.6-35B-A3B model card (hf-mirror.com)',
    sourceUrl: 'https://hf-mirror.com/Qwen/Qwen3.6-35B-A3B',
    summary: 74.4,
    compare: ['MMLU-Pro', 'GPQA', 'LiveCodeBench v6', 'AIME 2026', 'HLE'],
    scores: [
      { name: 'MMLU-Pro', value: 85.2, unit: '%' },
      { name: 'GPQA', value: 86.0, unit: '%' },
      { name: 'LiveCodeBench v6', value: 80.4, unit: '%' },
      { name: 'AIME 2026', value: 92.7, unit: '%' },
      { name: 'HLE', value: 21.4, unit: '%' },
      { name: 'SWE-bench Verified', value: 73.4, unit: '%' },
      { name: 'MMMU', value: 81.7, unit: '%' },
    ],
  },
  gemma4: {
    source: 'google/gemma-4-26B-A4B-it model card (hf-mirror.com)',
    sourceUrl: 'https://hf-mirror.com/google/gemma-4-26B-A4B-it',
    summary: 71.3,
    compare: ['MMLU-Pro', 'GPQA', 'LiveCodeBench v6', 'AIME 2026', 'HLE'],
    scores: [
      { name: 'MMLU-Pro', value: 82.6, unit: '%' },
      { name: 'GPQA', value: 82.3, unit: '%' },
      { name: 'LiveCodeBench v6', value: 77.1, unit: '%' },
      { name: 'AIME 2026', value: 88.3, unit: '%' },
      { name: 'HLE', value: 8.7, unit: '%', note: 'no tools; 17.2 with search' },
      { name: 'MMLU (MMMLU)', value: 86.3, unit: '%' },
      { name: 'MMMU Pro', value: 73.8, unit: '%' },
    ],
  },
  inkling2: {
    source: 'Thinking Machines Inkling-2-Mini model card (hf-mirror.com)',
    sourceUrl: 'https://hf-mirror.com/thinkingmachines/Inkling-2-Mini',
    summary: 62.2,
    compare: [],
    note: 'TML publishes agentic/coding benchmarks, not the MMLU-style subject set; its scores are not directly comparable to the other two cards.',
    scores: [
      { name: 'AA Index (v5.0)', value: 20.1, unit: '', note: 'tied best with Qwen3.8-27B' },
      { name: 'Vals Index (v2.2)', value: 46.5, unit: '%' },
      { name: 'SWE-bench Verified', value: 79.2, unit: '%', note: 'Gemma 4 31B 46.1, Qwen3.8-27B 77.8' },
      { name: 'SWEBench Pro v2 (Hard)', value: 77.9, unit: '%' },
      { name: 'DeepSWE v1.1', value: 48.2, unit: '%' },
      { name: 'Terminal Bench v2.1', value: 71.6, unit: '%' },
      { name: 'BrowseComp', value: 79.0, unit: '%', note: 'with compaction' },
      { name: 'DeepSearchQA', value: 85.3, unit: '%' },
      { name: 'MCP Atlas (Public)', value: 82.7, unit: '%' },
      { name: 'MMMU Pro Standard 10', value: 74.9, unit: '%' },
      { name: 'OmniDocBench v1.6', value: 92.8, unit: '%' },
      { name: 'ScreenSpot Pro (orig / Python)', value: 76.5, unit: '%', note: '87.7 with Python' },
      { name: 'HLE-Diamond', value: 15.2, unit: '%' },
      { name: 'ARC-AGI v1 / v2', value: 84.5, unit: '%', note: 'v2: 49.3' },
      { name: 'LongBench v2', value: 66.9, unit: '%' },
      { name: 'MRCR v2 8-needle 256K–512K', value: 46.4, unit: '%' },
      { name: 'Misbehavior (internal, lower is better)', value: 9.8, unit: '%', note: 'lowest in its eval table' },
    ],
  },
  /* glm53-flash has no published card or numeric benchmark table here. */
}

/**
 * Community speed is NOT a constant in this file.
 *
 * It is fetched live from https://basalt.jgulfo.com/api/runs by `community.js`
 * and keyed to this machine's card, so a figure the user sees is a mean over
 * runs that exist now rather than a table someone transcribed on a given day.
 * `SPEED_SOURCE` remains for the page's attribution line.
 */
export const SPEED_SOURCE = {
  url: 'https://basalt.jgulfo.com/community/',
  api: 'https://basalt.jgulfo.com/api/runs',
  filter: 'single-GPU runs on this machine\'s card only',
}

export const BENCH_SOURCE = {
  url: 'https://hf-mirror.com/',
  collected: '2026-12-09',
  note: 'Publisher model cards; benchmark sets differ per card, summaries are indicative.',
}

export const QUANT_SOURCE = {
  url: 'https://hf-mirror.com/jesdga/',
  collected: '2026-12-09',
  note: 'jesdga Basalt pack cards; top-1/KLD measure quantization fidelity, not model capability.',
}

/**
 * Attach score, quant-quality and speed data to a catalog row.
 *
 * Returns a shallow copy carrying `bench`, `quant` and `speed` (each the
 * matching entry or null), so callers never mutate the catalog.
 * `id` is the catalog model id; `speedById` is the live table from
 * `community.js`, keyed by the same id.
 */
export function withScores(row, speedById) {
  const id = row && row.id
  return {
    ...row,
    bench: BENCH[id] || null,
    quant: QUANT[id] || null,
    speed: (speedById && speedById[id]) || null,
  }
}

/**
 * One-line summary of a model's quality/score/speed data for the tools' text
 * output. Returns null when the model has nothing at all.
 *
 * `speed` is the live community figure for this machine's card, or null when
 * there are no runs on it.
 */
export function scoresLine(id, speed) {
  const quant = QUANT[id]
  const bench = BENCH[id]
  if (!quant && !bench && !speed) return null
  const parts = []
  if (bench && bench.scores && bench.scores.length) {
    const head = bench.scores.slice(0, 4).map((s) => `${s.name} ${s.value}${s.unit || ''}`).join('; ')
    parts.push(`base model (${bench.source}): ${head}${bench.scores.length > 4 ? `, +${bench.scores.length - 4} more` : ''}` +
      (bench.summary != null ? ` | mean ${bench.summary}` : ''))
  }
  if (quant) {
    parts.push(`pack quality (jesdga card): top-1 ${quant.top1Pct}% vs reference BF16, KLD ${quant.kld}`)
  }
  if (speed) {
    parts.push(`community decode on this card: ${speed.decodeMean} tok/s mean over ${speed.n} run(s)` +
      ` (${speed.decodeMin}-${speed.decodeMax})` +
      (speed.quants && speed.quants.length ? `, quant ${speed.quants.join('/')}` : '') +
      (speed.n === 1 ? ' [single run]' : ''))
  }
  return parts.join(' | ')
}