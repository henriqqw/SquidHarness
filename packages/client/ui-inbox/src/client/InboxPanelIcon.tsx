import type { PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type {} from '@squidharness/squid-client-ui-sidebar/client'

export interface InboxPanelIconProps extends PropsRuntime<'sidebar.panellist'> {
  readonly badgeCount: number
}

export function InboxPanelIcon({ size, badgeCount }: InboxPanelIconProps) {
  return (
    <span style={{ position: 'relative', display: 'inline-flex', fontSize: size }}>
      <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
        <path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z" />
      </svg>
      {badgeCount > 0 && (
        <span style={{
          position: 'absolute',
          top: -4,
          right: -6,
          background: 'var(--color-signal-red, #e53935)',
          color: '#fff',
          borderRadius: '50%',
          minWidth: 14,
          height: 14,
          fontSize: 10,
          lineHeight: '14px',
          textAlign: 'center',
          padding: '0 3px',
          fontWeight: 600,
        }}>
          {badgeCount > 99 ? '99+' : badgeCount}
        </span>
      )}
    </span>
  )
}
