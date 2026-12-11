/**
 * max-running must follow the machine, not a constant.
 *
 * The KV pool backs every slot as its conversation grows, so each extra slot
 * costs another conversation's KV. One slot is always offered; more need room
 * that does not come out of the experts.
 */
import { CATALOG, fit, recommendMaxRunning } from '../catalog.js'

let failures = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg)
  else { failures++; console.log('  FAIL ' + msg) }
}

const moe = CATALOG.find((c) => c.id === 'qwen4-35b-a3b')      // dense 3, experts 18
const small = CATALOG.find((c) => c.id === 'gemma4')            // dense+experts well under 16 GB
const ctx = 131072

const machine = (vramGiB, desktopGiB = 0.5, ramGiB = 64) => ({
  vramGiB, desktopGiB, ramGiB, ramReserveGiB: 4,
})

/* --- a small card gets one slot --- */
{
  const r = fit(moe, machine(7.99), { context: ctx, kv: 'int8', kvBytesPerToken: 12123 })
  ok(r.settings['max-running'] === 1, '8 GB card: one slot')
}

/* --- the reference 16 GB card gets one slot --- */
{
  const r = fit(moe, machine(15.93), { context: ctx, kv: 'int8', kvBytesPerToken: 12123 })
  ok(r.settings['max-running'] === 1, '16 GB card with this model: one slot')
}

/* --- a big card gets more than one --- */
{
  const r = fit(moe, machine(31.84, 1.0, 128), { context: ctx, kv: 'int8', kvBytesPerToken: 12123 })
  ok(r.settings['max-running'] > 1, `32 GB card: ${r.settings['max-running']} slots, not one`)
  ok(r.settings['max-running'] <= 4, 'never more than the 4-slot ceiling')
}

/* --- a 24 GB card with a small model gets more than one --- */
{
  const r = fit(small, machine(24.0, 0.8), { context: ctx, kv: 'int8', kvBytesPerToken: 12123 })
  ok(r.settings['max-running'] > 1, `24 GB card with a small model: ${r.settings['max-running']} slots`)
}

/* --- a larger context costs slots --- */
{
  const big = fit(moe, machine(31.84, 1.0, 128), { context: 262144, kv: 'int8', kvBytesPerToken: 12123 })
  const smallCtx = fit(moe, machine(31.84, 1.0, 128), { context: 16384, kv: 'int8', kvBytesPerToken: 12123 })
  ok(big.settings['max-running'] <= smallCtx.settings['max-running'],
    `262144 ctx (${big.settings['max-running']}) is not more permissive than 16384 ctx (${smallCtx.settings['max-running']})`)
}

/* --- it is a function of the machine, not a constant --- */
{
  const seen = new Set()
  for (const v of [7.99, 15.93, 24.0, 31.84, 48.0]) {
    seen.add(fit(moe, machine(v, 1.0, 128), { context: ctx, kv: 'int8', kvBytesPerToken: 12123 }).settings['max-running'])
  }
  ok(seen.size > 1, `the value varies across cards (saw ${[...seen].sort().join(', ')})`)
  ok(![...seen].some((n) => n < 1), 'never below one slot')
}

/* --- the helper itself --- */
{
  ok(recommendMaxRunning(moe, machine(31.84, 1.0), { context: ctx, kv: 'int8', kvGiB: 1.48 }) >= 1,
    'recommendMaxRunning always offers at least one slot')
  /* A card that cannot hold even the dense weights still reports 1, not 0. */
  ok(recommendMaxRunning(moe, machine(1.0, 0.5), { context: ctx, kv: 'int8', kvGiB: 1.48 }) === 1,
    'a card too small for the model still reports one slot')
}

console.log(failures === 0
  ? '\ncheck-slots: PASS — max-running follows VRAM, context and model size'
  : `\ncheck-slots: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
