/**
 * Client entry: Inbox sidebar panel showing attention items across all agents.
 *
 * Registers `sidebar.panellist` for the Inbox icon with a badge, and the
 * `main` keyed-slot panel for the item list with inline actions.
 *
 * @module @squidharness/squid-client-ui-inbox/client
 */

import type { Context as ClientContext } from '@squidharness/cordis'
import type {} from '@squidharness/squid-client-ui-sidebar/client'
import type { MainPanelId } from '@squidharness/squid-client-ui-layout/client'
import type {} from '@squidharness/squid-client-connection/client'
import type { AttentionItem } from '@squidharness/squid-agent'
import { InboxPanelIcon } from './InboxPanelIcon.tsx'
import { InboxPanel, type InboxPanelInjected } from './InboxPanel.tsx'

const PANEL_ID = 'inbox' as MainPanelId

async function loadItems(ctx: ClientContext): Promise<readonly AttentionItem[]> {
  try {
    const result = await ctx.remote.session.listAttentionItems()
    return result.ok ? result.value : []
  } catch {
    return []
  }
}

async function loadHalted(ctx: ClientContext): Promise<boolean> {
  try {
    const result = await ctx.remote.session.isAgentsHalted()
    return result.ok ? result.value : false
  } catch {
    return false
  }
}

export default function apply(ctx: ClientContext) {
  const state = {
    items: [] as AttentionItem[],
    halted: false,
  }

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 5,
    label: 'Inbox',
    inject: () => ({
      badgeCount: state.items.filter(i => i.state === 'waiting').length,
    }),
  }, InboxPanelIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    inject: (): { useInbox: () => InboxPanelInjected } => ({
      useInbox: () => ({
        items: state.items,
        halted: state.halted,
        onDismiss: async (id: string) => {
          try { await ctx.remote.session.dismissAttentionItem(id) } catch { /* noop */ }
          state.items = [...await loadItems(ctx)]
        },
        onStopAll: async () => {
          try { await ctx.remote.session.stopAllAgents() } catch { /* noop */ }
          state.halted = true
          state.items = [...await loadItems(ctx)]
        },
        onResume: async () => {
          try { await ctx.remote.session.resumeAgents() } catch { /* noop */ }
          state.halted = false
        },
      }),
    }),
  }, InboxPanel))

  Promise.all([loadItems(ctx), loadHalted(ctx)]).then(([items, halted]) => {
    state.items = [...items]
    state.halted = halted
  })
}
