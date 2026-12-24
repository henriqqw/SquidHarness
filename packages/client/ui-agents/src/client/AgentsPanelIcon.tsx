import { IconAgentPresetOutlineRegular } from '@squidharness/squid-client-ui-primitives'
import type { PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type {} from '@squidharness/squid-client-ui-sidebar/client'

export function AgentsPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconAgentPresetOutlineRegular size={size} />
}
