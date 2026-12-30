// @vitest-environment jsdom
/**
 * Registrant-private egress bar source: lazy first-subscription load, stale
 * reload suppression, partial read failures, busy action tracking, key refresh
 * after key mutations, and action failure pass-through.
 */
import { describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@squidharness/squid-api-remotes/client'
import { RemoteError } from '@squidharness/squid-client-test-runtime'
import type {
  EgressActionName, EgressActionResult, EgressKeyInfo, EgressStatus,
} from '@squidharness/squid-egress-control/client'
import { createEgressSource, type EgressRemote } from '../src/client/status-source.ts'
import type { EgressBarSnapshot } from '../src/client/slots.ts'

function makeStatus(rotations = 0): EgressStatus {
  return {
    warp: { available: true, state: 'connected' },
    identity: { proxyCount: 0, proxyIndex: 0, rotations },
    autoRetry: { enabled: true, maxPerStep: 3, retries: 0 },
  }
}

function makeResult(action: EgressActionName, status = makeStatus(), over: Partial<EgressActionResult> = {}): EgressActionResult {
  return { ok: true, action, status, ...over }
}

const KEYS: readonly EgressKeyInfo[] = [
  { ref: 'WARP_LICENSE_KEY', configured: true, writable: true, source: 'managed' },
]

const FAILURE = new RemoteError('gateway/internal', 'offline', {})

function makeRemote() {
  return {
    status: vi.fn<EgressRemote['status']>(() => Promise.resolve({ ok: true, value: makeStatus() })),
    keys: vi.fn<EgressRemote['keys']>(() => Promise.resolve({ ok: true, value: [] })),
    rotate: vi.fn<EgressRemote['rotate']>(() => Promise.resolve({ ok: true, value: makeResult('rotate') })),
    repairWarp: vi.fn<EgressRemote['repairWarp']>(() => Promise.resolve({ ok: true, value: makeResult('repairWarp') })),
    clearLocalState: vi.fn<EgressRemote['clearLocalState']>(() => Promise.resolve({ ok: true, value: makeResult('clearLocalState') })),
    setKey: vi.fn<EgressRemote['setKey']>(() => Promise.resolve({ ok: true, value: makeResult('setKey') })),
    unsetKey: vi.fn<EgressRemote['unsetKey']>(() => Promise.resolve({ ok: true, value: makeResult('unsetKey') })),
  } satisfies EgressRemote
}

async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

function deferred<T>() {
  return Promise.withResolvers<T>()
}

describe('createEgressSource', () => {
  it('starts loading, loads once for the first subscriber, ignores extra subscribers, and reloads after the last leaves', async () => {
    const remote = makeRemote()
    const status = deferred<RemoteResult<EgressStatus>>()
    const keys = deferred<RemoteResult<EgressKeyInfo[]>>()
    remote.status.mockReturnValueOnce(status.promise)
    remote.keys.mockReturnValueOnce(keys.promise)
    const source = createEgressSource(remote)

    expect(source.observable.getSnapshot()).toEqual({ keys: [], loading: true, loadFailed: false })
    const first = source.observable.subscribe(() => {})
    expect(remote.status).toHaveBeenCalledTimes(1)
    expect(remote.keys).toHaveBeenCalledTimes(1)
    const second = source.observable.subscribe(() => {})
    expect(remote.status).toHaveBeenCalledTimes(1)

    status.resolve({ ok: true, value: makeStatus(2) })
    keys.resolve({ ok: true, value: [...KEYS] })
    await settle()
    expect(source.observable.getSnapshot()).toEqual({
      status: makeStatus(2),
      keys: KEYS,
      loading: false,
      loadFailed: false,
    })

    first()
    second()
    source.observable.subscribe(() => {})()
    expect(remote.status).toHaveBeenCalledTimes(2)
  })

  it('drops a stale reload response once a newer reload starts', async () => {
    const remote = makeRemote()
    const firstStatus = deferred<RemoteResult<EgressStatus>>()
    const secondStatus = deferred<RemoteResult<EgressStatus>>()
    remote.status.mockReturnValueOnce(firstStatus.promise).mockReturnValueOnce(secondStatus.promise)
    const source = createEgressSource(remote)

    source.load()
    source.load()
    expect(remote.status).toHaveBeenCalledTimes(2)

    secondStatus.resolve({ ok: true, value: makeStatus(7) })
    await settle()
    expect(source.observable.getSnapshot().status).toEqual(makeStatus(7))

    firstStatus.resolve({ ok: true, value: makeStatus(1) })
    await settle()
    expect(source.observable.getSnapshot().status).toEqual(makeStatus(7))
    expect(source.observable.getSnapshot().loading).toBe(false)
  })

  it('keeps successful halves and marks a failed status read', async () => {
    const remote = makeRemote()
    remote.status.mockResolvedValueOnce({ ok: false, error: FAILURE })
    remote.keys.mockResolvedValueOnce({ ok: true, value: [...KEYS] })
    const source = createEgressSource(remote)

    source.load()
    await settle()
    let snapshot: EgressBarSnapshot = source.observable.getSnapshot()
    expect(snapshot.loadFailed).toBe(true)
    expect(snapshot.status).toBeUndefined()
    expect(snapshot.keys).toEqual(KEYS)
    expect(snapshot.loading).toBe(false)

    remote.status.mockResolvedValueOnce({ ok: true, value: makeStatus(3) })
    remote.keys.mockResolvedValueOnce({ ok: false, error: FAILURE })
    source.load()
    await settle()
    snapshot = source.observable.getSnapshot()
    expect(snapshot.loadFailed).toBe(false)
    expect(snapshot.status).toEqual(makeStatus(3))
    expect(snapshot.keys).toEqual(KEYS)
  })

  it('tracks every action, publishes the returned status, and passes failures through', async () => {
    const remote = makeRemote()
    const source = createEgressSource(remote)
    const busy = deferred<RemoteResult<EgressActionResult>>()
    const nextStatus = makeStatus(5)
    remote.rotate.mockReturnValueOnce(busy.promise)

    const rotating = source.rotate()
    expect(source.observable.getSnapshot().busy).toBe('rotate')
    expect(remote.rotate).toHaveBeenCalledTimes(1)
    busy.resolve({ ok: true, value: makeResult('rotate', nextStatus) })
    expect(await rotating).toEqual({ ok: true, value: makeResult('rotate', nextStatus) })
    expect(source.observable.getSnapshot().status).toEqual(nextStatus)
    expect(source.observable.getSnapshot().busy).toBeUndefined()

    remote.repairWarp.mockResolvedValueOnce({ ok: true, value: makeResult('repairWarp', makeStatus(6)) })
    expect(await source.repairWarp()).toEqual({ ok: true, value: makeResult('repairWarp', makeStatus(6)) })
    expect(source.observable.getSnapshot().status).toEqual(makeStatus(6))

    remote.clearLocalState.mockResolvedValueOnce({ ok: true, value: makeResult('clearLocalState', makeStatus(7)) })
    expect(await source.clearLocalState()).toEqual({ ok: true, value: makeResult('clearLocalState', makeStatus(7)) })
    expect(source.observable.getSnapshot().status).toEqual(makeStatus(7))

    remote.rotate.mockResolvedValueOnce({ ok: false, error: FAILURE })
    expect(await source.rotate()).toEqual({ ok: false, error: FAILURE })
    expect(source.observable.getSnapshot().status).toEqual(makeStatus(7))
    expect(source.observable.getSnapshot().busy).toBeUndefined()
  })

  it('refreshes keys after key mutations and leaves them unchanged on failed refreshes', async () => {
    const remote = makeRemote()
    const source = createEgressSource(remote)
    const updated: readonly EgressKeyInfo[] = [
      { ref: 'WARP_LICENSE_KEY', configured: true, writable: true, source: 'managed' },
      { ref: 'LEGACY_KEY', configured: true, writable: true, source: 'env' },
    ]
    remote.keys.mockResolvedValueOnce({ ok: true, value: [...updated] })

    expect(await source.setKey('WARP_LICENSE_KEY', 'license')).toEqual({
      ok: true,
      value: makeResult('setKey'),
    })
    expect(remote.setKey).toHaveBeenCalledWith('WARP_LICENSE_KEY', 'license')
    expect(source.observable.getSnapshot().keys).toEqual(updated)

    remote.keys.mockResolvedValueOnce({ ok: false, error: FAILURE })
    expect(await source.unsetKey('LEGACY_KEY')).toEqual({
      ok: true,
      value: makeResult('unsetKey'),
    })
    expect(remote.unsetKey).toHaveBeenCalledWith('LEGACY_KEY')
    expect(source.observable.getSnapshot().keys).toEqual(updated)

    remote.keys.mockClear()
    remote.setKey.mockResolvedValueOnce({ ok: true, value: makeResult('setKey', makeStatus(), { ok: false, error: 'invalid-key' }) })
    expect(await source.setKey('WARP_LICENSE_KEY', '  ')).toEqual({
      ok: true,
      value: makeResult('setKey', makeStatus(), { ok: false, error: 'invalid-key' }),
    })
    expect(remote.keys).toHaveBeenCalledTimes(1)
  })
})
