/**
 * Agent profile store: CRUD, archival, duplication and template instantiation.
 * The in-process store uses a Map; the host wires it to storage-domain.
 *
 * @module @squidharness/squid-agent/profile-store
 */

import { randomUUID } from 'node:crypto'
import { brandString } from '@squidharness/squid-brand'
import { AgentProfileId, DEFAULT_ENGINE_ID } from './engine.ts'
import type { AccessLevel } from './engine.ts'
import type { AgentProfile, AgentProfileDraft, AgentTemplate } from './profile-types.ts'
import { AGENT_TEMPLATES } from './templates.ts'
import { resolveAccessLevel } from './access-level.ts'
import type { ResolvedAccessLevel } from './access-level.ts'

export type { ResolvedAccessLevel } from './access-level.ts'

/** Resolved composition bundle for session creation. */
export interface ResolvedAgentComposition {
  readonly profile: AgentProfile
  readonly accessLevel: ResolvedAccessLevel
  readonly meta: {
    readonly engine: string
    readonly agentPreset?: string
    readonly agentProfile: string
  }
}

/** Profile store with full CRUD, archival and template instantiation. */
export interface AgentProfileStore {
  create(draft: AgentProfileDraft): Promise<AgentProfile>
  get(id: AgentProfileId): Promise<AgentProfile | undefined>
  update(id: AgentProfileId, patch: Partial<AgentProfileDraft>): Promise<AgentProfile>
  archive(id: AgentProfileId): Promise<void>
  unarchive(id: AgentProfileId): Promise<void>
  list(): Promise<readonly AgentProfile[]>
  duplicate(id: AgentProfileId, overrides?: Partial<AgentProfileDraft>): Promise<AgentProfile>
  resolve(id: AgentProfileId): Promise<ResolvedAgentComposition>
  readonly templates: readonly AgentTemplate[]
  createFromTemplate(templateId: string, overrides?: Partial<AgentProfileDraft>): Promise<AgentProfile>
}

function validateFullAccess(accessLevel: AccessLevel | undefined, acknowledged: boolean | undefined): void {
  if (accessLevel === 'full' && acknowledged !== true) {
    throw new Error('creating or updating a profile with full access requires fullAccessAcknowledged: true')
  }
}

function newProfileId(): AgentProfileId {
  return brandString<AgentProfileId>(randomUUID())
}

/** In-process profile store backed by a Map. */
export class MemoryAgentProfileStore implements AgentProfileStore {
  private readonly store = new Map<AgentProfileId, AgentProfile>()
  readonly templates: readonly AgentTemplate[] = AGENT_TEMPLATES

  async create(draft: AgentProfileDraft): Promise<AgentProfile> {
    validateFullAccess(draft.accessLevel, draft.fullAccessAcknowledged)
    const now = Date.now()
    const profile: AgentProfile = {
      id: newProfileId(),
      name: draft.name,
      ...draft.avatar === undefined ? {} : { avatar: draft.avatar },
      ...draft.role === undefined ? {} : { role: draft.role },
      ...draft.instructions === undefined ? {} : { instructions: draft.instructions },
      engine: draft.engine,
      ...draft.modelRoute === undefined ? {} : { modelRoute: draft.modelRoute },
      accessLevel: draft.accessLevel,
      ...draft.preset === undefined ? {} : { preset: draft.preset },
      ...draft.folders === undefined ? {} : { folders: draft.folders },
      ...draft.mcpServers === undefined ? {} : { mcpServers: draft.mcpServers },
      ...draft.budgetTokensPerRun === undefined ? {} : { budgetTokensPerRun: draft.budgetTokensPerRun },
      ...draft.budgetTokensPerDay === undefined ? {} : { budgetTokensPerDay: draft.budgetTokensPerDay },
      ...draft.templateId === undefined ? {} : { templateId: draft.templateId },
      archived: false,
      createdAt: now,
      updatedAt: now,
    }
    this.store.set(profile.id, profile)
    return profile
  }

  async get(id: AgentProfileId): Promise<AgentProfile | undefined> {
    return this.store.get(id)
  }

  async update(id: AgentProfileId, patch: Partial<AgentProfileDraft>): Promise<AgentProfile> {
    const existing = this.store.get(id)
    if (existing === undefined) throw new Error(`agent profile "${id}" not found`)
    const nextAccessLevel = patch.accessLevel ?? existing.accessLevel
    validateFullAccess(patch.accessLevel, patch.fullAccessAcknowledged)
    const updated: AgentProfile = {
      ...existing,
      ...patch.name === undefined ? {} : { name: patch.name },
      ...patch.avatar === undefined ? {} : { avatar: patch.avatar },
      ...patch.role === undefined ? {} : { role: patch.role },
      ...patch.instructions === undefined ? {} : { instructions: patch.instructions },
      ...patch.engine === undefined ? {} : { engine: patch.engine },
      ...patch.modelRoute === undefined ? {} : { modelRoute: patch.modelRoute },
      accessLevel: nextAccessLevel,
      ...patch.preset === undefined ? {} : { preset: patch.preset },
      ...patch.folders === undefined ? {} : { folders: patch.folders },
      ...patch.mcpServers === undefined ? {} : { mcpServers: patch.mcpServers },
      ...patch.budgetTokensPerRun === undefined ? {} : { budgetTokensPerRun: patch.budgetTokensPerRun },
      ...patch.budgetTokensPerDay === undefined ? {} : { budgetTokensPerDay: patch.budgetTokensPerDay },
      updatedAt: Date.now(),
    }
    this.store.set(id, updated)
    return updated
  }

  async archive(id: AgentProfileId): Promise<void> {
    const existing = this.store.get(id)
    if (existing === undefined) throw new Error(`agent profile "${id}" not found`)
    this.store.set(id, { ...existing, archived: true, updatedAt: Date.now() })
  }

  async unarchive(id: AgentProfileId): Promise<void> {
    const existing = this.store.get(id)
    if (existing === undefined) throw new Error(`agent profile "${id}" not found`)
    this.store.set(id, { ...existing, archived: false, updatedAt: Date.now() })
  }

  async list(): Promise<readonly AgentProfile[]> {
    return [...this.store.values()].filter(p => !p.archived)
  }

  async duplicate(id: AgentProfileId, overrides?: Partial<AgentProfileDraft>): Promise<AgentProfile> {
    const existing = this.store.get(id)
    if (existing === undefined) throw new Error(`agent profile "${id}" not found`)
    const { id: _id, archived: _archived, createdAt: _createdAt, updatedAt: _updatedAt, ...fields } = existing
    return this.create({
      ...fields,
      name: `${fields.name} (copy)`,
      ...overrides,
    })
  }

  async resolve(id: AgentProfileId): Promise<ResolvedAgentComposition> {
    const profile = this.store.get(id)
    if (profile === undefined) throw new Error(`agent profile "${id}" not found`)
    return {
      profile,
      accessLevel: resolveAccessLevel(profile.accessLevel),
      meta: {
        engine: profile.engine as string,
        ...profile.preset === undefined ? {} : { agentPreset: profile.preset },
        agentProfile: profile.id as string,
      },
    }
  }

  async createFromTemplate(templateId: string, overrides?: Partial<AgentProfileDraft>): Promise<AgentProfile> {
    const template = this.templates.find(t => t.id === templateId)
    if (template === undefined) throw new Error(`agent template "${templateId}" not found`)
    return this.create({
      name: template.name,
      role: template.description,
      instructions: template.roleInstructions,
      engine: DEFAULT_ENGINE_ID,
      accessLevel: template.defaultAccessLevel,
      templateId: template.id,
      ...overrides,
    })
  }
}

/**
 * Build the prompt text from a resolved profile. Called at setup to populate the
 * `agentProfileInstructions` system-prompt variable.
 */
export function formatProfileInstructions(profile: AgentProfile): string | undefined {
  const parts: string[] = []
  if (profile.name) parts.push(`You are "${profile.name}".`)
  if (profile.role) parts.push(`Role: ${profile.role}.`)
  if (profile.instructions) parts.push(profile.instructions)
  return parts.length > 0 ? parts.join(' ') : undefined
}
