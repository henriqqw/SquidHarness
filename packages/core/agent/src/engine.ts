/**
 * Engine identity and capability types. Kept separate from index.ts so the
 * engine registry implementation can import both without a cycle.
 *
 * @module @squidharness/squid-agent/engine
 */

import { brandString } from '@squidharness/squid-brand'
import type { Branded } from '@squidharness/squid-brand'

/** Identifies a registered engine (e.g. `'squid'`, `'codex'`). */
export type EngineId = Branded<'EngineId'>

export function EngineId(id: string): EngineId {
  return brandString<EngineId>(id)
}

/** The default engine id used when no engine is specified. */
export const DEFAULT_ENGINE_ID: EngineId = EngineId('squid')

/** Identifies a persistent agent profile. */
export type AgentProfileId = Branded<'AgentProfileId'>

export function AgentProfileId(id: string): AgentProfileId {
  return brandString<AgentProfileId>(id)
}

/** Identifies an attention item in the Inbox. */
export type AttentionItemId = Branded<'AttentionItemId'>

export function AttentionItemId(id: string): AttentionItemId {
  return brandString<AttentionItemId>(id)
}

/** The four access levels an agent profile can declare. */
export type AccessLevel = 'read-only' | 'workspace' | 'autonomous' | 'full'

export interface EngineCapabilities {
  readonly steer: boolean
  readonly images: boolean
  readonly fork: boolean
  readonly compaction: boolean
  readonly usage: boolean
  readonly models: boolean
  readonly streaming: boolean
}
