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
