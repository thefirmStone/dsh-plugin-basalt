/**
 * The KV pool is a baseline plus a slope, and a single quotient is not the slope.
 *
 * Dividing `vram_parts.kv` by `ctx_used` divides the pool's fixed baseline by a
 * small number whenever the conversation is short: at 169 tokens the real box
 * reports 322639 bytes/token, 27x the true figure, which prices every model out
 * of the card and makes the whole plan say "does not fit".
 *
 * `fitKvSlope` needs two samples far enough apart to separate the two terms.
 */
import { fitKvSlope } from '../index.js'

let failures = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg)
  else { failures++; console.log('  FAIL ' + msg) }
}

const MiB = 1024 ** 2

/* --- one sample is not enough, and must be refused rather than trusted --- */
{
  ok(fitKvSlope([]) === null, 'no samples: refused')
  ok(fitKvSlope(null) === null, 'null: refused')
  ok(fitKvSlope(undefined) === null, 'undefined: refused')
  ok(fitKvSlope([{ ctxUsed: 195, kvBytes: 54525952 }]) === null,
    'a single sample is refused (it cannot separate baseline from slope)')
}

/* --- two samples too close together would divide by ~0 --- */
{
  const close = [
    { ctxUsed: 100000, kvBytes: 1.2e9 },
    { ctxUsed: 100100, kvBytes: 1.2e9 + 1000 },
  ]
  ok(fitKvSlope(close) === null, 'samples under 4096 tokens apart: refused')
}

/* --- the real curve from this machine --- */
{
  /* Measured: 52 MiB at 169 tokens, 2644 MiB at 228919 tokens. */
  const real = [
    { ctxUsed: 169, kvBytes: 54525952 },
    { ctxUsed: 228919, kvBytes: 2772443136 },
  ]
  const fit = fitKvSlope(real)
  ok(fit !== null, 'two far-apart samples produce a fit')
  ok(fit && Math.abs(fit.slope - 12100) < 900,
    `slope matches the measured ~11882 B/token (${fit ? Math.round(fit.slope) : '?'})`)
  ok(fit && Math.abs(fit.baseline / MiB - 50) < 15,
    `baseline matches the measured ~50 MiB (${fit ? (fit.baseline / MiB).toFixed(1) : '?'} MiB)`)
}

/* --- the naive quotient is the bug being replaced --- */
{
  const naive = 54525952 / 169
  ok(naive > 300000, `the naive quotient at 169 tokens is absurd (${Math.round(naive)} B/token)`)
  const fit = fitKvSlope([
    { ctxUsed: 169, kvBytes: 54525952 },
    { ctxUsed: 228919, kvBytes: 2772443136 },
  ])
  ok(fit && fit.slope * 20 < naive,
    'the fitted slope is more than 20x smaller than the naive quotient')
}

/* --- a pool that shrank is not a discount --- */
{
  ok(fitKvSlope([
    { ctxUsed: 5000, kvBytes: 2e9 },
    { ctxUsed: 500000, kvBytes: 1e9 },
  ]) === null, 'a negative slope is refused, not reported as negative cost')
}

/* --- more samples than two still fit --- */
{
  const many = [
    { ctxUsed: 8919, kvBytes: 113246208 },
    { ctxUsed: 38919, kvBytes: 476053504 },
    { ctxUsed: 108919, kvBytes: 1323302912 },
    { ctxUsed: 228919, kvBytes: 2772443136 },
  ]
  const fit = fitKvSlope(many)
  ok(fit !== null, 'four samples fit')
  ok(fit && Math.abs(fit.slope - 12100) < 900,
    `the four-point fit agrees (${fit ? Math.round(fit.slope) : '?'} B/token)`)
}

console.log(failures === 0
  ? '\ncheck-kvfit: PASS — the slope is fitted, never divided out of one sample'
  : `\ncheck-kvfit: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
