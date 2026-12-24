/**
 * Connections settings section, browser half: engine program cards with
 * probe/test, registered into the Settings page.
 */

import type { Context as ClientContext } from '@squidharness/cordis'
import type {} from '@squidharness/squid-client-locale/client'
import type {} from '@squidharness/squid-client-ui-settings/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type {} from '@squidharness/squid-api-remotes/client'
import { ConnectionsSection } from './ConnectionsSection.tsx'
import { ConnectionsController } from './connections-controller.ts'
import { en, zh, type ConnectionsV2LocaleKey } from './locales.ts'

export type { ConnectionsSectionProps } from './ConnectionsSection.tsx'
export type { EngineCardView, ConnectionsRemote } from './connections-controller.ts'
export type { ConnectionsV2LocaleKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    'settings.connections-v2': ConnectionsV2LocaleKey
  }
}

export const NS = 'settings.connections-v2'

export const inject = ['slots', 'locale', 'remote']

export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-settings-connections-v2: dictionaries')

  const controller = new ConnectionsController({
    listEngines: () => ctx.remote.connections.listEngines(),
    probeEngine: (id: string) => ctx.remote.connections.probeEngine({ id }),
  })

  void controller.load()

  ctx.effect(() => () => { controller.dispose() }, 'ui-settings-connections-v2: controller')

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    group: 'extensions',
    id: 'connections-v2',
    order: 15,
    label: () => t('nav'),
    search: () => [{
      anchor: 'connections-engines',
      label: t('enginesTitle'),
      keywords: t('searchKeywords').split(',').map(word => word.trim()),
    }],
    locale: NS,
    inject: () => controller.inject(),
  }, ConnectionsSection))
}
