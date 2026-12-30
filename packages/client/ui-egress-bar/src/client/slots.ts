/**
 * EgressBar's injected face. The target `conversation.composer.dock` slot is
 * declared and typed by ui-conversation; this package only contributes the
 * entry. The Host Remote methods are exposed as callbacks and the live bar
 * snapshot travels through the reserved `hooks` compartment as a bare
 * observable bound to `useEgress`.
 */
import type { RemoteResult } from '@squidharness/squid-api-remotes/client'
import type { HostObservable } from '@squidharness/squid-client-ui-slots'
import type {
  EgressActionName, EgressActionResult, EgressKeyInfo, EgressStatus,
} from '@squidharness/squid-egress-control/client'

/** Settled outcome of one egress action as returned by the Host Remote. */
export type EgressActionOutcome = RemoteResult<EgressActionResult>

/** Live state published through the egress hook. */
export interface EgressBarSnapshot {
  /** Last status read; absent until the first read settles. */
  status?: EgressStatus
  /** Managed credential references and their current presence. */
  keys: readonly EgressKeyInfo[]
  /** Whether a status and keys read is in flight. */
  loading: boolean
  /** Action currently running, when any. */
  busy?: EgressActionName
  /** Whether the last status read failed. */
  loadFailed: boolean
}

/** Business callbacks injected into the bar. */
export interface EgressBarActions {
  /** Reload status and managed keys from the Host. */
  onRefresh: () => void
  /** Advance the identity and re-register WARP. */
  onRotate: () => Promise<EgressActionOutcome>
  /** Repair the WARP registration and connect the daemon. */
  onRepairWarp: () => Promise<EgressActionOutcome>
  /** Disconnect WARP, delete its registration, and clear local state paths. */
  onClearLocalState: () => Promise<EgressActionOutcome>
  /**
   * Store a replacement value for one managed credential reference.
   * @param ref - managed reference name.
   * @param value - replacement value.
   */
  onSetKey: (ref: string, value: string) => Promise<EgressActionOutcome>
  /**
   * Remove one managed credential reference.
   * @param ref - managed reference name.
   */
  onUnsetKey: (ref: string) => Promise<EgressActionOutcome>
}

/** Full injected face of the composer-dock bar entry. */
export interface EgressBarInjected extends EgressBarActions {
  /** Registrant-private observable source bound by the renderer. */
  readonly hooks: {
    readonly egress: HostObservable<EgressBarSnapshot>
  }
}
