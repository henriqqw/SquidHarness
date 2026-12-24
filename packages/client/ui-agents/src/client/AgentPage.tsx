import { useCallback, useState } from 'react'
import { Button, SegmentedTabs, Tag } from '@squidharness/squid-client-ui-primitives'
import type { AgentProfile, AgentProfileDraft } from '@squidharness/squid-agent'
import type { PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type {} from '@squidharness/squid-client-ui-layout/client'
import css from './AgentPage.module.css'

type TabId = 'chat' | 'activity' | 'memory' | 'routines' | 'settings'

const TABS: { id: TabId; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'activity', label: 'Activity' },
  { id: 'memory', label: 'Memory' },
  { id: 'routines', label: 'Routines' },
  { id: 'settings', label: 'Settings' },
]

export interface AgentPageInjected {
  readonly profile: AgentProfile
  readonly onNewSession: () => void
  readonly onUpdate: (patch: Partial<AgentProfileDraft>) => void
  readonly onDuplicate: () => void
  readonly onArchive: () => void
  readonly onDelete: () => void
  readonly onBack: () => void
}

export type AgentPageProps = PropsRuntime<'main'> & { useAgent: () => AgentPageInjected }

export function AgentPage({ useAgent }: AgentPageProps) {
  const { profile, onNewSession, onUpdate, onDuplicate, onArchive, onDelete, onBack } = useAgent()
  const [activeTab, setActiveTab] = useState<TabId>('chat')

  return (
    <div className={css.root}>
      <div className={css.header}>
        <Button variant="ghost" onClick={onBack}>←</Button>
        <div className={css.avatar}>
          {profile.avatar ?? profile.name.charAt(0).toUpperCase()}
        </div>
        <div className={css.headerInfo}>
          <div className={css.headerName}>{profile.name}</div>
          <div className={css.headerMeta}>
            {profile.role && <span>{profile.role}</span>}
            <Tag tone="neutral">{profile.accessLevel}</Tag>
            <span className={css.badge}>{profile.engine as string}</span>
          </div>
        </div>
      </div>

      <div className={css.tabs}>
        <SegmentedTabs
          tabs={TABS}
          activeId={activeTab}
          onSelect={id => setActiveTab(id as TabId)}
        />
      </div>

      <div className={css.tabContent}>
        {activeTab === 'chat' && <ChatTab profile={profile} onNewSession={onNewSession} />}
        {activeTab === 'activity' && <ActivityTab />}
        {activeTab === 'memory' && <div className={css.placeholder}>Memory will be available after spec D1</div>}
        {activeTab === 'routines' && <div className={css.placeholder}>Routines will be available after spec F1</div>}
        {activeTab === 'settings' && (
          <SettingsTab
            profile={profile}
            onUpdate={onUpdate}
            onDuplicate={onDuplicate}
            onArchive={onArchive}
            onDelete={onDelete}
          />
        )}
      </div>
    </div>
  )
}

function ChatTab({ profile, onNewSession }: { profile: AgentProfile; onNewSession: () => void }) {
  return (
    <div style={{ padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Sessions</span>
        <Button variant="secondary" onClick={onNewSession}>New session</Button>
      </div>
      <div className={css.placeholder}>
        No sessions yet. Start a new session to chat with {profile.name}.
      </div>
    </div>
  )
}

function ActivityTab() {
  return <div className={css.placeholder}>No activity recorded yet</div>
}

function SettingsTab({ profile, onUpdate, onDuplicate, onArchive, onDelete }: {
  profile: AgentProfile
  onUpdate: (patch: Partial<AgentProfileDraft>) => void
  onDuplicate: () => void
  onArchive: () => void
  onDelete: () => void
}) {
  const [name, setName] = useState(profile.name)
  const [role, setRole] = useState(profile.role ?? '')
  const [instructions, setInstructions] = useState(profile.instructions ?? '')

  const handleSave = useCallback(() => {
    onUpdate({
      name: name.trim(),
      role: role.trim() || undefined,
      instructions: instructions.trim() || undefined,
    })
  }, [name, role, instructions, onUpdate])

  const handleDelete = useCallback(() => {
    if (window.confirm(`Delete "${profile.name}"? Its sessions will remain as read-only history.`)) {
      if (window.confirm(`This cannot be undone. Are you sure you want to permanently delete "${profile.name}"?`)) {
        onDelete()
      }
    }
  }, [profile.name, onDelete])

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <p style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
        Changes apply from the next session. Running sessions keep their current settings.
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label style={{ fontSize: 12, fontWeight: 500 }}>Name</label>
        <input value={name} onChange={e => setName(e.target.value)} style={{ padding: '6px 8px', border: '1px solid var(--color-border-default)', borderRadius: 6, background: 'var(--color-bg-default)', color: 'var(--color-text-primary)' }} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label style={{ fontSize: 12, fontWeight: 500 }}>Role</label>
        <input value={role} onChange={e => setRole(e.target.value)} style={{ padding: '6px 8px', border: '1px solid var(--color-border-default)', borderRadius: 6, background: 'var(--color-bg-default)', color: 'var(--color-text-primary)' }} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label style={{ fontSize: 12, fontWeight: 500 }}>Instructions</label>
        <textarea value={instructions} onChange={e => setInstructions(e.target.value)} rows={5} style={{ padding: 8, border: '1px solid var(--color-border-default)', borderRadius: 6, background: 'var(--color-bg-default)', color: 'var(--color-text-primary)', resize: 'vertical', fontFamily: 'inherit' }} />
      </div>
      <div className={css.settingsActions}>
        <Button variant="primary" onClick={handleSave} disabled={name.trim().length === 0}>Save</Button>
        <Button variant="secondary" onClick={onDuplicate}>Duplicate</Button>
        <Button variant="secondary" onClick={onArchive}>Archive</Button>
        <Button variant="ghost" onClick={handleDelete}>Delete</Button>
      </div>
    </div>
  )
}
