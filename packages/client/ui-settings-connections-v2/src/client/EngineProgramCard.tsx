import type { ReactNode } from 'react'
import type { EngineCardView } from './connections-controller.ts'

export interface EngineProgramCardProps {
  readonly engine: EngineCardView
  readonly t: (key: string) => string
  readonly onTest: () => void
}

function statusGlyph(status: EngineCardView['status']): string {
  switch (status) {
    case 'ready': return '●'
    case 'not-installed': return '○'
    case 'needs-key': return '◎'
    case 'error': return '✕'
    default: return '?'
  }
}

export function EngineProgramCard({ engine, t, onTest }: EngineProgramCardProps): ReactNode {
  return (
    <div style={{ padding: '12px 16px', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <strong>{engine.displayLabel}</strong>
          {engine.isBuiltin && <span style={{ marginLeft: 8, opacity: 0.6, fontSize: '0.85em' }}>(built-in)</span>}
        </div>
        {!engine.isBuiltin && (
          <button onClick={onTest} disabled={engine.probing} type="button">
            {engine.probing ? '…' : t('test')}
          </button>
        )}
      </div>
      <div style={{ marginTop: 4, fontSize: '0.85em', opacity: 0.8 }}>
        <span>{statusGlyph(engine.status)} {t(engine.status === 'not-installed' ? 'notInstalled' : engine.status === 'needs-key' ? 'needsKey' : engine.status)}</span>
        {engine.version !== undefined && <span style={{ marginLeft: 12 }}>{t('version')}: {engine.version}</span>}
      </div>
      {engine.message !== undefined && engine.status === 'error' && (
        <div style={{ marginTop: 4, fontSize: '0.8em', color: 'var(--error, #c33)' }}>{engine.message}</div>
      )}
    </div>
  )
}
