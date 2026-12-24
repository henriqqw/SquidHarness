import { useState } from 'react'
import { Button, IconPlusOutlineRegular, Input, StateDot } from '@squidharness/squid-client-ui-primitives'
import type { PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type {} from '@squidharness/squid-client-ui-layout/client'
import type { AgentProfile } from '@squidharness/squid-agent'
import css from './AgentsPanel.module.css'

export interface AgentsPanelInjected {
  readonly agents: readonly AgentProfile[]
  readonly onSelect: (id: string) => void
  readonly onCreate: () => void
  readonly refresh: () => Promise<void>
  readonly halted: boolean
  readonly onStopAll: () => void
  readonly onResume: () => void
}

export type AgentsPanelProps = PropsRuntime<'main'> & { useAgents: () => AgentsPanelInjected }

export function AgentsPanel({ useAgents }: AgentsPanelProps) {
  const { agents, onSelect, onCreate, halted, onStopAll, onResume } = useAgents()
  const [search, setSearch] = useState('')

  const filtered = search
    ? agents.filter(a => a.name.toLowerCase().includes(search.toLowerCase()))
    : agents

  return (
    <div className={css.root}>
      <div className={css.header}>
        <span className={css.title}>Agents</span>
        <div style={{ display: 'flex', gap: 4 }}>
          {halted
            ? <Button size="small" variant="outline" onClick={onResume}>Resume</Button>
            : <Button size="small" variant="outline" onClick={onStopAll}>Stop all</Button>}
          <Button variant="ghost" onClick={onCreate}>
            <IconPlusOutlineRegular size={16} />
          </Button>
        </div>
      </div>

      {agents.length > 3 && (
        <div className={css.searchRow}>
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search agents…"
          />
        </div>
      )}

      <div className={css.list}>
        {filtered.length === 0 && agents.length === 0 ? (
          <div className={css.empty}>
            <span>No agents yet</span>
            <Button variant="secondary" onClick={onCreate}>
              <IconPlusOutlineRegular size={14} /> New agent
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className={css.empty}>
            <span>No agents match "{search}"</span>
          </div>
        ) : (
          filtered.map(agent => (
            <div
              key={agent.id as string}
              className={css.agentRow}
              onClick={() => onSelect(agent.id as string)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter') onSelect(agent.id as string) }}
            >
              <div className={css.avatar}>
                {agent.avatar ?? agent.name.charAt(0).toUpperCase()}
              </div>
              <div className={css.agentInfo}>
                <div className={css.agentName}>{agent.name}</div>
                {agent.role && <div className={css.agentRole}>{agent.role}</div>}
              </div>
              <StateDot state="idle" />
            </div>
          ))
        )}
      </div>
    </div>
  )
}
