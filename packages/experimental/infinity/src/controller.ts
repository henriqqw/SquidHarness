/**
 * The Squid Infinity host controller: one owner for persisted master/route
 * state, route preparation and rotation, quota recovery, history, and the
 * OpenCode adapter's host hooks. Operations are serialized; the durable lock
 * protects rotations across host processes.
 * @module @squidharness/squid-experimental-infinity/controller
 */

import { join } from 'node:path'
import type { Config, ResolvedInfinityConfig } from './config.ts'
import { resolveConfig } from './config.ts'
import { killTrackedChildren } from './children.ts'
import { isSameEgressBlock } from './egress.ts'
import { InfinityFailure, toInfinityError } from './errors.ts'
import { internals } from './internals.ts'
import { MullvadControl, ProtonLane, WarpLane, resolveOpencodeCli, type Lane } from './lanes.ts'
import { tokenizeCommand } from './process.ts'
import {
  acquireRotationLock, appendHistory, clearHistory, clearQuotaMarkers, defaultPersistedState,
  defaultRuntimeState, readHistory, readPersistedState, readQuotaMarker, readRuntimeState,
  wipeOpencodeState, writePersistedState, writeQuotaMarker, writeRuntimeState,
} from './state.ts'
import type {
  HistoryEntry, HistoryAction, InfinityActionResult, InfinityError, InfinityOperation,
  InfinityRuntimeState, InfinityStateView, LaneId, LastRotation, PersistedInfinityState,
  QuotaRecoveryHost, QuotaRecoveryOutcome, RouteView, SelectedLane,
} from './types.ts'

/** Maximum retained history entries (spec contract). */
export const HISTORY_LIMIT = 80

/** Request accepted by the host's `/squid-infinity/set` route. */
export interface SetInfinityRequest {
  /** Master switch change. */
  readonly enabled?: boolean
  /** Route selection change. */
  readonly lane?: SelectedLane
}

/** Result of a manual rotation or test. */
export interface InfinityOperationResult {
  /** Public state after the operation. */
  readonly state: InfinityStateView
  /** Action outcome. */
  readonly result: InfinityActionResult
}

type RotationOutcome =
  | { readonly kind: 'ok'; readonly oldIp: string; readonly newIp: string }
  | { readonly kind: 'failed'; readonly error: InfinityError }
  | { readonly kind: 'skipped' }

/**
 * Host controller implementing the documented state, route, history, and
 * quota-recovery behavior. Construct once per plugin application.
 */
export class InfinityController implements QuotaRecoveryHost {
  /** Resolved configuration. */
  readonly config: ResolvedInfinityConfig
  /** Absolute OpenCode state directory. */
  readonly opencodeStateDir: string
  /** Bounded quota wait window. */
  readonly quotaWaitMs: number
  /** Whether the plugin is being disposed. */
  readonly disposedSignal: AbortSignal
  /** Resolves when startup preparation has settled. */
  readonly ready: Promise<void>

  private readonly lanes: Record<LaneId, Lane>
  private readonly mullvad: MullvadControl
  private readonly disposed = new AbortController()
  private persisted: PersistedInfinityState = defaultPersistedState()
  private runtime: InfinityRuntimeState = defaultRuntimeState()
  private active: Lane | undefined
  private operation: InfinityOperation = 'idle'
  private operationPromise: Promise<void> | undefined
  private lastError: InfinityError | null = null
  private recoveryRunning = false
  private watchTimer: ReturnType<typeof setInterval> | undefined
  private mullvadCache: { at: number; installed: boolean; connected: boolean } | undefined
  private initialised = false

  /**
   * @param rawConfig - validated Config values.
   */
  constructor(rawConfig: Config) {
    this.config = resolveConfig(rawConfig)
    this.opencodeStateDir = this.config.resolvedOpencodeStateDir
    this.quotaWaitMs = this.config.quotaWaitMs
    this.disposedSignal = this.disposed.signal
    const runtime = defaultRuntimeState()
    this.runtime = runtime
    this.lanes = {
      warp: new WarpLane(this.config),
      proton: new ProtonLane(this.config, runtime),
    }
    this.mullvad = new MullvadControl(this.config)
    this.ready = this.initialise()
  }

  /** @returns whether the master switch is on. */
  isEnabled(): boolean {
    return this.persisted.enabled
  }

  /** @returns whether master and a prepared route are both active. */
  isArmed(): boolean {
    return this.persisted.enabled
      && this.persisted.lane !== 'none'
      && this.active !== undefined
      && this.active.id === this.persisted.lane
  }

  /**
   * Tell the controller about a child spawned by the adapter for teardown tracking.
   * @param action - manual trigger; defaults to checking the quota marker.
   */
  kickRecovery(action: 'manual' | 'marker' = 'manual'): void {
    if (action === 'marker') {
      void this.checkMarker().catch(() => {
        // Marker polling retries on the next interval and records rotation failures.
      })
      return
    }
    this.scheduleRecovery()
  }

  /** Start the marker watcher after startup preparation. */
  private startWatcher(): void {
    if (this.watchTimer !== undefined) return
    this.watchTimer = setInterval(() => {
      void this.checkMarker().catch(() => {
        // A transient status failure leaves the marker active for the next tick.
      })
    }, this.config.checkIntervalMs)
    if (typeof this.watchTimer.unref === 'function') this.watchTimer.unref()
  }

  /** Check the quota marker and start recovery when armed. */
  private async checkMarker(): Promise<void> {
    if (this.disposed.signal.aborted || !this.isArmed() || this.operation !== 'idle' || this.recoveryRunning) return
    const until = await readQuotaMarker(this.opencodeStateDir)
    if (until === null) return
    this.scheduleRecovery()
  }

  /** Start one quota-triggered rotation unless one is already running. */
  private scheduleRecovery(): void {
    if (this.disposed.signal.aborted || this.recoveryRunning) return
    if (!this.isArmed() || this.operation !== 'idle') return
    this.recoveryRunning = true
    void (async () => {
      try {
        await this.withOperation('rotating', async () => this.rotateWithLock(true))
      } catch (error) {
        this.lastError = toInfinityError(error, 'ROTATION_FAILED')
      } finally {
        this.recoveryRunning = false
      }
    })()
  }

  /** Restore Mullvad when Infinity owns a pause outside an active Proton route. */
  private async restoreMullvadIfOwned(signal: AbortSignal): Promise<void> {
    if (!this.runtime.mullvadPausedByInfinity) return
    try {
      await this.mullvad.connect(signal)
      this.runtime.mullvadPausedByInfinity = false
      await this.persistRuntime()
    } finally {
      await this.persistRuntime().catch(() => {
        // Best-effort; a failed runtime write repeats the restore next start only if still set.
      })
    }
  }

  /** Startup recovery and route preparation without rotating. */
  private async initialise(): Promise<void> {
    try {
      this.persisted = await readPersistedState(this.config.resolvedStateFile)
      const loadedRuntime = await readRuntimeState(this.config.resolvedStateFile)
      // Mutate the runtime carrier shared with ProtonLane so its pause ownership stays visible here.
      this.runtime.warpPreviousMode = loadedRuntime.warpPreviousMode
      this.runtime.mullvadPausedByInfinity = loadedRuntime.mullvadPausedByInfinity
    } catch (error) {
      this.lastError = toInfinityError(error, 'INFINITY_STATE_INVALID')
      this.persisted = defaultPersistedState()
      this.runtime.warpPreviousMode = null
      this.runtime.mullvadPausedByInfinity = false
    }
    this.initialised = true
    const signal = this.disposed.signal
    if (!this.persisted.enabled || this.persisted.lane === 'none') {
      if (this.persisted.lane !== 'none') await this.commitState({ ...this.persisted, lane: 'none' }).catch(() => undefined)
      await this.restoreMullvadIfOwned(signal).catch((error: unknown) => {
        this.lastError = toInfinityError(error, 'MULLVAD_CONNECT')
      })
      this.startWatcher()
      return
    }
    if (this.persisted.lane !== 'proton') {
      await this.restoreMullvadIfOwned(signal).catch((error: unknown) => {
        this.lastError = toInfinityError(error, 'MULLVAD_CONNECT')
      })
    }
    try {
      await this.prepareLane(this.lanes[this.persisted.lane], signal)
    } catch (error) {
      this.lastError = toInfinityError(error, 'LANE_PREPARE')
      this.active = undefined
      await this.commitState({ ...this.persisted, lane: 'none' }).catch(() => undefined)
    }
    this.startWatcher()
  }

  /** Persist state atomically and update the cached copy. */
  private async commitState(next: PersistedInfinityState): Promise<void> {
    const stamped: PersistedInfinityState = { ...next, version: 1, updatedAt: new Date().toISOString() }
    await writePersistedState(this.config.resolvedStateFile, stamped)
    this.persisted = stamped
  }

  /** Persist runtime side-effect facts. */
  private async persistRuntime(): Promise<void> {
    await writeRuntimeState(this.config.resolvedStateFile, this.runtime)
  }

  /** Prepare one lane and record history. */
  private async prepareLane(lane: Lane, signal: AbortSignal): Promise<void> {
    const started = Date.now()
    if (!lane.available) {
      const error = new InfinityFailure('LANE_UNAVAILABLE', lane.unavailableDetail ?? `${lane.id} is unavailable.`)
      await this.record('prepare', lane.id, started, false, { error: error.toRecord() })
      this.lastError = error.toRecord()
      throw error
    }
    try {
      await lane.prepare(signal)
      await this.persistRuntime()
      this.active = lane
      this.lastError = null
      await this.record('prepare', lane.id, started, true)
    } catch (error) {
      await this.persistRuntime().catch(() => undefined)
      this.active = undefined
      const failure = toInfinityError(error, 'LANE_PREPARE')
      this.lastError = failure
      await this.record('prepare', lane.id, started, false, { error: failure })
      throw error
    }
  }

  /** Release the active lane and record history. Keeps the active pointer on failure. */
  private async releaseActive(signal: AbortSignal): Promise<void> {
    const lane = this.active
    if (lane === undefined) return
    const started = Date.now()
    try {
      await lane.release(signal)
      await this.persistRuntime().catch(() => undefined)
      this.active = undefined
      await this.record('release', lane.id, started, true)
    } catch (error) {
      await this.persistRuntime().catch(() => undefined)
      const failure = toInfinityError(error, 'LANE_RELEASE')
      this.lastError = failure
      await this.record('release', lane.id, started, false, { error: failure })
      throw error
    }
  }

  /** Build one history entry and append it. */
  private async record(
    action: HistoryAction,
    route: SelectedLane,
    startedAt: number,
    ok: boolean,
    extra: { oldIp?: string; newIp?: string; error?: InfinityError } = {},
  ): Promise<void> {
    const entry: HistoryEntry = {
      at: new Date().toISOString(),
      action,
      route,
      ok,
      durationMs: Math.max(0, Date.now() - startedAt),
      ...extra.oldIp === undefined ? {} : { oldIp: extra.oldIp },
      ...extra.newIp === undefined ? {} : { newIp: extra.newIp },
      ...extra.error === undefined ? {} : { error: extra.error },
    }
    await appendHistory(this.config.resolvedStateFile, entry, HISTORY_LIMIT).catch(() => {
      // History is an audit aid; a write failure must not block route operations.
    })
  }

  /** Run one exclusive operation, rejecting overlapping mutations. */
  private async withOperation<T>(operation: InfinityOperation, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.disposed.signal.aborted) throw new InfinityFailure('INFINITY_DISPOSED', 'Squid Infinity is shutting down.')
    if (this.operation !== 'idle') throw new InfinityFailure('INFINITY_BUSY', 'Another Squid Infinity operation is in progress.')
    this.operation = operation
    let releasePromise: () => void = () => undefined
    this.operationPromise = new Promise<void>((resolvePromise) => { releasePromise = resolvePromise })
    try {
      return await task(this.disposed.signal)
    } finally {
      this.operation = 'idle'
      this.operationPromise = undefined
      releasePromise()
    }
  }

  /**
   * Apply one master/route change.
   * @param request - validated request fields.
   * @returns the public state after the change.
   */
  async set(request: SetInfinityRequest): Promise<InfinityStateView> {
    await this.ready
    if (request.enabled === false) {
      if (request.lane !== undefined && request.lane !== 'none') {
        throw new InfinityFailure('INVALID_REQUEST', 'Turning Squid Infinity off cannot also select a route.')
      }
      if (this.operation !== 'idle') {
        if (request.lane !== undefined) {
          throw new InfinityFailure('INFINITY_BUSY', 'Wait for the current operation before changing the route.')
        }
        // Turning the master off while an operation runs finishes that operation atomically, then releases.
        await this.operationPromise?.catch(() => undefined)
      }
      await this.withOperation('releasing', async (signal) => {
        let releaseError: unknown
        try {
          await this.releaseActive(signal)
        } catch (error) {
          releaseError = error
        }
        await this.commitState({ ...this.persisted, enabled: false, lane: 'none' })
        if (releaseError !== undefined) throw releaseError
      })
      return this.buildState()
    }
    if (request.lane !== undefined && request.lane !== 'none' && !this.persisted.enabled && request.enabled !== true) {
      throw new InfinityFailure('MASTER_DISABLED', 'Turn on Squid Infinity before enabling a route.')
    }
    if (request.lane !== undefined) {
      if (request.lane !== 'none') {
        const lane = this.lanes[request.lane]
        if (!lane.available) {
          throw new InfinityFailure('LANE_UNAVAILABLE', lane.unavailableDetail ?? `${request.lane} is unavailable.`)
        }
      }
      if (request.enabled === true && !this.persisted.enabled) {
        await this.commitState({ ...this.persisted, enabled: true, lane: 'none' })
      }
      if (request.lane === 'none') {
        await this.withOperation('releasing', async (signal) => {
          await this.releaseActive(signal)
          await this.commitState({ ...this.persisted, lane: 'none' })
        })
        return this.buildState()
      }
      if (!this.persisted.enabled) {
        throw new InfinityFailure('MASTER_DISABLED', 'Turn on Squid Infinity before enabling a route.')
      }
      if (this.isArmed() && this.persisted.lane === request.lane && this.operation === 'idle') {
        return this.buildState()
      }
      await this.withOperation('preparing', async (signal) => {
        let releaseError: unknown
        if (this.active !== undefined) {
          try {
            await this.releaseActive(signal)
          } catch (error) {
            releaseError = error
          }
          if (releaseError !== undefined) throw releaseError
        }
        try {
          await this.prepareLane(this.lanes[request.lane as LaneId], signal)
          await this.commitState({ ...this.persisted, enabled: true, lane: request.lane as SelectedLane })
        } catch (error) {
          await this.commitState({ ...this.persisted, enabled: true, lane: 'none' }).catch(() => undefined)
          throw error
        }
      })
      return this.buildState()
    }
    if (request.enabled === true) {
      if (!this.persisted.enabled) {
        await this.commitState({ ...this.persisted, enabled: true })
      }
      if (this.persisted.lane !== 'none' && !this.isArmed()) {
        await this.withOperation('preparing', async (signal) => {
          try {
            await this.prepareLane(this.lanes[this.persisted.lane as LaneId], signal)
          } catch (error) {
            await this.commitState({ ...this.persisted, lane: 'none' }).catch(() => undefined)
            throw error
          }
        })
      }
      return this.buildState()
    }
    throw new InfinityFailure('INVALID_REQUEST', 'Provide enabled and/or lane in the set request.')
  }

  /**
   * Check the active route's health and egress without wiping or probing.
   * @returns the state and result.
   */
  async test(): Promise<InfinityOperationResult> {
    await this.ready
    return this.withOperation('testing', async (signal) => {
      const started = Date.now()
      const lane = this.active
      if (!this.persisted.enabled || lane === undefined) {
        const result: InfinityActionResult = {
          ok: false,
          message: 'Enable Squid Infinity and a route before testing the connection.',
        }
        await this.record('test', lane?.id ?? 'none', started, false, {
          error: { code: 'NO_ROUTE', message: result.message ?? '' },
        })
        return { state: await this.buildState(), result }
      }
      try {
        const health = await lane.health(signal)
        if (!health.ok) throw new InfinityFailure('ROUTE_UNHEALTHY', health.detail ?? `${lane.id} is not healthy.`)
        const egressIp = await lane.egressIp(signal)
        this.lastError = null
        await this.record('test', lane.id, started, true, { newIp: egressIp })
        return { state: await this.buildState(), result: { ok: true, egressIp } }
      } catch (error) {
        const failure = toInfinityError(error, 'ROUTE_TEST_FAILED')
        this.lastError = failure
        await this.record('test', lane.id, started, false, { error: failure })
        return { state: await this.buildState(), result: { ok: false, message: failure.message } }
      }
    })
  }

  /**
   * Run one manual resident rotation (confirmation is the caller's concern).
   * @returns the state and result; rotation failures are returned rather than thrown.
   */
  async rotateNow(): Promise<InfinityOperationResult> {
    await this.ready
    const outcome = await this.withOperation('rotating', async () => this.rotateWithLock(false))
    return {
      state: await this.buildState(),
      result: outcome.kind === 'ok'
        ? { ok: true, egressIp: outcome.newIp }
        : { ok: false, message: outcome.kind === 'failed' ? outcome.error.message : 'Another rotation is in progress.' },
    }
  }

  /** Serialize one rotation attempt and enforce cooldown and hourly cap. */
  private async rotateWithLock(waitForWindow: boolean): Promise<RotationOutcome> {
    const lane = this.active
    if (!this.persisted.enabled || lane === undefined) {
      return { kind: 'failed', error: { code: 'NO_ROUTE', message: 'Enable Squid Infinity and a route before rotating.' } }
    }
    const history = await readHistory(this.config.resolvedStateFile).catch(() => [])
    const successful = history.filter(entry => entry.action === 'rotate' && entry.ok)
    const now = Date.now()
    const lastAt = successful.length === 0 ? 0 : Date.parse(successful[successful.length - 1]?.at ?? '') || 0
    const cooldownLeft = Math.max(0, lastAt + this.config.minRotationIntervalMs - now)
    if (cooldownLeft > 0) {
      if (!waitForWindow) {
        return {
          kind: 'failed',
          error: {
            code: 'ROTATION_COOLDOWN',
            message: `Wait ${String(Math.ceil(cooldownLeft / 1000))}s before rotating again.`,
          },
        }
      }
      await new Promise<void>((resolvePromise) => {
        const timer = setTimeout(() => { resolvePromise() }, cooldownLeft)
        if (typeof timer.unref === 'function') timer.unref()
        this.disposed.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          resolvePromise()
        }, { once: true })
      })
    }
    const recent = successful.filter(entry => now - Date.parse(entry.at) < 3_600_000).length
    if (recent >= this.config.maxRotationsPerHour) {
      return {
        kind: 'failed',
        error: {
          code: 'ROTATION_LIMIT',
          message: `Rotation limit reached (${String(this.config.maxRotationsPerHour)} per hour). Try again later.`,
        },
      }
    }
    const lock = await acquireRotationLock(this.config.resolvedStateFile, this.config.lockStaleMs)
    if (lock === null) return { kind: 'skipped' }
    const started = Date.now()
    try {
      try {
        await lane.egressIp(this.disposed.signal)
      } catch (error) {
        return await this.rotationFailed(lane, started, toInfinityError(error, 'ROTATION_EGRESS_FAILED'))
      }
      try {
        const result = await lane.rotate(async (before, candidate) => {
          if (isSameEgressBlock(before, candidate, this.config.cidrPrefixV4, this.config.cidrPrefixV6)) return false
          return this.quotaProbe(candidate)
        }, this.disposed.signal)
        await killTrackedChildren()
        if (this.config.resetOpencodeState) await wipeOpencodeState(this.opencodeStateDir)
        await this.record('rotate', lane.id, started, true, { oldIp: result.oldIp, newIp: result.newIp })
        await clearQuotaMarkers(this.opencodeStateDir)
        this.lastError = null
        return { kind: 'ok', oldIp: result.oldIp, newIp: result.newIp }
      } catch (error) {
        return await this.rotationFailed(lane, started, toInfinityError(error, 'ROTATION_FAILED'))
      }
    } finally {
      await lock.release().catch(() => undefined)
    }
  }

  /** Handle a failed rotation: re-prepare the lane so the proxy stays usable. */
  private async rotationFailed(lane: Lane, startedAt: number, failure: InfinityError): Promise<RotationOutcome> {
    await clearQuotaMarkers(this.opencodeStateDir).catch(() => undefined)
    this.lastError = failure
    await this.record('rotate', lane.id, startedAt, false, { error: failure })
    try {
      await lane.prepare(this.disposed.signal)
      this.active = lane
    } catch {
      try { await lane.release(this.disposed.signal) } catch { /* best effort */ }
      this.active = undefined
      await this.persistRuntime().catch(() => undefined)
      await this.commitState({ ...this.persisted, lane: 'none' }).catch(() => undefined)
    }
    return { kind: 'failed', error: failure }
  }

  /** Run the optional OpenCode PONG quota probe through the active route environment. */
  private async quotaProbe(_candidate: string): Promise<boolean> {
    if (!this.config.quotaProbe) return true
    const cli = resolveOpencodeCli(this.config)
    const tokens = this.config.quotaProbeCmd.trim() !== ''
      ? tokenizeCommand(this.config.quotaProbeCmd)
      : cli === null
        ? []
        : [
          cli, 'run', '--standalone', '--format', 'json', '--model', `opencode/${this.config.modelId}`,
          '--title', 'quota-probe', 'Respond with only: PONG',
        ]
    if (tokens.length === 0) {
      throw new InfinityFailure(
        'QUOTA_PROBE_UNAVAILABLE',
        'The quota probe is enabled but no OpenCode CLI or quotaProbeCmd is available.',
      )
    }
    const result = await internals.runCommandViaConsole(tokens, {
      timeoutMs: this.config.quotaProbeTimeoutMs,
      signal: this.disposed.signal,
      env: this.opencodeEnvironment(),
    })
    const text = `${result.stdout}\n${result.stderr}\n${result.error ?? ''}`
    if (/free[- ]?usage[- ]?limit|free-limit|FreeUsageLimit|provider\.free-limit/i.test(text)) return false
    if (result.code !== 0 || result.timedOut || result.error !== undefined) return false
    let jsonEvents = 0
    let pong = false
    let errorEvent = false
    for (const line of result.stdout.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) continue
      try {
        const event: unknown = JSON.parse(trimmed)
        if (typeof event !== 'object' || event === null) continue
        jsonEvents += 1
        if ('type' in event && event.type === 'error') errorEvent = true
        if ('type' in event && event.type === 'text') {
          const part = 'part' in event ? event.part : undefined
          if (typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string'
            && /\bPONG\b/i.test(part.text)) pong = true
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
      }
    }
    if (jsonEvents === 0) pong = /\bPONG\b/i.test(result.stdout)
    return pong && !errorEvent
  }

  /**
   * Record a Free-quota refusal and start background recovery when armed.
   * @param retryAfterMs - provider-requested delay, when supplied.
   * @returns the marker deadline written.
   */
  async recordQuotaRefusal(retryAfterMs?: number): Promise<number> {
    const delay = retryAfterMs !== undefined && retryAfterMs > 0 ? retryAfterMs : this.config.quotaWaitMs
    const until = Date.now() + delay
    await writeQuotaMarker(this.opencodeStateDir, until)
    this.scheduleRecovery()
    return until
  }

  /**
   * Read the newest active quota-marker deadline.
   * @returns epoch milliseconds, or null.
   */
  quotaUntil(): Promise<number | null> {
    return readQuotaMarker(this.opencodeStateDir)
  }

  /**
   * Wait for host quota recovery, bounded by the configured window.
   * @param until - marker deadline written for the refusal.
   * @param signal - caller cancellation.
   * @returns recovery outcome; cancellation settles as a failed outcome.
   */
  async waitForQuotaRecovery(until: number, signal: AbortSignal): Promise<QuotaRecoveryOutcome> {
    const startedAt = Date.now()
    const aborted = (): QuotaRecoveryOutcome => ({
      kind: 'failed', error: { code: 'ABORTED', message: 'The turn was cancelled while waiting for quota recovery.' },
    })
    if (signal.aborted) return aborted()
    if (!this.persisted.enabled) return { kind: 'disabled' }
    if (!this.isArmed()) {
      return {
        kind: 'failed',
        error: { code: 'NO_ROUTE', message: 'Squid Infinity has no active route to recover the quota.' },
      }
    }
    this.scheduleRecovery()
    const deadline = Math.min(until, startedAt + this.quotaWaitMs)
    let emptyChecks = 0
    for (;;) {
      if (signal.aborted) return aborted()
      if (!this.persisted.enabled) return { kind: 'disabled' }
      if (!this.isArmed()) {
        return {
          kind: 'failed',
          error: { code: 'NO_ROUTE', message: 'Squid Infinity has no active route to recover the quota.' },
        }
      }
      const marker = await readQuotaMarker(this.opencodeStateDir)
      if (marker === null) {
        const history = await readHistory(this.config.resolvedStateFile).catch(() => [])
        const rotation = [...history].reverse().find(entry => entry.action === 'rotate' && Date.parse(entry.at) >= startedAt)
        if (rotation !== undefined) {
          if (rotation.ok) return { kind: 'recovered' }
          return {
            kind: 'failed',
            error: rotation.error ?? { code: 'ROTATION_FAILED', message: 'The quota rotation failed.' },
          }
        }
        emptyChecks += 1
        if (emptyChecks >= 3) {
          return {
            kind: 'failed',
            error: { code: 'QUOTA_UNAVAILABLE', message: 'The quota marker cleared without a rotation; try the prompt again.' },
          }
        }
      } else {
        emptyChecks = 0
      }
      if (Date.now() >= deadline) return { kind: 'timeout' }
      const remaining = Math.max(0, Math.min(this.config.quotaPollMs, deadline - Date.now()))
      const slept = await new Promise<boolean>((resolvePromise) => {
        const timer = setTimeout(() => { resolvePromise(false) }, remaining)
        signal.addEventListener('abort', () => {
          clearTimeout(timer)
          resolvePromise(true)
        }, { once: true })
      })
      if (slept) return aborted()
    }
  }

  /**
   * Environment additions for an OpenCode CLI child: isolated XDG directories
   * and the active WARP proxy when applicable.
   * @returns environment entries.
   */
  opencodeEnvironment(): Record<string, string> {
    const base = this.config.resolvedOpencodeStateDir
    const env: Record<string, string> = {
      NO_COLOR: '1',
      XDG_DATA_HOME: join(base, 'data'),
      XDG_STATE_HOME: join(base, 'state'),
      XDG_CACHE_HOME: join(base, 'cache'),
    }
    const laneEnv = this.active?.childEnvironment() ?? {}
    return { ...env, ...laneEnv }
  }

  /**
   * Read the current public state view.
   * @returns the state view.
   */
  async getState(): Promise<InfinityStateView> {
    await this.ready
    return this.buildState()
  }

  /** Build the state view without waiting on startup. */
  private async buildState(): Promise<InfinityStateView> {
    const signal = this.disposed.signal.aborted ? new AbortController().signal : this.disposed.signal
    let mullvad: { installed: boolean; connected: boolean }
    if (this.mullvadCache !== undefined && Date.now() - this.mullvadCache.at < this.config.checkIntervalMs) {
      mullvad = this.mullvadCache
    } else {
      try {
        mullvad = await this.mullvad.observe(signal)
      } catch {
        // A failed status check reports installed but not connected; actions surface diagnostics.
        mullvad = { installed: this.mullvad.installed, connected: false }
      }
      this.mullvadCache = { at: Date.now(), ...mullvad }
    }
    const view = async (lane: Lane): Promise<RouteView> => {
      try {
        return await lane.view(this.active?.id === lane.id, signal)
      } catch (error) {
        return {
          available: lane.available,
          installed: lane.installed,
          state: 'error',
          detail: toInfinityError(error, 'LANE_STATUS').message,
        }
      }
    }
    const [warp, proton] = await Promise.all([view(this.lanes.warp), view(this.lanes.proton)])
    const history = await readHistory(this.config.resolvedStateFile).catch(() => [])
    const rotations = history.filter(entry => entry.action === 'rotate' && entry.ok)
    const lastRotate = [...rotations].reverse()[0]
    const lastRotation: LastRotation | null = lastRotate === undefined || lastRotate.route === 'none'
      ? null
      : {
        at: lastRotate.at,
        route: lastRotate.route,
        ...lastRotate.newIp === undefined ? {} : { egressIp: lastRotate.newIp },
      }
    const verified = [...history].reverse().find(entry => entry.newIp !== undefined)
    const quotaUntil = await readQuotaMarker(this.opencodeStateDir).catch(() => null)
    return {
      version: 1,
      enabled: this.persisted.enabled,
      lane: this.persisted.enabled ? this.persisted.lane : 'none',
      updatedAt: this.persisted.updatedAt,
      operation: this.operation,
      busy: this.operation !== 'idle' || this.recoveryRunning,
      mullvad: {
        installed: mullvad.installed,
        connected: mullvad.connected,
        pausedByInfinity: this.runtime.mullvadPausedByInfinity,
      },
      routes: { warp, proton },
      lastError: this.lastError,
      lastRotation,
      lastEgressIp: verified?.newIp ?? null,
      rotationsLastHour: rotations.filter(entry => Date.now() - Date.parse(entry.at) < 3_600_000).length,
      maxRotationsPerHour: this.config.maxRotationsPerHour,
      quotaUntil,
    }
  }

  /**
   * Read retained history.
   * @returns history entries oldest first.
   */
  async history(): Promise<HistoryEntry[]> {
    await this.ready
    return readHistory(this.config.resolvedStateFile)
  }

  /** Clear retained history. */
  async clearHistory(): Promise<void> {
    await this.ready
    await clearHistory(this.config.resolvedStateFile)
  }

  /**
   * Stop timers, cancel waits, release the active route, and restore Mullvad if Infinity paused it.
   */
  async dispose(): Promise<void> {
    if (!this.initialised) {
      this.disposed.abort(new InfinityFailure('INFINITY_DISPOSED', 'Squid Infinity is shutting down.'))
      return
    }
    if (this.watchTimer !== undefined) {
      clearInterval(this.watchTimer)
      this.watchTimer = undefined
    }
    this.disposed.abort(new InfinityFailure('INFINITY_DISPOSED', 'Squid Infinity is shutting down.'))
    if (this.operationPromise !== undefined) await this.operationPromise.catch(() => undefined)
    if (this.active !== undefined) {
      const signal = AbortSignal.timeout(20_000)
      try {
        await this.active.release(signal)
      } catch (error) {
        this.lastError = toInfinityError(error, 'LANE_RELEASE')
      }
      this.active = undefined
      await this.persistRuntime().catch(() => undefined)
      // The persisted route stays enabled so the next host start prepares it without rotating.
    } else {
      await this.restoreMullvadIfOwned(AbortSignal.timeout(20_000)).catch(() => undefined)
    }
  }
}
