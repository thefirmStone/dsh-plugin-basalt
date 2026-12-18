/* zh-i18n.js — translate Basalt's monitor page to Chinese at runtime.
 *
 * Loaded only by the Chinese page (zh.html). The page keeps Basalt's own
 * index.html structure and app.css/style, so the layout is identical; this
 * script translates the DOM text and the attributes that app.js sets, then
 * watches for later mutations (the state stream redraws continuously).
 *
 * Nothing here changes data or logic: only strings that exactly match a known
 * English label, or well-defined UI phrases inside tooltips, are replaced.
 * Numbers, model names, paths, API keys and server-provided notes are left as-is.
 */
(function () {
  'use strict'

  /* Exact, whole-node labels. Keys are the literal English text as set by
   * app.js / index.html; values are the Chinese replacement. */
  const LABELS = {
    // header / tabs / footer
    'Basalt': 'Basalt',
    'Unload': '卸载',
    'Connecting': '连接中', 'Live': '实时', 'Offline': '离线', 'Locked': '已锁定',
    'API key': 'API 密钥', 'Required by this server': '此服务需要密钥', 'Connect': '连接',
    'Requests': '请求', 'Slots': '槽位', 'Hardware': '硬件', 'Logs': '日志',
    'All': '全部', 'Warnings': '警告', 'Jump to latest': '跳到最新',
    'Pricing and totals': '计价与累计', 'Requests served': '已服务请求',
    // hero
    'Decode': '生成', 'Prefill': '预填充', 'Experts': '专家',
    'last request': '最近请求', 'last read': '最近读取', 'all slots': '全部槽位',
    'idle': '空闲', 'busy': '忙碌', 'cached': '已缓存',
    // expert map
    'All in VRAM': '全部在显存', 'no lookups reported': '无查找上报', 'no request yet': '暂无请求',
    "last request's lookups": '最近请求的查找', 'experts held in VRAM slots': '个专家驻留显存槽位',
    'Bright: recent · ': '亮色：最近 · ', 'Outline': '描边', ': from RAM': '：来自内存',
    'Experts held in VRAM slots': '驻留显存槽位的专家',
    // slots
    'Current request': '当前请求', 'Last request': '最近请求', 'Recent': '最近',
    'No slots in use': '暂无使用中的槽位',
    'slots available. Busy and recent ones are listed here.': '个槽位可用。忙碌和最近的会列在这里。',
    'Slot': '槽位', 'Context': '上下文', 'read': '已读', 'Out': '输出', 'In': '输入',
    'Position ': '位置 ',
    // requests pane
    'Tokens per request': '每次请求的 token 数', 'No requests yet': '暂无请求',
    'Last ': '最近 ', 'Best since the server started': '服务启动以来最佳',
    'Conversation cache': '会话缓存', 'Cached': '已缓存', 'Last restore': '最近恢复',
    'Queue': '队列', 'Recent requests': '最近请求',
    'API': '接口', 'Prompt tok': '提示 token', 'Waiting': '等待中',
    'Prompt read': '提示读取', 'Generated': '已生成', 'Oldest': '最早', 'Latest': '最新',
    // hardware pane
    'GPU': '显卡', 'CPU': '处理器', 'RAM': '内存', 'VRAM': '显存',
    'All ': '全部 ', ' GPUs': ' 块显卡', ' GPU': ' 块显卡',
    'Experts held': '驻留专家',
    'SM clock · measured host-to-device bandwidth · experts held': 'SM 频率 · 实测主机到显卡带宽 · 驻留专家',
    // totals / pricing dialog
    'requests': '个请求', 'prompt': '提示', 'output': '输出',
    'Pricing': '计价', 'in': '输入', 'out': '输出', 'write': '写入', 'hit': '命中',
    'Since ': '自 ', 'Input': '输入', 'Output': '输出', 'Cache write': '缓存写入', 'Cache hit': '缓存命中',
    'Leave a cache price empty to charge it like input.': '缓存价格留空则按输入价格计费。',
    'Reset totals': '重置累计', 'Cancel': '取消', 'Save': '保存',
    'What this server would cost at API prices, in US dollars per million tokens.':
      '按 API 价格计算此服务的 token 成本，单位为每百万 token 的美元数。',
    'Click again to reset': '再次点击以重置',
    'the current totals are kept in .prev.json': '当前累计会保存在 .prev.json',
    'Totals reset': '累计已重置', 'Counting since ': '自 ', 'Counting since now': '从现在开始统计',
    'Error ': '错误 ', 'Unload failed': '卸载失败',
    'The server restarted.': '服务已重启。', 'Disconnected; retrying': '已断开，正在重试',
    'API key required': '需要 API 密钥',
    'Every request with its input, answer and reasoning': '查看每次请求的输入、回答与推理',
    'Open the logs (L)': '打开日志（L）', 'Support Basalt': '支持 Basalt',
    'Details': '详情', 'Log level': '日志级别', 'Speed and where the experts live': '速度与专家分布',
  }

  /* Phrase-level rewrites for tooltip strings that mix English words with
   * numbers/ids. Applied longest-first so "last request" wins over "request". */
  const PHRASES = [
    [/Best ([\d,.]+)([KMB]?) tok\/s/gi, '最佳 $1$2 tok/s'],
    [/Last prompt /g, '最近提示 '],
    [/Prefix cache hit /g, '前缀缓存命中 '],
    [/tokens read/g, 'token 已读'],
    [/tokens/gi, 'token'],
    [/chat(?:s)? cached/g, ' 个会话已缓存'],
    [/slots? · /g, ' 个槽位 · '],
    [/slot · /g, ' 个槽位 · '],
    [/ tok\/s/g, ' tok/s'],
    [/ since the server started/g, '（服务启动以来）'],
    [/Rate of /g, '速率：'],
    [/requests · /g, ' 个请求 · '],
  ]

  const ATTRS = ['title', 'aria-label', 'placeholder', 'alt']
  const seen = new WeakSet()

  function translateText(value) {
    if (typeof value !== 'string' || !value.trim()) return value
    const trimmed = value.trim()
    if (Object.prototype.hasOwnProperty.call(LABELS, trimmed)) return LABELS[trimmed]
    let out = value
    for (const [re, to] of PHRASES) out = out.replace(re, to)
    return out
  }

  function walkAttrs(el) {
    if (!el || !el.hasAttribute || seen.has(el)) return
    seen.add(el)
    for (const a of ATTRS) {
      if (el.hasAttribute(a)) {
        const next = translateText(el.getAttribute(a))
        if (next !== el.getAttribute(a)) el.setAttribute(a, next)
      }
    }
  }

  function walk(root) {
    if (!root) return
    // text nodes
    if (root.querySelectorAll) {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null)
      let n
      while ((n = tw.nextNode())) {
        if (!n.parentElement) continue
        const tag = n.parentElement.tagName
        if (tag === 'SCRIPT' || tag === 'STYLE') continue
        const next = translateText(n.nodeValue)
        if (next !== n.nodeValue) n.nodeValue = next
      }
    }
    // the root element and all translated attributes on its descendants
    walkAttrs(root)
    if (root.querySelectorAll) {
      for (const el of root.querySelectorAll('*')) walkAttrs(el)
    }
    // the document/tab titles
    if (document.title === 'Basalt') document.title = 'Basalt 本地推理监控'
  }

  walk(document)
  const mo = new MutationObserver((records) => {
    let changed = false
    for (const r of records) {
      if (r.type === 'childList') {
        for (const node of r.addedNodes) {
          if (node.nodeType === Node.TEXT_NODE) {
            const next = translateText(node.nodeValue)
            if (next !== node.nodeValue) node.nodeValue = next
          } else if (node.nodeType === Node.ELEMENT_NODE) { walk(node); changed = true }
        }
      } else if (r.type === 'characterData') {
        const next = translateText(r.target.nodeValue)
        if (next !== r.target.nodeValue) { r.target.nodeValue = next; changed = true }
      } else if (r.type === 'attributes' && ATTRS.indexOf(r.attributeName) >= 0) {
        const el = r.target
        const next = translateText(el.getAttribute(r.attributeName) || '')
        if (next !== el.getAttribute(r.attributeName)) { el.setAttribute(r.attributeName, next); changed = true }
      }
    }
    if (changed) { /* keep observing; seen WeakSet avoids re-processing attributes */ }
  })
  mo.observe(document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ATTRS,
  })
  window.addEventListener('pagehide', () => mo.disconnect())
})()
