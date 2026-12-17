/**
 * Basalt local inference — Web settings page.
 *
 * Registers a `settings.section` page of its own, with three blocks: the running
 * server's state, this machine's hardware, and the Basalt models that fit it
 * with their recommended settings.
 *
 * The page reads two Host routes, because the browser cannot call the Basalt
 * server directly (different origin, and its CORS list does not include the
 * GUI):
 *   /plugin-basalt/snapshot        the server's health, metrics and expert map
 *   /plugin-basalt/plan?context&kv the detected card and the model plan
 *
 * Every visible string goes through the Client locale service, with the same
 * dictionaries exported in locale/*.json.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-basalt',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const NS = 'basalt'

    /* ---------- dictionaries, mirrored in locale/*.json ---------- */

    const en = {
      meta: {
        title: 'Basalt local inference',
        description:
          'Inspect and control a local Basalt server, detect this machine\'s NVIDIA card, ' +
          'and plan which Basalt models fit it at a chosen context. Adds six agent tools ' +
          'and a settings page of its own.',
      },
      card: {
        title: 'Basalt local inference',
        subtitle: 'Local server on an NVIDIA Blackwell card',
        connected: 'Reachable',
        disconnected: 'Not reachable',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        retry: 'Retry',
        hostProblem: 'The page cannot read from the plugin\'s Host half',
        start: 'Start server',
        starting: 'Starting…',
        stop: 'Stop server',
        stopping: 'Stopping…',
        restart: 'Restart server',
        restarting: 'Restarting…',
        started: 'The server started; the model loads in about 40 seconds.',
        stopped: 'The server stopped.',
        startSlow: 'The server did not answer in time; check the console window it opened.',
        startSlowSilent: 'The server did not answer in time; check the start log beside the start script (silent mode opens no window).',
        notConfigured: 'This row has no configPath, so the install state below is unknown. '
          + 'Add configPath and startScript to the plugin\'s row in the bundle patch.',
        engineUnsupported: 'This card cannot run the Basalt engine',
        errorPrefix: 'Error',
      },
      status: {
        model: 'Model',
        context: 'Context',
        uptime: 'Uptime',
        vram: 'VRAM',
        ram: 'RAM',
        experts: 'Experts',
        decode: 'Decode',
        prefill: 'Prefill',
        lastRequest: 'Last request',
        noRequest: 'No request yet',
        tokensPerSecond: 'tok/s',
        notRunning: 'Not running',
        loading: 'Loading…',
        drafts: 'drafts',
        parked: 'parked',
      },
      live: {
        title: 'Live state',
        state: 'State',
        loading: 'Loading model',
        loaded: 'Loaded',
        idle: 'Idle',
        generating: 'Generating',
        reading: 'Reading prompt',
        unloaded: 'Unloaded',
        starting: 'Starting',
        offline: 'Offline',
        queued: 'queued',
        weights: 'Preparing weights',
        gib: 'loaded',
        open: 'Open Basalt monitor',
        error: 'Live stream interrupted; reconnecting…',
        aria: 'Model loading progress',
      },
      hardware: {
        title: 'This machine',
        gpu: 'GPU',
        vram: 'VRAM',
        compute: 'Compute capability',
        driver: 'Driver',
        ram: 'RAM',
        usable: 'Usable for a model',
        blackwell: 'Blackwell (sm_120), which Basalt requires',
        notBlackwell: 'Not Blackwell; Basalt requires sm_120',
        heldByDesktop: 'held by the desktop',
        heldByBasalt: 'held by Basalt',
        notDetected: 'No NVIDIA GPU detected',
      },
      current: {
        title: 'Current model settings',
        setting: 'Setting',
        value: 'Saved',
        running: 'Running',
        save: 'Save and restart',
        saving: 'Saving…',
        reload: 'Reload from file',
        savedRestarted: 'Saved; the server restarted with the new settings.',
        saveHint: 'Saving writes the configuration file and restarts the server, which unloads and reloads the model.',
        pendingRestart: 'Saved settings differ from the running engine; a restart is needed',
        engineReported: 'Engine reports',
        expertSlots: 'expert slots',
        vramFree: 'free VRAM',
        ramExperts: 'experts in RAM',
        'alias': 'Model alias',
        'aliasHint': 'The name requests use and the selector shows.',
        'max-context': 'Context',
        'max-contextHint': 'Longest context; the KV cache grows with it.',
        'kv': 'KV cache precision',
        'kvHint': 'int8 halves VRAM against fp16.',
        'max-running': 'Parallel requests',
        'max-runningHint': 'Slots sharing one KV pool.',
        'ple-io': 'n-gram table',
        'ple-ioHint': 'ram keeps it in memory and reads faster; direct reads from the SSD.',
        'drafter': 'Drafter',
        'drafterHint': 'dflash2 is faster on structured output; mtp on prose.',
        'spec': 'Draft window',
        'specHint': 'Tokens verified per window; 0 turns drafting off.',
        'vram-reserve-mib': 'VRAM reserve (MiB)',
        'vram-reserve-mibHint': 'Kept free for the desktop and driver.',
        'ram-reserve-mib': 'RAM reserve (MiB)',
        'ram-reserve-mibHint': 'Left free for the rest of the system.',
        'checkpoint-pool-mib': 'Checkpoint pool (MiB)',
        'checkpoint-pool-mibHint': 'Page-locked RAM for conversation checkpoints.',
        'conversation-cache-mib': 'RAM conversation cache (MiB)',
        'conversation-cache-mibHint': 'Parked conversations kept in RAM.',
        'vision': 'Image input',
        'visionHint': 'dynamic borrows expert slots per image; off disables images.',
        'serverTitle': 'Server address',
        'port': 'Listen port',
        'portHint': 'The port the server listens on; 8080 by default. Saving restarts the server.',
        'host': 'Bind address',
        'hostHint': '127.0.0.1 is local only; 0.0.0.0 also serves the LAN.',
        'addressNote': 'The plugin row\'s endpoint still names the old address until DSH restarts; update it in the bundle patch if you change the port.',
        'startTitle': 'How the server starts',
        'startMode': 'Launch mode',
        'startModeHint': 'Windowed keeps the server\'s own console; silent runs with no window and logs to a file.',
        'startModeWindow': 'Windowed',
        'startModeSilent': 'Silent',
        'startLogNote': 'Silent mode appends the server output to start-basalt.cmd.log beside the start script.',
        'startModeSaved': 'Launch mode saved; it takes effect on the next start.',
        'startModeSave': 'Save launch mode',
        'invalidPort': 'Port must be an integer between 1 and 65535.',
        'nothingToSave': 'Nothing to save.',
        'advanced': 'Advanced',
        'showAdvanced': 'Show advanced settings',
        'hideAdvanced': 'Hide advanced settings',
        'unsavedCount': 'Unsaved sections',
        'startModeReloading': 'Saving launch mode; the settings page will reload…',
      },
      models: {
        title: 'Models that fit this machine',
        subtitle: 'Sizes come from the published packs; the split is computed for this card.',
        planFor: 'Plan for',
        kv: 'KV cache',
        name: 'Model',
        params: 'Size',
        expertShare: 'Experts in VRAM',
        ramNeeded: 'RAM needed',
        verdict: 'Verdict',
        fits: 'Fits',
        doesNotFit: 'Does not fit',
        installed: 'Installed',
        download: 'Download',
        recommended: 'Recommended for this card',
        apply: 'Apply these settings',
        applying: 'Applying…',
        applied: 'Settings applied; the server restarted.',
        applyFailed: 'Could not apply the settings',
        confirmApply:
          'Write this model\'s recommended settings to the configuration and restart the ' +
          'server? The current model unloads.',
        noPack: 'No published pack; convert it locally.',
        needDownload: 'Download the pack first',
        detailsHint: 'Click to see the download command, scores and recommended settings',
        repo: 'Repository',
        file: 'File',
        settings: 'Recommended settings',
        contextNote: 'A larger context costs KV cache and leaves less VRAM for experts.',
        notes: 'Notes',
        scores: 'Scores',
        speed: 'Speed',
        decodeMean: 'decode',
        noBench: 'No published score table',
        noSpeed: 'No community runs on this card',
        singleRun: 'single run',
        scoreMean: 'mean score',
        scoreSource: 'Source',
        speedSourceNote: 'Community runs on this card, fetched live',
        gpuFilter: 'GPU',
        quantFilter: 'Quant',
        allGpus: 'All cards',
        allQuants: 'All quants',
        thisMachine: 'this machine',
        communityRuns: 'Community runs used',
        communityUnavailable: 'Community speed unavailable',
        quant: 'Pack quality',
        quantSource: 'jesdga pack card (hf-mirror.com)',
        quantTop1: 'top-1 vs reference BF16',
        modelQuality: 'Model quality',
        modelQualityNote: 'mean of the publisher’s own benchmark scores; benchmark sets differ per card, so this is indicative, not a ranking',
        filterDisabled: 'No community runs contain this filter, so it cannot be narrowed.',
        detailsShow: 'Show model details',
        detailsHide: 'Hide model details',
      },
      confirm: {
        title: 'Confirm action',
        cancel: 'Cancel',
        apply: 'Write the recommended settings and restart the server? The current model unloads.',
        saveRestart: 'Save the configuration and restart the server? The current model unloads.',
        stop: 'Stop the Basalt server? Loaded models will be unloaded.',
        restart: 'Restart the Basalt server? The current model unloads.',
      },
      help: {
        title: 'Terms and docs',
        open: 'Show terms and docs',
        close: 'Hide terms and docs',
        doc: 'Detailed description',
        intro: 'Short meanings for the fields on this page. Values shown in the page always come from the server or the config file.',
        kv: 'KV cache: the attention cache. Lower precision uses less VRAM; int8 is half of fp16.',
        expert: 'Experts in VRAM: how many of the MoE expert tables fit on the GPU; the rest spill to RAM or disk and slow decoding.',
        drafter: 'Drafter: the draft model used for speculative decoding. dflash2 suits structured output; mtp suits prose.',
        spec: 'Draft window: tokens verified per drafting window; 0 disables drafting.',
        ple: 'n-gram table (ple-io): where the n-gram table lives. ram reads faster; direct reads from disk.',
        vision: 'Image input: dynamic borrows expert slots per image; off disables images. cpu and 0 are engine-specific values.',
        visionValues: "cpu uses the CPU path; 0 is the engine's numeric off value.",
      },
    }

    const zh = {
      meta: {
        title: 'Basalt 本地推理',
        description:
          '查看与控制本机 Basalt 服务，识别本机 NVIDIA 显卡，并按指定上下文推荐可运行、' +
          '可下载的 Basalt 模型及其最优设置。新增六个 Agent 工具与一个独立设置页面。',
      },
      card: {
        title: 'Basalt 本地推理',
        subtitle: '运行在 NVIDIA Blackwell 显卡上的本地服务',
        connected: '可访问',
        disconnected: '无法访问',
        refresh: '刷新',
        refreshing: '刷新中…',
        retry: '重试',
        hostProblem: '本页无法从插件的 Host 端读取数据',
        start: '启动服务',
        starting: '启动中…',
        stop: '停止服务',
        stopping: '停止中…',
        restart: '重启服务',
        restarting: '重启中…',
        started: '服务已启动，模型约 40 秒后加载完成。',
        stopped: '服务已停止。',
        startSlow: '服务未在规定时间内响应，请查看它打开的窗口。',
        startSlowSilent: '服务未在规定时间内响应，请查看启动脚本旁的启动日志（静默模式不打开窗口）。',
        notConfigured: '这一行还没填 configPath，下面的「是否已下载」无法判断。'
          + '请在 bundle patch 里给这个插件的行补上 configPath 与 startScript。',
        engineUnsupported: '此显卡无法运行 Basalt 引擎',
        errorPrefix: '错误',
      },
      status: {
        model: '模型',
        context: '上下文',
        uptime: '运行时长',
        vram: '显存',
        ram: '内存',
        experts: '专家',
        decode: '生成',
        prefill: '预填充',
        lastRequest: '最近请求',
        noRequest: '暂无请求',
        tokensPerSecond: 'tok/s',
        notRunning: '未运行',
        loading: '加载中…',
        drafts: '草稿',
        parked: '已驻留',
      },
      live: {
        title: '实时状态',
        state: '状态',
        loading: '正在加载模型',
        loaded: '已加载',
        idle: '空闲',
        generating: '生成中',
        reading: '读取提示词',
        unloaded: '已卸载',
        starting: '启动中',
        offline: '离线',
        queued: '排队中',
        weights: '正在准备权重',
        gib: '已载入',
        open: '打开 Basalt 监控页',
        error: '实时连接中断，正在重连…',
        aria: '模型加载进度',
      },
      hardware: {
        title: '本机硬件',
        gpu: '显卡',
        vram: '显存',
        compute: '计算能力',
        driver: '驱动',
        ram: '内存',
        usable: '可用于模型',
        blackwell: 'Blackwell（sm_120），Basalt 必需',
        notBlackwell: '非 Blackwell；Basalt 需要 sm_120',
        heldByDesktop: '被桌面占用',
        heldByBasalt: '被 Basalt 占用',
        notDetected: '未检测到 NVIDIA 显卡',
      },
      current: {
        title: '当前模型参数',
        setting: '参数',
        value: '已保存',
        running: '运行中',
        save: '保存并重启',
        saving: '保存中…',
        reload: '从文件重读',
        savedRestarted: '已保存，服务已用新参数重启。',
        saveHint: '保存会写入配置文件并重启服务，模型会卸载后重新加载。',
        pendingRestart: '已保存的参数与运行中的引擎不一致，需要重启才生效',
        engineReported: '引擎实测',
        expertSlots: '专家槽位',
        vramFree: '空闲显存',
        ramExperts: '内存中专家',
        'alias': '模型别名',
        'aliasHint': '请求使用的名称，也是选择器显示的名字。',
        'max-context': '上下文长度',
        'max-contextHint': '最长上下文，KV 缓存随它增长。',
        'kv': 'KV 缓存精度',
        'kvHint': 'int8 比 fp16 省一半显存。',
        'max-running': '并发请求数',
        'max-runningHint': '共享同一个 KV 池的槽位数。',
        'ple-io': 'n-gram 表位置',
        'ple-ioHint': 'ram 放内存里读得更快；direct 直接从 SSD 读。',
        'drafter': '草稿器',
        'drafterHint': 'dflash2 在结构化输出上更快，mtp 在散文上更好。',
        'spec': '草稿窗口',
        'specHint': '每轮验证的 token 数；0 关闭草稿。',
        'vram-reserve-mib': '显存预留（MiB）',
        'vram-reserve-mibHint': '留给桌面与驱动的显存。',
        'ram-reserve-mib': '内存预留（MiB）',
        'ram-reserve-mibHint': '留给系统其余部分的内存。',
        'checkpoint-pool-mib': '检查点池（MiB）',
        'checkpoint-pool-mibHint': '会话检查点用的页锁定内存。',
        'conversation-cache-mib': '会话内存缓存（MiB）',
        'conversation-cache-mibHint': '驻留在内存中的会话。',
        'vision': '图片输入',
        'visionHint': 'dynamic 按需借用专家槽位；off 关闭图片。',
        'serverTitle': '服务地址',
        'port': '监听端口',
        'portHint': '服务监听的端口，默认 8080。保存后会重启服务。',
        'host': '绑定地址',
        'hostHint': '127.0.0.1 仅本机可访问；0.0.0.0 同时服务局域网。',
        'addressNote': '插件行里的 endpoint 仍指向旧地址，需重启 DSH 才会更新；改端口后请同步修改 bundle patch 中的 endpoint。',
        'startTitle': '服务启动方式',
        'startMode': '启动模式',
        'startModeHint': '显式启动保留服务自己的控制台窗口；静默启动不打开窗口，日志写入文件。',
        'startModeWindow': '显式启动',
        'startModeSilent': '静默启动',
        'startLogNote': '静默模式会把服务输出追加到启动脚本旁的 start-basalt.cmd.log。',
        'startModeSaved': '启动方式已保存，下次启动服务时生效。',
        'startModeSave': '保存启动方式',
        'invalidPort': '端口必须是 1 到 65535 之间的整数。',
        'nothingToSave': '没有可保存的更改。',
        'advanced': '高级设置',
        'showAdvanced': '显示高级设置',
        'hideAdvanced': '隐藏高级设置',
        'unsavedCount': '未保存区块',
        'startModeReloading': '正在保存启动方式，设置页即将重新加载…',
      },
      models: {
        title: '本机可运行的模型',
        subtitle: '体积取自官方发布的包，显存与内存分配按本机显卡计算。',
        planFor: '规划上下文',
        kv: 'KV 缓存',
        name: '模型',
        params: '规模',
        expertShare: '专家留在显存',
        ramNeeded: '需要内存',
        verdict: '结论',
        fits: '可运行',
        doesNotFit: '无法运行',
        installed: '已安装',
        download: '下载',
        recommended: '本机推荐',
        apply: '应用这些设置',
        applying: '应用中…',
        applied: '设置已写入，服务已重启。',
        applyFailed: '无法应用设置',
        confirmApply: '把该模型的推荐设置写入配置并重启服务？当前模型会卸载。',
        noPack: '官方未发布此包，需本地转换。',
        needDownload: '需先下载模型包',
        detailsHint: '点击查看下载命令、跑分与推荐设置',
        repo: '仓库',
        file: '文件名',
        settings: '推荐设置',
        contextNote: '上下文越大，KV 缓存占用越多，留给专家的显存越少。',
        notes: '说明',
        scores: '跑分',
        speed: '速度',
        decodeMean: '生成速度',
        noBench: '官方未发布跑分表',
        noSpeed: '该卡无社区实测记录',
        singleRun: '仅 1 次实测',
        scoreMean: '综合均分',
        scoreSource: '来源',
        speedSourceNote: '社区实测（按本机显卡实时抓取）',
        gpuFilter: '显卡',
        quantFilter: '量化',
        allGpus: '全部显卡',
        allQuants: '全部量化',
        thisMachine: '本机',
        communityRuns: '采用的社区记录',
        communityUnavailable: '社区速度不可用',
        quant: '包质量',
        quantSource: 'jesdga 包卡片（hf-mirror.com）',
        quantTop1: '与参考 BF16 的 top-1 一致率',
        modelQuality: '模型质量',
        modelQualityNote: '发布者自家 benchmark 的均分；各家题集不同，仅作参考、不构成排名',
        filterDisabled: '社区实测里没有该筛选项，因此无法进一步收窄。',
        detailsShow: '展开模型详情',
        detailsHide: '收起模型详情',
      },
      confirm: {
        title: '确认操作',
        cancel: '取消',
        apply: '把该模型的推荐设置写入配置并重启服务？当前模型会卸载。',
        saveRestart: '保存配置并重启服务？当前模型会卸载。',
        stop: '停止 Basalt 服务？已加载的模型会被卸载。',
        restart: '重启 Basalt 服务？当前模型会卸载。',
      },
      help: {
        title: '术语与文档',
        open: '显示术语与文档',
        close: '收起术语与文档',
        doc: '详细说明',
        intro: '本页字段的简要含义。页面里显示的一切数值都来自服务器或配置文件。',
        kv: 'KV 缓存：注意力缓存。精度越低显存占用越少；int8 是 fp16 的一半。',
        expert: '专家留在显存：MoE 专家表中有多少能放进显卡；其余溢出到内存或磁盘，会拖慢生成。',
        drafter: '草稿器：推测解码用的草稿模型。dflash2 更适合结构化输出，mtp 更适合散文。',
        spec: '草稿窗口：每个草稿窗口验证多少 token；0 关闭草稿。',
        ple: 'n-gram 表（ple-io）：n-gram 表放在哪里。ram 读得更快；direct 从磁盘读取。',
        vision: '图片输入：dynamic 按图片借用专家槽位；off 关闭图片。cpu 和 0 是引擎特定值。',
        visionValues: 'cpu 走 CPU 路径；0 是引擎的数值关闭值。',
      },
    }

    /* ---------- helpers ---------- */

    function gib(bytes) {
      if (typeof bytes !== 'number' || !isFinite(bytes)) return '—'
      return (bytes / 1024 ** 3).toFixed(2)
    }

    function g(v, digits = 2) {
      return typeof v === 'number' && isFinite(v) ? v.toFixed(digits) : '—'
    }

    function uptime(seconds) {
      if (typeof seconds !== 'number' || seconds < 0) return '—'
      const s = Math.floor(seconds)
      const d = Math.floor(s / 86400)
      const hr = Math.floor((s % 86400) / 3600)
      const m = Math.floor((s % 3600) / 60)
      if (d > 0) return `${d}d ${hr}h`
      if (hr > 0) return `${hr}h ${m}m`
      return `${m}m`
    }

    /**
     * Flatten nested dictionaries into the dot-separated keys the locale
     * service resolves: `{ meta: { title } }` becomes `{ 'meta.title': ... }`.
     * `bind(ns)` returns `(key, params) => string`, so keys are flat.
     */
    function flatten(obj, prefix = '', out = {}) {
      for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k
        if (v && typeof v === 'object') flatten(v, key, out)
        else out[key] = String(v)
      }
      return out
    }

    /** Translate by group and key, falling back to English then to the key. */
    function makeT(lang) {
      const isZh = lang && String(lang).toLowerCase().startsWith('zh')
      const dict = isZh ? zhFlat : enFlat
      return (group, key) => {
        const path = key === undefined ? group : `${group}.${key}`
        if (dict[path] != null) return dict[path]
        if (enFlat[path] != null) return enFlat[path]
        return path
      }
    }

    const enFlat = flatten(en)
    const zhFlat = flatten(zh)

    /* ---------- styles from theme tokens ---------- */

    const S = {
      root: { display: 'flex', flexDirection: 'column', gap: '14px', font: 'inherit' },
      head: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' },
      headText: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
      title: { fontSize: '14px', fontWeight: 600 },
      sub: {
        fontSize: '12px',
        color: 'var(--dsw-alias-text-secondary, inherit)',
        overflowWrap: 'anywhere',
        whiteSpace: 'normal',
      },
      sectionTitle: {
        fontSize: '11px',
        textTransform: 'uppercase',
        letterSpacing: '.05em',
        color: 'var(--dsw-alias-text-secondary, inherit)',
        marginBottom: '6px',
      },
      badge: (ok) => ({
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        fontSize: '12px',
        padding: '2px 8px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
        whiteSpace: 'nowrap',
      }),
      dot: (ok) => ({
        width: '7px',
        height: '7px',
        borderRadius: '50%',
        background: ok ? '#3fb950' : '#8b949e',
        flex: '0 0 auto',
      }),
      button: {
        font: 'inherit',
        fontSize: '12px',
        padding: '4px 10px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
        background: 'var(--dsw-alias-bg-elevated, transparent)',
        color: 'inherit',
        cursor: 'pointer',
      },
      buttonSmall: {
        font: 'inherit',
        fontSize: '11px',
        padding: '2px 8px',
        borderRadius: '5px',
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
      },
      grid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))',
        gap: '8px',
      },
      cell: {
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.25))',
        borderRadius: '8px',
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: 0,
      },
      label: {
        fontSize: '11px',
        textTransform: 'uppercase',
        letterSpacing: '.04em',
        color: 'var(--dsw-alias-text-secondary, inherit)',
      },
      value: { fontSize: '14px', fontVariantNumeric: 'tabular-nums' },
      bar: {
        height: '6px',
        borderRadius: '3px',
        background: 'var(--dsw-alias-border, rgba(127,127,127,.25))',
        overflow: 'hidden',
        display: 'flex',
      },
      note: { fontSize: '12px', color: 'var(--dsw-alias-text-secondary, inherit)' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: {
        textAlign: 'left',
        fontWeight: 500,
        fontSize: '11px',
        textTransform: 'uppercase',
        letterSpacing: '.04em',
        color: 'var(--dsw-alias-text-secondary, inherit)',
        padding: '4px 8px 4px 0',
        borderBottom: '1px solid var(--dsw-alias-border, rgba(127,127,127,.25))',
      },
      td: {
        padding: '5px 8px 5px 0',
        borderBottom: '1px solid var(--dsw-alias-border, rgba(127,127,127,.12))',
        verticalAlign: 'top',
      },
      select: {
        font: 'inherit',
        fontSize: '12px',
        padding: '3px 6px',
        borderRadius: '5px',
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
        background: 'var(--dsw-alias-bg-elevated, transparent)',
        color: 'inherit',
      },
      pill: {
        display: 'inline-block',
        fontSize: '10px',
        padding: '1px 6px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
        color: 'var(--dsw-alias-text-secondary, inherit)',
        marginLeft: '6px',
      },
      error: { fontSize: '12px', color: '#f85149' },
      warn: { fontSize: '12px', color: '#d29922' },
      ok: { fontSize: '12px', color: '#3fb950' },
      selectSmall: {
        font: 'inherit',
        fontSize: '12px',
        padding: '2px 6px',
        borderRadius: '5px',
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
        background: 'var(--dsw-alias-bg-elevated, transparent)',
        color: 'inherit',
        maxWidth: '100%',
      },
      inputSmall: {
        font: 'inherit',
        fontSize: '12px',
        padding: '2px 6px',
        borderRadius: '5px',
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.35))',
        background: 'var(--dsw-alias-bg-elevated, transparent)',
        color: 'inherit',
        width: '100%',
        maxWidth: '160px',
        boxSizing: 'border-box',
      },
    }

    const CONTEXTS = [
      { value: 32768, label: '32K' },
      { value: 131072, label: '128K' },
      { value: 262144, label: '256K' },
      { value: 524288, label: '512K' },
    ]
    const KVS = ['int8', 'fp16', 'nvfp4', 'k8v5']

    /**
     * Read one Host route as JSON, tolerating every way it can fail.
     *
     * A route that is not registered answers 404 with an empty body, and
     * `Response.json()` on that throws `Unexpected end of JSON input` — which
     * tells the user nothing. This returns a shaped object instead, with
     * `__transportError` naming the real situation so the page can say it.
     */
    async function readJson(url) {
      let res
      try {
        res = await fetch(url, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        })
      } catch (err) {
        return { __transportError: `network: ${err.message}` }
      }
      return readJsonFrom(res)
    }

    /** Read an already-obtained Response, tolerating an empty or non-JSON body. */
    async function readJsonFrom(res) {
      let text
      try {
        text = await res.text()
      } catch (err) {
        return { __transportError: `cannot read the response: ${err.message}` }
      }

      if (!res.ok) {
        if (res.status === 404 && !text) {
          return {
            __transportError:
              'the plugin\'s Host route is not registered; restart DeepSeek Harness so the ' +
              'Basalt plugin loads its Host half',
          }
        }
        return {
          __transportError: `HTTP ${res.status}${text ? ': ' + text.slice(0, 200) : ''}`,
        }
      }

      if (!text) {
        return { __transportError: 'the Host returned an empty body' }
      }

      try {
        return JSON.parse(text)
      } catch {
        return {
          __transportError: `the Host returned something that is not JSON: ${text.slice(0, 200)}`,
        }
      }
    }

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
      const [showAdvanced, setShowAdvanced] = useState(false)
      const [showHelp, setShowHelp] = useState(false)
      const [confirmAction, setConfirmAction] = useState(null)
      const askConfirm = useCallback((kind, run) => setConfirmAction({ kind, run }), [])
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
            setLive({
              state: lv.state || null,
              load: lv.load || null,
              queued: Number.isFinite(lv.queued) ? lv.queued : null,
              model: data.engine && data.engine.model ? data.engine.model : null,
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
      const monitorUrl = snap && snap.endpoint ? snap.endpoint.replace(/\/+$/, '') + '/' : null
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
            }, t('confirm', 'title')),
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
        const docUrl = String(activeLocaleId(hostLocale)).toLowerCase().startsWith('zh')
          ? 'https://github.com/thefirmStone/dsh-plugin-basalt/blob/main/docs/DETAIL.zh.md'
          : 'https://github.com/thefirmStone/dsh-plugin-basalt/blob/main/docs/DETAIL.md'
        const helpKeys = ['kv', 'expert', 'drafter', 'spec', 'ple', 'vision']
        blocks.push(h('div', { key: 'help' },
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button', {
              type: 'button',
              style: S.buttonSmall,
              'aria-expanded': showHelp ? 'true' : 'false',
              onClick: () => setShowHelp(!showHelp),
            }, showHelp ? t('help', 'close') : t('help', 'open')),
            h('a', {
              href: docUrl,
              target: '_blank',
              rel: 'noreferrer',
              style: { ...S.buttonSmall, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' },
            }, t('help', 'doc')),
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
        const cells = [[t('live', 'state'), liveStateLabel(currentLiveState)]]
        if (live && live.model) cells.push([t('status', 'model'), live.model])
        if (live && Number.isFinite(live.queued) && live.queued > 0) {
          cells.push([t('live', 'queued'), String(live.queued)])
        }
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
          liveError
            ? h('div', {
                style: { ...S.error, marginTop: '6px' },
                role: 'alert',
                'aria-live': 'assertive',
              }, t('live', 'error'))
            : null,
          h('button', {
            type: 'button',
            style: { ...S.button, marginTop: '8px' },
            disabled: !monitorUrl,
            onClick: () => {
              if (monitorUrl) window.open(monitorUrl, '_blank', 'noopener,noreferrer')
            },
          }, t('live', 'open')),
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
            onClick: () => setShowAdvanced(!showAdvanced),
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
          const apply = () => askConfirm('apply', doApply)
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
                h('span', { style: f.fits ? S.ok : S.error },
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
            t('models', 'speedSourceNote') +
            (plan && plan.speedSource ? ` · ${plan.speedSource.collected} · ${plan.speedSource.url}` : '')),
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

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        /* The bound translator reads the active language on every call, so the
         * page re-renders in the new language when the user switches it. */
        const t = ctx.locale.bind(NS)

        /* Register the flat dictionaries the locale service resolves keys in. */
        ctx.effect(() => ctx.locale.register(NS, { en: enFlat, zh: zhFlat }),
          'basalt: dictionaries')

        /* A settings page of its own, like the Qoder CN and WorkBuddy pages,
         * not a row inside the built-in plugin inventory. */
        ctx.effect(
          () => ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: 'basalt',
            order: 60,
            label: () => t('meta.title'),
            locale: NS,
          }, (props) => h(BasaltPage, { ...props, ctx, t }))),
          'basalt: settings page',
        )

        /* The page's navigation icon; the shell owns the button and label. */
        ctx.effect(
          () => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
            name: 'settings.section.icon',
            id: 'basalt',
            order: 60,
            label: () => t('meta.title'),
            locale: NS,
          }, BasaltIcon)),
          'basalt: settings icon',
        )
      },
    }
  },
})
