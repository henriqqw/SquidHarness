# 0013 — D2: Optional conversation review for memory extraction

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | D1 (memory store) |
| Size | S |

## Goal

After a Session ends, optionally extract short facts from the conversation log and propose them as memory records. The user confirms or discards each fact before it enters the memory store.

## Design

### ConversationReviewer service

A lightweight service that accepts a finished Session's log entries and produces candidate memory records.

```ts
declare module '@squidharness/cordis' {
  interface Context { conversationReview: ConversationReviewer }
}

class ConversationReviewer extends Service {
  extractCandidates(entries: readonly SessionLogEntry[], agentId: AgentProfileId): MemoryRecord[]
}
```

Extraction uses heuristics over assistant messages:
- Lines that start with declarative patterns ("The user prefers", "Important:", "Note:").
- Key-value pairs (project name, file locations, decisions).
- Facts explicitly flagged with `[remember]` markers.

Each candidate is saved with `state: 'proposed'` and `source: { kind: 'agent' }`.

### Post-session hook

A Cordis lifecycle hook runs when a Session transitions to the `completed` state:
1. Collect the Session log.
2. Run heuristic extraction.
3. Save candidates to `MemoryStore` as proposed.
4. Push an attention item to the Inbox with a summary ("N memory candidates from session X").

The user reviews proposed memories in the Memory tab (UI from D1's future client package).

### Configuration

The review is opt-in per agent profile via `Config`:
- `review.enabled` — boolean, default `false`.
- `review.maxCandidates` — number, default `10`.

## Scope

- ConversationReviewer service with heuristic extraction.
- Post-session lifecycle hook.
- Per-profile opt-in Config.

## Out of scope

- LLM-powered extraction (later; heuristics first for zero-cost baseline).
- Memory tab UI (separate client package, same as D1).
