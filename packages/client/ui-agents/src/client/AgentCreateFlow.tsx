import { useCallback, useState } from 'react'
import clsx from 'clsx'
import { Button, DisclosureRow, Input } from '@squidharness/squid-client-ui-primitives'
import type { AccessLevel, AgentProfileDraft, AgentTemplate } from '@squidharness/squid-agent'
import { DEFAULT_ENGINE_ID } from '@squidharness/squid-agent'
import css from './AgentCreateFlow.module.css'

const ACCESS_LEVELS: { level: AccessLevel; label: string; description: string }[] = [
  { level: 'read-only', label: 'Read only', description: 'Read files, sandbox denies writes, asks when unsure' },
  { level: 'workspace', label: 'Workspace', description: 'Writes in its folders, sandboxed, asks to leave them' },
  { level: 'autonomous', label: 'Autonomous', description: 'Writes in its folders, automatic review, denied actions ask' },
  { level: 'full', label: 'Full access', description: 'Everything the user account can do, no sandbox' },
]

export interface AgentCreateFlowProps {
  templates: readonly AgentTemplate[]
  onCreate: (draft: AgentProfileDraft) => void
  onCancel: () => void
}

export function AgentCreateFlow({ templates, onCreate, onCancel }: AgentCreateFlowProps) {
  const [selectedTemplate, setSelectedTemplate] = useState<AgentTemplate | null>(null)
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [instructions, setInstructions] = useState('')
  const [accessLevel, setAccessLevel] = useState<AccessLevel>('workspace')
  const [fullAccessAck, setFullAccessAck] = useState(false)

  const selectTemplate = useCallback((t: AgentTemplate) => {
    setSelectedTemplate(t)
    setName(t.name)
    setRole(t.description)
    setInstructions(t.roleInstructions)
    setAccessLevel(t.defaultAccessLevel)
  }, [])

  const handleAccessChange = useCallback((level: AccessLevel) => {
    if (level === 'full' && !fullAccessAck) {
      const ok = window.confirm(
        'Full access gives the agent unrestricted control of your machine, including files, shell and network. This cannot be undone per-session. Continue?',
      )
      if (!ok) return
      setFullAccessAck(true)
    }
    setAccessLevel(level)
  }, [fullAccessAck])

  const canCreate = name.trim().length > 0

  const handleCreate = useCallback(() => {
    if (!canCreate) return
    onCreate({
      name: name.trim(),
      role: role.trim() || undefined,
      instructions: instructions.trim() || undefined,
      engine: DEFAULT_ENGINE_ID,
      accessLevel,
      templateId: selectedTemplate?.id,
      fullAccessAcknowledged: accessLevel === 'full' ? true : undefined,
    })
  }, [name, role, instructions, accessLevel, selectedTemplate, canCreate, onCreate])

  return (
    <div className={css.root}>
      <h2 className={css.heading}>New agent</h2>

      <DisclosureRow label="Choose a template" defaultOpen>
        <div className={css.templateGrid}>
          {templates.map(t => (
            <div
              key={t.id}
              className={clsx(css.templateCard, selectedTemplate?.id === t.id && css.selected)}
              onClick={() => selectTemplate(t)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter') selectTemplate(t) }}
            >
              <span className={css.templateName}>{t.name}</span>
              <span className={css.templateDesc}>{t.description}</span>
              <span className={css.templateAccess}>{t.defaultAccessLevel}</span>
            </div>
          ))}
          <div
            className={clsx(css.templateCard, selectedTemplate === null && name === '' && css.selected)}
            onClick={() => { setSelectedTemplate(null); setName(''); setRole(''); setInstructions(''); setAccessLevel('workspace') }}
            role="button"
            tabIndex={0}
          >
            <span className={css.templateName}>Blank</span>
            <span className={css.templateDesc}>Start from scratch</span>
          </div>
        </div>
      </DisclosureRow>

      <DisclosureRow label="1. Identity" defaultOpen>
        <div className={css.formSection}>
          <div className={css.fieldRow}>
            <label className={css.fieldLabel}>Name</label>
            <Input value={name} onChange={e => setName(e.target.value)} placeholder="Agent name" />
          </div>
          <div className={css.fieldRow}>
            <label className={css.fieldLabel}>Role</label>
            <Input value={role} onChange={e => setRole(e.target.value)} placeholder="One-line role description" />
          </div>
          <div className={css.fieldRow}>
            <label className={css.fieldLabel}>Instructions</label>
            <textarea
              className={css.textArea}
              value={instructions}
              onChange={e => setInstructions(e.target.value)}
              placeholder="What should this agent do and how?"
            />
          </div>
        </div>
      </DisclosureRow>

      <DisclosureRow label="2. Engine and model" defaultOpen={false}>
        <div className={css.formSection}>
          <div className={css.fieldRow}>
            <label className={css.fieldLabel}>Engine</label>
            <Input value="SQUID (default)" disabled />
          </div>
        </div>
      </DisclosureRow>

      <DisclosureRow label="3. Access level" defaultOpen>
        <div className={css.accessCards}>
          {ACCESS_LEVELS.map(({ level, label, description }) => (
            <div
              key={level}
              className={clsx(css.accessCard, accessLevel === level && css.selected)}
              onClick={() => handleAccessChange(level)}
              role="radio"
              aria-checked={accessLevel === level}
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter') handleAccessChange(level) }}
            >
              <div className={css.accessName}>{label}</div>
              <div className={css.accessDesc}>{description}</div>
            </div>
          ))}
        </div>
      </DisclosureRow>

      <div className={css.actions}>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={handleCreate} disabled={!canCreate}>Create agent</Button>
      </div>
    </div>
  )
}
