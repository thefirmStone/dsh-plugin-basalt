/**
 * Validate the emitted chunk stream against the Harness StreamChunk contract,
 * not just "did a reply come back":
 *
 *   { type:'block-start', index, blockType }
 *   { type:'text-delta' | 'reasoning-delta', index, text }
 *   { type:'tool-call-delta', index, id, name?, argumentsDelta }
 *   { type:'usage', usage: { inputTokens, outputTokens, ... } }
 *   { type:'finish', reason: { kind, failure? } }
 *
 * and replay BlockAssembler's own rule — a block index is pinned to the
 * blockType of its first content — so a merge mistake (answer swallowed into
 * the reasoning block, tool calls dropped) fails here instead of in an agent
 * turn that produces no tool calls.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BasaltAdapter, checkAdapter } from '../provider.js'

const PROVIDER = 'basalt'
const MODEL = 'qwen4-35b-a3b'
const TYPES = new Set(['block-start', 'text-delta', 'reasoning-delta', 'tool-call-delta', 'usage', 'finish'])

/* The expected capacity comes from the config this install manages, not from a
 * constant: the window is a setting, and hard-coding it makes this test fail the
 * moment it changes (as it has). */
const { discoverInstall } = await import('../discovery.js')
const install = await discoverInstall()
const EXPECT_CTX = install.configPath && existsSync(install.configPath)
  ? Number(JSON.parse(readFileSync(install.configPath, 'utf8')).models?.[0]?.['max-context']) || 262144
  : 262144

const adapter = checkAdapter(new BasaltAdapter({
  endpoint: 'http://127.0.0.1:8080',
  requestTimeoutMs: 120000,
  model: MODEL,
  contextWindow: EXPECT_CTX,
}))

const out = []
const fails = []
const prepared = await adapter.prepareCall(PROVIDER, MODEL, AbortSignal.timeout(10000))
if (!Number.isInteger(prepared.model.context?.contextWindow) || prepared.model.context.contextWindow <= 0) {
  fails.push(`prepareCall: no declared context capacity, got ${JSON.stringify(prepared.model.context)}`)
}
if (typeof prepared.stream !== 'function') fails.push('prepareCall: stream is not a function')

/** Mirror of the registry's BlockAssembler, reduced to what can go wrong here. */
function assemble(chunks) {
  const partials = new Map()
  const order = []
  const touch = (index, blockType) => {
    if (!partials.has(index)) {
      partials.set(index, { blockType, text: '', toolCallArguments: '', id: undefined, name: '' })
      order.push(index)
    }
    return partials.get(index)
  }
  let finish = null
  let usage = null
  for (const c of chunks) {
    if (c.type === 'block-start') touch(c.index, c.blockType)
    else if (c.type === 'text-delta') touch(c.index, 'text').text += c.text
    else if (c.type === 'reasoning-delta') touch(c.index, 'reasoning').text += c.text
    else if (c.type === 'tool-call-delta') {
      const p = touch(c.index, 'tool-call')
      if (c.id) p.id = c.id
      if (c.name) p.name = c.name
      p.toolCallArguments += c.argumentsDelta || ''
    } else if (c.type === 'usage') usage = c.usage
    else if (c.type === 'finish') finish = c.reason
  }
  return {
    finish,
    usage,
    blocks: order.map((i) => {
      const p = partials.get(i)
      if (p.blockType === 'tool-call') return { type: 'tool-call', id: p.id, name: p.name, arguments: p.toolCallArguments }
      return { type: p.blockType, text: p.text }
    }),
  }
}

function shapeCheck(label, chunks) {
  for (const c of chunks) {
    if (!TYPES.has(c.type)) { fails.push(`${label}: unknown chunk type ${JSON.stringify(c.type)}`); continue }
    if (c.type === 'finish') {
      if (!c.reason || typeof c.reason.kind !== 'string') fails.push(`${label}: finish must carry reason.kind, got ${JSON.stringify(c.reason)}`)
      if ((c.reason?.kind === 'error' || c.reason?.kind === 'aborted') && typeof c.reason.failure?.code !== 'string') {
        fails.push(`${label}: ${c.reason.kind} finish needs failure.code`)
      }
    }
    if (c.type === 'usage') {
      const u = c.usage
      if (!Number.isInteger(u?.inputTokens) || !Number.isInteger(u?.outputTokens)) {
        fails.push(`${label}: usage must be Harness TokenUsage (inputTokens/outputTokens), got ${JSON.stringify(u)}`)
      }
    }
    if (c.type === 'tool-call-delta' && typeof c.id !== 'string') fails.push(`${label}: tool-call-delta needs a string id`)
    if (['text-delta', 'reasoning-delta', 'tool-call-delta', 'block-start'].includes(c.type) && !Number.isInteger(c.index)) {
      fails.push(`${label}: ${c.type} index must be an integer`)
    }
  }
}

async function drive(label, options, expect) {
  const chunks = []
  for await (const c of prepared.stream({ model: MODEL, signal: AbortSignal.timeout(120000), ...options })) chunks.push(c)
  shapeCheck(label, chunks)
  const a = assemble(chunks)
  out.push(`${label}: blocks=[${a.blocks.map((b) => b.type).join(', ')}] finish=${a.finish?.kind} usage=${JSON.stringify(a.usage)}`)
  if (a.finish?.kind !== expect?.finish) fails.push(`${label}: expected finish ${expect?.finish}, got ${JSON.stringify(a.finish)}`)
  if (expect?.text) {
    const texts = a.blocks.filter((b) => b.type === 'text')
    if (!texts.length) fails.push(`${label}: no visible text block (the answer was merged into another block)`)
    else if (!expect.text.test(texts.map((b) => b.text).join(''))) fails.push(`${label}: text block did not match ${expect.text}`)
  }
  if (expect?.tool) {
    const calls = a.blocks.filter((b) => b.type === 'tool-call')
    if (!calls.length) fails.push(`${label}: the tool call was dropped during assembly`)
    else for (const c of calls) {
      if (c.name !== expect.tool) fails.push(`${label}: tool name ${JSON.stringify(c.name)} != ${expect.tool}`)
      if (!c.id) fails.push(`${label}: tool call has no id`)
      let parsed
      try { parsed = JSON.parse(c.arguments || '{}') } catch (err) { fails.push(`${label}: tool arguments are not JSON (${c.arguments}): ${err.message}`); continue }
      out.push(`    ${c.name}(${JSON.stringify(parsed)})`)
      if (expect.toolArgs && !Object.keys(parsed).some((k) => k === expect.toolArgs)) fails.push(`${label}: expected argument ${expect.toolArgs}`)
    }
  }
  if (expect?.usage && !a.usage) fails.push(`${label}: no usage reported`)
  return a
}

/* 1. plain answer: reasoning and visible text must land in separate blocks */
await drive('plain', {
  messages: [{ role: 'user', content: 'Reply with exactly: adapter ok' }],
  maxTokens: 64,
}, { finish: 'stop', text: /adapter ok/, usage: true })

/* 2. tool call: must survive assembly as a tool-call block */
const tools = [{
  name: 'get_weather',
  description: 'Report the weather for a city.',
  parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
}]
const t = await drive('tools', {
  messages: [{ role: 'user', content: 'What is the weather in Osaka? Call get_weather now.' }],
  tools,
  maxTokens: 256,
}, { finish: 'tool-calls', tool: 'get_weather', toolArgs: 'city' })

/* 3. replay: the assistant tool call plus its result, then a final answer.
 *    This is the second step of every agent turn. */
const call = (t.blocks.find((b) => b.type === 'tool-call'))
if (call) {
  await drive('replay', {
    messages: [
      { role: 'user', content: 'What is the weather in Osaka?' },
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: call.id, name: call.name, arguments: call.arguments }] },
      { role: 'tool', toolCallId: call.id, content: JSON.stringify({ temp_c: 18, sky: 'clear' }) },
    ],
    tools,
    maxTokens: 128,
  }, { finish: 'stop', text: /18|clear|Osaka/i })
} else {
  out.push('replay: skipped (no tool call to replay)')
}

/* 4. max-tokens truncation must be reported, not passed off as a stop */
await drive('truncated', {
  messages: [{ role: 'user', content: 'Count from one to three hundred, one number per line.' }],
  maxTokens: 16,
}, { finish: 'max-tokens' })

/* 5. system prompt arrives through GenerateOptions.system, not as a message */
await drive('system', {
  system: 'Whatever the user asks, answer with exactly one word: PONG',
  messages: [{ role: 'user', content: 'What is the capital of France?' }],
  maxTokens: 32,
}, { finish: 'stop', text: /PONG/i })

/* 6. reasoning effort: declared in the Harness vocabulary and accepted by the
 *    server in its own. An undeclared effort list makes the registry throw
 *    UNSUPPORTED_REASONING_EFFORT for any request that carries one, which is
 *    most agent turns; a wrong name makes the server answer 400. */
const rInfo = prepared.model.reasoning
if (!Array.isArray(rInfo?.efforts) || rInfo.efforts.length === 0) {
  fails.push('resolveModel must declare reasoning.efforts (the /props caps say this template supports them)')
} else {
  out.push(`reasoning: efforts=[${rInfo.efforts.map((e) => e.id).join(',')}] default=${rInfo.defaultEffort ?? '-'}`)
  for (const e of rInfo.efforts) if (typeof e.id !== 'string' || typeof e.name !== 'string') fails.push(`effort ${JSON.stringify(e)} needs id and name`)
}

const off = await drive('effort-off', {
  messages: [{ role: 'user', content: 'Reply with exactly: PONG' }],
  reasoningEffort: 'off',
  maxTokens: 64,
}, { finish: 'stop', text: /PONG/ })
if (off.blocks.some((b) => b.type === 'reasoning')) fails.push('effort off still produced a thinking block')

const maxTurn = await drive('effort-max', {
  messages: [{ role: 'user', content: 'Reply with exactly: PONG' }],
  reasoningEffort: 'max',
  maxTokens: 128,
}, { finish: 'stop', text: /PONG/ })
if (!maxTurn.blocks.some((b) => b.type === 'reasoning')) fails.push('effort max produced no thinking block')

/* 7. an image block is read from the Harness attachment store and forwarded.
 *    Uses a real normalized object from this machine's store. */
const IMG_SHA = 'db0d10748b3609d8e5859fb59bd4cae03f1c2c84f91fb45d1c60b2f84de6144b'
const DSH_HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
const IMG_FILE = join(DSH_HOME, 'attachments', 'v1', 'objects', IMG_SHA.slice(0, 2), IMG_SHA)
if (existsSync(IMG_FILE)) {
  const st = statSync(IMG_FILE)
  const img = await drive('image', {
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'What does the text in this screenshot say? Answer briefly.' },
        {
          type: 'image',
          attachment: {
            attachmentId: `sha256:${IMG_SHA}`,
            mediaType: 'image/png',
            bytes: st.size,
            width: 430,
            height: 41,
          },
        },
      ],
    }],
    maxTokens: 256,
  }, { finish: 'stop' })
  const said = img.blocks.filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim()
  out.push(`    saw: ${JSON.stringify(said.slice(0, 160))}`)
  if (!said) fails.push('image: the model returned no text for an image request')
  if (/cannot|can'?t|unable to (see|view)|no image|don'?t see/i.test(said)) {
    fails.push('image: the model reports no image, so the attachment was not forwarded')
  }
} else {
  out.push('image: skipped (no attachment object on disk to test with)')
}

/* 7. unreachable server must fail as an error, not an empty stop */
const dead = new BasaltAdapter({ endpoint: 'http://127.0.0.1:1', requestTimeoutMs: 3000, model: MODEL, contextWindow: 262144 })
let deadFinish = null
for await (const c of dead.stream({ model: MODEL, messages: [{ role: 'user', content: 'x' }] })) if (c.type === 'finish') deadFinish = c.reason
shapeCheck('unreachable', deadFinish ? [{ type: 'finish', reason: deadFinish }] : [])
out.push(`unreachable: finish=${JSON.stringify(deadFinish)}`)
if (deadFinish?.kind !== 'error') fails.push('unreachable server must produce an error finish')
if (typeof deadFinish?.failure?.code !== 'string') fails.push('error finish must carry failure.code')

out.push('')
out.push(fails.length ? `FAIL (${fails.length}):` : 'PASS — the stream matches the Harness StreamChunk contract, and blocks assemble as intended')
for (const f of fails) out.push(`  ! ${f}`)

process.stdout.write(out.join('\n') + '\n')
process.exitCode = fails.length ? 1 : 0
