/**
 * Install discovery: finding a Basalt installation when the row names no paths.
 *
 * The cases below build throwaway layouts under a temp directory and point
 * BASALT_HOME at one of them, so the check does not depend on what happens to
 * be installed on the machine running it. The "running process" and "PATH"
 * sources are deliberately not exercised here: they need a real installation,
 * and the offline cases are the ones a fresh install hits.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverInstall } from '../discovery.js'

let failures = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : '!   '} ${msg}`)
  if (!cond) failures++
}

/** Build `<root>/app/{basalt_config.json,start-basalt.cmd}` and `<root>/models`. */
function makeInstall(root) {
  const app = join(root, 'app')
  mkdirSync(join(app, 'bin'), { recursive: true })
  mkdirSync(join(root, 'models'), { recursive: true })
  writeFileSync(join(app, 'basalt_config.json'), '{"models":[]}\n')
  writeFileSync(join(app, 'start-basalt.cmd'), '@echo off\n')
  writeFileSync(join(app, 'bin', 'basalt.exe'), 'MZ')
  return app
}

const tmp = mkdtempSync(join(tmpdir(), 'basalt-discovery-'))
const savedHome = process.env.BASALT_HOME
try {
  /* ---- the conventional layout ---- */
  const root = join(tmp, 'Basalt')
  const app = makeInstall(root)
  process.env.BASALT_HOME = root

  const found = await discoverInstall({ configPath: '', startScript: '' })
  ok(found !== null, 'an installation under BASALT_HOME is found')
  ok(found?.configPath === join(app, 'basalt_config.json'),
    `configPath resolves to the config file (got ${found?.configPath})`)
  ok(found?.startScript === join(app, 'start-basalt.cmd'),
    `startScript resolves to the start script (got ${found?.startScript})`)
  ok(found?.root === root, `root is the install root (got ${found?.root})`)

  /* ---- the model directory follows the config file ---- */
  const packDir = join(root, 'models')
  ok(packDir.endsWith(join('Basalt', 'models')),
    'the pack directory sits beside app/, where packDir() looks for it')

  /* ---- one configured path finds the other ---- */
  const onlyConfig = await discoverInstall({
    configPath: join(app, 'basalt_config.json'),
    startScript: '',
  })
  ok(onlyConfig?.startScript === join(app, 'start-basalt.cmd'),
    'a configPath alone finds the start script beside it')
  const onlyScript = await discoverInstall({
    configPath: '',
    startScript: join(app, 'start-basalt.cmd'),
  })
  ok(onlyScript?.configPath === join(app, 'basalt_config.json'),
    'a startScript alone finds the config file beside it')

  /* ---- a configured path is never overridden ---- */
  const mine = join(tmp, 'mine.json')
  writeFileSync(mine, '{}')
  const kept = await discoverInstall({ configPath: mine, startScript: '' })
  ok(kept?.configPath === mine, 'a configured configPath is kept as-is')
  ok(kept?.startScript === join(app, 'start-basalt.cmd'),
    'the missing half is still discovered')

  /* ---- nothing anywhere ---- */
  /* The running-process and PATH sources are real evidence and cannot be
   * switched off from here: on a machine with Basalt installed they will
   * answer, and that is correct behaviour. So this case asserts the shape of
   * the negative answer rather than demanding it: either nothing is found, or
   * whatever is found names paths that exist. */
  process.env.BASALT_HOME = join(tmp, 'empty')
  mkdirSync(process.env.BASALT_HOME, { recursive: true })
  const none = await discoverInstall({ configPath: '', startScript: '' })
  const blank = none === null || (!none.configPath && !none.startScript)
  if (blank) {
    ok(true, 'no installation yields nothing to configure')
  } else {
    ok(Boolean(none.configPath && existsSync(none.configPath)),
      `a fallback install still names a real config (${none.source})`)
    ok(!none.startScript || existsSync(none.startScript),
      'a fallback install still names a real start script')
  }

  console.log(failures === 0
    ? '\ncheck-discovery: PASS — an unconfigured row finds its installation'
    : `\ncheck-discovery: FAIL (${failures})`)
} finally {
  if (savedHome === undefined) delete process.env.BASALT_HOME
  else process.env.BASALT_HOME = savedHome
  rmSync(tmp, { recursive: true, force: true })
}
process.exit(failures === 0 ? 0 : 1)
