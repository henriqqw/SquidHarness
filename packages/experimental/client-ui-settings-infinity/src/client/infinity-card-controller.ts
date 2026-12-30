/**
 * Browser-side controller for the Squid Infinity Settings card. It owns the
 * authenticated route client, the live state snapshot, confirmation dialogs,
 * and bounded polling while a host operation is busy.
 * @module @squidharness/squid-experimental-client-ui-settings-infinity/controller
 */

import type { SnapshotStore } from '@squidharness/squid-client-store'
import { createSnapshotStore } from '@squidharness/squid-client-store'

/** One route's public status. */
export interface RouteView {
  /** Whether the route's CLI/templates are available. */
  available: boolean
  /** Whether the route's tool is installed. */
  installed: boolean
  /** Live route state. */
  state: 'off' | 'ready' | 'connected' | 'unavailable' | 'error'
  /** Supporting state detail. */
  detail?: string
}

/** Public state view returned by the host. */
export interface InfinityStateView {
  version: 1
  enabled: boolean
  lane: 'none' | 'warp' | 'proton'
  updatedAt: string
  operation: 'idle' | 'preparing' | 'releasing' | 'rotating' | 'testing'
  busy: boolean
  mullvad: { installed: boolean; connected: boolean; pausedByInfinity: boolean }
  routes: { warp: RouteView; proton: RouteView }
  lastError: { code: string; message: string } | null
  lastRotation: { at: string; route: 'warp' | 'proton'; egressIp?: string } | null
  lastEgressIp: string | null
  rotationsLastHour: number
  maxRotationsPerHour: number
  quotaUntil: number | null
}

/** One action result returned by test or rotate. */
export interface InfinityActionResult {
  ok: boolean
  egressIp?: string
  message?: string
}

/** One retained history entry. */
export interface InfinityHistoryEntry {
  at: string
  action: 'prepare' | 'release' | 'test' | 'rotate'
  route: 'none' | 'warp' | 'proton'
  ok: boolean
  durationMs: number
  oldIp?: string
  newIp?: string
  error?: { code: string; message: string }
}

/** Outcome shown by the card after a user action. */
export type InfinityOutcome =
  | { kind: 'test'; ok: boolean; egressIp?: string; message?: string }
  | { kind: 'rotate'; ok: boolean; egressIp?: string; message?: string }

/** Confirmation dialog currently open. */
export type InfinityDialog = 'none' | 'proton' | 'rotate'

/** What the card renders. */
export interface InfinityCardState {
  status: 'loading' | 'ready' | 'unavailable' | 'error'
  view: InfinityStateView | null
  pending: 'none' | 'set' | 'test' | 'rotate'
  error: string | null
  outcome: InfinityOutcome | null
  dialog: InfinityDialog
}

/** Registration-side face injected into the slot entry. */
export interface InfinityCardFace {
  hooks: {
    /** Snapshot bound by the renderer as `useInfinityCard`. */
    infinityCard: SnapshotStore<InfinityCardState>
  }
  toggleMaster(enabled: boolean): void
  toggleLane(lane: 'warp' | 'proton', enabled: boolean): void
  testConnection(): void
  requestRotate(): void
  confirmRotate(): void
  confirmProton(): void
  closeDialog(): void
  refresh(): void
}

/** Options used by the controller and its tests. */
export interface InfinityCardControllerOptions {
  /** Origin prefix for the route calls; default same origin. */
  baseUrl?: string
  /** Fetch implementation; defaults to the global fetch. */
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
  /** Polling interval while the host is busy. */
  pollMs?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStateView(value: unknown): value is InfinityStateView {
  if (!isRecord(value)) return false
  return typeof value.enabled === 'boolean'
    && (value.lane === 'none' || value.lane === 'warp' || value.lane === 'proton')
    && isRecord(value.routes)
}

function messageOfBody(body: unknown): string | null {
  if (isRecord(body) && typeof body.message === 'string' && body.message.length > 0) return body.message
  return null
}

/** Live controller bridging the Squid Infinity routes to the Settings card. */
export class InfinityCardController {
  private readonly store: SnapshotStore<InfinityCardState>
  private readonly baseUrl: string
  private readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response>
  private readonly pollMs: number
  private timer: ReturnType<typeof setTimeout> | undefined
  private refreshing = false
  private disposed = false
  private consecutiveFailures = 0

  /**
   * @param options - base URL, fetch seam, and polling interval.
   */
  constructor(options: InfinityCardControllerOptions = {}) {
    this.baseUrl = options.baseUrl ?? ''
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.pollMs = options.pollMs ?? 1500
    this.store = createSnapshotStore<InfinityCardState>({
      status: 'loading',
      view: null,
      pending: 'none',
      error: null,
      outcome: null,
      dialog: 'none',
    })
  }

  /** @returns the face injected into the slot entry. */
  inject(): InfinityCardFace {
    return {
      hooks: { infinityCard: this.store },
      toggleMaster: (enabled) => { void this.setMaster(enabled) },
      toggleLane: (lane, enabled) => { this.requestLane(lane, enabled) },
      testConnection: () => { void this.testConnection() },
      requestRotate: () => { this.openDialog('rotate') },
      confirmRotate: () => { void this.rotate() },
      confirmProton: () => { void this.setLane('proton', true) },
      closeDialog: () => { this.openDialog('none') },
      refresh: () => { void this.refresh() },
    }
  }

  /** Fetch state; a 404 means the host plugin is not loaded. */
  async refresh(): Promise<void> {
    if (this.disposed || this.refreshing) return
    this.refreshing = true
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/squid-infinity/state`, {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
      })
      if (response.status === 404) {
        this.consecutiveFailures = 0
        this.stopPolling()
        this.store.update((draft) => {
          draft.status = 'unavailable'
          draft.view = null
          draft.error = null
        })
        return
      }
      const body: unknown = await response.json().catch(() => null)
      if (!response.ok || !isRecord(body) || !isStateView(body.state)) {
        throw new Error(messageOfBody(body) ?? `HTTP ${String(response.status)}`)
      }
      this.consecutiveFailures = 0
      const view = body.state
      this.store.update((draft) => {
        draft.status = 'ready'
        draft.view = view
        draft.error = null
      })
      if (view.busy || view.operation !== 'idle') this.schedulePoll()
      else this.stopPolling()
    } catch (error) {
      if (this.disposed) return
      this.consecutiveFailures += 1
      const message = error instanceof Error ? error.message : 'The Squid Infinity state could not be read.'
      this.store.update((draft) => {
        draft.error = message
        if (draft.view === null) draft.status = 'error'
      })
      if (this.consecutiveFailures < 5) this.schedulePoll()
    } finally {
      this.refreshing = false
    }
  }

  /** Send one state mutation and replace the view from the response. */
  private async mutate(path: string, body: Record<string, unknown>, pending: 'set' | 'test' | 'rotate'): Promise<{ state: InfinityStateView | null; body: unknown }> {
    if (this.disposed) return { state: null, body: null }
    this.store.update((draft) => {
      draft.pending = pending
      draft.error = null
      draft.outcome = null
    })
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        credentials: 'same-origin',
      })
      const payload: unknown = await response.json().catch(() => null)
      if (response.status === 404) {
        this.store.update((draft) => {
          draft.status = 'unavailable'
          draft.view = null
          draft.pending = 'none'
        })
        return { state: null, body: payload }
      }
      if (!response.ok) {
        throw new Error(messageOfBody(payload) ?? `HTTP ${String(response.status)}`)
      }
      if (!isRecord(payload) || !isStateView(payload.state)) {
        throw new Error('The host returned an invalid Squid Infinity state.')
      }
      const state = payload.state
      this.store.update((draft) => {
        draft.status = 'ready'
        draft.view = state
        draft.pending = 'none'
        draft.error = null
      })
      if (state.busy || state.operation !== 'idle') this.schedulePoll()
      return { state, body: payload }
    } catch (error) {
      if (!this.disposed) {
        const message = error instanceof Error ? error.message : 'The action failed.'
        this.store.update((draft) => {
          draft.pending = 'none'
          draft.error = message
        })
        this.schedulePoll()
      }
      return { state: null, body: null }
    }
  }

  private async setMaster(enabled: boolean): Promise<void> {
    await this.mutate('/squid-infinity/set', { enabled }, 'set')
  }

  private requestLane(lane: 'warp' | 'proton', enabled: boolean): void {
    if (!enabled) {
      void this.setLane('none', false)
      return
    }
    const view = this.store.getSnapshot().view
    if (lane === 'proton' && view !== null && view.mullvad.connected && !view.mullvad.pausedByInfinity) {
      this.openDialog('proton')
      return
    }
    void this.setLane(lane, true)
  }

  private async setLane(lane: 'none' | 'warp' | 'proton', _enabled: boolean): Promise<void> {
    this.openDialog('none')
    await this.mutate('/squid-infinity/set', { lane }, 'set')
  }

  private async testConnection(): Promise<void> {
    const { state, body } = await this.mutate('/squid-infinity/test', {}, 'test')
    if (state === null) return
    const result = isRecord(body) && isRecord(body.result) ? body.result : null
    const ok = result !== null && result.ok === true
    const egressIp = result !== null && typeof result.egressIp === 'string' ? result.egressIp : undefined
    const message = result !== null && typeof result.message === 'string' ? result.message : undefined
    this.store.update((draft) => {
      draft.outcome = {
        kind: 'test',
        ok,
        ...egressIp === undefined ? {} : { egressIp },
        ...message === undefined ? {} : { message },
      }
    })
  }

  private async rotate(): Promise<void> {
    this.openDialog('none')
    const { state, body } = await this.mutate('/squid-infinity/rotate', {}, 'rotate')
    if (state === null) return
    const result = isRecord(body) && isRecord(body.result) ? body.result : null
    const ok = result !== null && result.ok === true
    const egressIp = result !== null && typeof result.egressIp === 'string' ? result.egressIp : undefined
    const message = result !== null && typeof result.message === 'string' ? result.message : undefined
    this.store.update((draft) => {
      draft.outcome = {
        kind: 'rotate',
        ok,
        ...egressIp === undefined ? {} : { egressIp },
        ...message === undefined ? {} : { message },
      }
    })
  }

  private openDialog(dialog: InfinityDialog): void {
    if (this.disposed) return
    this.store.update((draft) => { draft.dialog = dialog })
  }

  private schedulePoll(): void {
    if (this.disposed || this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.refresh()
    }, this.pollMs)
  }

  private stopPolling(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  /** Stop polling and reject later route writes. */
  dispose(): void {
    this.disposed = true
    this.stopPolling()
  }
}
