/**
 * Client entry: Agents sidebar panel, creation flow and agent page.
 *
 * Registers `sidebar.panellist` for the Agents icon, the `main` keyed-slot
 * panel for the agent list, and `sidebar.footer.action` for the "New agent"
 * shortcut. Each agent page is a dynamic `main` keyed-slot entry.
 *
 * @module @squidharness/squid-client-ui-agents/client
 */

import type { Context as ClientContext } from '@squidharness/cordis'
import type {} from '@squidharness/squid-client-ui-sidebar/client'
import type { MainPanelId } from '@squidharness/squid-client-ui-layout/client'
import type {} from '@squidharness/squid-client-connection/client'
import type { AgentProfile } from '@squidharness/squid-agent'
import { AgentsPanelIcon } from './AgentsPanelIcon.tsx'
import { AgentsPanel, type AgentsPanelInjected } from './AgentsPanel.tsx'

const PANEL_ID = 'agents' as MainPanelId

async function loadAgents(ctx: ClientContext): Promise<readonly AgentProfile[]> {
  try {
    const result = await ctx.remote.session.listAgentProfiles()
    return result.ok ? result.value : []
  } catch {
    return []
  }
}

export default function apply(ctx: ClientContext) {
  const state = {
    agents: [] as AgentProfile[],
    view: 'list' as 'list' | 'create' | `agent:${string}`,
  }

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 50,
    label: 'Agents',
  }, AgentsPanelIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    inject: (): { useAgents: () => AgentsPanelInjected } => ({
      useAgents: () => ({
        agents: state.agents,
        onSelect: (id: string) => { state.view = `agent:${id}` },
        onCreate: () => { state.view = 'create' },
        refresh: async () => {
          state.agents = [...await loadAgents(ctx)]
        },
      }),
    }),
  }, AgentsPanel))

  loadAgents(ctx).then((profiles) => { state.agents = [...profiles] })
}
