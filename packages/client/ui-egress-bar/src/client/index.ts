/**
 * Egress bar plugin, browser half: the composer-dock entry that shows WARP,
 * identity, and automatic-retry status and exposes rotation, repair,
 * local-state clear, and credential key management. The registrant-private
 * source owns the live snapshot and Remote calls; the inject face carries the
 * hook plus action callbacks through the generated egress Remote namespace.
 */
import type { Context as ClientContext } from '@squidharness/cordis'
// Type-only: pulls the generated Remote API and ctx.remote merge through the Client assembly boundary.
import type {} from '@squidharness/squid-api-remotes/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@squidharness/squid-client-locale/client'
// Type-only: pulls the Conversation service and composer-dock slot.
import type {} from '@squidharness/squid-client-ui-conversation/client'
// Type-only: pulls the renderer-owned slots service.
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type { EgressBarInjected } from './slots.ts'
import { createEgressSource } from './status-source.ts'
import { EgressBar } from './EgressBar.tsx'
import { en, zh, type EgressBarKey } from './locales.ts'

export type { EgressBarInjected, EgressBarSnapshot } from './slots.ts'
export type { EgressBarKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The egress bar's copy. */
    egressBar: EgressBarKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'egressBar'

/** Services for the composer-dock entry, egress Remote, and copy. */
export const inject = { slots: true, locale: true, remote: true, 'remote.egress': false } as const

/**
 * Client plugin body: the composer-dock egress bar entry.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  if (!ctx.remote.egress) return

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-egress-bar: dictionaries')

  ctx.slots.inject('conversation.composer.dock', () => {
    const source = createEgressSource({
      status: () => ctx.remote.egress.status(),
      keys: () => ctx.remote.egress.keys(),
      rotate: () => ctx.remote.egress.rotate(),
      repairWarp: () => ctx.remote.egress.repairWarp(),
      clearLocalState: () => ctx.remote.egress.clearLocalState(),
      setKey: (ref, value) => ctx.remote.egress.setKey(ref, value),
      unsetKey: ref => ctx.remote.egress.unsetKey(ref),
    })
    return ctx.slots.register({
      name: 'conversation.composer.dock',
      id: 'egress',
      order: 2,
      locale: NS,
      inject: (): EgressBarInjected => ({
        hooks: { egress: source.observable },
        onRefresh: () => { source.load() },
        onRotate: () => source.rotate(),
        onRepairWarp: () => source.repairWarp(),
        onClearLocalState: () => source.clearLocalState(),
        onSetKey: (ref, value) => source.setKey(ref, value),
        onUnsetKey: ref => source.unsetKey(ref),
      }),
    }, EgressBar)
  })
}
