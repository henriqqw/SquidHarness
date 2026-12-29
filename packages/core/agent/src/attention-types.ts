/**
 * Attention item types shared with type-only consumers and the Remote boundary.
 *
 * @module @squidharness/squid-agent/attention-types
 */

import type { AttentionItemId, AgentProfileId } from './engine.ts'
import type { SessionId } from '@squidharness/squid-session/types'

/** The kind of attention an item requires. */
export type AttentionItemKind = 'approval' | 'question' | 'error' | 'budget-stop' | 'result'

/** One item that needs the user's attention or was recently handled. */
export interface AttentionItem {
  readonly id: AttentionItemId
  readonly kind: AttentionItemKind
  readonly agentProfileId?: AgentProfileId
  readonly sessionId: SessionId
  readonly agentName?: string
  readonly summary: string
  readonly createdAt: number
  readonly state: 'waiting' | 'answered' | 'dismissed'
}
