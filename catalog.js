/**
 * Basalt model catalog and hardware fit.
 *
 * Each entry mirrors the model table in the Basalt README and its per-model
 * guide: context limit, drafter, whether images work, and the pack on
 * Hugging Face. Sizes are the published pack sizes in GiB.
 *
 * `vramGiB` is what the dense weights, head, embeddings and vision tower need
 * on the card; the routed experts spill to RAM and are counted separately by
 * `expertGiB`. Both feed the fit calculation.
 */

export const CATALOG = [
  {
    id: 'qwen4-35b-a3b',
    name: 'Qwen4-35B-A3B',
    /* The name this model carries on basalt.jgulfo.com's community runs, so
     * live speed figures can be keyed to it. An entry with no published runs
     * gets null and reports no speed rather than borrowing a neighbour's. */
    communityModel: 'Qwen4-35B-A3B',
    params: '35B total / 3B active',
    arch: 'qwen4exp',
    context: 1048576,
    defaultContext: 262144,
    drafter: 'DFlash 2, MTP',
    images: true,
    video: true,
    packGiB: 32.02,
    denseGiB: 3.0,
    expertGiB: 18.0,
    ngramGiB: 11.0,
    quant: 'NVFP4 experts, int8 dense',
    repo: 'jesdga/Qwen4-35B-A3B-Basalt',
    file: 'Qwen4-35B-A3B-NVFP4.basalt',
    installed: true,
    notes:
      'The pack this install was tuned for. The shipped expert profile was learned on a 16 GB 5060 Ti, so the start placement already suits that card.',
  },
  {
    id: 'qwen38-flash-next',
    name: 'Qwen3.8-Flash-Next',
    communityModel: 'Qwen3.8-Flash-Next',
    params: 'MoE, qwen4exp',
    arch: 'qwen4exp',
    context: 262144,
    defaultContext: 131072,
    drafter: 'MTP',
    images: true,
    video: true,
    packGiB: 122.64,
    denseGiB: 3.0,
    expertGiB: 116.0,
    ngramGiB: 10.0,
    quant: 'NVFP4 DQ6_K',
    repo: 'jesdga/Qwen3.8-Flash-Next-Basalt',
    file: 'Qwen3.8-FN-NVFP4-DQ6_K.basalt',
    installed: false,
    notes:
      'Measured pack size is 122.64 GiB, not the 30 GiB an early table claimed: the default DQ6_K pack is far too large for a 16 GB card, and the smaller UD-IQ1_S variant is still 65.57 GiB. Excluded by disk and RAM, not by speed.',
  },
  {
    id: 'qwen38-27b',
    name: 'Qwen3.8-27B',
    communityModel: 'Qwen3.8-27B',
    params: '27B dense',
    arch: 'qwen35',
    context: 262144,
    defaultContext: 131072,
    drafter: 'DFlash 2',
    images: true,
    video: true,
    packGiB: 19.7,
    denseGiB: 16.0,
    expertGiB: 0,
    ngramGiB: 0,
    quant: 'NVFP4 QAT (QUASAR checkpoint)',
    repo: 'jesdga/Qwen3.8-27B-Basalt',
    file: 'Qwen3.8-27B-QUASAR-NVFP4.basalt',
    installed: false,
    notes:
      'Dense: 16.0 GiB of weights on the main card (14.0 without the drafter) against 15.93 GiB of card, before any KV cache. It cannot fit a 16 GB card at any usable context, and --kv-resident trades that for a decode that collapses (4.7 tok/s at 128K positions in RAM).',
  },
  {
    id: 'qwen36-35b-a3b',
    name: 'Qwen3.6-35B-A3B',
    communityModel: 'Qwen3.6-35B-A3B',
    params: '35B total / 3B active',
    arch: 'qwen35moe',
    context: 262144,
    defaultContext: 131072,
    drafter: 'MTP',
    images: true,
    video: true,
    packGiB: 21.09,
    denseGiB: 2.5,
    expertGiB: 17.0,
    ngramGiB: 0,
    quant: 'NVFP4',
    repo: 'jesdga/Qwen3.6-35B-A3B-Basalt',
    file: 'Qwen3.6-35B-A3B-NVFP4.basalt',
    installed: false,
    notes:
      'The previous 35B-A3B generation: smaller pack, no n-gram table, so more RAM stays free for the experts. Single card only (peer and split are refused).',
  },
  {
    id: 'deepseek41',
    name: 'DeepSeek-V4.1-Flash',
    communityModel: 'DeepSeek-V4.1-Flash',
    params: 'MoE, 1M context',
    arch: 'deepseek41',
    context: 1048576,
    defaultContext: 131072,
    drafter: 'DSpark',
    images: true,
    video: false,
    packGiB: 242.12,
    denseGiB: 5.0,
    expertGiB: 230.0,
    ngramGiB: 0,
    quant: 'FP8 / FP4 (UD-IQ1_M default pack)',
    repo: 'jesdga/DeepSeek-V4.1-Flash-1017-Basalt',
    file: 'DeepSeek-V4.1-Flash-1017-UD-IQ1_M.basalt',
    installed: false,
    notes:
      'Measured 242.12 GiB for the default IQ1_M pack (the NVFP4 one is 398.99 GiB). Excluded by disk and RAM, not by speed.',
  },
  {
    id: 'hy4-flash',
    name: 'Hy4-flash',
    communityModel: 'Hy4-flash',
    params: 'MoE',
    arch: 'hy4flash',
    context: 1048576,
    defaultContext: 131072,
    drafter: 'DFly2',
    images: true,
    video: false,
    packGiB: 147.84,
    denseGiB: 3.0,
    expertGiB: 140.0,
    ngramGiB: 0,
    quant: 'NVFP4',
    repo: 'jesdga/Hy4-flash-Basalt',
    file: 'Hy4-flash-NVFP4.basalt',
    installed: false,
    notes:
      'Measured 147.84 GiB, not 28 GiB. Excluded by disk and RAM. Its own guide also reports no idle-sleep support on Windows.',
  },
  {
    id: 'inkling2',
    name: 'Inkling 2 Mini',
    /* The community site writes the hyphens; this row's display name does not. */
    communityModel: 'Inkling-2-Mini',
    params: '26.4B total / 3.4B active',
    arch: 'inkling2',
    context: 1048576,
    defaultContext: 131072,
    drafter: 'DSpark',
    images: true,
    video: false,
    packGiB: 18.26,
    denseGiB: 1.1,
    expertGiB: 14.71,
    ngramGiB: 0,
    quant: 'NVFP4 + MXFP8 layers 20-23',
    repo: 'jesdga/Inkling-2-Mini-Basalt',
    file: 'Inkling-2-Mini-NVFP4-MX8.basalt',
    installed: false,
    notes:
      'Measured 18.26 GiB. Its own guide measures this exact card: an RTX 5060 Ti alone with ~1,100 experts in RAM decodes conversation 59.8, struct 109 and prose 49.1 tok/s, and reads a 16K prompt at 2,770 tok/s. 1M context, no video.',
  },
  {
    id: 'ernie55',
    name: 'ERNIE-5.5-Flash',
    communityModel: 'ERNIE-5.5-Flash',
    params: 'MoE',
    arch: 'ernie55',
    context: 1048576,
    defaultContext: 131072,
    drafter: 'DSpark',
    images: false,
    video: false,
    packGiB: 155.27,
    denseGiB: 3.0,
    expertGiB: 150.0,
    ngramGiB: 0,
    quant: 'MXFP4 preview',
    repo: 'florian862-art/ERNIE-5.5-Flash-Preview-Basalt',
    file: 'ERNIE-5.5-Flash-Preview-MXFP4.basalt',
    installed: false,
    notes:
      'Measured 155.27 GiB. Excluded by disk and RAM. Text only: no vision tower, so images and video are refused.',
  },
  {
    id: 'gemma4',
    name: 'Gemma 4',
    /* "Gemma 4" alone is ambiguous on the community site: it lists Gemma-4-12B,
     * -26B-A4B and -31B separately. This row is the 26B-A4B pack, so it keys to
     * that variant only. */
    communityModel: 'Gemma-4-26B-A4B',
    params: '26B A4B (routed), 31B and 12B (dense)',
    arch: 'gemma4',
    context: 262144,
    defaultContext: 131072,
    drafter: 'assistant drafter',
    images: true,
    video: false,
    packGiB: 17.15,
    denseGiB: 2.6,
    expertGiB: 14.0,
    ngramGiB: 0,
    quant: 'NVFP4 experts, FP8 projections',
    repo: 'jesdga/Gemma-4-Basalt',
    file: 'Gemma-4-26B-A4B-it-NVFP4-F8.basalt',
    installed: false,
    notes:
      'Measured 17.15 GiB (the 31B pack is 24.3 GiB and dense, the 12B 13.4 GiB and text only). Its guide gives this card\'s shape directly: on 16 GB the 26B A4B keeps 2.6 GiB of weights plus 83 of each layer\'s 128 experts, and still holds 262,144 context at --kv fp8 (83/128 at 262K, 108/128 at 8,192). The 31B does not fit.',
  },
  {
    id: 'glm53-flash',
    name: 'GLM-5.3-Flash',
    /* No published pack, no community runs: nothing to key a speed figure to. */
    communityModel: null,
    params: 'MoE (KDA + sparse MLA)',
    arch: 'glm5next',
    context: 262144,
    defaultContext: 131072,
    drafter: 'next-n (off by default)',
    images: false,
    video: false,
    packGiB: 0,
    denseGiB: 3.0,
    expertGiB: 19.0,
    ngramGiB: 0,
    quant: 'converted from Unsloth GGUF',
    repo: null,
    file: null,
    installed: false,
    notes:
      'No published pack: converted locally from Unsloth GGUFs (GLM5.3-Flash-UD-IQ1_S and -IQ2_XXS). The engine reports its tools and thinking as not measured, and quality parity is unverified.',
  },
]

/**
 * KV bytes per cell for one of the 10 QSA layers, by `kv` setting.
 *
 * These are the documented figures, used only when the running server cannot be
 * measured. They are not exact: on the machine this plugin was written on the
 * engine measures ~1211 bytes per cell for `int8` against the 1056 below, so a
 * fit priced from the table alone understates the KV cost by about 15%.
 */
const KV_BYTES = {
  fp16: 2048,
  int8: 1056,
  k8v5: 928,
  k8v4: 816,
  nvfp4: 528,
  q4_0: 528,
}
const KV_LAYERS = 10

/** The table's bytes per token for one `kv` setting, before any measurement. */
export function kvBytesPerToken(kv = 'int8') {
  return (KV_BYTES[kv] ?? KV_BYTES.int8) * KV_LAYERS
}

/**
 * KV cost of one context.
 *
 * `measured` is the engine's own bytes-per-token, when the caller could read it
 * from a running server. It wins over the table: the pool grows with the
 * conversation, so what it actually costs is a fact about the loaded pack, not
 * a property of the `kv` name.
 */
export function kvGiB(contextTokens, kv = 'int8', measured) {
  const per = Number.isFinite(measured) && measured > 0 ? measured : kvBytesPerToken(kv)
  return (contextTokens * per) / 1024 ** 3
}

/**
 * Fit one catalog entry against the detected machine.
 *
 * Returns the recommended settings, the expected VRAM/RAM split, and a
 * verdict. `freeVramGiB` should already exclude the desktop's own use.
 * `kvBytesPerToken` is the engine's measured figure when available; without it
 * the documented table is used and the verdict says so.
 */
export function fit(model, machine, {
  context, kv = 'int8', reserveGiB = 1.0, kvBytesPerToken: measured,
} = {}) {
  const ctx = context ?? model.defaultContext
  const usableVram = Math.max(0, machine.vramGiB - machine.desktopGiB - reserveGiB)
  const kvNeeded = kvGiB(ctx, kv, measured)
  const roomForExperts = usableVram - model.denseGiB - kvNeeded

  const expertTotal = model.expertGiB
  const expertsInVram = expertTotal === 0
    ? 0
    : Math.max(0, Math.min(expertTotal, roomForExperts))
  const expertsInRam = Math.max(0, expertTotal - expertsInVram)

  const ngramRam = model.ngramGiB
  const ramNeeded = ngramRam + expertsInRam + 4.0 /* checkpoint pool */

  const fits = roomForExperts >= 0 && ramNeeded <= machine.ramGiB - machine.ramReserveGiB
  const denseOnly = expertTotal === 0

  let verdict
  if (!fits) {
    verdict = denseOnly && roomForExperts < 0
      ? 'does not fit: a dense model of this size needs more VRAM'
      : 'does not fit: not enough VRAM and RAM at this context'
  } else if (denseOnly) {
    verdict = 'fits fully in VRAM'
  } else if (expertsInRam === 0) {
    verdict = 'fits fully in VRAM'
  } else {
    const pct = (100 * expertsInVram) / expertTotal
    verdict = `fits: ${pct.toFixed(0)}% of experts in VRAM, the rest in RAM`
  }

  const warnings = []
  if (model.context < ctx) {
    warnings.push(`the model's native context is ${model.context}; ${ctx} needs rope scaling`)
  }
  if (model.ngramGiB > 0 && machine.ramGiB - machine.ramReserveGiB < ngramRam + 2) {
    warnings.push('the n-gram table alone is close to the RAM budget; use ple-io direct')
  }
  if (expertsInRam > 0 && expertsInVram / Math.max(1, expertTotal) < 0.2) {
    warnings.push('under 20% of experts stay in VRAM, so decode will be slow')
  }

  return {
    model: model.id,
    name: model.name,
    context: ctx,
    kv,
    fits,
    verdict,
    warnings,
    usableVramGiB: +usableVram.toFixed(2),
    kvGiB: +kvNeeded.toFixed(2),
    /* Whether the KV figure came from the running engine or the table. A plan
     * built on the table is an estimate, and the caller should say so. */
    kvMeasured: Number.isFinite(measured) && measured > 0,
    kvBytesPerToken: Number.isFinite(measured) && measured > 0 ? Math.round(measured) : kvBytesPerToken(kv),
    denseGiB: model.denseGiB,
    expertsInVramGiB: +expertsInVram.toFixed(2),
    expertsInRamGiB: +expertsInRam.toFixed(2),
    expertSharePct: expertTotal ? +((100 * expertsInVram) / expertTotal).toFixed(1) : 100,
    ramNeededGiB: +ramNeeded.toFixed(2),
    settings: recommendSettings(model, machine, {
      context: ctx,
      kv,
      expertsInRam,
      kvBytesPerToken: measured,
    }),
  }
}

/**
 * How many requests this machine should run at once.
 *
 * The KV pool backs every slot as its conversation grows, so each extra slot
 * costs one more conversation's worth of KV on top of the reserve. One slot is
 * always offered; a second needs room for another full-context KV without
 * pushing the experts out, which is why a 16 GB card stays at 1 and a 32 GB
 * card does not.
 *
 * The ceiling is 4: beyond that the queue rarely fills on one card, and every
 * slot is another conversation the pool has to hold.
 */
export function recommendMaxRunning(model, machine, { context, kv, kvGiB: oneKv, reserveGiB = 1.0 } = {}) {
  const kvOne = Number.isFinite(oneKv) && oneKv > 0 ? oneKv : 0
  const usable = Math.max(0, machine.vramGiB - machine.desktopGiB - reserveGiB)
  const perSlot = model.denseGiB + kvOne
  /* What one slot leaves for experts; the model cannot run below that. */
  const roomForOne = usable - perSlot
  if (roomForOne < 0) return 1
  /* A second slot is worth offering only when the experts still have room to
   * keep this model fast: the first slot already spills, so more slots would
   * just queue behind the same slow decode. */
  if (model.expertGiB > 0 && roomForOne < model.expertGiB * 0.5) return 1
  const spare = usable - perSlot - Math.min(model.expertGiB, roomForOne)
  if (spare < kvOne) return 1
  return Math.min(4, 1 + Math.floor(spare / kvOne))
}

/** The config entry this model should get on this machine. */
export function recommendSettings(model, machine, { context, kv, expertsInRam, kvBytesPerToken: measured }) {
  const kvOne = kvGiB(context, kv, measured)
  const s = {
    kv,
    'max-context': context,
    'vram-reserve-mib': Math.max(512, Math.round(machine.desktopGiB * 1024) + 256),
    'ram-reserve-mib': machine.ramReserveGiB * 1024,
    'checkpoint-pool-mib': 4096,
    'conversation-cache-mib': 2048,
    'conversation-cache-disk-mib': 16384,
    'max-running': recommendMaxRunning(model, machine, {
      context,
      kv,
      kvGiB: kvOne,
      reserveGiB: 1.0,
    }),
  }
  if (model.ngramGiB > 0) {
    const ramLeft = machine.ramGiB - machine.ramReserveGiB - expertsInRam
    s['ple-io'] = ramLeft > model.ngramGiB + 2 ? 'ram' : 'direct'
    s['resident-experts'] = true
  }
  if (model.drafter.includes('DFlash 2')) s.drafter = 'dflash2'
  else if (model.drafter.includes('MTP')) s.drafter = 'mtp'
  s.spec = 8
  if (model.images) s.vision = 'dynamic'
  return s
}

/**
 * Rank models for the list the page and the tools show.
 *
 * Order: installed first, then by recommendation, and anything that cannot run
 * on this machine at the end. Within a tier, higher expert residency ranks
 * first (more experts stay in VRAM, so decode is faster); ties fall back to a
 * smaller pack (easier to download), then the catalog's own order.
 *
 * `rows` is a list of objects each carrying `installed` (bool), `fit` (the
 * result of `fit()` for the context/kv being planned at) and `packGiB`
 * (the pack size, used only to break ties).
 */
export function rankModels(rows) {
  const rank = (r) => {
    const f = r.fit || {}
    if (r.installed) return 0
    if (f.fits) return 1
    return 2
  }
  return [...rows].sort((a, b) => {
    const ra = rank(a)
    const rb = rank(b)
    if (ra !== rb) return ra - rb
    const fa = a.fit || {}
    const fb = b.fit || {}
    const shareA = fa.expertSharePct ?? -1
    const shareB = fb.expertSharePct ?? -1
    if (shareA !== shareB) return shareB - shareA
    const packA = a.packGiB ?? Infinity
    const packB = b.packGiB ?? Infinity
    if (packA !== packB) return packA - packB
    return 0
  })
}

/** A human-readable plan for the settings page and the tools. */
export function renderPlan(fitResult) {
  const lines = []
  lines.push(`${fitResult.name} at ${fitResult.context} tokens, kv=${fitResult.kv}`)
  lines.push(`  ${fitResult.verdict}`)
  lines.push(
    `  VRAM: ${fitResult.denseGiB} dense + ${fitResult.kvGiB} kv + ` +
    `${fitResult.expertsInVramGiB} experts of ${fitResult.usableVramGiB} usable`)
  if (fitResult.expertsInRamGiB > 0) {
    lines.push(`  RAM:  ${fitResult.expertsInRamGiB} experts + n-gram table + checkpoint pool = ` +
      `${fitResult.ramNeededGiB}`)
  }
  lines.push(`  settings: ${JSON.stringify(fitResult.settings)}`)
  for (const w of fitResult.warnings) lines.push(`  ! ${w}`)
  return lines.join('\n')
}
