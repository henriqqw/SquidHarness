import { useEffect, type ReactNode } from 'react'
import { SettingsPage, SettingsSection } from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type {} from '@squidharness/squid-client-ui-settings/client'
import type { EngineCardView } from './connections-controller.ts'
import { EngineProgramCard } from './EngineProgramCard.tsx'

interface ConnectionsFace {
  useEngines<T>(selector: (engines: readonly EngineCardView[]) => T): T
  probeEngine(id: string): void
}

export type ConnectionsSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.connections-v2'>
  & InjectFace<ConnectionsFace>

export function ConnectionsSection(props: ConnectionsSectionProps): ReactNode {
  const { t, useEngines, probeEngine } = props
  const engines = useEngines(list => list)

  useEffect(() => {
    if (engines.length === 0) return
    for (const e of engines) {
      if (e.status === 'unknown' && !e.probing) {
        probeEngine(e.id)
      }
    }
  }, [engines, probeEngine])

  const externalEngines = engines.filter(e => !e.isBuiltin)

  return (
    <SettingsPage title={t('nav')} description={t('intro')}>
      <SettingsSection title={t('enginesTitle')} description={t('enginesIntro')}>
        {externalEngines.length === 0 && (
          <div style={{ opacity: 0.6, padding: '8px 0' }}>No external engines registered.</div>
        )}
        {externalEngines.map(engine => (
          <EngineProgramCard
            key={engine.id}
            engine={engine}
            t={t}
            onTest={() => probeEngine(engine.id)}
          />
        ))}
      </SettingsSection>
    </SettingsPage>
  )
}
