    /* ---------- the card ---------- */

    /**
     * Resolve the active locale id from the locale service.
     *
     * `props.locale` on a slot registration is the NAMESPACE the slot uses
     * (`'basalt'`), not a language tag, so it must never be read as a locale.
     * The active language lives on the service's own snapshot.
     */
    function activeLocaleId(hostLocale) {
      if (!hostLocale) return 'en'
      try {
        if (typeof hostLocale.getSnapshot === 'function') {
          const snap = hostLocale.getSnapshot()
          if (snap && typeof snap.active === 'string' && snap.active) return snap.active
        }
        if (typeof hostLocale.getLocale === 'function') {
          const snap = hostLocale.getLocale()
          if (snap && typeof snap.active === 'string' && snap.active) return snap.active
        }
      } catch { /* fall through */ }
      return 'en'
    }

    /**
     * Subscribe to the locale service so the page re-renders when the user
     * changes language. `bind()` is not a reactive read on its own.
     */
    function useLocaleRevision(hostLocale) {
      const read = () => {
        try {
          const snap = hostLocale && typeof hostLocale.getSnapshot === 'function'
            ? hostLocale.getSnapshot()
            : null
          return (snap && (snap.revision ?? snap.active)) ?? 0
        } catch {
          return 0
        }
      }
      const [revision, setRevision] = useState(read)
      useEffect(() => {
        if (!hostLocale || typeof hostLocale.subscribe !== 'function') return undefined
        let alive = true
        const off = hostLocale.subscribe(() => {
          if (alive) setRevision(read())
        })
        return () => {
          alive = false
          try { off() } catch { /* ignore */ }
        }
      }, [hostLocale])
      return revision
    }

    function BasaltPage(props) {
      const hostLocale = props && props.ctx ? props.ctx.locale : undefined
      useLocaleRevision(hostLocale)

      /* Translate through the service's own binding when it is reachable, so
       * the active language and fallback chain are the host's, not ours. */
      let t
      if (hostLocale && typeof hostLocale.bind === 'function') {
        const bound = hostLocale.bind(NS)
        t = (group, key) => bound(key === undefined ? group : `${group}.${key}`)
      } else {
        t = makeT(activeLocaleId(hostLocale))
      }

      /* One notice renderer for every async result: success is announced
       * politely, errors assertively, and both keep command output readable. */
      const notice = (kind, text, key) => h('div', {
        key,
        role: kind === 'ok' ? 'status' : 'alert',
        'aria-live': kind === 'ok' ? 'polite' : 'assertive',
        style: {
          ...(kind === 'ok' ? S.ok : S.error),
          whiteSpace: 'pre-wrap',
        },
      }, kind === 'ok' ? text : `${t('card', 'errorPrefix')}: ${text}`)

      const [snap, setSnap] = useState(null)
      const [plan, setPlan] = useState(null)
      /* Basalt's live state stream, proxied by the Host. The snapshot poll is
       * still the source for the full status grid; this stream is for the
       * fast-changing model-loading progress and request phase. */
      const [live, setLive] = useState(null)
      const [liveError, setLiveError] = useState(null)
      /* Tail of Basalt's own log stream: a compact recent-lines panel. */
      const [logs, setLogs] = useState(null)
      const [logError, setLogError] = useState(null)
      const [showLogs, setShowLogs] = useState(false)
      const [busy, setBusy] = useState(false)
      const [planBusy, setPlanBusy] = useState(false)
      const [error, setError] = useState(null)
      const [planError, setPlanError] = useState(null)
      const [context, setContext] = useState(262144)
      const [kv, setKv] = useState('int8')
      /* Speed filters. `null` means "not chosen yet": the first plan response
       * fills them with the detected configuration, or `all` when nothing was
       * detected. A user pick then wins over that default. */
      const [gpuFilter, setGpuFilter] = useState(null)
      const [quantFilter, setQuantFilter] = useState(null)
      const gpuTouched = useRef(false)
      const quantTouched = useRef(false)
      const [applying, setApplying] = useState(null)
      const [applyMsg, setApplyMsg] = useState(null)
      const [selected, setSelected] = useState(null)
      const [controlling, setControlling] = useState(null)
      const [controlMsg, setControlMsg] = useState(null)
      const [current, setCurrent] = useState(null)
      const [currentError, setCurrentError] = useState(null)
      const [draft, setDraft] = useState({})
      const [saving, setSaving] = useState(false)
      const [saveMsg, setSaveMsg] = useState(null)
      const draftTouched = useRef(false)
      /* Server address draft: port and bind host, saved through the same
       * current/save route as the model settings. */
      const [serverDraft, setServerDraft] = useState({ port: '', host: '' })
      const [serverSaving, setServerSaving] = useState(false)
      const [serverMsg, setServerMsg] = useState(null)
      const serverTouched = useRef(false)
      /* Launch mode: a row config written through the Host's configEditor. The
       * draft starts from the saved value and is kept across reloads only while
       * the user has not touched it. */
      const [startModeDraft, setStartModeDraft] = useState('window')
      const [startModeSaving, setStartModeSaving] = useState(false)
      const [startModeMsg, setStartModeMsg] = useState(null)
      const startModeTouched = useRef(false)
      /* Supporting UI state for the design pass: progressive disclosure,
       * in-panel confirmations, and a visible dirty-section count. */
      const [showAdvanced, setShowAdvanced] = useState(() => {
        try { return window.localStorage.getItem('basalt.settings.advanced') === '1' } catch { return false }
      })
      const toggleAdvanced = useCallback(() => {
        setShowAdvanced((v) => {
          const next = !v
          try { window.localStorage.setItem('basalt.settings.advanced', next ? '1' : '0') } catch { /* private mode */ }
          return next
        })
      }, [])
      const [showHelp, setShowHelp] = useState(false)
      const [confirmAction, setConfirmAction] = useState(null)
      const askConfirm = useCallback((kind, run, detail) => setConfirmAction({ kind, run, detail }), [])
      const dirtyCount = (draftTouched.current ? 1 : 0) +
        (serverTouched.current ? 1 : 0) + (startModeTouched.current ? 1 : 0)
      const alive = useRef(true)

      const loadSnap = useCallback(async () => {
        setBusy(true)
        try {
          const data = await readJson('/plugin-basalt/snapshot')
          if (alive.current) {
            setSnap(data)
            setError(data.__transportError ? data.__transportError : null)
          }
        } catch (err) {
          if (alive.current) setError(err.message)
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [])

      /* Start, stop, or restart the server from the page. Stop and restart
       * unload the model, so they ask through the page instead of acting at
       * once; start remains a single low-risk click. */
      const doControl = useCallback(async (action) => {
        setControlling(action)
        setControlMsg(null)
        try {
          const res = await fetch('/plugin-basalt/control', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, waitSeconds: 300 }),
          })
          const data = await readJsonFrom(res)
          if (data.__transportError) {
            setControlMsg({ kind: 'err', text: data.__transportError })
          } else if (data.error) {
            setControlMsg({ kind: 'err', text: data.error })
          } else if (action !== 'stop' && !data.reachable) {
            setControlMsg({ kind: 'err', text: t('card', snap && snap.startMode === 'silent' ? 'startSlowSilent' : 'startSlow') })
          } else {
            setControlMsg({ kind: 'ok', text: action === 'stop'
              ? t('card', 'stopped')
              : t('card', 'started') })
          }
          await loadSnap()
        } catch (err) {
          setControlMsg({ kind: 'err', text: err.message })
        } finally {
          setControlling(null)
        }
      }, [loadSnap, snap])
      const runControl = useCallback((action) => {
        if (action === 'stop' || action === 'restart') {
          askConfirm(action, () => doControl(action))
        } else {
          doControl(action)
        }
      }, [askConfirm, doControl])

      const loadPlan = useCallback(async (ctx, kvValue, gpu, quant) => {
        setPlanBusy(true)
        try {
          const qs = new URLSearchParams({
            context: String(ctx),
            kv: kvValue,
            gpu: gpu || 'all',
            quant: quant || 'all',
          })
          const data = await readJson(`/plugin-basalt/plan?${qs.toString()}`)
          if (alive.current) {
            setPlan(data)
            setPlanError(data.error || data.__transportError || null)
            /* First response decides the defaults: the detected card when
             * there is one, everything when there is not. A pick the user has
             * already made is never overwritten. */
            if (!gpuTouched.current && data.community) {
              setGpuFilter(data.community.gpuName || 'all')
            }
            if (!quantTouched.current) setQuantFilter('all')
          }
        } catch (err) {
          if (alive.current) setPlanError(err.message)
        } finally {
          if (alive.current) setPlanBusy(false)
        }
      }, [])

      /* The model that is configured right now: its saved settings and the
       * values the running engine reports, so a pending restart is visible. */
      const loadCurrent = useCallback(async () => {
        const data = await readJson('/plugin-basalt/current')
        if (!alive.current) return
        if (data.__transportError) {
          setCurrent(null)
          setCurrentError(data.__transportError)
          return
        }
        setCurrent(data)
        setCurrentError(data.error || data.configError || null)
        if (!draftTouched.current && data.settings) {
          setDraft({ ...data.settings })
        }
        if (!serverTouched.current && data.server) {
          setServerDraft({
            port: data.server.port === undefined || data.server.port === null ? '' : String(data.server.port),
            host: data.server.host || '',
          })
        }
        if (!startModeTouched.current && data.startMode) {
          setStartModeDraft(data.startMode)
        }
      }, [])

      const doSaveCurrent = useCallback(async () => {
        setSaving(true)
        setSaveMsg(null)
        try {
          const res = await fetch('/plugin-basalt/current/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ settings: draft, applyNow: true }),
          })
          const data = await readJsonFrom(res)
          if (data.__transportError) {
            setSaveMsg({ kind: 'err', text: data.__transportError })
          } else if (data.error) {
            setSaveMsg({ kind: 'err', text: data.error })
          } else {
            draftTouched.current = false
            setSaveMsg({ kind: 'ok', text: t('current', 'savedRestarted') })
            await loadSnap()
            await loadCurrent()
          }
        } catch (err) {
          setSaveMsg({ kind: 'err', text: err.message })
        } finally {
          setSaving(false)
        }
      }, [draft, loadSnap, loadCurrent])
      /* Writing config and restarting unloads the model; confirm first. */
      const saveCurrent = useCallback(() => askConfirm('saveRestart', doSaveCurrent),
        [askConfirm, doSaveCurrent])

      /* Save the server address (port / bind host). Same route as the model
       * settings; the host rebuilds its probe endpoint from the saved file. */
      const doSaveServer = useCallback(async () => {
        setServerSaving(true)
        setServerMsg(null)
        try {
          const server = {}
          if (serverDraft.port !== '') {
            const n = Number(serverDraft.port)
            if (!Number.isInteger(n) || n < 1 || n > 65535) {
              setServerMsg({ kind: 'err', text: t('current', 'invalidPort') })
              setServerSaving(false)
              return
            }
            server.port = n
          }
          if (serverDraft.host.trim()) server.host = serverDraft.host.trim()
          if (Object.keys(server).length === 0) {
            setServerMsg({ kind: 'err', text: t('current', 'nothingToSave') })
            setServerSaving(false)
            return
          }
          const res = await fetch('/plugin-basalt/current/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ server, applyNow: true }),
          })
          const data = await readJsonFrom(res)
          if (data.__transportError) {
            setServerMsg({ kind: 'err', text: data.__transportError })
          } else if (data.error) {
            setServerMsg({ kind: 'err', text: data.error })
          } else {
            serverTouched.current = false
            setServerMsg({ kind: 'ok', text: t('current', 'savedRestarted') })
            await loadSnap()
            await loadCurrent()
          }
        } catch (err) {
          setServerMsg({ kind: 'err', text: err.message })
        } finally {
          setServerSaving(false)
        }
      }, [serverDraft, loadSnap, loadCurrent, t])
      const saveServer = useCallback(() => askConfirm('saveRestart', doSaveServer),
        [askConfirm, doSaveServer])

      /* Save the launch mode. The Host persists it into this plugin's row
       * through the configEditor, which hot-reloads the plugin with the new
       * value; the mode takes effect on the next server start, not now. */
      const saveStartMode = useCallback(async () => {
        setStartModeSaving(true)
        setStartModeMsg(null)
        try {
          const res = await fetch('/plugin-basalt/startmode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: startModeDraft }),
          })
          const data = await readJsonFrom(res)
          if (data.__transportError) {
            setStartModeMsg({ kind: 'err', text: data.__transportError })
          } else if (data.error) {
            setStartModeMsg({ kind: 'err', text: data.error })
          } else {
            startModeTouched.current = false
            setStartModeMsg({ kind: 'ok', text: t('current', 'startModeReloading') })
            /* The edit reloads the plugin: its routes and snapshot come back
             * with the new value. Reload both views after the reload settles. */
            setTimeout(() => {
              setStartModeMsg({ kind: 'ok', text: t('current', 'startModeSaved') })
              loadSnap()
              loadCurrent()
            }, 600)
          }
        } catch (err) {
          setStartModeMsg({ kind: 'err', text: err.message })
        } finally {
          setStartModeSaving(false)
        }
      }, [startModeDraft, loadSnap, loadCurrent])

      useEffect(() => {
        alive.current = true
        loadSnap()
        loadCurrent()
        const timer = setInterval(loadSnap, 5000)
        return () => {
          alive.current = false
          clearInterval(timer)
        }
      }, [loadSnap, loadCurrent])

      /* Dirty drafts: warn before the page is left so edits are not lost by an
       * accidental refresh or navigation. */
      useEffect(() => {
        if (dirtyCount === 0) return undefined
        const onBeforeUnload = (e) => {
          e.preventDefault()
          e.returnValue = ''
        }
        window.addEventListener('beforeunload', onBeforeUnload)
        return () => window.removeEventListener('beforeunload', onBeforeUnload)
      }, [dirtyCount])

      /* The live state stream gives sub-second loading progress (percent and
       * GiB) while the engine is loading weights. A broken stream is not fatal:
       * the ordinary snapshot poll keeps the rest of the page working. */
      useEffect(() => {
        if (typeof EventSource === 'undefined') return undefined
        const es = new EventSource('/plugin-basalt/state-stream')
        const onState = (e) => {
          try {
            const data = JSON.parse(e.data)
            const lv = data.live || {}
            const num = (v) => (Number.isFinite(v) ? v : null)
            const activeSlots = Array.isArray(data.slots)
              ? data.slots.filter((s) => s && s.is_processing === true).map((s) => ({
                  id: s.id,
                  state: s.state || null,
                  tokS: num(s.tok_s),
                  generated: num(s.generated),
                  promptTokens: num(s.prompt_tokens),
                  ctxUsed: num(s.ctx_used),
                  nCtx: num(s.n_ctx),
                }))
              : null
            const recent = Array.isArray(data.requests)
              ? data.requests.slice(0, 5).map((r) => ({
                  id: r.id || null,
                  path: r.path || null,
                  time: num(r.time),
                  outputTokens: num(r.output_tokens),
                  decodeTokS: num(r.decode_tok_s),
                }))
              : null
            setLive({
              state: lv.state || null,
              load: lv.load || null,
              queued: num(lv.queued),
              model: data.engine && data.engine.model ? data.engine.model : null,
              phase: lv.phase || null,
              tokS: num(lv.tok_s),
              generated: num(lv.generated),
              elapsedS: num(lv.elapsed_s),
              promptTokens: num(lv.prompt_tokens),
              slotInfo: lv.slots && Number.isFinite(lv.slots.active) && Number.isFinite(lv.slots.total)
                ? {
                    active: lv.slots.active,
                    total: lv.slots.total,
                    queueDepth: num(lv.slots.queue_depth),
                  }
                : null,
              activeSlots,
              recent,
            })
            setLiveError(null)
          } catch (err) {
            setLiveError(err.message)
          }
        }
        const onPluginError = (e) => {
          let info = null
          try { info = JSON.parse(e.data) } catch { /* keep the generic message */ }
          setLiveError(info && (info.error || (info.status ? `HTTP ${info.status}` : null)))
        }
        const onError = () => setLiveError('reconnecting')
        es.addEventListener('state', onState)
        es.addEventListener('plugin-error', onPluginError)
        es.onerror = onError
        return () => {
          es.removeEventListener('state', onState)
          es.removeEventListener('plugin-error', onPluginError)
          es.close()
        }
      }, [])

      /* Basalt's log stream, proxied on its own Host route. Only the last 60
       * lines are kept; a reconnect repeats the tail and is de-duplicated by
       * the line id. */
      useEffect(() => {
        if (typeof EventSource === 'undefined') return undefined
        const es = new EventSource('/plugin-basalt/logs-stream')
        const onLogs = (e) => {
          try {
            const data = JSON.parse(e.data)
            setLogs((prev) => {
              const reset = data.reset || (prev && prev.instanceId && data.instance_id && prev.instanceId !== data.instance_id)
              const base = reset || !prev ? [] : prev.lines
              const byId = new Map()
              for (const l of base) byId.set(l.id, l)
              for (const l of Array.isArray(data.lines) ? data.lines : []) {
                if (l && l.id != null && !byId.has(l.id)) {
                  byId.set(l.id, { id: l.id, t: l.t, lvl: l.lvl || 'info', src: l.src || '', msg: String(l.msg ?? '') })
                }
              }
              const lines = [...byId.values()].sort((a, b) => a.id - b.id).slice(-60)
              return { lines, instanceId: data.instance_id || (prev && prev.instanceId) || null }
            })
            setLogError(null)
          } catch (err) {
            setLogError(err.message)
          }
        }
        const onPluginError = (e) => {
          let info = null
          try { info = JSON.parse(e.data) } catch { /* keep generic */ }
          setLogError(info && (info.error || (info.status ? `HTTP ${info.status}` : 'error')))
        }
        es.addEventListener('logs', onLogs)
        es.addEventListener('plugin-error', onPluginError)
        es.onerror = () => setLogError('reconnecting')
        return () => {
          es.removeEventListener('logs', onLogs)
          es.removeEventListener('plugin-error', onPluginError)
          es.close()
        }
      }, [])

      /* The context box starts on the value the running server reports, so the
       * plan describes this machine rather than a default. A context the user
       * has already changed is left alone. */
      const contextTouched = useRef(false)
      useEffect(() => {
        if (contextTouched.current) return
        const live = snap && snap.context
        if (Number.isFinite(live) && live > 0) setContext(live)
      }, [snap])

      useEffect(() => {
        loadPlan(context, kv, gpuFilter, quantFilter)
      }, [loadPlan, context, kv, gpuFilter, quantFilter])

      const ok = !!(snap && snap.reachable)
      const gpu = snap && snap.gpu
      const last = snap && snap.lastTimings
      const experts = snap && snap.experts
      const machine = plan && plan.machine
      /* Live stream values are copied out of the event only when it arrives;
       * unknown engine states are shown as-is rather than invented. */
      const currentLiveState = live && live.state ? live.state : null
      const liveLoad = live && live.load ? live.load : null
      const livePercent = liveLoad && Number.isFinite(liveLoad.percent) ? liveLoad.percent : null
      const liveGiB = liveLoad && Number.isFinite(liveLoad.gib) ? liveLoad.gib : null
      /* Opening Basalt's own monitor: when the row has an apiKey, carry it in
       * the URL fragment (never sent to the server). The monitor page's small
       * prefill script seeds its own sessionStorage from it, so the lock screen
       * does not ask for the key again. */
      const monitorUrl = snap && snap.endpoint
        ? snap.endpoint.replace(/\/+$/, '') + '/'
          + (snap.apiKey ? '#basalt-key=' + encodeURIComponent(snap.apiKey) : '')
        : null
      const liveStateLabel = (s) => {
        const known = { loading: 'loading', loaded: 'loaded', idle: 'idle', generating: 'generating', reading: 'reading', unloaded: 'unloaded', starting: 'starting' }
        return s && known[s] ? t('live', known[s]) : (s || '—')
      }
      const models = (plan && plan.models) || []

      const blocks = []

      /* ---- the card cannot run the engine: say it before anything else ---- */
      if (plan && plan.engineSupported === false) {
        blocks.push(h('div', {
          key: 'unsupported',
          style: {
            ...S.cell,
            borderColor: '#d29922',
            gap: '6px',
          },
        },
          h('span', { style: S.label }, t('card', 'engineUnsupported')),
          h('span', { style: { ...S.note, wordBreak: 'break-word' } }, plan.engineNote || ''),
        ))
      }

      /* ---- header ---- */
      blocks.push(h('div', { style: S.head, key: 'head' },
        h('div', { style: S.headText },
          h('div', { style: S.title }, t('card', 'title')),
          h('div', { style: S.sub },
            (ok ? `${snap.model || ''}${snap.endpoint ? ' · ' + snap.endpoint : ''}`
              : t('card', 'subtitle')) +
              (snap && snap.startMode ? ` · ${t('current', snap.startMode === 'silent' ? 'startModeSilent' : 'startModeWindow')}` : '')),
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
          h('span', { style: S.badge(ok) },
            h('span', { style: S.dot(ok), 'aria-hidden': true }),
            ok ? t('card', 'connected') : t('card', 'disconnected'),
          ),
          ok
            ? h('button', {
                type: 'button',
                style: S.button,
                onClick: () => runControl('restart'),
                disabled: controlling !== null,
              }, controlling === 'restart' ? t('card', 'restarting') : t('card', 'restart'))
            : h('button', {
                type: 'button',
                style: { ...S.button, borderColor: '#3fb950' },
                onClick: () => runControl('start'),
                disabled: controlling !== null,
              }, controlling === 'start' ? t('card', 'starting') : t('card', 'start')),
          ok
            ? h('button', {
                type: 'button',
                style: S.button,
                onClick: () => runControl('stop'),
                disabled: controlling !== null,
              }, controlling === 'stop' ? t('card', 'stopping') : t('card', 'stop'))
            : null,
          h('button', {
            type: 'button',
            style: S.button,
            onClick: loadSnap,
            disabled: busy,
            'aria-busy': busy ? 'true' : 'false',
          }, busy ? t('card', 'refreshing') : t('card', 'refresh')),
        ),
      ))

      /* ---- confirmations, dirty state, and discoverable help ---- */
      if (confirmAction) {
        const a = confirmAction
        blocks.push(h('div', {
          key: 'confirm',
          style: { ...S.cell, borderColor: '#d29922', gap: '6px' },
          role: 'alertdialog',
          'aria-label': t('confirm', 'title'),
        },
          h('span', { style: S.label }, t('confirm', 'title')),
          h('div', { style: S.note }, t('confirm', a.kind)),
          a.detail && a.detail.length
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                ...a.detail.map((d, i) => h('div', { key: `cf${i}`, style: { ...S.note, fontSize: '11px' } }, d)))
            : null,
          h('div', { style: { display: 'flex', gap: '8px' } },
            h('button', {
              type: 'button',
              style: S.buttonSmall,
              onClick: () => setConfirmAction(null),
            }, t('confirm', 'cancel')),
            h('button', {
              type: 'button',
              style: { ...S.buttonSmall, borderColor: '#d29922' },
              onClick: () => {
                setConfirmAction(null)
                a.run()
              },
            }, t('confirm', 'ok')),
          ),
        ))
      }
      if (dirtyCount > 0) {
        blocks.push(h('div', {
          key: 'dirty',
          style: { ...S.warn, marginBottom: '6px' },
          role: 'status',
          'aria-live': 'polite',
        }, `${t('current', 'unsavedCount')}: ${dirtyCount}`))
      }
      {
        const helpKeys = ['kv', 'expert', 'drafter', 'spec', 'ple', 'vision', 'nvfp4', 'k8v5', 'sm120', 'ttft', 'kld']
        blocks.push(h('div', { key: 'help' },
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button', {
              type: 'button',
              style: S.buttonSmall,
              'aria-expanded': showHelp ? 'true' : 'false',
              onClick: () => setShowHelp(!showHelp),
            }, showHelp ? t('help', 'close') : t('help', 'open')),
          ),
          showHelp
            ? h('div', { style: { ...S.cell, marginTop: '8px', gap: '6px' } },
                h('div', { style: S.note }, t('help', 'intro')),
                ...helpKeys.map((k) => h('div', { key: k, style: { ...S.note, fontSize: '11px' } },
                  `${t('help', k)}${k === 'vision' ? ` ${t('help', 'visionValues')}` : ''}`)),
              )
            : null,
        ))
      }

      /* ---- live state: sub-second loading progress from Basalt's own
       * state stream, proxied by the Host route. ---- */
      if (currentLiveState || liveError) {
        const loading = currentLiveState === 'loading'
        const cells = [[t('live', 'state'),
          liveStateLabel(currentLiveState) + (live && live.phase ? ` · ${live.phase}` : '')]]
        if (live && live.slotInfo) {
          cells.push([t('live', 'slots'), `${live.slotInfo.active} / ${live.slotInfo.total}`])
        }
        if (live && Number.isFinite(live.queued) && live.queued > 0) {
          cells.push([t('live', 'queued'), String(live.queued)])
        }
        if (live && live.tokS !== null && (live.state === 'generating' || live.state === 'reading')) {
          cells.push([t('status', 'decode'), `${g(live.tokS, 1)} ${t('status', 'tokensPerSecond')}`])
        }
        const activeSlots = (live && live.activeSlots) || []
        const recent = (live && live.recent) || []
        blocks.push(h('div', { key: 'live' },
          h('div', { style: S.sectionTitle }, t('live', 'title')),
          h('div', { style: S.grid },
            ...cells.map(([label, value], i) =>
              h('div', { style: S.cell, key: `lv${i}` },
                h('span', { style: S.label }, label),
                h('span', { style: S.value }, String(value)),
              ),
            ),
          ),
          loading && livePercent !== null
            ? h('div', {
                style: S.bar,
                role: 'progressbar',
                'aria-label': t('live', 'aria'),
                'aria-valuemin': 0,
                'aria-valuemax': 100,
                'aria-valuenow': Math.round(livePercent),
              },
                h('div', {
                  style: {
                    width: `${Math.max(0, Math.min(100, livePercent))}%`,
                    background: '#58a6ff',
                  },
                }),
              )
            : null,
          loading
            ? h('div', { style: { ...S.note, fontSize: '11px', marginTop: '4px' } },
                livePercent === null
                  ? `${t('live', 'weights')}…`
                  : `${Math.round(livePercent)}%` +
                    (liveGiB !== null ? ` · ${t('live', 'gib')} ${g(liveGiB, 1)} GiB` : ''),
              )
            : null,
          activeSlots.length
            ? h('div', { style: { marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '2px' } },
                ...activeSlots.map((s) => h('div', { key: `slot${s.id}`, style: { ...S.note, fontSize: '11px' } },
                  `${t('live', 'slot')} ${s.id}: ${s.state || '—'} · ` +
                  `${s.tokS !== null ? `${g(s.tokS, 1)} ${t('status', 'tokensPerSecond')}` : '—'} · ` +
                  `${t('live', 'generated')} ${s.generated ?? '—'} · ` +
                  `${t('live', 'ctx')} ${s.ctxUsed ?? '—'} / ${s.nCtx ?? '—'}`)))
            : null,
          recent.length
            ? h('div', { style: { marginTop: '6px' } },
                h('div', { style: { ...S.note, fontWeight: 600, fontSize: '11px' } }, t('live', 'recent')),
                ...recent.map((r) => h('div', { key: r.id || `${r.time}`, style: { ...S.note, fontSize: '11px' } },
                  `${r.time !== null ? new Date(r.time * 1000).toLocaleTimeString() : '—'} · ${r.path || ''} · ` +
                  `${r.outputTokens ?? '—'} tok · ` +
                  `${r.decodeTokS !== null ? `${g(r.decodeTokS, 1)} ${t('status', 'tokensPerSecond')}` : '—'}`)))
            : null,
          liveError
            ? h('div', {
                style: { ...S.error, marginTop: '6px' },
                role: 'alert',
                'aria-live': 'assertive',
              }, liveError === 'reconnecting' ? t('live', 'error') : liveError)
            : null,
          h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' } },
            h('button', {
              type: 'button',
              style: S.button,
              disabled: !monitorUrl,
              onClick: () => {
                if (monitorUrl) window.open(monitorUrl, '_blank', 'noopener,noreferrer')
              },
            }, t('live', 'open')),
          ),
        ))
      }

      /* ---- recent server logs: the tail of Basalt's own log stream ---- */
      if (logs || logError) {
        const lines = (logs && logs.lines) || []
        const warnings = lines.filter((l) => l.lvl === 'warn' || l.lvl === 'err').length
        const shown = lines.slice(-30)
        blocks.push(h('div', { key: 'logs' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
            h('button', {
              type: 'button',
              style: S.buttonSmall,
              'aria-expanded': showLogs ? 'true' : 'false',
              onClick: () => setShowLogs(!showLogs),
            }, showLogs ? t('live', 'logsHide') : t('live', 'logsShow')),
            h('span', { style: { ...S.note, fontSize: '11px' } },
              `${lines.length} · ${warnings} ${t('live', 'logsWarn')}`),
            logError
              ? h('span', { style: { ...S.error, fontSize: '11px' }, role: 'status' },
                  logError === 'reconnecting' ? t('live', 'error') : logError)
              : null,
          ),
          showLogs
            ? h('div', {
                style: { ...S.cell, marginTop: '6px', gap: '2px', maxHeight: '240px', overflowY: 'auto' },
                role: 'log',
                'aria-label': t('live', 'logs'),
              },
                shown.length
                  ? shown.map((l) => h('div', {
                      key: l.id,
                      style: {
                        ...(l.lvl === 'warn' || l.lvl === 'err' ? S.warn : S.note),
                        fontSize: '11px',
                        overflowWrap: 'anywhere',
                      },
                    }, `${new Date(l.t * 1000).toLocaleTimeString()} ${l.lvl} ${l.msg}`))
                  : h('div', { style: { ...S.note, fontSize: '11px' } }, t('live', 'logsEmpty')),
              )
            : null,
        ))
      }

      /* ---- server state ---- */
      if (controlMsg) {
        blocks.push(notice(controlMsg.kind, controlMsg.text, 'ctlmsg'))
      }
      if (error) {
        blocks.push(h('div', {
          key: 'err',
          role: 'alert',
          'aria-live': 'assertive',
          style: {
            ...S.cell,
            borderColor: 'var(--dsw-alias-border, rgba(127,127,127,.35))',
            gap: '6px',
          },
        },
          h('span', { style: S.label }, t('card', 'hostProblem')),
          h('span', { style: { ...S.note, wordBreak: 'break-word' } }, error),
          h('button', {
            type: 'button',
            style: S.buttonSmall,
            onClick: () => { loadSnap(); loadPlan(context, kv) },
          }, t('card', 'retry')),
        ))
      }
      /* A row with no configPath: the model directory is unknown, so the plan
       * below cannot say whether a pack is already on disk. Say that once,
       * instead of leaving a Download button on every row with no explanation. */
      if (snap && snap.configured && snap.configured.configPath === false) {
        blocks.push(h('div', {
          key: 'unconfigured',
          style: {
            ...S.cell,
            borderColor: 'var(--dsw-alias-border, rgba(127,127,127,.35))',
            gap: '6px',
          },
        },
          h('span', { style: { ...S.note, wordBreak: 'break-word' } },
            t('card', 'notConfigured')),
        ))
      }
      if (ok) {
        const cells = [
          [t('status', 'model'), snap.model || '—'],
          [t('status', 'context'), snap.context ? String(snap.context) : '—'],
          [t('status', 'uptime'), uptime(snap.uptimeSeconds)],
        ]
        if (gpu) cells.push([t('status', 'vram'), `${gib(gpu.memUsed)} / ${gib(gpu.memTotal)} GiB`])
        if (snap.ramTotal) cells.push([t('status', 'ram'), `${gib(snap.ramUsed)} / ${gib(snap.ramTotal)} GiB`])
        if (experts) cells.push([t('status', 'experts'), `${experts.vram} / ${experts.sampled} · ${g(expertPct(experts), 0)}%`])
        if (last && last.predicted_per_second) {
          cells.push([t('status', 'decode'), `${g(last.predicted_per_second, 1)} ${t('status', 'tokensPerSecond')}`])
        }
        if (last && last.prompt_per_second) {
          cells.push([t('status', 'prefill'), `${g(last.prompt_per_second, 0)} ${t('status', 'tokensPerSecond')}`])
        }
        blocks.push(h('div', { style: S.grid, key: 'grid' },
          ...cells.map(([label, value], i) =>
            h('div', { style: S.cell, key: `c${i}` },
              h('span', { style: S.label }, label),
              h('span', { style: S.value }, String(value)),
            ),
          ),
        ))

        /* The server answered /health but refused a data route (typically a
         * missing apiKey on a keyed server): say so instead of showing a
         * plausible-looking "unloaded" card. */
        if (snap.statusError) {
          blocks.push(h('div', {
            key: 'statusErr',
            style: { ...S.error, fontSize: '11px', wordBreak: 'break-word' },
            role: 'status',
          }, snap.statusError))
        }

        if (experts && experts.sampled > 0) {
          const vramPct = (100 * experts.vram) / experts.sampled
          const ramPct = (100 * experts.ram) / experts.sampled
          const filePct = Math.max(0, 100 - vramPct - ramPct)
          blocks.push(h('div', { key: 'exp' },
            h('div', { style: S.bar, role: 'img', 'aria-label':
              `${g(vramPct, 0)}% VRAM, ${g(ramPct, 0)}% RAM` },
              h('div', { style: { width: `${vramPct}%`, background: '#3fb950' } }),
              h('div', { style: { width: `${ramPct}%`, background: '#58a6ff' } }),
              h('div', { style: { width: `${filePct}%`, background: '#d29922' } }),
            ),
          ))
        }

        if (last && last.prompt_n) {
          blocks.push(h('div', { style: S.note, key: 'last' },
            `${t('status', 'lastRequest')}: ${last.prompt_n} → ${last.predicted_n} tok, ` +
            `${g(last.predicted_per_second, 1)} ${t('status', 'tokensPerSecond')}` +
            (last.draft_n
              ? `, ${t('status', 'drafts')} ${last.draft_n_accepted}/${last.draft_n}`
              : ''),
          ))
        } else {
          blocks.push(h('div', { style: S.note, key: 'nolast' }, t('status', 'noRequest')))
        }
      } else if (snap && snap.error) {
        blocks.push(h('div', { style: S.note, key: 'noreach' }, snap.error))
      }

      /* ---- the model configured right now ---- */
      if (current && !currentError) {
        const eff = current.effective
        const pend = current.pendingRestart || []
        const setField = (key, value) => {
          draftTouched.current = true
          setDraft((d) => ({ ...d, [key]: value }))
        }

        /* Common settings first; tuning knobs stay one click away instead of
         * competing with the primary decisions on first sight. */
        const commonFields = [
          { key: 'alias', kind: 'text' },
          { key: 'max-context', kind: 'context' },
          { key: 'kv', kind: 'enum', values: ['int8', 'fp16', 'nvfp4', 'k8v5'] },
          { key: 'max-running', kind: 'number', min: 1, max: 64 },
          { key: 'vision', kind: 'enum', values: ['off', 'dynamic', 'cpu', '0'] },
        ]
        const advancedFields = [
          { key: 'ple-io', kind: 'enum', values: ['ram', 'direct'] },
          { key: 'drafter', kind: 'enum', values: ['dflash2', 'mtp'] },
          { key: 'spec', kind: 'number', min: 0, max: 16 },
          { key: 'vram-reserve-mib', kind: 'number', min: 256, max: 4096, step: 128 },
          { key: 'ram-reserve-mib', kind: 'number', min: 0, max: 16384, step: 512 },
          { key: 'checkpoint-pool-mib', kind: 'number', min: 0, max: 16384, step: 512 },
          { key: 'conversation-cache-mib', kind: 'number', min: 0, max: 16384, step: 512 },
        ]

        const renderRows = (fields) => fields.map((f) => {
          const val = draft[f.key]
          const live = eff ? eff[f.key] : undefined
          let control
          if (f.kind === 'enum') {
            control = h('select', {
              style: S.selectSmall,
              value: val === undefined ? '' : String(val),
              onChange: (e) => {
                const v = e.target.value
                const num = Number(v)
                setField(f.key, v !== '' && !Number.isNaN(num) && /^\d+$/.test(v) ? num : v)
              },
              'aria-label': t('current', f.key),
            },
              ...f.values.map((v) => h('option', { value: String(v), key: v }, v)))
          } else if (f.kind === 'context') {
            control = h('select', {
              style: S.selectSmall,
              value: val === undefined ? '' : String(val),
              onChange: (e) => setField(f.key, Number(e.target.value)),
              'aria-label': t('current', f.key),
            },
              ...CONTEXTS.map((c) => h('option', { value: String(c.value), key: c.value },
                `${c.label} (${c.value})`)),
              val !== undefined && !CONTEXTS.some((c) => c.value === Number(val))
                ? h('option', { value: String(val), key: 'custom' }, String(val))
                : null,
            )
          } else if (f.kind === 'number') {
            control = h('input', {
              type: 'number',
              style: S.inputSmall,
              value: val === undefined ? '' : String(val),
              min: f.min, max: f.max, step: f.step || 1,
              onChange: (e) => {
                const v = e.target.value
                setField(f.key, v === '' ? null : Number(v))
              },
              'aria-label': t('current', f.key),
            })
          } else {
            control = h('input', {
              type: 'text',
              style: S.inputSmall,
              value: val === undefined || val === null ? '' : String(val),
              onChange: (e) => setField(f.key, e.target.value),
              'aria-label': t('current', f.key),
            })
          }

          return h('tr', { key: f.key },
            h('td', { style: S.td },
              h('div', { style: { fontWeight: 500 } }, t('current', f.key)),
              h('div', { style: { ...S.note, fontSize: '11px' } }, t('current', f.key + 'Hint')),
            ),
            h('td', { style: S.td }, control),
            h('td', { style: S.td },
              live === undefined
                ? h('span', { style: { ...S.note, fontSize: '11px' } }, '—')
                : h('span', {
                    style: String(live) === String(val) ? S.note : S.warn,
                  }, String(live))),
          )
        })
        const commonRows = renderRows(commonFields)
        const advancedRows = renderRows(advancedFields)

        blocks.push(h('div', { key: 'current' },
          h('div', { style: S.sectionTitle }, t('current', 'title')),
          h('div', { style: { ...S.note, marginBottom: '6px' } },
            `${current.alias || current.model || '—'} · ${current.configPath}`),

          pend.length
            ? h('div', { style: { ...S.warn, marginBottom: '8px' } },
                t('current', 'pendingRestart') + ': ' +
                pend.map((p) => `${p.key} (${t('current', 'running')} ${p.running})`).join(', '))
            : null,

          h('table', { style: S.table },
            h('thead', null,
              h('tr', null,
                h('th', { style: S.th }, t('current', 'setting')),
                h('th', { style: S.th }, t('current', 'value')),
                h('th', { style: S.th }, t('current', 'running')),
              ),
            ),
            h('tbody', null, ...commonRows, ...(showAdvanced ? advancedRows : [])),
          ),
          h('button', {
            type: 'button',
            style: { ...S.buttonSmall, marginTop: '6px' },
            'aria-expanded': showAdvanced ? 'true' : 'false',
            onClick: toggleAdvanced,
          }, showAdvanced ? t('current', 'hideAdvanced') : t('current', 'showAdvanced')),

          /* Read-only figures the engine reports and the file does not hold. */
          eff
            ? h('div', { style: { ...S.note, marginTop: '8px', fontSize: '11px' } },
                `${t('current', 'engineReported')}: ` +
                `quant ${eff.quant ?? '—'}, ` +
                `${t('current', 'expertSlots')} ${eff.expertSlots ?? '—'}, ` +
                `${t('current', 'vramFree')} ${eff.vramFreeMiB ?? '—'} MiB, ` +
                `${t('current', 'ramExperts')} ${eff.ramExpertsMiB ?? '—'} MiB`)
            : null,

          saveMsg
            ? notice(saveMsg.kind, saveMsg.text, 'savemsg')
            : null,

          h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
            h('button', {
              type: 'button',
              style: { ...S.button, borderColor: '#3fb950' },
              onClick: saveCurrent,
              disabled: saving,
            }, saving ? t('current', 'saving') : t('current', 'save')),
            h('button', {
              type: 'button',
              style: S.button,
              onClick: () => {
                draftTouched.current = false
                setDraft(current.settings ? { ...current.settings } : {})
                setSaveMsg(null)
                loadCurrent()
              },
            }, t('current', 'reload')),
          ),
          h('div', { style: { ...S.note, fontSize: '11px', marginTop: '6px' } },
            t('current', 'saveHint')),
        ))
      }

      /* ---- server address ---- */
      if (current && !currentError) {
        const setServerField = (key, value) => {
          serverTouched.current = true
          setServerDraft((d) => ({ ...d, [key]: value }))
        }
        const savedPort = current.server && current.server.port !== undefined
          ? String(current.server.port) : ''
        const savedHost = (current.server && current.server.host) || ''
        const portDirty = serverDraft.port !== savedPort
        const hostDirty = serverDraft.host !== savedHost

        blocks.push(h('div', { key: 'server' },
          h('div', { style: S.sectionTitle }, t('current', 'serverTitle')),

          h('table', { style: S.table },
            h('tbody', null,
              h('tr', null,
                h('td', { style: S.td },
                  h('div', { style: { fontWeight: 500 } }, t('current', 'port')),
                  h('div', { style: { ...S.note, fontSize: '11px' } }, t('current', 'portHint')),
                ),
                h('td', { style: S.td },
                  h('input', {
                    type: 'number',
                    style: S.inputSmall,
                    value: serverDraft.port,
                    min: 1, max: 65535, step: 1,
                    placeholder: '8080',
                    onChange: (e) => setServerField('port', e.target.value),
                    'aria-label': t('current', 'port'),
                  }),
                ),
                h('td', { style: S.td },
                  h('span', { style: S.note }, savedPort || '—')),
              ),
              h('tr', null,
                h('td', { style: S.td },
                  h('div', { style: { fontWeight: 500 } }, t('current', 'host')),
                  h('div', { style: { ...S.note, fontSize: '11px' } }, t('current', 'hostHint')),
                ),
                h('td', { style: S.td },
                  h('input', {
                    type: 'text',
                    style: S.inputSmall,
                    value: serverDraft.host,
                    placeholder: '127.0.0.1',
                    onChange: (e) => setServerField('host', e.target.value),
                    'aria-label': t('current', 'host'),
                  }),
                ),
                h('td', { style: S.td },
                  h('span', { style: S.note }, savedHost || '—')),
              ),
            ),
          ),

          (portDirty || hostDirty)
            ? h('div', { style: { ...S.warn, marginTop: '8px' } },
                t('current', 'addressNote'))
            : null,

          serverMsg
            ? notice(serverMsg.kind, serverMsg.text, 'servermsg')
            : null,

          h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
            h('button', {
              type: 'button',
              style: { ...S.button, borderColor: '#3fb950' },
              onClick: saveServer,
              disabled: serverSaving || (!portDirty && !hostDirty),
            }, serverSaving ? t('current', 'saving') : t('current', 'save')),
            h('button', {
              type: 'button',
              style: S.button,
              onClick: () => {
                serverTouched.current = false
                setServerDraft({
                  port: savedPort,
                  host: savedHost,
                })
                setServerMsg(null)
                loadCurrent()
              },
            }, t('current', 'reload')),
          ),
        ))
      }

      /* ---- launch mode: a row config (not a server key). Editable here: the
       * Host writes the row through its configEditor, which hot-reloads this
       * plugin; the mode takes effect on the next server start. ---- */
      if (current && !currentError && current.startMode) {
        const silent = current.startMode === 'silent'
        blocks.push(h('div', { key: 'startmode' },
          h('div', { style: S.sectionTitle }, t('current', 'startTitle')),
          h('div', { style: S.grid },
            h('div', { style: S.cell },
              h('span', { style: S.label }, t('current', 'startMode')),
              h('span', { style: S.value },
                silent ? t('current', 'startModeSilent') : t('current', 'startModeWindow')),
            ),
          ),
          h('div', { style: { ...S.note, fontSize: '11px', marginTop: '6px' } },
            silent && current.startLogPath
              ? `${t('current', 'startLogNote')} (${current.startLogPath})`
              : t('current', 'startModeHint')),
          h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px', alignItems: 'center', flexWrap: 'wrap' } },
            h('select', {
              style: S.selectSmall,
              value: startModeDraft,
              onChange: (e) => {
                setStartModeDraft(e.target.value)
                setStartModeMsg(null)
              },
              'aria-label': t('current', 'startMode'),
            },
              h('option', { value: 'window', key: 'window' }, t('current', 'startModeWindow')),
              h('option', { value: 'silent', key: 'silent' }, t('current', 'startModeSilent')),
            ),
            h('button', {
              type: 'button',
              style: { ...S.button, borderColor: '#3fb950' },
              onClick: saveStartMode,
              disabled: startModeSaving || startModeDraft === current.startMode,
            }, startModeSaving ? t('current', 'saving') : t('current', 'startModeSave')),
          ),
          startModeMsg
            ? notice(startModeMsg.kind, startModeMsg.text, 'startmodemsg')
            : null,
          startModeMsg && startModeMsg.kind === 'ok'
            ? h('button', {
                type: 'button',
                style: { ...S.button, marginTop: '6px' },
                onClick: () => runControl('restart'),
                disabled: controlling !== null,
              }, controlling === 'restart' ? t('card', 'restarting') : t('current', 'restartNow'))
            : null,
        ))
      }

      /* ---- hardware ---- */
      if (machine) {
        const hw = []
        if (machine.gpu && machine.gpu.found) {
          hw.push([t('hardware', 'gpu'), machine.gpu.name])
          hw.push([t('hardware', 'vram'),
            `${g(machine.vramGiB)} GiB (${g(machine.desktopGiB)} ${t('hardware', 'heldByDesktop')}` +
            (machine.basaltGiB > 0.01 ? `, ${g(machine.basaltGiB)} ${t('hardware', 'heldByBasalt')}` : '') +
            ')'])
          hw.push([t('hardware', 'compute'),
            `sm_${Math.round((machine.gpu.computeCap ?? 0) * 10)} · ` +
            (machine.gpu.blackwell ? t('hardware', 'blackwell') : t('hardware', 'notBlackwell'))])
          hw.push([t('hardware', 'driver'), machine.gpu.driver || '—'])
        } else {
          hw.push([t('hardware', 'gpu'), t('hardware', 'notDetected')])
        }
        hw.push([t('hardware', 'ram'), `${machine.ramGiB} GiB`])
        hw.push([t('hardware', 'usable'),
          `${g(machine.vramGiB - machine.desktopGiB - 1)} GiB`])

        blocks.push(h('div', { key: 'hw' },
          h('div', { style: S.sectionTitle }, t('hardware', 'title')),
          h('div', { style: S.grid },
            ...hw.map(([label, value], i) =>
              h('div', { style: S.cell, key: `h${i}` },
                h('span', { style: S.label }, label),
                h('span', { style: S.value }, String(value)),
              ),
            ),
          ),
        ))
      }

      /* ---- model plan ---- */
      /* Filter choices come from the same fetch that produced the figures, so
       * a dropdown never offers a card or quant with no runs behind it. */
      const community = (plan && plan.community) || null
      const gpuOptions = (community && community.gpus) || []
      const quantOptions = (community && community.quants) || []
      const activeGpu = gpuFilter ?? 'all'
      const activeQuant = quantFilter ?? 'all'

      const controls = h('div', {
        key: 'controls',
        style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      },
        h('span', { style: S.label }, t('models', 'planFor')),
        h('select', {
          style: S.select,
          value: String(context),
          onChange: (e) => { contextTouched.current = true; setContext(Number(e.target.value)) },
          'aria-label': t('models', 'planFor'),
        }, ...CONTEXTS.map((c) => h('option', { value: String(c.value), key: c.value }, c.label))),
        h('span', { style: S.label }, t('models', 'kv')),
        h('select', {
          style: S.select,
          value: kv,
          onChange: (e) => setKv(e.target.value),
          'aria-label': t('models', 'kv'),
        }, ...KVS.map((k) => h('option', { value: k, key: k }, k))),
        h('span', { style: S.label }, t('models', 'gpuFilter')),
        h('select', {
          style: { ...S.select, maxWidth: '260px' },
          value: activeGpu,
          onChange: (e) => { gpuTouched.current = true; setGpuFilter(e.target.value) },
          'aria-label': t('models', 'gpuFilter'),
          disabled: gpuOptions.length === 0,
        },
          h('option', { value: 'all', key: 'all' }, t('models', 'allGpus')),
          ...gpuOptions.map((name) => h('option', { value: name, key: name },
            name === community?.gpuName ? `${name} (${t('models', 'thisMachine')})` : name)),
        ),
        h('span', { style: S.label }, t('models', 'quantFilter')),
        h('select', {
          style: S.select,
          value: activeQuant,
          onChange: (e) => { quantTouched.current = true; setQuantFilter(e.target.value) },
          'aria-label': t('models', 'quantFilter'),
          disabled: quantOptions.length === 0,
        },
          h('option', { value: 'all', key: 'all' }, t('models', 'allQuants')),
          ...quantOptions.map((q) => h('option', { value: q, key: q }, q)),
        ),
        planBusy ? h('span', { style: S.note, role: 'status' }, '…') : null,
      )
      const filterNote = (gpuOptions.length === 0 || quantOptions.length === 0)
        ? h('div', { style: { ...S.note, fontSize: '11px', marginTop: '4px' } },
            t('models', 'filterDisabled'))
        : null

      /* What the filters currently amount to, so the numbers are never bare. */
      if (community) {
        blocks.push(h('div', {
          key: 'commnote',
          style: { ...S.note, fontSize: '11px' },
        },
          community.error
            ? `${t('models', 'communityUnavailable')} (${community.error})`
            : `${t('models', 'communityRuns')}: ${community.matchedRuns} / ${community.totalRuns}` +
              ` · ${activeGpu === 'all' ? t('models', 'allGpus') : activeGpu}` +
              ` · ${activeQuant === 'all' ? t('models', 'allQuants') : activeQuant}` +
              (community.fetchedAt
                ? ` · ${new Date(community.fetchedAt).toISOString().slice(0, 16).replace('T', ' ')}Z`
                : ''),
        ))
      }

      if (planError) {
        blocks.push(notice('err', planError, 'planerr'))
      }

      if (models.length) {
        /* Settings diff between the configured model and the candidate: shown
         * inside the confirmation so a switch can be checked before it restarts
         * the server. Only fields the plan actually names are compared. */
        const settingsDiff = (target) => {
          const before = (current && current.settings) || {}
          const keys = [...new Set([...Object.keys(before), ...Object.keys(target || {})])]
          return keys
            .filter((k) => String(before[k]) !== String(target[k]))
            .map((k) => `${k}: ${before[k] === undefined ? '—' : String(before[k])} → ${target[k] === undefined ? '—' : String(target[k])}`)
        }
        /* rankModels already puts installed, runnable packs first. Label that
         * first row so the ordering is legible instead of implicit. */
        const recommendedId = (models.find((m) => m.fit && m.fit.fits && m.installed) || {}).id || null
        const rows = models.map((m) => {
          const f = m.fit
          const doApply = async () => {
            setApplying(m.id)
            setApplyMsg(null)
            try {
              const res = await fetch('/plugin-basalt/apply', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  model: m.id,
                  settings: f.settings,
                  file: m.file,
                }),
              })
              const data = await res.json()
              setApplyMsg(data.error
                ? {
                  kind: 'err',
                  text: `${t('models', 'applyFailed')}: ${data.error}` +
                    (data.download ? `\n\n${data.download}` : ''),
                }
                : { kind: 'ok', text: t('models', 'applied') })
              loadSnap()
              loadPlan(context, kv)
            } catch (err) {
              setApplyMsg({ kind: 'err', text: `${t('models', 'applyFailed')}: ${err.message}` })
            } finally {
              setApplying(null)
            }
          }
          const apply = () => askConfirm('apply', doApply,
            [`${t('models', 'apply')} → ${m.id}`, ...settingsDiff(f.settings)])
          const select = () => {
            setSelected(selected === m.id ? null : m.id)
            setApplyMsg(null)
          }
          const isSelected = selected === m.id

          /* The row is a disclosure: clicking it shows the model's details and
           * the settings the plan recommends. A model without a published pack
           * has no actionable button, so the row is the whole affordance. */
          const speedCell = m.speed
            ? h('div', { style: { fontVariantNumeric: 'tabular-nums' } },
                `${g(m.speed.decodeMean, 0)} tps`)
            : h('span', {}, '-')
          /* No score column: the publishers' benchmark sets differ per card, so a
           * single mean is not a fair cross-model ranking. The full score table
           * lives in the detail row (model quality / pack quality / speed). */

          const detail = isSelected
            ? h('tr', { key: m.id + '-detail' },
                h('td', { colSpan: 5, style: { ...S.td, background: 'transparent' } },
                  h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                    h('div', { style: S.note },
                      `${t('models', 'repo')}: ${m.repo || t('models', 'noPack')}`),
                    h('div', { style: S.note },
                      `${t('models', 'file')}: ${m.file}`),
                    m.notes ? h('div', { style: S.note }, m.notes) : null,
                    /* The jesdga pack cards' quality metric: top-1 agreement
                     * with the reference BF16 release — quantization fidelity,
                     * not model capability. */
                    m.quant
                      ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                          h('div', { style: { ...S.note, fontWeight: 600 } },
                            `${t('models', 'quant')}: ${t('models', 'quantSource')}`),
                          h('div', { style: { fontSize: '11px' } },
                            `${t('models', 'quantTop1')}: ${g(m.quant.top1Pct, 2)}% · ` +
                            `KLD: ${g(m.quant.kld, 4)}`),
                          m.quant.note ? h('div', { style: { ...S.note, fontSize: '10px' } },
                            m.quant.note) : null,
                          m.quant.sourceUrl
                            ? h('a', {
                                href: m.quant.sourceUrl,
                                target: '_blank',
                                rel: 'noreferrer',
                                style: { fontSize: '10px', color: 'var(--dsw-alias-text-secondary, inherit)' },
                              }, m.quant.sourceUrl)
                            : null,
                        )
                      : null,
                    /* Base-model capability: the publisher's own benchmark
                     * table, with the mean of its scores as the quality
                     * number. */
                    m.bench
                      ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } },
                          h('div', { style: { ...S.note, fontWeight: 600 } },
                            `${t('models', 'modelQuality')}: ${m.bench.source}` +
                            (m.bench.summary != null
                              ? ` · ${t('models', 'scoreMean')} ${g(m.bench.summary, 1)}`
                              : '')),
                          m.bench.summary != null
                            ? h('div', { style: { ...S.note, fontSize: '10px' } },
                                t('models', 'modelQualityNote'))
                            : null,
                          /* The unified comparison first: the benchmarks every
                           * catalog model with a card publishes. */
                          m.bench.compare && m.bench.compare.length
                            ? h('div', { style: { fontSize: '11px', lineHeight: 1.6 } },
                                ...m.bench.compare.map((name) => {
                                  const s = m.bench.scores.find((x) => x.name === name)
                                  return s
                                    ? h('div', { key: name }, `${name}: ${s.value}${s.unit || ''}`)
                                    : null
                                }).filter(Boolean))
                            : null,
                          h('div', { style: { fontSize: '11px', lineHeight: 1.6 } },
                            ...m.bench.scores.map((s, i) =>
                              h('div', { key: i },
                                `${s.name}: ${s.value}${s.unit || ''}` +
                                (s.note ? ` — ${s.note}` : '')))),
                          m.bench.note ? h('div', { style: { ...S.note, fontSize: '10px' } },
                            m.bench.note) : null,
                          m.bench.sourceUrl
                            ? h('a', {
                                href: m.bench.sourceUrl,
                                target: '_blank',
                                rel: 'noreferrer',
                                style: { fontSize: '10px', color: 'var(--dsw-alias-text-secondary, inherit)' },
                              }, m.bench.sourceUrl)
                            : null,
                        )
                      : h('div', { style: { ...S.note, fontSize: '11px' } },
                          `${t('models', 'scores')}: ${t('models', 'noBench')}`),
                    /* Community-measured speed on this machine's card, fetched live. */
                    m.speed
                      ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                          h('div', { style: { ...S.note, fontWeight: 600 } },
                            `${t('models', 'speed')}: ${t('models', 'speedSourceNote')}`),
                          h('div', { style: { fontSize: '11px' } },
                            `${t('models', 'decodeMean')}: ${g(m.speed.decodeMean, 1)} tok/s ` +
                            `(${g(m.speed.decodeMin, 0)}–${g(m.speed.decodeMax, 0)}, ` +
                            `n=${m.speed.n}${m.speed.n === 1 ? `, ${t('models', 'singleRun')}` : ''})`),
                          (m.speed.prefill16kMean || m.speed.prefill64kMean)
                            ? h('div', { style: { fontSize: '11px' } },
                                [
                                  m.speed.prefill16kMean ? `prefill 16K: ${g(m.speed.prefill16kMean, 0)} tok/s` : null,
                                  m.speed.prefill64kMean ? `prefill 64K: ${g(m.speed.prefill64kMean, 0)} tok/s` : null,
                                ].filter(Boolean).join(' · '))
                            : null,
                          (m.speed.quants && m.speed.quants.length)
                            ? h('div', { style: { fontSize: '11px', opacity: 0.75 } },
                                `quant: ${m.speed.quants.join('/')}` +
                                (m.speed.lastDate ? ` · ${m.speed.firstDate === m.speed.lastDate ? m.speed.lastDate : `${m.speed.firstDate}..${m.speed.lastDate}`}` : ''))
                            : null,
                        )
                      : h('div', { style: { ...S.note, fontSize: '11px' } },
                          `${t('models', 'speed')}: ${t('models', 'noSpeed')}`),
                    m.repo
                      ? h('code', {
                          style: {
                            fontSize: '11px',
                            padding: '4px 6px',
                            borderRadius: '4px',
                            background: 'var(--dsw-alias-bg-elevated, rgba(127,127,127,.1))',
                            fontFamily: 'ui-monospace, monospace',
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-all',
                          },
                        }, m.download || `hf download ${m.repo} ${m.file} --local-dir models`)
                      : null,
                    h('div', { style: S.note }, `${t('models', 'settings')}: ` +
                      JSON.stringify(f.settings)),
                  ),
                ),
              )
            : null

          return [
            h('tr', {
              key: m.id,
              style: { background: isSelected
                ? 'var(--dsw-alias-bg-elevated, rgba(127,127,127,.08))'
                : 'transparent' },
            },
              h('td', { style: S.td },
                h('div', { style: { fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' } },
                  h('button', {
                    type: 'button',
                    style: { ...S.buttonSmall, padding: '0 4px', fontWeight: 500 },
                    'aria-expanded': isSelected ? 'true' : 'false',
                    'aria-label': `${m.name} — ${t('models', isSelected ? 'detailsHide' : 'detailsShow')}`,
                    onClick: select,
                  }, `${isSelected ? '▾' : '▸'} ${m.name}`),
                  m.installed ? h('span', { style: S.pill }, t('models', 'installed')) : null,
                  m.id === recommendedId ? h('span', { style: S.pill }, t('models', 'recommended')) : null),
                h('div', { style: { ...S.note, fontSize: '11px' } }, m.params || ''),
              ),
              h('td', { style: { ...S.td, fontVariantNumeric: 'tabular-nums' } },
                `${g(f.expertSharePct, 0)}%`),
              h('td', { style: { ...S.td, fontVariantNumeric: 'tabular-nums' } },
                `${g(f.ramNeededGiB, 1)} GiB`),
              h('td', { style: S.td }, speedCell),
              h('td', { style: S.td },
                h('span', { style: f.fits ? S.ok : S.warn },
                  f.fits ? t('models', 'fits') : t('models', 'doesNotFit')),
                f.warnings && f.warnings.length
                  ? h('div', { style: { ...S.note, fontSize: '11px' } }, f.warnings[0])
                  : null,
              ),
              h('td', { style: S.td },
                f.fits && m.installed
                  ? h('button', {
                      type: 'button',
                      style: S.buttonSmall,
                      onClick: (e) => { e.stopPropagation(); apply() },
                      disabled: applying === m.id,
                    }, applying === m.id ? t('models', 'applying') : t('models', 'apply'))
                  : h('span', { style: { ...S.note, fontSize: '11px' } },
                      f.fits ? t('models', 'needDownload') : ''),
              ),
            ),
            detail,
          ]
        }).flat().filter(Boolean)

        blocks.push(h('div', { key: 'models' },
          h('div', { style: S.sectionTitle }, t('models', 'title')),
          h('div', { style: { ...S.note, marginBottom: '6px' } }, t('models', 'subtitle')),
          controls,
          filterNote,
          h('div', { style: { ...S.note, fontSize: '11px', margin: '4px 0 8px' } },
            t('models', 'contextNote')),
          applyMsg
            ? notice(applyMsg.kind, applyMsg.text, 'applymsg')
            : null,
          applying
            ? h('div', { style: { marginTop: '6px' }, role: 'status', 'aria-live': 'polite' },
                h('div', { style: { ...S.note, fontSize: '11px' } },
                  livePercent !== null
                    ? `${t('models', 'applying')} ${applying} · ${Math.round(livePercent)}%`
                    : `${t('models', 'applying')} ${applying}…`),
                livePercent !== null
                  ? h('div', {
                      style: { ...S.bar, marginTop: '4px' },
                      role: 'progressbar',
                      'aria-label': t('live', 'aria'),
                      'aria-valuemin': 0,
                      'aria-valuemax': 100,
                      'aria-valuenow': Math.round(livePercent),
                    }, h('div', { style: { width: `${Math.max(0, Math.min(100, livePercent))}%`, background: '#58a6ff' } }))
                  : null,
              )
            : null,
          h('table', { style: S.table },
            h('thead', null,
              h('tr', null,
                h('th', { style: S.th }, t('models', 'name')),
                h('th', { style: S.th }, t('models', 'expertShare')),
                h('th', { style: S.th }, t('models', 'ramNeeded')),
                h('th', { style: S.th }, t('models', 'speed')),
                h('th', { style: S.th }, t('models', 'verdict')),
                h('th', { style: S.th }, ''),
              ),
            ),
            h('tbody', null, ...rows),
          ),
          h('div', { style: { ...S.note, fontSize: '10px', marginTop: '6px' } },
            [t('models', 'speedSourceNote'), plan && plan.speedSource && plan.speedSource.collected,
              plan && plan.speedSource && plan.speedSource.url].filter(Boolean).join(' · ')),
        ))
      }

      return h('div', { style: S.root }, ...blocks)
    }

    function expertPct(experts) {
      return experts.sampled ? (100 * experts.vram) / experts.sampled : 0
    }

    /** The navigation glyph beside the page label; the shell owns the button. */
    function BasaltIcon(props) {
      const size = (props && props.size) || 16
      return h('svg', {
        viewBox: '0 0 64 64',
        width: size,
        height: size,
        'aria-hidden': true,
        style: { display: 'block' },
      },
        h('rect', { x: 7, y: 26, width: 14, height: 34, rx: 2, fill: 'currentColor', opacity: 0.75 }),
        h('rect', { x: 25, y: 12, width: 14, height: 48, rx: 2, fill: 'currentColor' }),
        h('rect', { x: 43, y: 30, width: 14, height: 30, rx: 2, fill: 'currentColor', opacity: 0.75 }),
        h('rect', { x: 25, y: 12, width: 14, height: 4, rx: 1, fill: '#f0883e' }),
      )
    }
