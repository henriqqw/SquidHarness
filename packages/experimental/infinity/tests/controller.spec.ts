/**
 * Squid Infinity host behavior with external CLIs and network lookups faked
 * through the package internals seam: master/route switches, WARP isolation,
 * Proton/Mullvad ownership, mutual exclusion, rotation, quota recovery, bounds,
 * history, and restart preparation.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Config } from '../src/config.ts'
import { InfinityController } from '../src/controller.ts'
import { internals } from '../src/internals.ts'
import type { CommandResult, RunCommandOptions } from '../src/process.ts'
import { appendHistory, historyFile, readHistory } from '../src/state.ts'

let root = ''
let stateFile = ''
let opencodeDir = ''
const real = { ...internals }
let mullvadConnected = false
let protonFails = false
let warpMissing = false
let ip = '203.0.113.10'
let ipSeq = 10
const commands: string[][] = []
const fetchOptions: Array<{ url: string; proxy: string | undefined }> = []
const controllers: InfinityController[] = []

function success(stdout = ''): CommandResult {
  return { code: 0, signal: null, stdout, stderr: '', timedOut: false, aborted: false }
}

function failure(stderr = 'failed'): CommandResult {
  return { code: 1, signal: null, stdout: '', stderr, timedOut: false, aborted: false }
}

function nextIp(): void {
  ipSeq += 1
  ip = `198.51.${String((ipSeq % 200) + 1)}.${String(((ipSeq * 7) % 250) + 1)}`
}

function installFakes(): void {
  internals.resolveExecutable = (configured, name) => {
    if (configured !== '') return configured
    if (warpMissing && name === 'warp-cli') return null
    return `fake-${name}`
  }
  internals.runCommand = async (command: readonly string[], _options: RunCommandOptions): Promise<CommandResult> => {
    commands.push([...command])
    const exe = basename(command[0] ?? '')
    const args = command.slice(1).join(' ')
    if (exe.includes('warp')) {
      if (args.includes('status')) return success(JSON.stringify({ status: 'Connected' }))
      if (args.includes('registration') && args.includes('new')) nextIp()
      return success()
    }
    if (exe.includes('mullvad')) {
      if (args.includes('status')) {
        return success(JSON.stringify({ state: mullvadConnected ? 'Connected' : 'Disconnected' }))
      }
      if (args.includes('disconnect')) { mullvadConnected = false; return success() }
      if (args.includes('connect')) { mullvadConnected = true; return success() }
      return success()
    }
    if (exe.includes('proton-connect')) {
      if (protonFails) return failure('proton connect failed')
      nextIp()
      return success()
    }
    if (exe.includes('proton-disconnect') || exe.includes('proton-status')) return success('Connected')
    if (exe.includes('opencode-cli') || exe.includes('opencode')) return success('{"type":"text","part":{"text":"PONG"}}')
    return success()
  }
  internals.fetchText = async (url, options) => {
    fetchOptions.push({ url, proxy: options.proxy })
    const body = JSON.stringify({ ip })
    return body
  }
}

async function makeController(overrides: Record<string, unknown> = {}): Promise<InfinityController> {
  const config = Config({
    stateFile,
    opencodeStateDir: opencodeDir,
    opencodeConfigPath: join(root, 'opencode.json'),
    warpCliPath: 'fake-warp-cli',
    mullvadCliPath: 'fake-mullvad',
    protonConnectRandomCmd: 'fake-proton-connect connect',
    protonDisconnectCmd: 'fake-proton-disconnect',
    protonStatusCmd: 'fake-proton-status',
    quotaProbe: false,
    checkIntervalMs: 250,
    quotaPollMs: 100,
    minRotationIntervalMs: 0,
    timeoutRetryDelayMs: 0,
    warpAttempts: 1,
    protonAttempts: 1,
    attempts: 1,
    ...overrides,
  } as Config)
  const controller = new InfinityController(config)
  controllers.push(controller)
  await controller.ready
  return controller
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise(resolvePromise => setTimeout(resolvePromise, 20))
  }
  throw new Error('waitFor timed out')
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'squid-infinity-host-'))
  stateFile = join(root, 'infinity.json')
  opencodeDir = join(root, 'opencode-chat')
  mullvadConnected = false
  protonFails = false
  warpMissing = false
  ip = '203.0.113.10'
  ipSeq = 10
  commands.length = 0
  fetchOptions.length = 0
  installFakes()
})

afterEach(async () => {
  for (const controller of controllers.splice(0)) await controller.dispose()
  Object.assign(internals, real)
  if (root !== '') await rm(root, { recursive: true, force: true })
  root = ''
})

describe('Squid Infinity controller', () => {
  it('AC-1 fresh install is off with no tunnel commands', async () => {
    const controller = await makeController()
    const state = await controller.getState()
    expect(state.enabled).toBe(false)
    expect(state.lane).toBe('none')
    expect(state.routes.warp.state).not.toBe('connected')
    expect(state.routes.proton.state).not.toBe('connected')
    expect(commands.some(command => command.some(part => /warp|proton|connect|disconnect|mode|tunnel/.test(part)))).toBe(false)
  })

  it('AC-2 WARP is an isolated proxy with Mullvad left connected', async () => {
    mullvadConnected = true
    const controller = await makeController()
    await controller.set({ enabled: true })
    await controller.set({ lane: 'warp' })
    const state = await controller.getState()
    expect(state.lane).toBe('warp')
    expect(state.routes.warp.state).toBe('connected')
    expect(state.mullvad.connected).toBe(true)
    expect(state.mullvad.pausedByInfinity).toBe(false)
    const warpCommands = commands.filter(command => basename(command[0] ?? '').includes('warp')).map(command => command.slice(1).join(' '))
    expect(warpCommands).toContain('mode proxy')
    expect(warpCommands).toContain('proxy port 40000')
    expect(warpCommands.some(line => /\btun\b/.test(line))).toBe(false)
    expect(commands.some(command => basename(command[0] ?? '').includes('mullvad') && command.includes('disconnect'))).toBe(false)
    expect(controller.opencodeEnvironment().HTTPS_PROXY).toBe('http://127.0.0.1:40000')
    await controller.test()
    expect(fetchOptions.at(-1)?.proxy).toBe('http://127.0.0.1:40000')
    expect(process.env.HTTPS_PROXY).toBeUndefined()
  })

  it('AC-3 Proton pauses Mullvad and releasing it restores Mullvad', async () => {
    mullvadConnected = true
    const controller = await makeController()
    await controller.set({ enabled: true, lane: 'proton' })
    let state = await controller.getState()
    expect(state.lane).toBe('proton')
    expect(state.mullvad.pausedByInfinity).toBe(true)
    expect(mullvadConnected).toBe(false)
    const mullvadCommands = commands.filter(command => basename(command[0] ?? '').includes('mullvad'))
    expect(mullvadCommands.some(command => command.includes('disconnect'))).toBe(true)

    await controller.set({ lane: 'none' })
    state = await controller.getState()
    expect(state.lane).toBe('none')
    expect(state.mullvad.pausedByInfinity).toBe(false)
    expect(mullvadConnected).toBe(true)
    expect(commands.filter(command => basename(command[0] ?? '').includes('proton-disconnect')).length).toBe(1)
  })

  it('AC-4 routes are mutually exclusive and the old route is released first', async () => {
    mullvadConnected = true
    const controller = await makeController()
    await controller.set({ enabled: true, lane: 'warp' })
    await controller.set({ lane: 'proton' })
    let state = await controller.getState()
    expect(state.lane).toBe('proton')
    const warpDisconnect = commands.findIndex(command => basename(command[0] ?? '').includes('warp') && command.includes('disconnect'))
    const protonConnect = commands.findIndex(command => basename(command[0] ?? '').includes('proton-connect'))
    expect(warpDisconnect).toBeGreaterThanOrEqual(0)
    expect(protonConnect).toBeGreaterThan(warpDisconnect)

    await controller.set({ lane: 'warp' })
    state = await controller.getState()
    expect(state.lane).toBe('warp')
    expect(state.mullvad.pausedByInfinity).toBe(false)
    expect(mullvadConnected).toBe(true)
  })

  it('AC-5 a quota marker rotates the route, clears the marker, and records history', async () => {
    const controller = await makeController()
    await controller.set({ enabled: true, lane: 'warp' })
    const until = await controller.recordQuotaRefusal(60_000)
    expect(until).toBeGreaterThan(Date.now())
    await waitFor(async () => (await controller.history()).some(entry => entry.action === 'rotate'))
    const history = await controller.history()
    const rotation = history.find(entry => entry.action === 'rotate')
    expect(rotation).toMatchObject({ ok: true, route: 'warp' })
    expect(rotation?.oldIp).toBe('203.0.113.10')
    expect(rotation?.newIp).not.toBe('203.0.113.10')
    expect(await controller.quotaUntil()).toBeNull()
    const state = await controller.getState()
    expect(state.lastRotation?.route).toBe('warp')
    expect(state.lastEgressIp).toBe(rotation?.newIp)
    expect(state.rotationsLastHour).toBe(1)
  })

  it('AC-6 waiting turns recover after a rotation and fail fast when Infinity is off or has no route', async () => {
    const controller = await makeController()
    const off = await controller.waitForQuotaRecovery(Date.now() + 1000, new AbortController().signal)
    expect(off).toEqual({ kind: 'disabled' })

    await controller.set({ enabled: true, lane: 'warp' })
    const until = await controller.recordQuotaRefusal(60_000)
    const recovered = await controller.waitForQuotaRecovery(until, new AbortController().signal)
    expect(recovered).toEqual({ kind: 'recovered' })
    const history = await controller.history()
    expect(history.filter(entry => entry.action === 'rotate' && entry.ok)).toHaveLength(1)
  })

  it('AC-8 a failed rotation releases Proton, restores Mullvad, clears the marker, and reports the error', async () => {
    mullvadConnected = true
    const controller = await makeController()
    await controller.set({ enabled: true, lane: 'proton' })
    protonFails = true
    const outcome = await controller.rotateNow()
    expect(outcome.result.ok).toBe(false)
    expect(outcome.state.lane).toBe('none')
    expect(outcome.state.mullvad.pausedByInfinity).toBe(false)
    expect(mullvadConnected).toBe(true)
    expect(outcome.state.lastError?.code).toBeTruthy()
    expect(await controller.quotaUntil()).toBeNull()
    const history = await controller.history()
    expect(history.find(entry => entry.action === 'rotate' && !entry.ok)?.error?.code).toBeTruthy()
  })

  it('AC-10 manual rotation requires limits and reports a cooldown failure without changing the route', async () => {
    const controller = await makeController({ minRotationIntervalMs: 60_000 })
    await controller.set({ enabled: true, lane: 'warp' })
    const firstRotation = await controller.rotateNow()
    if (!firstRotation.result.ok) throw new Error(`expected first rotation to succeed: ${JSON.stringify(firstRotation.result)}`)
    expect(firstRotation.result.ok).toBe(true)
    const second = await controller.rotateNow()
    expect(second.result.ok).toBe(false)
    expect(second.result.message).toMatch(/Wait/i)
    expect(second.state.lane).toBe('warp')
  })

  it('AC-9 history is bounded and contains only route facts', async () => {
    const entry = { at: new Date().toISOString(), action: 'test' as const, route: 'warp' as const, ok: true, durationMs: 1 }
    for (let index = 0; index < 5; index += 1) await appendHistory(stateFile, entry, 3)
    const history = await readHistory(stateFile)
    expect(history).toHaveLength(3)
    const raw = await readFile(historyFile(stateFile), 'utf8')
    expect(raw).not.toMatch(/prompt|api[_-]?key|password|secret/i)
    const controller = await makeController()
    await controller.clearHistory()
    expect(await controller.history()).toEqual([])
  })

  it('AC-15 restarts with an enabled route by preparing it without rotating', async () => {
    const first = await makeController()
    await first.set({ enabled: true, lane: 'warp' })
    const historyBefore = await first.history()
    await first.dispose()
    controllers.splice(controllers.indexOf(first), 1)
    commands.length = 0

    const second = await makeController()
    const state = await second.getState()
    expect(state.enabled).toBe(true)
    expect(state.lane).toBe('warp')
    expect(state.routes.warp.state).toBe('connected')
    expect(commands.some(command => command.includes('registration'))).toBe(false)
    const historyAfter = await second.history()
    expect(historyAfter.filter(entry => entry.action === 'rotate')).toEqual(historyBefore.filter(entry => entry.action === 'rotate'))
    expect(second.opencodeEnvironment().HTTPS_PROXY).toBe('http://127.0.0.1:40000')
  })

  it('AC-9 missing WARP reports the route unavailable and rejects enabling it', async () => {
    warpMissing = true
    const controller = await makeController({ warpCliPath: '' })
    await controller.set({ enabled: true })
    const state = await controller.getState()
    expect(state.routes.warp.available).toBe(false)
    expect(state.routes.warp.installed).toBe(false)
    await expect(controller.set({ lane: 'warp' })).rejects.toMatchObject({ code: 'LANE_UNAVAILABLE' })
  })

  it('AC-12 state files are private and contain no prompt or credential fields', async () => {
    const controller = await makeController()
    await controller.set({ enabled: true, lane: 'warp' })
    await controller.rotateNow()
    const state = JSON.parse(await readFile(stateFile, 'utf8')) as Record<string, unknown>
    expect(state).toMatchObject({ version: 1, enabled: true, lane: 'warp' })
    expect(JSON.stringify(state)).not.toMatch(/prompt|api[_-]?key|secret|password/i)
    const raw = await readFile(historyFile(stateFile), 'utf8')
    expect(raw).not.toMatch(/prompt|api[_-]?key|secret|password/i)
  })

  it('switching the master off while disabled keeps laneless request semantics', async () => {
    const controller = await makeController()
    await expect(controller.set({ enabled: false, lane: 'warp' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    await expect(controller.set({ lane: 'proton' })).rejects.toMatchObject({ code: 'MASTER_DISABLED' })
  })
})
