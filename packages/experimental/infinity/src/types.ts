/**
 * Public and internal type vocabulary for Squid Infinity: HTTP state views,
 * persisted state, history entries, and the recovery host consumed by the
 * OpenCode adapter. This module contains types only.
 * @module @squidharness/squid-experimental-infinity/types
 */

/** An egress route Infinity can prepare and rotate. */
export type LaneId = 'warp' | 'proton'

/** Persisted lane selection; `none` means no route is selected. */
export type SelectedLane = 'none' | LaneId

/** Operation currently owning the controller. */
export type InfinityOperation = 'idle' | 'preparing' | 'releasing' | 'rotating' | 'testing'

/** Live state of one route, as displayed by the Settings card. */
export type RouteState = 'off' | 'ready' | 'connected' | 'unavailable' | 'error'

/** History action kinds. */
export type HistoryAction = 'prepare' | 'release' | 'rotate' | 'test'

/** Typed, user-facing failure stored in state views and history. */
export interface InfinityError {
  /** Stable machine code, for example `LANE_UNAVAILABLE`. */
  readonly code: string
  /** Actionable English message safe to display. */
  readonly message: string
}

/** One route's availability and live state. */
export interface RouteView {
  /** Whether the route can currently be enabled. */
  readonly available: boolean
  /** Whether the route's executable or configured commands were found. */
  readonly installed: boolean
  /** Live route state. */
  readonly state: RouteState
  /** Optional detail such as an unavailable reason or the active proxy address. */
  readonly detail?: string
}

/** Mullvad status observed read-only by Infinity. */
export interface MullvadView {
  /** Whether the Mullvad CLI was found. */
  readonly installed: boolean
  /** Whether Mullvad currently reports a connected tunnel. */
  readonly connected: boolean
  /** Whether Infinity disconnected Mullvad and still owes it a reconnect. */
  readonly pausedByInfinity: boolean
}

/** Last successful rotation summary. */
export interface LastRotation {
  /** ISO timestamp of the rotation. */
  readonly at: string
  /** Route that performed the rotation. */
  readonly route: LaneId
  /** Egress IP verified after the rotation, when available. */
  readonly egressIp?: string
}

/** State view returned by `GET /squid-infinity/state` and mutation responses. */
export interface InfinityStateView {
  /** Persisted state format version. */
  readonly version: 1
  /** Master switch. */
  readonly enabled: boolean
  /** Selected route; `none` when the master is off or no route is selected. */
  readonly lane: SelectedLane
  /** ISO timestamp of the last persisted change. */
  readonly updatedAt: string
  /** Operation currently running. */
  readonly operation: InfinityOperation
  /** Whether an operation or rotation currently holds the controller. */
  readonly busy: boolean
  /** Read-only Mullvad observation plus Infinity's pause ownership. */
  readonly mullvad: MullvadView
  /** Per-route availability and live state. */
  readonly routes: {
    readonly warp: RouteView
    readonly proton: RouteView
  }
  /** Last failure, cleared by a successful prepare/test/rotate. */
  readonly lastError: InfinityError | null
  /** Last successful rotation, derived from history. */
  readonly lastRotation: LastRotation | null
  /** Last verified egress IP, derived from history. */
  readonly lastEgressIp: string | null
  /** Successful rotations in the last hour, derived from history. */
  readonly rotationsLastHour: number
  /** Configured hourly rotation cap. */
  readonly maxRotationsPerHour: number
  /** Active quota-marker deadline in epoch milliseconds, or null. */
  readonly quotaUntil: number | null
}

/** On-disk state file content. */
export interface PersistedInfinityState {
  /** Format version. */
  readonly version: 1
  /** Master switch. */
  readonly enabled: boolean
  /** Selected route. */
  readonly lane: SelectedLane
  /** ISO timestamp of the last persisted change. */
  readonly updatedAt: string
}

/** One history record; never contains prompts, keys, or credentials. */
export interface HistoryEntry {
  /** ISO timestamp of the action. */
  readonly at: string
  /** Action performed. */
  readonly action: HistoryAction
  /** Route the action applied to, or `none` for a direct test. */
  readonly route: SelectedLane
  /** Whether the action succeeded. */
  readonly ok: boolean
  /** Wall-clock duration in milliseconds. */
  readonly durationMs: number
  /** Egress IP before a rotation, when observed. */
  readonly oldIp?: string
  /** Egress IP after a successful rotation or test. */
  readonly newIp?: string
  /** Failure details when the action failed. */
  readonly error?: InfinityError
}

/** Result of a test or manual rotation. */
export interface InfinityActionResult {
  /** Whether the action succeeded. */
  readonly ok: boolean
  /** Verified egress IP, when available. */
  readonly egressIp?: string
  /** Actionable summary, present on failure. */
  readonly message?: string
}

/** Runtime facts Infinity persists to undo side effects across restarts. */
export interface InfinityRuntimeState {
  /** Format version. */
  readonly version: 1
  /** WARP mode observed before Infinity switched it to proxy, if any. */
  warpPreviousMode: 'tun' | null
  /** Whether Infinity disconnected Mullvad and must reconnect it on release. */
  mullvadPausedByInfinity: boolean
}

/** Outcome of waiting for quota recovery through the host. */
export type QuotaRecoveryOutcome =
  | { readonly kind: 'recovered' }
  | { readonly kind: 'failed'; readonly error: InfinityError }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'unavailable'; readonly message: string }

/**
 * Host hooks the OpenCode adapter uses to coordinate quota recovery. The
 * controller implements this interface in-process; no network call is made.
 */
export interface QuotaRecoveryHost {
  /** The configured OpenCode state directory used for markers and threads. */
  readonly opencodeStateDir: string
  /** The bounded quota wait window in milliseconds. */
  readonly quotaWaitMs: number
  /** Resolves when startup preparation has settled. */
  readonly ready: Promise<void>
  /** Whether the master switch is on. */
  isEnabled(): boolean
  /** Whether the master switch is on and the selected route is prepared and healthy. */
  isArmed(): boolean
  /** The abort signal fired when the host plugin is disposed. */
  readonly disposedSignal: AbortSignal
  /** Read the newest active quota-marker deadline, or null when none is active. */
  quotaUntil(): Promise<number | null>
  /**
   * Persist the quota marker for a Free-quota refusal.
   * @param retryAfterMs - provider-requested delay, when supplied.
   * @returns the marker deadline written, in epoch milliseconds.
   */
  recordQuotaRefusal(retryAfterMs?: number): Promise<number>
  /**
   * Wait for a host rotation to clear the marker, bounded by `quotaWaitMs`.
   * @param until - marker deadline written for the refusal.
   * @param signal - caller cancellation.
   * @returns the recovery outcome; never rejects on cancellation (settles as failed/disabled).
   */
  waitForQuotaRecovery(until: number, signal: AbortSignal): Promise<QuotaRecoveryOutcome>
  /**
   * Environment additions for an OpenCode CLI child (isolated XDG directories
   * and, while the WARP lane is connected, its proxy variables).
   * @returns environment entries to merge over the whitelisted base environment.
   */
  opencodeEnvironment(): Record<string, string>
}

/** Resolved configuration consumed by the controller, lanes, and adapter. */
export interface InfinityCommandTemplate {
  /** Executable first token of a configured Proton command template. */
  readonly executable: string
  /** Optional server placeholder was present in the template. */
  readonly usesServer: boolean
}

/** Gateway-independent lane health snapshot. */
export interface LaneHealth {
  /** Whether the route is healthy enough to carry traffic. */
  readonly ok: boolean
  /** Actionable detail when unhealthy. */
  readonly detail?: string
}
