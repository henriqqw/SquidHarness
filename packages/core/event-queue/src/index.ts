/**
 * Durable event queue with topic-based pub/sub and routine scheduling.
 *
 * The queue holds events by topic, dispatching to subscribed handlers.
 * Routines use cron expressions to schedule recurring agent work.
 *
 * @module @squidharness/squid-event-queue
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@squidharness/cordis'
import { brandString } from '@squidharness/squid-brand'
import type { Branded } from '@squidharness/squid-brand'
import type { AgentProfileId } from '@squidharness/squid-agent'

export type EventId = Branded<'EventId'>
function newEventId(): EventId { return brandString<EventId>(randomUUID()) }

export type RoutineId = Branded<'RoutineId'>
function newRoutineId(): RoutineId { return brandString<RoutineId>(randomUUID()) }

export type EventStatus = 'pending' | 'processing' | 'done' | 'failed' | 'dead-letter'

export interface QueuedEvent {
  readonly id: EventId
  readonly topic: string
  readonly payload: Record<string, unknown>
  status: EventStatus
  attempts: number
  readonly maxAttempts: number
  readonly scheduledAt: number
  readonly createdAt: number
  processedAt?: number | undefined
}

export interface EnqueueOptions {
  readonly scheduledAt?: number | undefined
  readonly maxAttempts?: number | undefined
}

export interface Routine {
  readonly id: RoutineId
  readonly name: string
  readonly agentId: AgentProfileId
  readonly schedule: string
  readonly topic: string
  readonly payload: Record<string, unknown>
  enabled: boolean
  lastRunAt?: number | undefined
  nextRunAt?: number | undefined
}

export interface RoutineCreateInput {
  readonly name: string
  readonly agentId: AgentProfileId
  readonly schedule: string
  readonly topic: string
  readonly payload: Record<string, unknown>
  readonly enabled: boolean
}

export interface RoutineUpdatePatch {
  readonly name?: string | undefined
  readonly schedule?: string | undefined
  readonly payload?: Record<string, unknown> | undefined
  readonly enabled?: boolean | undefined
}

export interface RoutineListOptions {
  readonly agentId?: AgentProfileId | undefined
  readonly enabled?: boolean | undefined
}

declare module '@squidharness/cordis' {
  interface Context {
    eventQueue: EventQueue
    routines: RoutineRegistry
  }
}

type EventHandler = (event: QueuedEvent) => Promise<void>

export class EventQueue extends Service {
  private readonly store = new Map<EventId, QueuedEvent>()
  private readonly handlers = new Map<string, Set<EventHandler>>()

  constructor(ctx: Context) {
    super(ctx, 'eventQueue')
  }

  enqueue(topic: string, payload: Record<string, unknown>, opts?: EnqueueOptions): QueuedEvent {
    const now = Date.now()
    const event: QueuedEvent = {
      id: newEventId(),
      topic,
      payload,
      status: 'pending',
      attempts: 0,
      maxAttempts: opts?.maxAttempts ?? 3,
      scheduledAt: opts?.scheduledAt ?? now,
      createdAt: now,
    }
    this.store.set(event.id, event)
    this.dispatch(event)
    return event
  }

  dequeue(topic: string): QueuedEvent | undefined {
    const now = Date.now()
    for (const event of this.store.values()) {
      if (event.topic === topic && event.status === 'pending' && event.scheduledAt <= now) {
        event.status = 'processing'
        event.attempts++
        return event
      }
    }
    return undefined
  }

  ack(id: EventId): void {
    const event = this.store.get(id)
    if (event === undefined) return
    event.status = 'done'
    event.processedAt = Date.now()
  }

  nack(id: EventId): void {
    const event = this.store.get(id)
    if (event === undefined) return
    if (event.attempts >= event.maxAttempts) {
      event.status = 'dead-letter'
    } else {
      event.status = 'pending'
    }
  }

  peek(topic: string, limit?: number): readonly QueuedEvent[] {
    const results: QueuedEvent[] = []
    for (const event of this.store.values()) {
      if (event.topic === topic && event.status === 'pending') {
        results.push(event)
        if (limit !== undefined && results.length >= limit) break
      }
    }
    return results
  }

  deadLetter(): readonly QueuedEvent[] {
    return [...this.store.values()].filter(e => e.status === 'dead-letter')
  }

  subscribe(topic: string, handler: EventHandler): () => void {
    let topicHandlers = this.handlers.get(topic)
    if (topicHandlers === undefined) {
      topicHandlers = new Set()
      this.handlers.set(topic, topicHandlers)
    }
    topicHandlers.add(handler)
    const handlers = topicHandlers
    return () => { handlers.delete(handler) }
  }

  private dispatch(event: QueuedEvent): void {
    const topicHandlers = this.handlers.get(event.topic)
    if (topicHandlers === undefined) return
    for (const handler of topicHandlers) {
      event.status = 'processing'
      event.attempts++
      handler(event).then(
        () => { this.ack(event.id) },
        () => { this.nack(event.id) },
      )
    }
  }
}

export function parseCronField(field: string, min: number, max: number): readonly number[] {
  if (field === '*') {
    const values: number[] = []
    for (let i = min; i <= max; i++) values.push(i)
    return values
  }
  const n = parseInt(field, 10)
  if (!Number.isNaN(n) && n >= min && n <= max) return [n]
  return []
}

export function cronMatches(expression: string, date: Date): boolean {
  const parts = expression.split(/\s+/)
  if (parts.length !== 5) return false
  const [minF, hourF, domF, monF, dowF] = parts as [string, string, string, string, string]
  const minute = parseCronField(minF, 0, 59)
  const hour = parseCronField(hourF, 0, 23)
  const dom = parseCronField(domF, 1, 31)
  const month = parseCronField(monF, 1, 12)
  const dow = parseCronField(dowF, 0, 6)

  return minute.includes(date.getMinutes())
    && hour.includes(date.getHours())
    && dom.includes(date.getDate())
    && month.includes(date.getMonth() + 1)
    && dow.includes(date.getDay())
}

export class RoutineRegistry extends Service {
  private readonly store = new Map<RoutineId, Routine>()

  constructor(ctx: Context) {
    super(ctx, 'routines')
  }

  create(fields: RoutineCreateInput): Routine {
    const routine: Routine = {
      ...fields,
      id: newRoutineId(),
    }
    this.store.set(routine.id, routine)
    return routine
  }

  update(id: RoutineId, patch: RoutineUpdatePatch): Routine | undefined {
    const existing = this.store.get(id)
    if (existing === undefined) return undefined
    if (patch.name !== undefined) (existing as { name: string }).name = patch.name
    if (patch.schedule !== undefined) (existing as { schedule: string }).schedule = patch.schedule
    if (patch.payload !== undefined) (existing as { payload: Record<string, unknown> }).payload = patch.payload
    if (patch.enabled !== undefined) existing.enabled = patch.enabled
    return existing
  }

  remove(id: RoutineId): void {
    this.store.delete(id)
  }

  get(id: RoutineId): Routine | undefined {
    return this.store.get(id)
  }

  list(opts?: RoutineListOptions): readonly Routine[] {
    let results = [...this.store.values()]
    if (opts?.agentId !== undefined) results = results.filter(r => r.agentId === opts.agentId)
    if (opts?.enabled !== undefined) results = results.filter(r => r.enabled === opts.enabled)
    return results
  }

  tick(): void {
    const now = new Date()
    const queue: EventQueue = this.ctx.eventQueue
    for (const routine of this.store.values()) {
      if (!routine.enabled) continue
      if (cronMatches(routine.schedule, now)) {
        queue.enqueue(routine.topic, { ...routine.payload, routineId: routine.id })
        routine.lastRunAt = now.getTime()
      }
    }
  }
}

export default EventQueue
