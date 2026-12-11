/**
 * Hardware detection for the Basalt plugin.
 *
 * Finds the NVIDIA card through nvidia-smi (which Windows does not put on PATH
 * by default, so the DriverStore copy is located as a fallback), and reads the
 * GPU, RAM and per-process VRAM figures the fit calculation needs.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { totalmem, freemem } from 'node:os'

/** PIDs of running basalt.exe processes, so their VRAM is not read as desktop. */
const basaltPids = new Set()

/** Run a command and collect its output; resolves to null on any failure. */
function run(file, args, timeoutMs = 12000) {
  return new Promise((resolve) => {
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      resolve(value)
    }
    let child
    try {
      child = spawn(file, args, { windowsHide: true })
    } catch {
      return finish(null)
    }
    let out = ''
    let err = ''
    child.stdout?.on('data', (d) => { out += d.toString() })
    child.stderr?.on('data', (d) => { err += d.toString() })
    child.on('error', () => finish(null))
    child.on('close', (code) => {
      if (code !== 0 && !out.trim()) return finish(null)
      finish(out || err || null)
    })
    setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      finish(out || null)
    }, timeoutMs)
  })
}

/** Locate an nvidia-smi.exe, preferring PATH and falling back to DriverStore. */
export async function findSmi() {
  const onPath = await run('nvidia-smi.exe', ['--query-gpu=name', '--format=csv,noheader'])
  if (onPath && onPath.trim()) return 'nvidia-smi.exe'

  const roots = [
    'C:\\Windows\\System32\\DriverStore\\FileRepository',
    'C:\\Windows\\System32',
  ]
  for (const root of roots) {
    if (!existsSync(root)) continue
    try {
      const entries = await readdir(root, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        if (!entry.name.startsWith('nv_dispi.inf_amd64')) continue
        const candidate = join(root, entry.name, 'nvidia-smi.exe')
        if (existsSync(candidate)) return candidate
      }
    } catch { /* keep looking */ }
  }
  return null
}

/** Parse one `--format=csv,noheader` answer into an array of field strings. */
function csvLine(text) {
  const line = (text || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean)
  if (!line) return null
  return line.split(',').map((s) => s.trim())
}

/** One `nvidia-smi` scalar read, in MiB, or null. */
export async function readGpuUsedMib(smi) {
  const out = await run(smi, ['--query-gpu=memory.used', '--format=csv,noheader'])
  const n = parseFloat(String(out).replace(/[^\d.]/g, ''))
  return Number.isFinite(n) ? n : null
}

/** Detect the primary NVIDIA card and its compute capability. */
export async function detectGpu() {
  const smi = await findSmi()
  if (!smi) {
    return { found: false, reason: 'nvidia-smi.exe not found; is an NVIDIA driver installed?' }
  }
  const fields = 'name,memory.total,memory.used,memory.free,compute_cap,driver_version'
  const out = await run(smi, [`--query-gpu=${fields}`, '--format=csv,noheader'])
  const parts = csvLine(out)
  if (!parts || parts.length < 6) {
    return { found: false, reason: 'nvidia-smi answered no GPU rows', smi }
  }
  const mib = (s) => {
    const n = parseFloat(String(s).replace(/[^\d.]/g, ''))
    return Number.isFinite(n) ? n : null
  }
  const totalMib = mib(parts[1])
  const usedMib = mib(parts[2])
  const freeMib = mib(parts[3])
  const cap = parseFloat(parts[4])
  return {
    found: true,
    smi,
    name: parts[0],
    totalMib,
    usedMib,
    freeMib,
    computeCap: Number.isFinite(cap) ? cap : null,
    driver: parts[5],
    /** Basalt needs sm_120 (Blackwell). */
    blackwell: Number.isFinite(cap)
      ? Math.abs(cap - 12.0) < 0.05 || Math.abs(cap - 12.1) < 0.05
      : null,
  }
}

/** PIDs of every running basalt.exe, refreshed into the module set. */
export async function refreshBasaltPids() {
  basaltPids.clear()
  const out = await run('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    "Get-Process basalt -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id",
  ])
  if (!out) return 0
  for (const line of out.split(/\r?\n/)) {
    const t = line.trim()
    if (/^\d+$/.test(t)) basaltPids.add(Number(t))
  }
  return basaltPids.size
}

/**
 * VRAM split between Basalt and everything else.
 *
 * Windows reports `[N/A]` for per-process VRAM, so this reads the process list
 * only to learn whether Basalt is running, and lets the caller subtract the
 * server's own `/metrics` figure. Returns
 * { basaltRunning, desktopGiB } where desktopGiB is total-minus-free with
 * nothing attributed yet.
 */
export async function measureVramHolders(smi, usedMib) {
  const used = (usedMib ?? 0) / 1024
  return {
    basaltRunning: basaltPids.size > 0,
    usedGiB: +used.toFixed(2),
  }
}

/** Total and free RAM in GiB, plus the reserve the plan leaves the system. */
export function detectRam() {
  const totalGiB = totalmem() / 1024 ** 3
  const freeGiB = freemem() / 1024 ** 3
  return {
    ramGiB: +totalGiB.toFixed(1),
    ramFreeGiB: +freeGiB.toFixed(1),
    ramReserveGiB: 4,
  }
}

/**
 * Everything the fit calculation needs.
 *
 * `desktopGiB` is the VRAM the desktop and other programs hold. When Basalt is
 * running its own footprint is subtracted, using the figure the server reports
 * (`basaltGiB` from `/metrics`); the plan then describes the card rather than
 * the current load.
 *
 * `basaltGiB` is passed in by the caller when it already queried the server,
 * and defaults to 0 for a machine probe with no server.
 *
 * `basaltUsedMib` is `nvidia-smi`'s own `memory.used` read at the same moment
 * as the caller's `/metrics` sample. Without it the two figures come from
 * different instants and their difference carries that skew as noise; with it,
 * `desktopGiB` is one subtraction over one sample.
 */
export async function detectMachine({ basaltGiB = 0, basaltUsedMib = null } = {}) {
  await refreshBasaltPids()
  const gpu = await detectGpu()
  const ram = detectRam()
  if (!gpu.found) {
    return { ...ram, gpu, vramGiB: 0, desktopGiB: 0, reason: gpu.reason }
  }
  const vramGiB = (gpu.totalMib ?? 0) / 1024

  const holders = await measureVramHolders(gpu.smi, gpu.usedMib)

  /* Two ways to price the desktop's own hold, in order of trust:
   *
   *   1. Same sample: the caller passed `nvidia-smi`'s `memory.used` read at the
   *      same moment as Basalt's `/metrics` figure, so one subtraction over one
   *      instant is exact.
   *   2. Cross sample: subtract the server's figure from a `memory.used` read
   *      moments earlier or later. Both keep moving, so the difference carries
   *      that skew as noise — still far closer than ignoring Basalt entirely.
   *
   * The floor exists because the two figures can cross when the server unloads
   * between samples, and a negative "desktop" would inflate the usable VRAM.
   */
  const sameSample = Number.isFinite(basaltUsedMib) && basaltUsedMib > 0
  const usedGiB = sameSample ? basaltUsedMib / 1024 : holders.usedGiB
  const desktopRaw = usedGiB - Math.max(0, basaltGiB)
  const desktopGiB = Math.max(0.5, desktopRaw)

  return {
    ...ram,
    gpu,
    vramGiB: +vramGiB.toFixed(2),
    desktopGiB: +desktopGiB.toFixed(2),
    /* How the desktop figure was obtained, so a surprising number can be
     * traced instead of guessed at. */
    desktopSource: sameSample ? 'same-sample' : 'cross-sample',
    desktopFloored: desktopRaw < 0.5,
    basaltGiB: +Math.max(0, basaltGiB).toFixed(2),
    basaltRunning: holders.basaltRunning,
    vramUsedGiB: +usedGiB.toFixed(2),
    vramFreeGiB: +(((gpu.freeMib ?? 0) / 1024)).toFixed(2),
  }
}
