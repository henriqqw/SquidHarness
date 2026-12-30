/**
 * Browser-safe vocabulary of the Host egress-control service.
 *
 * @module @squidharness/squid-egress-control/client
 */

/** WARP daemon connection state reported by `warp-cli status`. */
export type WarpConnectionState = 'connected' | 'disconnected' | 'unavailable' | 'unknown'

/** WARP availability and connection facts for one status read. */
export interface WarpStatus {
  /** Whether a `warp-cli` executable resolved. */
  readonly available: boolean
  /** Connection state parsed from the daemon. */
  readonly state: WarpConnectionState
  /** Resolved executable path, when one was found. */
  readonly binary?: string
  /** Daemon reason or status detail, when one was reported. */
  readonly detail?: string
}

/** Rotating-egress identity facts shared with the chat bar. */
export interface EgressIdentityStatus {
  /** Number of proxies the last request reported; 0 when egress is direct. */
  readonly proxyCount: number
  /** Index of the proxy the next request uses; 0 when direct. */
  readonly proxyIndex: number
  /** Count of identity rotations since startup or the last local-state clear. */
  readonly rotations: number
}

/** Automatic retry after an identity rotation. */
export interface AutoRetryStatus {
  /** Whether the request-error listener rotates and retries limit failures. */
  readonly enabled: boolean
  /** Maximum automatic retries allowed for one Turn step. */
  readonly maxPerStep: number
  /** Automatic retries accepted since startup or the last local-state clear. */
  readonly retries: number
}

/** Full egress-control status for the chat bar. */
export interface EgressStatus {
  /** Current WARP daemon status. */
  readonly warp: WarpStatus
  /** Current rotating-egress identity status. */
  readonly identity: EgressIdentityStatus
  /** Current automatic-retry status. */
  readonly autoRetry: AutoRetryStatus
  /** ISO timestamp of the last successful identity rotation, when any. */
  readonly lastRotationAt?: string
  /** Stable code of the last failed egress action, when any. */
  readonly lastError?: string
}

/** Names of the actions the chat bar can request. */
export type EgressActionName = 'rotate' | 'repairWarp' | 'clearLocalState' | 'setKey' | 'unsetKey'

/** Stable failure codes for egress actions. */
export type EgressErrorCode =
  | 'no-identity'
  | 'warp-unavailable'
  | 'warp-failed'
  | 'unknown-key'
  | 'invalid-key'
  | 'credentials-failed'
  | 'state-clear-failed'

/** Outcome of one egress action, always carrying the fresh status. */
export interface EgressActionResult {
  /** Whether the action completed its required steps. */
  readonly ok: boolean
  /** Action that produced this result. */
  readonly action: EgressActionName
  /** Fresh status read after the action. */
  readonly status: EgressStatus
  /** Number of local-state paths removed by `clearLocalState`. */
  readonly removedPaths?: number
  /** Stable failure code, when the action failed. */
  readonly error?: EgressErrorCode
  /** Command output or error detail, when available. */
  readonly detail?: string
}

/** One user-supplied credential reference managed from the chat bar. */
export interface EgressKeyInfo {
  /** Credential reference name. */
  readonly ref: string
  /** Whether a value is currently resolvable for the reference. */
  readonly configured: boolean
  /** Whether the active credential provider can store a replacement. */
  readonly writable: boolean
  /** Provider-defined source layer, when the reference resolves. */
  readonly source?: string
}

/** Rotation seam read by LLM egress profiles before each request. */
export interface EgressRotationControl {
  /**
   * Proxy the next attempt uses.
   * @param proxies - the profile's configured proxy URLs.
   * @returns the selected proxy, or undefined for a direct request.
   */
  currentProxy(proxies: readonly string[]): string | undefined
  /**
   * Advance to the next identity after a limit response.
   * @param proxies - the profile's configured proxy URLs.
   */
  advance(proxies: readonly string[]): void
}
