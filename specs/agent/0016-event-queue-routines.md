# 0016 — F1: Durable event queue and routines

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | A4 (inbox) |
| Size | M |

## Goal

Add a durable event queue that survives process restarts, and a routine system for recurring agent work (nightly builds, periodic reviews, scheduled reports).

## Design

### EventQueue service

```ts
type EventId = Branded<'EventId'>
type EventStatus = 'pending' | 'processing' | 'done' | 'failed' | 'dead-letter'

interface QueuedEvent {
  readonly id: EventId
  readonly topic: string
  readonly payload: Record<string, unknown>
  readonly status: EventStatus
  readonly attempts: number
  readonly maxAttempts: number
  readonly scheduledAt: number
  readonly createdAt: number
  readonly processedAt?: number
}

class EventQueue extends Service {
  enqueue(topic: string, payload: Record<string, unknown>, opts?: { scheduledAt?: number; maxAttempts?: number }): QueuedEvent
  dequeue(topic: string): QueuedEvent | undefined
  ack(id: EventId): void
  nack(id: EventId): void
  peek(topic: string, limit?: number): readonly QueuedEvent[]
  deadLetter(): readonly QueuedEvent[]
  subscribe(topic: string, handler: (event: QueuedEvent) => Promise<void>): () => void
}
```

The queue uses an in-memory store with optional file-based persistence for durability across restarts.

### Routine service

```ts
type RoutineId = Branded<'RoutineId'>

interface Routine {
  readonly id: RoutineId
  readonly name: string
  readonly agentId: AgentProfileId
  readonly schedule: string   // cron expression
  readonly topic: string
  readonly payload: Record<string, unknown>
  readonly enabled: boolean
  readonly lastRunAt?: number
  readonly nextRunAt?: number
}

class RoutineRegistry extends Service {
  create(fields: Omit<Routine, 'id' | 'lastRunAt' | 'nextRunAt'>): Routine
  update(id: RoutineId, patch: Partial<Pick<Routine, 'name' | 'schedule' | 'payload' | 'enabled'>>): Routine | undefined
  remove(id: RoutineId): void
  get(id: RoutineId): Routine | undefined
  list(opts?: { agentId?: string; enabled?: boolean }): readonly Routine[]
  tick(): void  // called by a timer; enqueues events for due routines
}
```

### Cron parsing

A minimal cron parser handles `minute hour day-of-month month day-of-week` with `*` and numeric values. No external dependency.

## Scope

- EventQueue with topic-based pub/sub.
- RoutineRegistry with cron scheduling.
- Minimal cron parser.
- In-memory persistence (file-based is a later enhancement).

## Out of scope

- Distributed queue (single-process only).
- Complex cron syntax (ranges, steps, names).
