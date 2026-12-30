/**
 * Squid Infinity's Settings card, browser half: registers the `plugins.item`
 * page entry with live host state, master and route switches, and confirmed
 * actions.
 * @module @squidharness/squid-experimental-client-ui-settings-infinity/client
 */

// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@squidharness/squid-client-locale/client'
// Type-only: the Plugins page's SlotMap merge (the 'plugins.item' entry).
import type {} from '@squidharness/squid-client-ui-plugin-manager/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type { Context as ClientContext } from '@squidharness/cordis'
import { InfinityCard } from './InfinityCard.tsx'
import { InfinityCardController } from './infinity-card-controller.ts'
import { en, zh, type InfinitySettingsLocaleKey } from './locales.ts'

export type { InfinityCardProps } from './InfinityCard.tsx'
export type {
  InfinityActionResult, InfinityCardControllerOptions, InfinityCardFace, InfinityCardState,
  InfinityDialog, InfinityHistoryEntry, InfinityOutcome, InfinityStateView, RouteView,
} from './infinity-card-controller.ts'
export type { InfinitySettingsLocaleKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Squid Infinity settings card copy. */
    'settings.infinity': InfinitySettingsLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.infinity'

/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale']

/**
 * Mount the Squid Infinity Settings card.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-settings-infinity: dictionaries')
  const card = new InfinityCardController()
  ctx.effect(() => () => { card.dispose() }, 'ui-settings-infinity: controller')
  ctx.effect(() => ctx.slots.inject('plugins.item', () => ctx.slots.register({
    name: 'plugins.item',
    id: 'infinity',
    order: 15,
    label: () => t('title'),
    locale: NS,
    inject: () => card.inject(),
  }, InfinityCard)), 'ui-settings-infinity: page')
  void card.refresh()
}
