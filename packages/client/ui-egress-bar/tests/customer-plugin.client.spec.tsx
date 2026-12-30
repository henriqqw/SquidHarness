// @vitest-environment jsdom
/**
 * Egress bar plugin assembly: composer-dock registration, locale namespace
 * registration and effect cleanup, inject-face Remote wiring, hook publication
 * on subscribe, and fiber disposal.
 */
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@squidharness/squid-client-test-runtime'
import { LocaleRuntime } from '@squidharness/squid-client-locale/client'
import type {
  EgressActionResult, EgressKeyInfo, EgressStatus,
} from '@squidharness/squid-egress-control/client'
import type { EgressBarInjected, EgressBarSnapshot } from '../src/client/index.ts'
import { apply, inject } from '../src/client/index.ts'
import { en, zh } from '../src/client/locales.ts'
import { apply as applyNode } from '../src/index.ts'

usePinnedBrowserLanguages('zh-CN')

const KEYS: readonly EgressKeyInfo[] = [
  { ref: 'WARP_LICENSE_KEY', configured: true, writable: true, source: 'managed' },
]

function makeStatus(rotations = 0): EgressStatus {
  return {
    warp: { available: true, state: 'connected' },
    identity: { proxyCount: 0, proxyIndex: 0, rotations },
    autoRetry: { enabled: true, maxPerStep: 3, retries: 0 },
  }
}

function makeResult(action: EgressActionResult['action']): EgressActionResult {
  return { ok: true, action, status: makeStatus() }
}

function makeRemote() {
  return {
    status: vi.fn(() => Promise.resolve({ ok: true as const, value: makeStatus() })),
    keys: vi.fn(() => Promise.resolve({ ok: true as const, value: [...KEYS] })),
    rotate: vi.fn(() => Promise.resolve({ ok: true as const, value: makeResult('rotate') })),
    repairWarp: vi.fn(() => Promise.resolve({ ok: true as const, value: makeResult('repairWarp') })),
    clearLocalState: vi.fn(() => Promise.resolve({ ok: true as const, value: makeResult('clearLocalState') })),
    setKey: vi.fn(() => Promise.resolve({ ok: true as const, value: makeResult('setKey') })),
    unsetKey: vi.fn(() => Promise.resolve({ ok: true as const, value: makeResult('unsetKey') })),
  }
}

async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function bench() {
  const runtime = await SlotTestRuntime.create()
  const egress = makeRemote()
  runtime.remote.provideNamespaces({ egress })
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({ 'conversation.composer.dock': { kind: 'list', scope: 'session' } })
  const feature = await runtime.mount({ inject: [...inject], apply })
  return { runtime, egress, locale, feature }
}

describe('ui-egress-bar plugin', () => {
  it('registers the composer-dock entry and its dictionaries as effects', async () => {
    const b = await bench()
    onTestFinished(() => b.runtime.dispose())
    const entry = b.runtime.slots.entries('conversation.composer.dock')[0]
    expect(entry?.options).toMatchObject({ id: 'egress', order: 2 })
    expect(entry?.locale).toBe('egressBar')
    const translate = b.locale.bind('egressBar')
    expect(translate('action.keys')).toBe('管理密钥')
    expect(translate('status.loading')).toBe('正在检测')

    await b.feature.dispose()
    expect(b.runtime.slots.entries('conversation.composer.dock')).toHaveLength(0)
    // The dictionary registration is an effect owned by the plugin fiber.
    expect(() => b.locale.register('egressBar', { zh, en })).not.toThrow()
  })

  it('publishes the live snapshot and forwards every action through the egress Remote', async () => {
    const b = await bench()
    onTestFinished(() => b.runtime.dispose())
    const entry = b.runtime.slots.entries('conversation.composer.dock')[0]
    if (entry === undefined) throw new Error('egress bar is not registered')
    const raw = entry.inject?.()
    if (raw === undefined) throw new Error('egress bar has no inject face')
    const face: EgressBarInjected = raw as Record<string, unknown> & EgressBarInjected

    const seen: EgressBarSnapshot[] = []
    const unsubscribe = face.hooks.egress.subscribe(() => {
      seen.push(face.hooks.egress.getSnapshot())
    })
    expect(b.egress.status).toHaveBeenCalledTimes(1)
    expect(b.egress.keys).toHaveBeenCalledTimes(1)
    await settle()
    expect(seen.length).toBeGreaterThan(0)
    expect(face.hooks.egress.getSnapshot()).toMatchObject({
      status: makeStatus(),
      keys: KEYS,
      loading: false,
      loadFailed: false,
    })

    face.onRefresh()
    expect(b.egress.status).toHaveBeenCalledTimes(2)
    expect(b.egress.keys).toHaveBeenCalledTimes(2)
    await settle()

    expect(await face.onRotate()).toEqual({ ok: true, value: makeResult('rotate') })
    expect(b.egress.rotate).toHaveBeenCalledTimes(1)
    expect(await face.onRepairWarp()).toEqual({ ok: true, value: makeResult('repairWarp') })
    expect(b.egress.repairWarp).toHaveBeenCalledTimes(1)
    expect(await face.onClearLocalState()).toEqual({ ok: true, value: makeResult('clearLocalState') })
    expect(b.egress.clearLocalState).toHaveBeenCalledTimes(1)
    expect(await face.onSetKey('WARP_LICENSE_KEY', 'license')).toEqual({
      ok: true,
      value: makeResult('setKey'),
    })
    expect(b.egress.setKey).toHaveBeenCalledWith('WARP_LICENSE_KEY', 'license')
    expect(await face.onUnsetKey('WARP_LICENSE_KEY')).toEqual({
      ok: true,
      value: makeResult('unsetKey'),
    })
    expect(b.egress.unsetKey).toHaveBeenCalledWith('WARP_LICENSE_KEY')

    unsubscribe()
    const before = b.egress.status.mock.calls.length
    face.hooks.egress.subscribe(() => {})
    expect(b.egress.status.mock.calls.length).toBe(before + 1)
    expect(seen.length).toBeGreaterThan(0)
  })

  it('loads the node half as an inert function plugin', () => {
    expect(() => { applyNode() }).not.toThrow()
  })
})
