import { Button } from '@squidharness/squid-client-ui-primitives'
import type { PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type {} from '@squidharness/squid-client-ui-layout/client'
import type { AttentionItem } from '@squidharness/squid-agent'
import css from './InboxPanel.module.css'

export interface InboxPanelInjected {
  readonly items: readonly AttentionItem[]
  readonly halted: boolean
  readonly onDismiss: (id: string) => void
  readonly onStopAll: () => void
  readonly onResume: () => void
}

export type InboxPanelProps = PropsRuntime<'main'> & { useInbox: () => InboxPanelInjected }

function kindClass(kind: AttentionItem['kind']): string {
  switch (kind) {
    case 'approval': case 'question': return css.kindApproval
    case 'error': case 'budget-stop': return css.kindError
    case 'result': return css.kindResult
    default: return css.kindDefault
  }
}

function kindLabel(kind: AttentionItem['kind']): string {
  switch (kind) {
    case 'approval': return '?'
    case 'question': return 'Q'
    case 'error': return '!'
    case 'budget-stop': return '$'
    case 'result': return '\u2713'
    default: return '\u00b7'
  }
}

export function InboxPanel({ useInbox }: InboxPanelProps) {
  const { items, halted, onDismiss, onStopAll, onResume } = useInbox()

  const waiting = items.filter(i => i.state === 'waiting')
  const recent = items.filter(i => i.state !== 'waiting').slice(0, 50)

  return (
    <div className={css.panel}>
      <div className={css.header}>
        <span className={css.title}>Inbox</span>
        {halted
          ? <Button size="small" variant="outline" onClick={onResume}>Resume</Button>
          : <Button size="small" variant="outline" onClick={onStopAll}>Stop all</Button>}
      </div>

      {halted && (
        <div className={css.haltedBanner}>All agents stopped</div>
      )}

      {waiting.length === 0 && recent.length === 0 ? (
        <div className={css.empty}>
          <span>Nothing needs your attention</span>
          <span style={{ fontSize: 11 }}>Approvals, questions and results appear here</span>
        </div>
      ) : (
        <div className={css.list}>
          {waiting.length > 0 && (
            <div className={css.section}>
              <div className={css.sectionTitle}>Waiting for you</div>
              {waiting.map(item => (
                <div key={item.id as string} className={css.item}>
                  <div className={`${css.kindIcon} ${kindClass(item.kind)}`}>
                    {kindLabel(item.kind)}
                  </div>
                  <div className={css.itemContent}>
                    {item.agentName && <div className={css.itemAgent}>{item.agentName}</div>}
                    <div className={css.itemSummary}>{item.summary}</div>
                  </div>
                  <div className={css.itemActions}>
                    <Button size="small" variant="ghost" onClick={() => onDismiss(item.id as string)}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {recent.length > 0 && (
            <div className={css.section}>
              <div className={css.sectionTitle}>Recent</div>
              {recent.map(item => (
                <div key={item.id as string} className={css.item} style={{ opacity: 0.7 }}>
                  <div className={`${css.kindIcon} ${kindClass(item.kind)}`}>
                    {kindLabel(item.kind)}
                  </div>
                  <div className={css.itemContent}>
                    {item.agentName && <div className={css.itemAgent}>{item.agentName}</div>}
                    <div className={css.itemSummary}>{item.summary}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
