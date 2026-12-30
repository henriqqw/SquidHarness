/** Host egress-control service: WARP status/repair/rotation, local-state clearing,
 * managed credentials, shared proxy rotation, and automatic retry after limit failures. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@squidharness/cordis'
import { credentialRef } from '@squidharness/squid-credentials'
import type { LlmFailure } from '@squidharness/squid-llm'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@squidharness/squid-subprocess'
import EgressControlService from '../src/index.ts'
import type { Config } from '../src/index.ts'

interface CommandReply {
  exitCode?: number | null
  signal?: NodeJS.Signals | null
  stdout?: string
  stderr?: string
  throwOnSpawn?: Error
  rejectDone?: Error
  omitCollected?: boolean
}

interface CredentialRecord {
  value: string
  source?: string
}

const roots: Context[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose())) })

function handleFor(reply: CommandReply): SubprocessHandle {
  const reader = (text: string) => ({ readFrom: () => ({ text, nextOffset: 0, lossy: false }) })
  return {
    stdin: undefined,
    stdout: undefined,
    stderr: undefined,
    control: undefined,
    collected: reply.omitCollected === true
      ? {}
      : { stdout: reader(reply.stdout ?? ''), stderr: reader(reply.stderr ?? '') },
    done: reply.rejectDone === undefined
      ? Promise.resolve({ exitCode: reply.exitCode ?? 0, signal: reply.signal ?? null })
      : Promise.reject(reply.rejectDone),
    terminate() {},
    waitForExit: async () => true,
  }
}

class FakeSubprocess {
  executable: string | undefined = 'warp-cli'
  readonly calls: string[][] = []
  private readonly replies: Array<{ match: string; reply: CommandReply }> = []
  private defaultReply: CommandReply = { exitCode: 0 }

  queue(match: string, reply: CommandReply): void {
    this.replies.push({ match, reply })
  }

  setDefault(reply: CommandReply): void {
    this.defaultReply = reply
  }

  async resolveExecutable(command: string): Promise<string> {
    if (this.executable !== undefined && command === this.executable) return command
    throw new Error('not found')
  }

  spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    this.calls.push([...spec.argv])
    const suffix = spec.argv.slice(1).join(' ')
    const index = this.replies.findIndex(entry => suffix === entry.match)
    const reply = index === -1 ? this.defaultReply : this.replies.splice(index, 1)[0]!.reply
    if (reply.throwOnSpawn !== undefined) throw reply.throwOnSpawn
    return handleFor(reply)
  }
}

class FakeCredentials {
  readonly records = new Map<string, CredentialRecord>()
  readonly writes: Array<{ ref: string; value: string }> = []
  failSet = false
  failUnset = false
  failResolve = false

  async describe(ref: ReturnType<typeof credentialRef>) {
    const record = this.records.get(ref)
    return {
      configured: record !== undefined,
      writable: true,
      ...(record?.source !== undefined ? { source: record.source } : {}),
    }
  }

  async resolve(ref: ReturnType<typeof credentialRef>) {
    if (this.failResolve) throw new Error('resolve failed')
    const record = this.records.get(ref)
    return record === undefined ? undefined : { value: record.value, ...(record.source !== undefined ? { source: record.source } : {}) }
  }

  async set(ref: ReturnType<typeof credentialRef>, value: string) {
    if (this.failSet) throw new Error('set failed')
    this.writes.push({ ref, value })
    this.records.set(ref, { value, source: 'managed' })
  }

  async unset(ref: ReturnType<typeof credentialRef>) {
    if (this.failUnset) throw new Error('unset failed')
    this.records.delete(ref)
  }
}

function harness(config: Partial<Config> = {}, options: { defaultBinary?: boolean } = {}) {
  const ctx = new Context()
  roots.push(ctx)
  const subprocess = new FakeSubprocess()
  const credentials = new FakeCredentials()
  ctx.provide('subprocess', subprocess as never)
  ctx.provide('credentials', credentials as never)
  const resolvedConfig: Config = {
    ...(options.defaultBinary === false ? {} : { warpBinary: 'warp-cli' }),
    warpStatePaths: [],
    retryDelayMs: 0,
    ...config,
  }
  const service = new EgressControlService(ctx, resolvedConfig)
  return { ctx, subprocess, credentials, service }
}

function warpPayload(failure: LlmFailure = { code: 'RATE_LIMIT', message: 'limit' }, signal = new AbortController().signal) {
  return {
    agent: { session: {} } as never,
    turn: 1,
    step: 1,
    provider: 'opencode-free',
    failure,
    retryPolicy: undefined,
    signal,
  }
}

describe('EgressControlService status and rotation', () => {
  it('reports unavailable when warp-cli does not resolve and refuses rotation without an identity', async () => {
    const h = harness()
    h.subprocess.executable = undefined
    expect(await h.service.status()).toEqual({
      warp: { available: false, state: 'unavailable' },
      identity: { proxyCount: 0, proxyIndex: 0, rotations: 0 },
      autoRetry: { enabled: true, maxPerStep: 3, retries: 0 },
    })
    expect(await h.service.rotate()).toMatchObject({ ok: false, action: 'rotate', error: 'no-identity' })
    expect(await h.service.repairWarp()).toMatchObject({ ok: false, action: 'repairWarp', error: 'warp-unavailable' })
  })

  it('uses an explicit warpBinary without falling back to PATH or platform candidates', async () => {
    const explicit = harness({ warpBinary: 'explicit-warp' })
    explicit.subprocess.executable = 'warp-cli'
    expect((await explicit.service.status()).warp).toEqual({ available: false, state: 'unavailable' })
    expect(explicit.subprocess.calls).toEqual([])
  })

  it('reports connected, disconnected, unknown, and failed WARP statuses', async () => {
    const h = harness()
    h.subprocess.queue('-j status', { stdout: '{"status":"Connected"}' })
    expect((await h.service.status()).warp).toEqual({ available: true, state: 'connected', binary: 'warp-cli' })

    h.subprocess.queue('-j status', { stdout: '{"status":"Disconnected","reason":"Not registered"}' })
    expect((await h.service.status()).warp).toEqual({
      available: true, state: 'disconnected', binary: 'warp-cli', detail: 'Not registered',
    })

    h.subprocess.queue('-j status', { stdout: '{"status":"Connecting"}' })
    expect((await h.service.status()).warp).toEqual({
      available: true, state: 'unknown', binary: 'warp-cli', detail: 'Connecting',
    })

    h.subprocess.queue('-j status', { stdout: 'not json' })
    expect((await h.service.status()).warp).toEqual({
      available: true, state: 'unknown', binary: 'warp-cli', detail: 'not json',
    })

    h.subprocess.queue('-j status', { exitCode: 1, stderr: 'daemon down' })
    expect((await h.service.status()).warp).toEqual({
      available: true, state: 'unknown', binary: 'warp-cli', detail: 'status: daemon down',
    })

    h.subprocess.queue('-j status', { exitCode: 1 })
    expect((await h.service.status()).warp).toEqual({
      available: true, state: 'unknown', binary: 'warp-cli', detail: 'status failed with exit code 1',
    })

    h.subprocess.queue('-j status', { exitCode: 1, omitCollected: true })
    expect((await h.service.status()).warp).toEqual({
      available: true, state: 'unknown', binary: 'warp-cli', detail: 'status failed with exit code 1',
    })

    const defaultBinary = harness({}, { defaultBinary: false })
    defaultBinary.subprocess.queue('-j status', { exitCode: 1, omitCollected: true, stdout: '{}' })
    expect((await defaultBinary.service.status()).warp).toEqual({
      available: true, state: 'unknown', binary: 'warp-cli', detail: 'status failed with exit code 1',
    })
  })

  it('advances the shared proxy index and rotates WARP with the configured license key', async () => {
    const h = harness()
    h.credentials.records.set(credentialRef('WARP_LICENSE_KEY'), { value: 'license-value' })
    h.subprocess.queue('disconnect', {})
    h.subprocess.queue('registration delete', {})
    h.subprocess.queue('--accept-tos registration new', {})
    h.subprocess.queue('registration license license-value', {})
    h.subprocess.queue('connect', {})
    expect(h.service.currentProxy(['p1', 'p2'])).toBe('p1')
    h.service.advance(['p1', 'p2'])
    expect(h.service.currentProxy(['p1', 'p2'])).toBe('p2')
    expect((await h.service.status()).identity).toEqual({ proxyCount: 2, proxyIndex: 1, rotations: 1 })
    const rotated = await h.service.rotate()
    expect(rotated).toMatchObject({ ok: true, action: 'rotate' })
    expect(rotated.status.identity).toEqual({ proxyCount: 2, proxyIndex: 0, rotations: 2 })
    expect(h.subprocess.calls).toEqual(expect.arrayContaining([
      ['warp-cli', 'registration', 'license', 'license-value'],
    ]))
  })

  it('rotates through a configured proxy when no WARP binary exists, and reports WARP command failures', async () => {
    const noWarp = harness()
    noWarp.subprocess.executable = undefined
    noWarp.service.currentProxy(['p1'])
    expect(await noWarp.service.rotate()).toMatchObject({ ok: true, action: 'rotate' })
    expect(noWarp.service.currentProxy([])).toBeUndefined()

    const h = harness()
    h.subprocess.queue('--accept-tos registration new', { exitCode: 1, stderr: 'denied' })
    expect(await h.service.rotate()).toMatchObject({ ok: false, error: 'warp-failed', detail: 'registration new: denied' })

    const connectFail = harness()
    connectFail.subprocess.queue('connect', { exitCode: 1, stderr: 'offline' })
    expect(await connectFail.service.rotate()).toMatchObject({ ok: false, detail: 'connect: offline' })

    const licenseFail = harness()
    licenseFail.credentials.records.set(credentialRef('WARP_LICENSE_KEY'), { value: 'license-value' })
    licenseFail.subprocess.queue('registration license license-value', { exitCode: 1, stderr: 'invalid' })
    expect(await licenseFail.service.rotate()).toMatchObject({ ok: false, detail: 'registration license: invalid' })

    const spawnThrow = harness()
    spawnThrow.subprocess.queue('connect', { throwOnSpawn: new Error('spawn denied') })
    expect(await spawnThrow.service.rotate()).toMatchObject({ ok: false, detail: 'connect: spawn denied' })

    const resolveThrow = harness()
    resolveThrow.credentials.records.set(credentialRef('WARP_LICENSE_KEY'), { value: 'license-value' })
    resolveThrow.credentials.failResolve = true
    expect(await resolveThrow.service.rotate()).toMatchObject({ ok: false, error: 'warp-failed', detail: 'resolve failed' })
  })
})

describe('EgressControlService WARP repair and local-state clear', () => {
  it('reuses an existing registration, or creates one when none is shown, then applies the license and connects', async () => {
    const existing = harness()
    existing.credentials.records.set(credentialRef('WARP_LICENSE_KEY'), { value: 'lic' })
    existing.subprocess.queue('registration show', { stdout: 'ok' })
    existing.subprocess.queue('registration license lic', {})
    existing.subprocess.queue('connect', {})
    expect(await existing.service.repairWarp()).toMatchObject({ ok: true, action: 'repairWarp' })
    expect(existing.subprocess.calls.some(argv => argv.join(' ') === 'warp-cli --accept-tos registration new')).toBe(false)

    const fresh = harness()
    fresh.subprocess.queue('registration show', { exitCode: 1, stderr: 'missing' })
    fresh.subprocess.queue('--accept-tos registration new', {})
    fresh.subprocess.queue('connect', {})
    expect(await fresh.service.repairWarp()).toMatchObject({ ok: true, action: 'repairWarp' })
    expect(fresh.subprocess.calls.some(argv => argv.join(' ') === 'warp-cli --accept-tos registration new')).toBe(true)
  })

  it('reports a failed registration creation, license application, or connection', async () => {
    const resolveFail = harness()
    resolveFail.subprocess.queue('registration show', { stdout: 'ok' })
    resolveFail.credentials.failResolve = true
    expect(await resolveFail.service.repairWarp()).toMatchObject({
      ok: false, error: 'warp-failed', detail: 'resolve failed',
    })

    const createFail = harness()
    createFail.subprocess.queue('registration show', { exitCode: 1 })
    createFail.subprocess.queue('--accept-tos registration new', { exitCode: 1, stderr: 'quota' })
    expect(await createFail.service.repairWarp()).toMatchObject({ ok: false, detail: 'registration new: quota' })

    const licenseFail = harness()
    licenseFail.credentials.records.set(credentialRef('WARP_LICENSE_KEY'), { value: 'lic' })
    licenseFail.subprocess.queue('registration show', { stdout: 'ok' })
    licenseFail.subprocess.queue('registration license lic', { exitCode: 1, stderr: 'bad' })
    expect(await licenseFail.service.repairWarp()).toMatchObject({ ok: false, detail: 'registration license: bad' })

    const connectFail = harness()
    connectFail.subprocess.queue('registration show', { stdout: 'ok' })
    connectFail.subprocess.queue('connect', { exitCode: 1, stderr: 'no route' })
    expect(await connectFail.service.repairWarp()).toMatchObject({ ok: false, detail: 'connect: no route' })
  })

  it('clears local WARP state, removes configured paths, and resets rotation counters', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-egress-clear-'))
    try {
      const h = harness({ warpStatePaths: [root, join(root, 'absent')] })
      h.service.currentProxy(['p1'])
      h.service.advance(['p1'])
      h.subprocess.queue('disconnect', {})
      h.subprocess.queue('registration delete', {})
      const cleared = await h.service.clearLocalState()
      expect(cleared).toMatchObject({ ok: true, action: 'clearLocalState', removedPaths: 1 })
      expect(cleared.status.identity).toEqual({ proxyCount: 0, proxyIndex: 0, rotations: 0 })
      expect(h.subprocess.calls.map(argv => argv.slice(1).join(' '))).toEqual(expect.arrayContaining(['disconnect', 'registration delete']))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('clears without a WARP binary', async () => {
    const h = harness({ warpStatePaths: [join(tmpdir(), `ah-egress-absent-${Date.now()}`)] })
    h.subprocess.executable = undefined
    expect(await h.service.clearLocalState()).toMatchObject({ ok: true, removedPaths: 0 })
  })
})

describe('EgressControlService managed credentials', () => {
  it('lists managed references without values and stores or removes replacements', async () => {
    const h = harness({ keyRefs: ['EXTRA_KEY'] })
    h.credentials.records.set(credentialRef('WARP_LICENSE_KEY'), { value: 'old', source: 'env' })
    const keys = await h.service.keys()
    expect(keys).toEqual([
      { ref: 'WARP_LICENSE_KEY', configured: true, writable: true, source: 'env' },
      { ref: 'EXTRA_KEY', configured: false, writable: true },
    ])

    expect(await h.service.setKey('UNKNOWN', 'x')).toMatchObject({ ok: false, error: 'unknown-key' })
    expect(await h.service.setKey('EXTRA_KEY', '  ')).toMatchObject({ ok: false, error: 'invalid-key' })
    h.credentials.failSet = true
    expect(await h.service.setKey('EXTRA_KEY', 'value')).toMatchObject({ ok: false, error: 'credentials-failed', detail: 'set failed' })
    h.credentials.failSet = false
    expect(await h.service.setKey('EXTRA_KEY', ' new ')).toMatchObject({ ok: true })
    expect(h.credentials.writes).toEqual([{ ref: 'EXTRA_KEY', value: 'new' }])

    expect(await h.service.unsetKey('UNKNOWN')).toMatchObject({ ok: false, error: 'unknown-key' })
    h.credentials.failUnset = true
    expect(await h.service.unsetKey('EXTRA_KEY')).toMatchObject({ ok: false, error: 'credentials-failed', detail: 'unset failed' })
    h.credentials.failUnset = false
    expect(await h.service.unsetKey('EXTRA_KEY')).toMatchObject({ ok: true })
    expect(h.credentials.records.has(credentialRef('EXTRA_KEY'))).toBe(false)
  })
})

describe('EgressControlService automatic retry', () => {
  it('returns a downstream decision unchanged before checking retryability', async () => {
    const h = harness()
    const decision = { kind: 'retry' as const }
    const result = await h.ctx.waterfall(
      warpPayload().agent,
      'agent/request-error',
      warpPayload(),
      () => Promise.resolve(decision),
    )
    expect(result).toEqual(decision)
    expect(h.subprocess.calls).toEqual([])
  })

  it('ignores non-retryable failures and disabled automatic retry', async () => {
    const h = harness()
    const next = () => Promise.resolve(undefined)
    expect(await h.ctx.waterfall(warpPayload().agent, 'agent/request-error', warpPayload({ code: 'AUTH', message: 'no' }), next)).toBeUndefined()

    const off = harness({ autoRetry: false })
    expect(await off.ctx.waterfall(warpPayload().agent, 'agent/request-error', warpPayload(), next)).toBeUndefined()
  })

  it('rotates the identity and requests one retry for a limit failure, bounded per turn step', async () => {
    const h = harness({ maxAutoRetries: 1 })
    const next = () => Promise.resolve(undefined)
    const payload = warpPayload()
    const first = await h.ctx.waterfall(payload.agent, 'agent/request-error', payload, next)
    expect(first).toEqual({ kind: 'retry' })
    expect((await h.service.status()).autoRetry.retries).toBe(1)
    expect((await h.service.status()).identity.rotations).toBe(1)

    const second = await h.ctx.waterfall(payload.agent, 'agent/request-error', payload, next)
    expect(second).toBeUndefined()
  })

  it('does not retry when rotation is impossible, the signal aborted, or the turn step differs', async () => {
    const noIdentity = harness()
    noIdentity.subprocess.executable = undefined
    const next = () => Promise.resolve(undefined)
    expect(await noIdentity.ctx.waterfall(warpPayload().agent, 'agent/request-error', warpPayload(), next)).toBeUndefined()

    const aborted = harness({ retryDelayMs: 60_000 })
    const controller = new AbortController()
    controller.abort()
    expect(await aborted.ctx.waterfall(warpPayload().agent, 'agent/request-error', warpPayload({ code: 'RATE_LIMIT', message: 'limit' }, controller.signal), next)).toBeUndefined()

    const rotationFails = harness()
    rotationFails.subprocess.queue('connect', { rejectDone: new Error('ipc dropped') })
    expect(await rotationFails.ctx.waterfall(warpPayload().agent, 'agent/request-error', warpPayload(), next)).toBeUndefined()

    const delayed = harness({ retryDelayMs: 30 })
    const delayedController = new AbortController()
    const abortTimer = setTimeout(() => { delayedController.abort() }, 5)
    try {
      expect(await delayed.ctx.waterfall(
        warpPayload().agent,
        'agent/request-error',
        warpPayload({ code: 'RATE_LIMIT', message: 'limit' }, delayedController.signal),
        next,
      )).toBeUndefined()
    } finally {
      clearTimeout(abortTimer)
    }
    expect((await delayed.service.status()).autoRetry.retries).toBe(0)
  })

  it('counts retries separately for different turn steps', async () => {
    const h = harness({ maxAutoRetries: 1 })
    const next = () => Promise.resolve(undefined)
    const agent = warpPayload().agent
    expect(await h.ctx.waterfall(agent, 'agent/request-error', warpPayload(), next)).toEqual({ kind: 'retry' })
    expect(await h.ctx.waterfall(agent, 'agent/request-error', { ...warpPayload(), step: 2 }, next)).toEqual({ kind: 'retry' })
  })
})
