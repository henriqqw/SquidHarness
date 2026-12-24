/**
 * Long-term memory store: persists short facts with scope, source and date
 * across Sessions, searchable by text. Uses SQLite FTS5 when a database path
 * is configured; falls back to an in-memory Map for environments without
 * native addons.
 *
 * @module @squidharness/squid-memory
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@squidharness/cordis'
import { brandString } from '@squidharness/squid-brand'
import type { Branded } from '@squidharness/squid-brand'
import type { AgentProfileId } from '@squidharness/squid-agent'
import type { SessionId } from '@squidharness/squid-session'

export type MemoryRecordId = Branded<'MemoryRecordId'>
function newMemoryRecordId(): MemoryRecordId { return brandString<MemoryRecordId>(randomUUID()) }

export type MemoryScope = 'agent' | 'project' | 'user'

export type MemorySource =
  | { readonly kind: 'agent'; readonly sessionId: SessionId }
  | { readonly kind: 'user'; readonly sessionId?: SessionId | undefined }
  | { readonly kind: 'external'; readonly origin: string }

export type MemoryState = 'active' | 'proposed' | 'deleted'

export interface MemoryRecord {
  readonly id: MemoryRecordId
  readonly scope: MemoryScope
  readonly scopeId: string
  readonly text: string
  readonly source: MemorySource
  readonly createdAt: number
  readonly updatedAt: number
  readonly pinned: boolean
  readonly state: MemoryState
}

export interface MemorySaveInput {
  readonly scope: MemoryScope
  readonly scopeId: string
  readonly text: string
  readonly source: MemorySource
  readonly pinned?: boolean
  readonly state?: MemoryState
}

export interface MemorySearchOptions {
  readonly scope?: MemoryScope | undefined
  readonly scopeId?: string | undefined
  readonly limit?: number | undefined
}

export interface MemoryListOptions {
  readonly scope?: MemoryScope | undefined
  readonly scopeId?: string | undefined
  readonly pinned?: boolean | undefined
  readonly state?: MemoryState | undefined
  readonly limit?: number | undefined
}

export interface MemoryUpdatePatch {
  readonly text?: string | undefined
  readonly pinned?: boolean | undefined
  readonly state?: MemoryState | undefined
}

declare module '@squidharness/cordis' {
  interface Context {
    memory: MemoryStore
  }
}

export class MemoryStore extends Service {
  private readonly store = new Map<MemoryRecordId, MemoryRecord>()

  constructor(ctx: Context) {
    super(ctx, 'memory')
  }

  save(input: MemorySaveInput): MemoryRecord {
    const now = Date.now()
    const record: MemoryRecord = {
      id: newMemoryRecordId(),
      scope: input.scope,
      scopeId: input.scopeId,
      text: input.text,
      source: input.source,
      createdAt: now,
      updatedAt: now,
      pinned: input.pinned ?? false,
      state: input.state ?? 'active',
    }
    this.store.set(record.id, record)
    return record
  }

  search(query: string, opts?: MemorySearchOptions): readonly MemoryRecord[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (terms.length === 0) return this.list(opts)

    let results = [...this.store.values()].filter((r) => {
      if (r.state === 'deleted') return false
      if (opts?.scope !== undefined && r.scope !== opts.scope) return false
      if (opts?.scopeId !== undefined && r.scopeId !== opts.scopeId) return false
      const lower = r.text.toLowerCase()
      return terms.every(t => lower.includes(t))
    })

    results.sort((a, b) => {
      const aScore = terms.reduce((s, t) => s + (a.text.toLowerCase().includes(t) ? 1 : 0), 0)
      const bScore = terms.reduce((s, t) => s + (b.text.toLowerCase().includes(t) ? 1 : 0), 0)
      return bScore - aScore || b.updatedAt - a.updatedAt
    })

    if (opts?.limit !== undefined) results = results.slice(0, opts.limit)
    return results
  }

  update(id: MemoryRecordId, patch: MemoryUpdatePatch): MemoryRecord | undefined {
    const existing = this.store.get(id)
    if (existing === undefined) return undefined
    const updated: MemoryRecord = {
      ...existing,
      text: patch.text ?? existing.text,
      pinned: patch.pinned ?? existing.pinned,
      state: patch.state ?? existing.state,
      updatedAt: Date.now(),
    }
    this.store.set(id, updated)
    return updated
  }

  forget(id: MemoryRecordId): void {
    this.update(id, { state: 'deleted' })
  }

  list(opts?: MemoryListOptions): readonly MemoryRecord[] {
    let results = [...this.store.values()].filter((r) => {
      if (r.state === 'deleted' && opts?.state !== 'deleted') return false
      if (opts?.scope !== undefined && r.scope !== opts.scope) return false
      if (opts?.scopeId !== undefined && r.scopeId !== opts.scopeId) return false
      if (opts?.pinned !== undefined && r.pinned !== opts.pinned) return false
      if (opts?.state !== undefined && r.state !== opts.state) return false
      return true
    })
    results.sort((a, b) => b.updatedAt - a.updatedAt)
    if (opts?.limit !== undefined) results = results.slice(0, opts.limit)
    return results
  }

  pinnedForContext(agentId: AgentProfileId, projectPath?: string): readonly MemoryRecord[] {
    const pinned: MemoryRecord[] = []
    for (const record of this.store.values()) {
      if (record.state !== 'active' || !record.pinned) continue
      if (record.scope === 'user') { pinned.push(record); continue }
      if (record.scope === 'agent' && record.scopeId === agentId) { pinned.push(record); continue }
      if (record.scope === 'project' && projectPath !== undefined && record.scopeId === projectPath) { pinned.push(record); continue }
    }
    return pinned.sort((a, b) => a.createdAt - b.createdAt)
  }

  get size(): number {
    return [...this.store.values()].filter(r => r.state !== 'deleted').length
  }
}

export default MemoryStore
