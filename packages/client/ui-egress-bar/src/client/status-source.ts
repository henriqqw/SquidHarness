/**
 * Registrant-private egress bar source. It owns the bar snapshot, loads status
 * and managed keys when the framework first observes the hook, and runs the
 * mutating Remote calls while keeping the busy action and fresh status in one
 * place.
 */
import { createSnapshotStore, type SnapshotStore } from '@squidharness/squid-client-store'
import type { RemoteResult } from '@squidharness/squid-api-remotes/client'
import type { HostObservable } from '@squidharness/squid-client-ui-slots'
import type {
  EgressActionName, EgressActionResult, EgressKeyInfo, EgressStatus,
} from '@squidharness/squid-egress-control/client'
import type { EgressBarSnapshot } from './slots.ts'

/** Host Remote methods the bar reads and invokes. */
export interface EgressRemote {
  /** Read current WARP, identity, and automatic-retry status. */
  status(): Promise<RemoteResult<EgressStatus>>
  /** List managed credential references. */
  keys(): Promise<RemoteResult<EgressKeyInfo[]>>
  /** Advance the identity and re-register WARP. */
  rotate(): Promise<RemoteResult<EgressActionResult>>
  /** Repair the WARP registration and connect the daemon. */
  repairWarp(): Promise<RemoteResult<EgressActionResult>>
  /** Clear local WARP state and rotation counters. */
  clearLocalState(): Promise<RemoteResult<EgressActionResult>>
  /**
   * Store a replacement value for one managed reference.
   * @param ref - managed reference name.
   * @param value - replacement value.
   */
  setKey(ref: string, value: string): Promise<RemoteResult<EgressActionResult>>
  /**
   * Remove one managed reference.
   * @param ref - managed reference name.
   */
  unsetKey(ref: string): Promise<RemoteResult<EgressActionResult>>
}

/** Registrant-private observable source with its action entry points. */
export interface EgressSource {
  /** Bare observable bound by the slot renderer to `useEgress`. */
  readonly observable: HostObservable<EgressBarSnapshot>
  /** Reload status and keys. */
  load(): void
  /** Advance the identity and re-register WARP. */
  rotate(): Promise<RemoteResult<EgressActionResult>>
  /** Repair the WARP registration and connect the daemon. */
  repairWarp(): Promise<RemoteResult<EgressActionResult>>
  /** Clear local WARP state and rotation counters. */
  clearLocalState(): Promise<RemoteResult<EgressActionResult>>
  /**
   * Store a replacement value for one managed reference.
   * @param ref - managed reference name.
   * @param value - replacement value.
   */
  setKey(ref: string, value: string): Promise<RemoteResult<EgressActionResult>>
  /**
   * Remove one managed reference.
   * @param ref - managed reference name.
   */
  unsetKey(ref: string): Promise<RemoteResult<EgressActionResult>>
}

/**
 * Create the bar's registrant-private source. Status loads when the framework
 * first observes the hook; a later mount reloads it.
 * @param remote - Host Remote methods for the egress namespace.
 * @returns observable source plus action methods.
 */
export function createEgressSource(remote: EgressRemote): EgressSource {
  const store: SnapshotStore<EgressBarSnapshot> = createSnapshotStore({
    keys: [],
    loading: true,
    loadFailed: false,
  })
  let observers = 0
  let generation = 0

  const reload = async (): Promise<void> => {
    const current = ++generation
    store.update((draft) => { draft.loading = true })
    const [status, keys] = await Promise.all([remote.status(), remote.keys()])
    if (current !== generation) return
    store.update((draft) => {
      draft.loading = false
      if (status.ok) {
        draft.status = status.value
        draft.loadFailed = false
      } else {
        draft.loadFailed = true
      }
      if (keys.ok) draft.keys = keys.value
    })
  }

  const load = (): void => { void reload() }

  const run = async (
    action: EgressActionName,
    call: () => Promise<RemoteResult<EgressActionResult>>,
  ): Promise<RemoteResult<EgressActionResult>> => {
    store.update((draft) => { draft.busy = action })
    const result = await call()
    if (result.ok) {
      const status = result.value.status
      store.update((draft) => {
        draft.status = status
        draft.loadFailed = false
      })
      if (action === 'setKey' || action === 'unsetKey') {
        const keys = await remote.keys()
        if (keys.ok) store.update((draft) => { draft.keys = keys.value })
      }
    }
    store.update((draft) => { delete draft.busy })
    return result
  }

  return {
    observable: {
      getSnapshot: () => store.getSnapshot(),
      subscribe(listener) {
        observers += 1
        const unsubscribe = store.subscribe(listener)
        if (observers === 1) load()
        return () => {
          observers -= 1
          unsubscribe()
        }
      },
    },
    load,
    rotate: () => run('rotate', () => remote.rotate()),
    repairWarp: () => run('repairWarp', () => remote.repairWarp()),
    clearLocalState: () => run('clearLocalState', () => remote.clearLocalState()),
    setKey: (ref, value) => run('setKey', () => remote.setKey(ref, value)),
    unsetKey: ref => run('unsetKey', () => remote.unsetKey(ref)),
  }
}
