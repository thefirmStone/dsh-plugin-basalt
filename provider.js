/**
 * Basalt as a DSH model provider.
 *
 * Basalt speaks the OpenAI chat protocol, so this adapter translates the
 * Harness message and stream vocabulary to and from `/v1/chat/completions`.
 *
 * It registers under the route `basalt`, and advertises the model the running
 * server reports, so the model selector lists it like any other provider.
 */

import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * DSH reasoning effort ids onto the levels this model's chat template accepts.
 *
 * The qwen4 encoder only knows `xhigh | high | low | off`, and rejects anything
 * else, so `max` lands on `xhigh` and `medium` on `high`. Only `reasoning_effort`
 * is sent: the encoder's (enable_thinking, reasoning_effort) table marks
 * `false` paired with any effort a conflict, which the server answers with an
 * error rather than a default.
 */
const EFFORT_TO_BASALT = {
  off: 'off',
  low: 'low',
  medium: 'high',
  high: 'high',
  xhigh: 'xhigh',
  max: 'xhigh',
}

/** Advertised per-request controls, in the Harness effort vocabulary. */
const REASONING_INFO = Object.freeze({
  efforts: [
    Object.freeze({ id: 'off', name: 'Off', description: 'Answer without thinking; the fastest reply.' }),
    Object.freeze({ id: 'low', name: 'Low', description: 'Brief thinking before the answer.' }),
    Object.freeze({ id: 'high', name: 'High', description: 'Default thinking depth.' }),
    Object.freeze({ id: 'max', name: 'Max', description: 'Longest thinking this model accepts.' }),
  ],
  defaultEffort: 'high',
})

/** Chunk kinds the Harness understands, produced as a stream. */
const CHUNK = {
  BLOCK_START: 'block-start',
  TEXT_DELTA: 'text-delta',
  REASONING_DELTA: 'reasoning-delta',
  TOOL_CALL_DELTA: 'tool-call-delta',
  USAGE: 'usage',
  FINISH: 'finish',
}

/**
 * Methods the llm registry calls on an adapter, enumerated from the running
 * runtime's own call sites (`registration.adapter.X(`): `providerInfo` and
 * `providerRetryPolicy` at registration, `listModels` in the model directory,
 * `resolveModel` in `resolveModelInfo`, and `prepareCall` on every request.
 *
 * A missing one throws at registration with a bare "is not a function", and
 * `prepareCall` is missing per-request instead, so `checkAdapter()` names what
 * is absent before registering.
 */
export const REQUIRED_ADAPTER_METHODS = [
  'providerInfo',
  'providerRetryPolicy',
  'imageRequestPricing',
  'imageRequestTarget',
  'listModels',
  'resolveModel',
  'prepareCall',
  'stream',
]

/** Throw a readable error naming every method an adapter instance lacks. */
export function checkAdapter(adapter) {
  const missing = REQUIRED_ADAPTER_METHODS.filter(
    (m) => typeof adapter?.[m] !== 'function')
  if (missing.length) {
    throw new Error(`the Basalt adapter is missing ${missing.join(', ')}`)
  }
  return adapter
}

/**
 * DSH 0.4 app-attribution: every provider HTTP request must carry the static
 * public User-Agent from @deepseek-ai/dsh-llm/attribution. Resolved through the
 * running DSH installation (never hard-coded here) so the version follows the
 * host; when the package is unavailable (e.g. an offline unit test), send a
 * neutral fallback rather than no header at all.
 */
export function attributionHeaders() {
  try {
    const hostDir = process.env.DSH_INSTALL_DIR
      ? process.env.DSH_INSTALL_DIR.replaceAll('\\', '/').split('/node_modules/')[0]
      : 'E:/DSH/resources/app.asar/dsh'
    const hostRequire = createRequire(hostDir + '/package.json')
    const mod = hostRequire('@deepseek-ai/dsh-llm')
    if (mod && typeof mod.attributionHeaders === 'function') return mod.attributionHeaders()
  } catch { /* fall through to the neutral identity */ }
  return { 'user-agent': 'deepseek-harness/0.4.0-rc.1 (+https://github.com/deepseek-ai/deepseek-harness)' }
}

/** Map an HTTP status to the failure code the Harness routes on. */
function failureCodeForStatus(status) {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status === 404) return 'UNKNOWN_MODEL'
  if (status === 400 || status === 422) return 'INVALID_CONFIG'
  if (status === 413) return 'CONTEXT_WINDOW_EXCEEDED'
  return `HTTP_${status}`
}

/**
 * Harness models two input modalities (`text`, `image`). Basalt also reports
 * `video`, which the registry's ModelModalityMap has no entry for, so anything
 * outside that pair is dropped rather than passed through.
 */
function safeModalities(list, fallback) {
  const kept = Array.isArray(list) ? list.filter((m) => m === 'text' || m === 'image') : []
  return kept.length ? kept : fallback
}

/**
 * Combine the caller's cancellation with a timeout, so a discovery lookup that
 * the registry aborted settles promptly instead of holding the request open.
 */
function callSignal(signal, timeoutMs) {
  const timer = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timer]) : timer
}

/**
 * Resolve the bytes one Harness attachment reference points at.
 *
 * The Harness content-addresses normalized attachments at
 * `<DSH_HOME>/attachments/v1/objects/<2-hex-prefix>/<sha256>` and identifies
 * them as `sha256:<hex>`, so an adapter that wants to forward an image can
 * derive the object path from the id alone. The digest is recomputed before the
 * bytes are used: a mismatch means the store is not what this id describes, and
 * dropping the image is safer than sending unrelated bytes to the model.
 */
function attachmentBytes(ref, root) {
  const id = typeof ref?.attachmentId === 'string' ? ref.attachmentId : ''
  const hex = id.startsWith('sha256:') ? id.slice(7) : id
  if (!/^[0-9a-f]{64}$/.test(hex)) return null
  let buf
  try {
    buf = readFileSync(join(root, 'objects', hex.slice(0, 2), hex))
  } catch {
    return null
  }
  if (createHash('sha256').update(buf).digest('hex') !== hex) return null
  return buf
}

/** The Harness attachment object store, under the active DSH home. */
function attachmentRoot(explicit) {
  if (typeof explicit === 'string' && explicit.trim()) return explicit.trim()
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'attachments', 'v1')
}

/**
 * Flatten one Harness message to OpenAI content.
 *
 * Text blocks join with newlines; an image becomes an `image_url` part carrying
 * the stored bytes inline, which is what a local server wants (no files
 * endpoint exists). Images whose bytes cannot be resolved are named instead of
 * silently dropped, so the model can say it did not receive them.
 */
function contentParts(content, root) {
  if (typeof content === 'string') return { text: content, parts: null }
  if (!Array.isArray(content)) return { text: '', parts: null }
  const texts = []
  let parts = null
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') {
      texts.push(block.text)
    } else if (block.type === 'image') {
      const bytes = attachmentBytes(block.attachment, root)
      const mediaType = block.attachment?.mediaType || 'image/png'
      if (parts === null) parts = texts.map((t) => ({ type: 'text', text: t }))
      if (bytes) {
        parts.push({ type: 'image_url', image_url: { url: `data:${mediaType};base64,${bytes.toString('base64')}` } })
      } else {
        const name = block.attachment?.name || 'an image'
        parts.push({ type: 'text', text: `[${name} could not be read from the attachment store]` })
      }
    } else if (block.type === 'file') {
      texts.push(`[file: ${block.attachment?.name || 'unnamed'}]`)
      if (parts !== null) parts.push({ type: 'text', text: `[file: ${block.attachment?.name || 'unnamed'}]` })
    }
  }
  return { text: texts.join('\n'), parts }
}

/** Pull plain text out of a Harness content block list. */
function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else if (block.type === 'image') parts.push('[image]')
  }
  return parts.join('\n')
}

/** One Harness message to one OpenAI message. */
function toOpenAiMessage(msg, root) {
  if (!msg || typeof msg !== 'object') return null

  /* Tool results map to the OpenAI `tool` role, one per call id. The role only
   * carries text, so an image in a tool result stays a named placeholder. */
  if (msg.role === 'tool' || msg.role === 'tool_result') {
    return {
      role: 'tool',
      tool_call_id: msg.toolCallId || msg.tool_call_id || msg.id || '',
      content: textOfContent(msg.content),
    }
  }

  const role = msg.role === 'assistant' ? 'assistant'
    : msg.role === 'system' || msg.role === 'developer' ? 'system'
      : 'user'

  const { text, parts } = contentParts(msg.content, root)
  /* `developer` is a distinct Harness role; OpenAI chat has no such role, and
   * Basalt keys its chat template on the role string, so it folds to system. */
  const out = { role: msg.role === 'developer' ? 'system' : role, content: parts ?? text }

  /* Replay an assistant turn's tool calls so the provider sees them. */
  if (role === 'assistant' && Array.isArray(msg.content)) {
    const calls = msg.content.filter((b) => b && b.type === 'tool-call')
    if (calls.length) {
      out.tool_calls = calls.map((c) => ({
        id: c.toolCallId || c.id || '',
        type: 'function',
        function: { name: c.name || '', arguments: c.arguments || '{}' },
      }))
      if (!out.content) out.content = null
    }
  }

  return out
}

/** Harness tool definitions to OpenAI `tools`. */
function toOpenAiTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return undefined
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description || '',
      parameters: t.parameters || { type: 'object', properties: {} },
    },
  }))
}

/**
 * Read one SSE stream from the server and yield Harness chunks.
 *
 * Basalt emits OpenAI-shaped `data:` lines, ending with `[DONE]`.
 *
 * Block indices follow the Harness assembler: `block-start` pins a block index
 * to one `blockType` for its whole life, and later deltas of a different type
 * on that same index are merged into the pinned block. So reasoning, visible
 * text, and every individual tool call each get their own index; reusing one
 * index for the turn would hide the answer inside a reasoning block and drop
 * the tool calls entirely.
 */
async function* readStream(body, signal) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let usage = null
  let stopReason = null
  let nextIndex = 0
  const open = {}
  const toolSlots = new Map()

  const startOf = (blockType) => {
    if (open[blockType] !== undefined) return null
    open[blockType] = nextIndex
    nextIndex += 1
    return { type: CHUNK.BLOCK_START, index: open[blockType], blockType }
  }

  try {
    while (true) {
      if (signal?.aborted) {
        yield {
          type: CHUNK.FINISH,
          reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'the request was cancelled' } },
        }
        return
      }
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let nl
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (!line || !line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (payload === '[DONE]') continue
        let obj
        try {
          obj = JSON.parse(payload)
        } catch {
          continue
        }
        /* Basalt reports a mid-stream refusal (its RAM guard, a model that
         * failed to load) as an `error` frame with no `choices`. Ignoring it
         * left the caller with zero blocks and a `stop` finish, which reads as
         * "the model answered nothing" instead of "the request was refused". */
        if (obj.error) {
          const failure = obj.error
          yield {
            type: CHUNK.FINISH,
            reason: {
              kind: 'error',
              failure: {
                code: 'HTTP_500',
                message: failure.message || failure.type || 'the server refused the request',
              },
            },
          }
          return
        }
        if (obj.usage) usage = obj.usage
        const choice = obj.choices && obj.choices[0]
        if (!choice) continue
        if (choice.finish_reason) stopReason = choice.finish_reason
        const delta = choice.delta || {}

        if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
          const start = startOf('reasoning')
          if (start) yield start
          yield { type: CHUNK.REASONING_DELTA, index: open.reasoning, text: delta.reasoning_content }
        }
        if (typeof delta.content === 'string' && delta.content) {
          const start = startOf('text')
          if (start) yield start
          yield { type: CHUNK.TEXT_DELTA, index: open.text, text: delta.content }
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            /* One OpenAI stream interleaves several tool calls by `index`, and the
             * id and name usually ride only on the first fragment of each: keying
             * by the id would open a second block as soon as a later fragment
             * omits it, splitting one call's name from its arguments. The Harness
             * assembler also overwrites the id from every fragment, so the stored
             * id is replayed on each one. */
            const slot = Number.isInteger(tc.index) ? tc.index : (tc.id || `anon-${toolSlots.size}`)
            let entry = toolSlots.get(slot)
            if (entry === undefined) {
              entry = { index: nextIndex, id: tc.id || `call-${slot}`, name: undefined }
              nextIndex += 1
              toolSlots.set(slot, entry)
              yield { type: CHUNK.BLOCK_START, index: entry.index, blockType: 'tool-call' }
            }
            if (tc.id) entry.id = tc.id
            if (tc.function?.name) entry.name = tc.function.name
            yield {
              type: CHUNK.TOOL_CALL_DELTA,
              index: entry.index,
              id: entry.id,
              name: entry.name,
              argumentsDelta: tc.function?.arguments || '',
            }
          }
        }
      }
    }
    if (usage) yield { type: CHUNK.USAGE, usage: toHarnessUsage(usage) }
    yield { type: CHUNK.FINISH, reason: { kind: finishKindFor(stopReason, toolSlots.size) } }
  } finally {
    try {
      /* cancel() returns a promise that rejects when the stream is already
       * errored (e.g. the abort above); an unhandled rejection here is fatal
       * in the host, so swallow it asynchronously too. */
      const p = reader.cancel()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } catch { /* ignore */ }
  }
}

/** Map one OpenAI `finish_reason` onto the Harness finish vocabulary. */
function finishKindFor(stopReason, toolCallCount) {
  if (stopReason === 'length') return 'max-tokens'
  if (stopReason === 'tool_calls' || stopReason === 'function_call') return 'tool-calls'
  if (stopReason == null && toolCallCount > 0) return 'tool-calls'
  return 'stop'
}

/** OpenAI usage fields to the Harness `TokenUsage` names the meter reads. */
function toHarnessUsage(u) {
  const promptTotal = Number(u.prompt_tokens ?? u.inputTokens ?? 0)
  const outputTokens = Number(u.completion_tokens ?? u.outputTokens ?? 0)
  const cached = u.prompt_tokens_details?.cached_tokens ?? u.cacheReadTokens
  const cacheReadTokens = cached === undefined ? undefined : Number(cached)
  /* DSH 0.4 TokenUsage counts are disjoint: inputTokens is uncached input only,
   * prompt_tokens_details.cached_tokens is folded into prompt_tokens and must
   * be subtracted back out. */
  const inputTokens = cacheReadTokens === undefined
    ? promptTotal
    : Math.max(0, promptTotal - cacheReadTokens)
  const reasoning = u.completion_tokens_details?.reasoning_tokens ?? u.reasoningTokens
  const totalTokens = Number.isFinite(Number(u.total_tokens))
    ? Number(u.total_tokens)
    : inputTokens + (cacheReadTokens ?? 0) + outputTokens
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(reasoning === undefined ? {} : { reasoningTokens: Number(reasoning) }),
  }
}

/**
 * The adapter: one provider route, speaking OpenAI chat to Basalt.
 */
export class BasaltAdapter {
  constructor({ endpoint, requestTimeoutMs, model, contextWindow, attachmentsDir, capacities, route, apiKey }) {
    this.endpoint = endpoint
    this.requestTimeoutMs = requestTimeoutMs
    this.apiKey = typeof apiKey === 'string' ? apiKey.trim() : ''
    /* `route` is a resolver the plugin supplies so the model name and each
     * alias's capacity are read fresh on every use. The constructor values are
     * only a seed: they are what the config said at registration, and a config
     * edited afterwards (a new `max-context`, a renamed alias, an added model)
     * must not keep being served from memory. */
    this._route = typeof route === 'function' ? route : null
    this.defaultModel = model
    /* `{ alias: max-context }` for every entry in the config file, so a model that
     * is not loaded yet still reports its own window instead of the loaded one's. */
    this.capacities = capacities && typeof capacities === 'object' ? capacities : {}
    this.attachmentRoot = attachmentRoot(attachmentsDir)
    this._props = null
    this._propsAt = 0
    /* Static capacity used when the server is not answering: compaction needs
     * a declared contextWindow for every route it may price, and a missing one
     * fails the model switch with "no context capacity for <route>". */
    this.fallbackContextWindow = Number.isInteger(contextWindow) && contextWindow > 0
      ? contextWindow
      : undefined
    this.ProviderName = 'Basalt'
  }

  /** Bearer auth when the server was started with --api-key; empty otherwise. */
  authHeaders() {
    return this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}
  }

  /**
   * The route as it currently is: through the resolver when one was given, so a
   * config edit reaches DSH on the next lookup instead of on the next restart.
   * The seed values answer only when there is no resolver or it failed.
   */
  async routeState() {
    if (this._route) {
      try {
        const r = await this._route()
        if (r && typeof r === 'object') {
          return {
            model: r.model || this.defaultModel,
            capacities: r.capacities || this.capacities,
            contextWindow: r.contextWindow || this.fallbackContextWindow || null,
          }
        }
      } catch { /* fall through to the seed */ }
    }
    return {
      model: this.defaultModel,
      capacities: this.capacities,
      contextWindow: this.fallbackContextWindow || null,
    }
  }

  providerInfo(provider) {
    return {
      id: provider,
      name: 'Basalt (local)',
      badge: { text: 'local', tone: 'info' },
    }
  }

  /**
   * The retry policy captured with this route.
   *
   * Returning `undefined` selects the runtime's normal defaults. The method
   * must exist: the registry calls it on every adapter at registration time.
   */
  providerRetryPolicy(_provider) {
    return undefined
  }

  /** Per-image pricing is not modelled for a local server. */
  imageRequestPricing(_provider, _model) {
    return undefined
  }

  /**
   * Where one image request goes. A local server reads the image inline, so
   * the image travels with the request rather than to a files endpoint.
   */
  imageRequestTarget(_provider, _model, image) {
    const maxImageBytes = Math.max(1, Number(image.bytes) || 2097152)
    return {
      width: Number(image.width) || 2000,
      height: Number(image.height) || 2000,
      maxImageBytes,
      imageTargetBytes: maxImageBytes,
    }
  }

  async listModels(provider) {
    /* Ask the running server what it serves, so the selector matches reality. */
    try {
      const res = await fetch(`${this.endpoint}/v1/models`, {
        headers: { Accept: 'application/json', ...attributionHeaders(), ...this.authHeaders() },
        signal: AbortSignal.timeout(8000),
      })
      if (res.ok) {
        const data = await res.json()
        const rows = Array.isArray(data?.data) ? data.data : []
        if (rows.length) {
          /* `failed` rows are named by the config but cannot load; the server
           * answers 503 for them, so the selector should not offer them. An
           * `unloaded` row stays: that is a lazy or swapped-away model the next
           * request loads, and the wait is handled server-side. */
          return rows
            .filter((m) => m?.id && m?.status?.value !== 'failed')
            .map((m) => ({
              provider,
              id: m.id,
              name: m.id,
              description: m?.status?.value === 'loaded'
                ? 'Loaded now'
                : m?.status?.value ? `Basalt: ${m.status.value}` : 'Local model served by Basalt',
              inputModalities: safeModalities(m.architecture?.input_modalities, ['text', 'image']),
            }))
        }
      }
    } catch { /* fall through to what the config file describes */ }
    /* Server silent: every alias in the config is still a route the next start
     * will serve, so advertise them all rather than one remembered default. */
    const state = await this.routeState()
    const aliases = Object.keys(state.capacities || {})
    const listed = aliases.length ? aliases : (state.model ? [state.model] : [])
    return listed.map((id) => ({
      provider,
      id,
      name: id,
      description: state.capacities?.[id]
        ? `Basalt (server offline) — configured for ${state.capacities[id]} tokens`
        : 'Local model served by Basalt on this machine',
      inputModalities: ['text', 'image'],
    }))
  }

  async resolveModel(provider, model, signal) {
    /* Capacity is per model, and the server-wide `context.native` describes only
     * the model that is loaded right now. With several packs configured — or a
     * lazy one that has not loaded yet — using that value for every alias prices
     * compaction against the wrong window, so the row's own `meta.n_ctx` wins,
     * then the config's entry for that alias, then the server value when this
     * really is the loaded model. */
    let contextWindow
    let modalities
    try {
      const res = await fetch(`${this.endpoint}/v1/status`, {
        headers: { Accept: 'application/json', ...attributionHeaders(), ...this.authHeaders() },
        signal: callSignal(signal, 5000),
      })
      if (res.ok) {
        const st = await res.json()
        const row = Array.isArray(st?.models)
          ? st.models.find((m) => m?.id === model)
          : undefined
        modalities = row?.architecture?.input_modalities
        if (Number.isInteger(row?.meta?.n_ctx) && row.meta.n_ctx > 0) contextWindow = row.meta.n_ctx
      }
    } catch { /* fall back to what the config file says */ }

    if (!contextWindow) {
      /* Nothing live answered for this alias: ask the config, which is the truth
       * for a lazy or swapped-away entry, and only then the seed from
       * registration. Never a built-in constant. */
      const state = await this.routeState()
      contextWindow = state.capacities?.[model]
        || (model === state.model ? state.contextWindow : null)
    }

    /* `/props` is what the server itself says about the loaded model: whether the
     * chat template takes a reasoning effort, and which media it can read. It is
     * only trustworthy for that model, so another alias keeps the documented
     * assumption instead of inheriting a different template's caps. */
    const props = await this.props(signal)
    const caps = props?.model_alias === model ? props?.chat_template_caps : undefined
    const effortSupport = caps ? caps.supports_reasoning_effort === true : true
    if (props?.model_alias === model && props?.modalities?.vision && !modalities) modalities = ['text', 'image']

    return {
      provider,
      id: model,
      name: `Basalt ${model}`,
      description: `Local model served by this machine's Basalt server`,
      inputModalities: safeModalities(modalities, ['text', 'image']),
      ...(contextWindow ? { context: { contextWindow } } : {}),
      ...(effortSupport ? { reasoning: REASONING_INFO } : {}),
    }
  }

  /**
   * The server's `/props`, cached for a few seconds: `resolveModel` runs before
   * every request, and one local round trip per request is worth avoiding while
   * a stale-but-valid answer is cheap.
   */
  async props(signal) {
    const now = Date.now()
    if (this._props && now - this._propsAt < 15000) return this._props
    try {
      const res = await fetch(`${this.endpoint}/props`, {
        headers: { Accept: 'application/json', ...attributionHeaders(), ...this.authHeaders() },
        signal: callSignal(signal, 4000),
      })
      if (res.ok) {
        this._props = await res.json()
        this._propsAt = now
      }
    } catch { /* keep the last known answer */ }
    return this._props ?? null
  }

  /**
   * Bind one model route to this adapter generation: the registry calls this
   * for every request, and then validates `model` with the same rules it
   * applies to `resolveModel` before dispatching through `stream`.
   *
   * This must be implemented explicitly rather than inherited: `BasaltAdapter`
   * is a standalone class, so the `LlmAdapter` base default (which does exactly
   * this) is not on its prototype chain. Omitting it fails the first real call
   * with "registration.adapter.prepareCall is not a function".
   */
  async prepareCall(provider, model, signal) {
    const info = await this.resolveModel(provider, model, signal)
    return {
      model: info,
      stream: (options) => this.stream(options),
    }
  }

  /**
   * One streamed model call.
   *
   * `options` carries the Harness request: messages, tools, controls. The
   * result is an async iterable of chunks ending with exactly one `finish`.
   */
  async *stream(options) {
    const messages = (options.messages || []).map((m) => toOpenAiMessage(m, this.attachmentRoot)).filter(Boolean)

    /* `system` is a separate GenerateOptions field, not a message: skipping it
     * would run an agent turn with no instructions at all. A system message
     * also appears in `messages` on some routes, so only prepend when absent. */
    if (typeof options.system === 'string' && options.system.trim()) {
      const hasSystem = messages.some((m) => m.role === 'system')
      if (!hasSystem) messages.unshift({ role: 'system', content: options.system })
    }

    /* The route's model comes from the resolver: after a config edit the current
     * alias is what the server will serve, and an unqualified request must not
     * still point at the seed from registration. An explicit options.model wins. */
    const state = await this.routeState()
    const body = {
      model: options.model || state.model || this.defaultModel,
      messages,
      stream: true,
      stream_options: { include_usage: true },
    }

    const tools = toOpenAiTools(options.tools)
    if (tools) body.tools = tools

    if (typeof options.temperature === 'number') body.temperature = options.temperature
    if (typeof options.maxTokens === 'number') body.max_tokens = options.maxTokens
    if (Array.isArray(options.stop) && options.stop.length) body.stop = options.stop
    if (typeof options.topP === 'number') body.top_p = options.topP
    if (typeof options.topK === 'number') body.top_k = options.topK

    /* The requested thinking level, in the name this template accepts. */
    const effort = EFFORT_TO_BASALT[options.reasoningEffort]
    if (effort) body.reasoning_effort = effort

    const controller = new AbortController()
    const onAbort = () => controller.abort()
    options.signal?.addEventListener?.('abort', onAbort)
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs || 600000)

    let res
    try {
      res = await fetch(`${this.endpoint}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...this.authHeaders(),
          ...attributionHeaders(),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (err) {
      clearTimeout(timer)
      const aborted = err?.name === 'AbortError'
      yield {
        type: CHUNK.FINISH,
        reason: {
          kind: aborted ? 'aborted' : 'error',
          failure: {
            code: aborted ? 'ABORTED' : 'HTTP_0',
            message: `cannot reach Basalt at ${this.endpoint}: ${err.message}`,
          },
        },
      }
      return
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '')
      clearTimeout(timer)
      yield {
        type: CHUNK.FINISH,
        reason: {
          kind: 'error',
          failure: {
            code: failureCodeForStatus(res.status),
            message: `Basalt answered ${res.status}${text ? ': ' + text.slice(0, 300) : ''}`,
            status: res.status,
          },
        },
      }
      return
    }

    try {
      yield* readStream(res.body, controller.signal)
    } catch (err) {
      /* The stream reader throws AbortError when the timeout timer (or the
       * caller's signal) aborts the fetch mid-read. Letting that escape the
       * generator becomes a fatal load failure in the host, so it is turned
       * into the same terminal finish chunk the pre-stream failures yield. */
      const aborted = err?.name === 'AbortError' || controller.signal.aborted
      const callerAborted = options.signal?.aborted === true
      const ms = this.requestTimeoutMs || 600000
      yield {
        type: CHUNK.FINISH,
        reason: aborted && callerAborted
          ? {
              kind: 'aborted',
              failure: { code: 'ABORTED', message: 'the request was cancelled' },
            }
          : aborted
            ? {
                kind: 'error',
                failure: {
                  code: 'TIMEOUT',
                  message: `Basalt did not finish within ${Math.round(ms / 1000)}s`,
                },
              }
            : {
                kind: 'error',
                failure: {
                  code: 'STREAM_ERROR',
                  message: `Basalt stream failed: ${err?.message || String(err)}`,
                },
              },
      }
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener?.('abort', onAbort)
    }
  }
}
