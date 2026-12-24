# 0012 — D1: Memory store, tools and tab

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | A2 (agent profiles) |
| Size | M |

## Goal

Give agents long-term memory: short facts with scope, source and date that persist across Sessions, searchable by text, with model-facing tools and a user-visible Memory tab.

## Design

### Memory record

```ts
interface MemoryRecord {
  readonly id: MemoryRecordId
  readonly scope: 'agent' | 'project' | 'user'
  readonly scopeId: string            // agent profile id, project path, or 'user'
  readonly text: string
  readonly source: MemorySource
  readonly createdAt: number
  readonly updatedAt: number
  readonly pinned: boolean
  readonly state: 'active' | 'proposed' | 'deleted'
}

type MemorySource =
  | { kind: 'agent'; sessionId: SessionId }
  | { kind: 'user'; sessionId?: SessionId }
  | { kind: 'external'; origin: string }
```

Records from external text (web pages, MCP results) are saved as `state: 'proposed'` and need user acceptance.

### MemoryStore service

```ts
declare module '@squidharness/cordis' {
  interface Context { memory: MemoryStore }
}

class MemoryStore extends Service {
  save(record: Omit<MemoryRecord, 'id' | 'createdAt' | 'updatedAt'>): MemoryRecord
  search(query: string, opts?: { scope?: string; limit?: number }): MemoryRecord[]
  update(id: MemoryRecordId, patch: Partial<Pick<MemoryRecord, 'text' | 'pinned' | 'state'>>): MemoryRecord
  forget(id: MemoryRecordId): void
  list(opts?: { scope?: string; pinned?: boolean; limit?: number }): MemoryRecord[]
  pinnedForContext(agentId: string, projectPath?: string): MemoryRecord[]
}
```

### SQLite backend

Memory needs full-text search, which the existing `storage-domain` KV store does not offer. The store uses a SQLite database via `better-sqlite3` with an FTS5 virtual table for text search.

Database path: `<data>/memory.db`

### Model-facing tools

Three tools registered through the existing tool pipeline:

- `memory_search(query, scope?)` — search memories by text
- `memory_save(text, scope)` — save a new fact
- `memory_forget(id)` — delete a memory

### Context injection

Pinned facts enter the system prompt at Session start, within a configurable token budget (default: 2048 tokens). The rest arrive through `memory_search`.

### BFF endpoints

- `memory.list(scope?)` — list memories
- `memory.search(query, scope?)` — search
- `memory.update(id, patch)` — edit/pin/delete
- `memory.accept(id)` — accept a proposed memory

## Scope

- MemoryStore service with SQLite FTS5 backend.
- Three model-facing tools.
- Pinned-facts context injection.
- BFF memory controller.

## Out of scope

- Embeddings (later version).
- Automatic conversation review for memory extraction (spec 0013).
