/**
 * Agent profile types and templates. Kept separate from the store
 * implementation so types can be imported without pulling in storage.
 *
 * @module @squidharness/squid-agent/profile-types
 */

import type { AccessLevel, AgentProfileId, EngineId } from './engine.ts'

/** Model route: provider and model name, resolved at session creation. */
export interface ModelRoute {
  readonly provider?: string
  readonly model?: string
}

/** The durable profile record. */
export interface AgentProfile {
  readonly id: AgentProfileId
  readonly name: string
  readonly avatar?: string
  readonly role?: string
  readonly instructions?: string
  readonly engine: EngineId
  readonly modelRoute?: ModelRoute
  readonly accessLevel: AccessLevel
  readonly preset?: string
  readonly folders?: readonly string[]
  readonly mcpServers?: readonly string[]
  readonly budgetTokensPerRun?: number
  readonly budgetTokensPerDay?: number
  readonly templateId?: string
  readonly archived: boolean
  readonly createdAt: number
  readonly updatedAt: number
}

/** Fields the caller supplies when creating or updating a profile. */
export type AgentProfileDraft = Omit<AgentProfile, 'id' | 'archived' | 'createdAt' | 'updatedAt'> & {
  readonly fullAccessAcknowledged?: boolean
}

/** A read-only template used as the starting point for profile creation. */
export interface AgentTemplate {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly defaultAccessLevel: AccessLevel
  readonly defaultModelClass: 'fast' | 'balanced' | 'strongest'
  readonly suggestedTools: readonly string[]
  readonly roleInstructions: string
  readonly deliverables: string
}
