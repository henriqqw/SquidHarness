/**
 * Attention registry: derived projection of items that need the user's
 * attention across all running agent Sessions.
 *
 * The registry holds no durable log of its own; each item references the
 * Session it was derived from. Answering an item happens through the
 * existing Session Remote methods; the item reacts to the state change.
 *
 * @module @squidharness/squid-agent/attention
 */

import { randomUUID } from 'node:crypto'
import { brandString } from '@squidharness/squid-brand'
import { AttentionItemId } from './engine.ts'
import type { AgentProfileId } from './engine.ts'
import type { SessionId } from '@squidharness/squid-session'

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

type AttentionListener = (items: readonly AttentionItem[]) => void

function newAttentionItemId(): AttentionItemId {
  return brandString<AttentionItemId>(randomUUID())
}

/** In-process attention registry backed by a Map. */
export class AttentionRegistry {
  private readonly store = new Map<AttentionItemId, AttentionItem>()
  private readonly listeners = new Set<AttentionListener>()

  /** Add an item that needs the user's attention. */
  push(fields: Omit<AttentionItem, 'id' | 'createdAt' | 'state'>): AttentionItem {
    const item: AttentionItem = {
      ...fields,
      id: newAttentionItemId(),
      createdAt: Date.now(),
      state: 'waiting',
    }
    this.store.set(item.id, item)
    this.notify()
    return item
  }

  /** Mark an item as answered (resolved through its owning Session). */
  answer(id: AttentionItemId): void {
    const item = this.store.get(id)
    if (item === undefined || item.state !== 'waiting') return
    this.store.set(id, { ...item, state: 'answered' })
    this.notify()
  }

  /** Dismiss an item without answering it in the Session. */
  dismiss(id: AttentionItemId): void {
    const item = this.store.get(id)
    if (item === undefined || item.state !== 'waiting') return
    this.store.set(id, { ...item, state: 'dismissed' })
    this.notify()
  }

  /** All items, newest first. */
  list(): readonly AttentionItem[] {
    return [...this.store.values()].sort((a, b) => b.createdAt - a.createdAt)
  }

  /** Items that still need the user's attention. */
  waiting(): readonly AttentionItem[] {
    return this.list().filter(i => i.state === 'waiting')
  }

  /** Subscribe to changes. Returns an unsubscribe function. */
  subscribe(listener: AttentionListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    const snapshot = this.list()
    for (const listener of this.listeners) listener(snapshot)
  }
}
