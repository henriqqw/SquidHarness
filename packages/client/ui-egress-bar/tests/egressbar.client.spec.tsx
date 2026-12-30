// @vitest-environment jsdom
/**
 * EgressBar presentation: loading and failure status, WARP/identity/auto-retry
 * chips, compact action toggles, single-flight actions, success and error
 * toasts, and the managed credential keys dialog.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  EgressActionName, EgressActionResult, EgressKeyInfo, EgressStatus,
} from '@squidharness/squid-egress-control/client'
import { RemoteError, makeTranslate } from '@squidharness/squid-client-test-runtime'
import { zh as commonZh } from '@squidharness/squid-client-locale/src/locales/zh.ts'
import { EgressBar, type EgressBarProps } from '../src/client/EgressBar.tsx'
import type { EgressBarActions, EgressBarSnapshot } from '../src/client/slots.ts'
import { zh } from '../src/client/locales.ts'

const t: EgressBarProps['t'] = makeTranslate(zh, commonZh)
const runtime = {
  sessionId: 's1',
  useSession: () => { throw new Error('unused') },
  useProjection: () => { throw new Error('unused') },
  useConversation: () => { throw new Error('unused') },
  useInput: () => { throw new Error('unused') },
  inputActions: {},
  useChat: () => { throw new Error('unused') },
  useTrajectory: () => { throw new Error('unused') },
} as EgressBarProps

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function makeStatus(over: Partial<EgressStatus> = {}): EgressStatus {
  return {
    warp: { available: true, state: 'connected' },
    identity: { proxyCount: 2, proxyIndex: 1, rotations: 4 },
    autoRetry: { enabled: true, maxPerStep: 3, retries: 1 },
    ...over,
  }
}

interface SnapshotOverrides {
  status?: EgressStatus | undefined
  keys?: readonly EgressKeyInfo[]
  loading?: boolean
  busy?: EgressActionName | undefined
  loadFailed?: boolean
}

function makeSnapshot(over: SnapshotOverrides = {}): EgressBarSnapshot {
  const snapshot: EgressBarSnapshot = {
    keys: over.keys ?? [],
    loading: over.loading ?? false,
    loadFailed: over.loadFailed ?? false,
  }
  const status = 'status' in over ? over.status : makeStatus()
  if (status !== undefined) snapshot.status = status
  if (over.busy !== undefined) snapshot.busy = over.busy
  return snapshot
}

function makeResult(action: EgressActionName, over: Partial<EgressActionResult> = {}): EgressActionResult {
  return { ok: true, action, status: makeStatus(), ...over }
}

function makeActions() {
  return {
    onRefresh: vi.fn<EgressBarActions['onRefresh']>(() => {}),
    onRotate: vi.fn<EgressBarActions['onRotate']>(() => Promise.resolve({ ok: true, value: makeResult('rotate') })),
    onRepairWarp: vi.fn<EgressBarActions['onRepairWarp']>(() => Promise.resolve({ ok: true, value: makeResult('repairWarp') })),
    onClearLocalState: vi.fn<EgressBarActions['onClearLocalState']>(() => Promise.resolve({ ok: true, value: makeResult('clearLocalState') })),
    onSetKey: vi.fn<EgressBarActions['onSetKey']>(() => Promise.resolve({ ok: true, value: makeResult('setKey') })),
    onUnsetKey: vi.fn<EgressBarActions['onUnsetKey']>(() => Promise.resolve({ ok: true, value: makeResult('unsetKey') })),
  } satisfies EgressBarActions
}

function renderBar(snapshot: EgressBarSnapshot, actions = makeActions()) {
  const view = render(
    <EgressBar
      {...runtime}
      useEgress={selector => selector(snapshot)}
      {...actions}
      t={t}
    />,
  )
  return {
    ...view,
    actions,
    rerenderWith: (next: EgressBarSnapshot) => {
      view.rerender(
        <EgressBar
          {...runtime}
          useEgress={selector => selector(next)}
          {...actions}
          t={t}
        />,
      )
    },
  }
}

const KEYS: readonly EgressKeyInfo[] = [
  { ref: 'WARP_LICENSE_KEY', configured: true, writable: true, source: 'managed' },
  { ref: 'LEGACY_KEY', configured: true, writable: true },
  { ref: 'UNSET_WRITABLE', configured: false, writable: true },
  { ref: 'READ_ONLY_KEY', configured: false, writable: false },
]

describe('EgressBar', () => {
  it('shows loading status and disables every control until the first read settles', () => {
    const actions = makeActions()
    renderBar(makeSnapshot({ status: undefined, loading: true }), actions)
    expect(screen.getByText('正在检测')).toBeTruthy()
    for (const name of ['刷新状态', '管理密钥', '轮换身份', '修复 WARP', '清除本地状态']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true)
    }
  })

  it('shows the unavailable status after a failed read and lets refresh run', () => {
    const actions = makeActions()
    renderBar(makeSnapshot({ status: undefined, loading: false, loadFailed: true }), actions)
    expect(screen.getByText('状态不可用')).toBeTruthy()
    expect(screen.queryByText(/已轮换/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '刷新状态' }))
    expect(actions.onRefresh).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['connected', 'WARP 已连接'],
    ['disconnected', 'WARP 未连接'],
    ['unavailable', '未找到 WARP'],
    ['unknown', 'WARP 连接中'],
  ] as const)('renders the %s WARP chip', (state, label) => {
    renderBar(makeSnapshot({
      status: makeStatus({
        warp: state === 'unavailable'
          ? { available: false, state }
          : { available: true, state },
      }),
    }))
    expect(screen.getByText(label)).toBeTruthy()
  })

  it('shows proxy, direct, and auto-retry readings', () => {
    const view = renderBar(makeSnapshot())
    expect(screen.getByText('出口 2/2 · 已轮换 4 次')).toBeTruthy()
    expect(screen.getByText('自动重试 1/3')).toBeTruthy()

    view.rerenderWith(makeSnapshot({
      status: makeStatus({
        identity: { proxyCount: 0, proxyIndex: 0, rotations: 2 },
        autoRetry: { enabled: false, maxPerStep: 3, retries: 0 },
      }),
    }))
    expect(screen.getByText('直连 · 已轮换 2 次')).toBeTruthy()
    expect(screen.getByText('自动重试关闭')).toBeTruthy()
  })

  it('reports action success through toasts and dismisses them when their fade ends', async () => {
    vi.useFakeTimers()
    const actions = makeActions()
    renderBar(makeSnapshot(), actions)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '轮换身份' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(actions.onRotate).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert').textContent).toContain('已轮换出站身份')

    act(() => { vi.advanceTimersByTime(4000) })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('toasts each action success label', async () => {
    const actions = makeActions()
    const view = renderBar(makeSnapshot({ keys: KEYS }), actions)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '修复 WARP' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('WARP 已修复并连接')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '清除本地状态' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('已清除本地 WARP 状态')

    // The keys dialog actions report their own success labels through the same runner.
    fireEvent.click(screen.getByRole('button', { name: '管理密钥' }))
    const keyRow = screen.getByText('WARP_LICENSE_KEY').closest('li')!
    fireEvent.change(within(keyRow).getByLabelText('替换 WARP_LICENSE_KEY'), { target: { value: ' new-key ' } })
    await act(async () => {
      fireEvent.click(within(keyRow).getByRole('button', { name: '保存' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(actions.onSetKey).toHaveBeenCalledWith('WARP_LICENSE_KEY', 'new-key')
    expect(screen.getByRole('alert').textContent).toContain('密钥已保存')

    await act(async () => {
      fireEvent.click(within(keyRow).getByRole('button', { name: '移除' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(actions.onUnsetKey).toHaveBeenCalledWith('WARP_LICENSE_KEY')
    expect(screen.getByRole('alert').textContent).toContain('密钥已移除')
    view.unmount()
  })

  it('maps transport, coded, and uncoded failures to their error toasts', async () => {
    const actions = makeActions()
    const failure = new RemoteError('gateway/internal', 'offline', {})
    actions.onRotate.mockResolvedValueOnce({ ok: false, error: failure })
    renderBar(makeSnapshot(), actions)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '轮换身份' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('无法连接主机')

    actions.onRotate.mockResolvedValueOnce({
      ok: true,
      value: makeResult('rotate', { ok: false, error: 'warp-failed' }),
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '轮换身份' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('WARP 命令执行失败')

    actions.onRotate.mockResolvedValueOnce({
      ok: true,
      value: makeResult('rotate', { ok: false }),
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '轮换身份' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('操作失败')
  })

  it('single-flights rapid action clicks and keeps buttons disabled while busy', async () => {
    const actions = makeActions()
    const deferred = Promise.withResolvers<{ ok: true; value: EgressActionResult }>()
    actions.onRotate.mockImplementation(() => deferred.promise)
    const view = renderBar(makeSnapshot(), actions)
    const rotate = screen.getByRole<HTMLButtonElement>('button', { name: '轮换身份' })

    act(() => {
      rotate.click()
      rotate.click()
    })
    expect(actions.onRotate).toHaveBeenCalledTimes(1)
    expect(rotate.disabled).toBe(true)

    await act(async () => {
      deferred.resolve({ ok: true, value: makeResult('rotate') })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('已轮换出站身份')

    view.rerenderWith(makeSnapshot({ busy: 'repairWarp' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '轮换身份' }).disabled).toBe(true)
  })

  it('opens the keys dialog, blocks controls while busy, and closes it', () => {
    const keys = KEYS
    const view = renderBar(makeSnapshot({ keys }))
    fireEvent.click(screen.getByRole('button', { name: '管理密钥' }))
    expect(screen.getByRole('dialog', { name: 'SquidHarness 密钥' })).toBeTruthy()
    expect(screen.getByText('已配置（managed）')).toBeTruthy()
    expect(screen.getByText('已配置')).toBeTruthy()
    expect(screen.getAllByText('未配置')).toHaveLength(2)

    view.rerenderWith(makeSnapshot({ keys, busy: 'setKey' }))
    const row = screen.getByText('WARP_LICENSE_KEY').closest('li')!
    expect(within(row).getByLabelText<HTMLInputElement>('替换 WARP_LICENSE_KEY').disabled).toBe(true)
    expect(within(row).getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)
    expect(within(row).getByRole<HTMLButtonElement>('button', { name: '移除' }).disabled).toBe(true)

    view.rerenderWith(makeSnapshot({ keys }))
    const unsetRow = screen.getByText('UNSET_WRITABLE').closest('li')!
    expect(within(unsetRow).getByRole<HTMLButtonElement>('button', { name: '移除' }).disabled).toBe(true)
    const readOnlyRow = screen.getByText('READ_ONLY_KEY').closest('li')!
    expect(within(readOnlyRow).getByLabelText<HTMLInputElement>('替换 READ_ONLY_KEY').disabled).toBe(true)

    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the empty keys message, keeps drafts on a failed save, and clears drafts on success', async () => {
    const actions = makeActions()
    const view = renderBar(makeSnapshot({ keys: [] }), actions)
    fireEvent.click(screen.getByRole('button', { name: '管理密钥' }))
    expect(screen.getByText('没有可管理的密钥')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(screen.queryByRole('dialog')).toBeNull()

    actions.onSetKey.mockResolvedValueOnce({
      ok: true,
      value: makeResult('setKey', { ok: false, error: 'invalid-key' }),
    })
    actions.onUnsetKey.mockResolvedValueOnce({
      ok: true,
      value: makeResult('unsetKey', { ok: false, error: 'credentials-failed' }),
    })
    view.rerenderWith(makeSnapshot({ keys: KEYS }))
    fireEvent.click(screen.getByRole('button', { name: '管理密钥' }))
    const row = screen.getByText('WARP_LICENSE_KEY').closest('li')!
    const input = within(row).getByLabelText<HTMLInputElement>('替换 WARP_LICENSE_KEY')
    const save = within(row).getByRole<HTMLButtonElement>('button', { name: '保存' })
    expect(save.disabled).toBe(true)
    fireEvent.change(input, { target: { value: '  ' } })
    expect(save.disabled).toBe(true)
    fireEvent.change(input, { target: { value: 'license' } })

    await act(async () => {
      fireEvent.click(save)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(actions.onSetKey).toHaveBeenLastCalledWith('WARP_LICENSE_KEY', 'license')
    expect(input.value).toBe('license')
    expect(screen.getByRole('alert').textContent).toContain('密钥不能为空')

    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: '移除' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(input.value).toBe('license')
    expect(screen.getByRole('alert').textContent).toContain('无法保存凭据')

    // A successful save clears only the edited draft.
    await act(async () => {
      fireEvent.click(save)
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => { expect(input.value).toBe('') })
  })
})
