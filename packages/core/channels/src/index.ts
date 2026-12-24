/**
 * Typed channels, message routing and task board for multi-agent work.
 *
 * Channels are named inboxes (Slack, GitHub, CLI, API, schedule) that agents
 * subscribe to. The MessageRouter dispatches incoming messages to the first
 * subscribed agent. The TaskBoard tracks work items across agents.
 *
 * @module @squidharness/squid-channels
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@squidharness/cordis'
import { brandString } from '@squidharness/squid-brand'
import type { Branded } from '@squidharness/squid-brand'
import type { AgentProfileId } from '@squidharness/squid-agent'
import type { SessionId } from '@squidharness/squid-session'

export type ChannelId = Branded<'ChannelId'>
function newChannelId(): ChannelId { return brandString<ChannelId>(randomUUID()) }

export type TaskItemId = Branded<'TaskItemId'>
function newTaskItemId(): TaskItemId { return brandString<TaskItemId>(randomUUID()) }

export type ChannelKind = 'slack' | 'github' | 'cli' | 'api' | 'schedule'
export type TaskStatus = 'pending' | 'active' | 'blocked' | 'done' | 'cancelled'
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent'

export interface Channel {
  readonly id: ChannelId
  readonly kind: ChannelKind
  readonly name: string
  readonly config: Record<string, unknown>
  readonly subscribedAgents: AgentProfileId[]
}

export interface IncomingMessage {
  readonly channelId: ChannelId
  readonly sender: string
  readonly text: string
  readonly metadata?: Record<string, unknown> | undefined
  readonly timestamp: number
}

export interface TaskItem {
  readonly id: TaskItemId
  readonly channelId?: ChannelId | undefined
  readonly agentId?: AgentProfileId | undefined
  readonly sessionId?: SessionId | undefined
  readonly title: string
  readonly status: TaskStatus
  readonly priority: TaskPriority
  readonly createdAt: number
  readonly updatedAt: number
}

export interface TaskCreateInput {
  readonly channelId?: ChannelId | undefined
  readonly agentId?: AgentProfileId | undefined
  readonly sessionId?: SessionId | undefined
  readonly title: string
  readonly status: TaskStatus
  readonly priority: TaskPriority
}

export interface TaskUpdatePatch {
  readonly status?: TaskStatus | undefined
  readonly priority?: TaskPriority | undefined
  readonly agentId?: AgentProfileId | undefined
  readonly title?: string | undefined
}

export interface TaskListOptions {
  readonly agentId?: AgentProfileId | undefined
  readonly status?: TaskStatus | undefined
  readonly channelId?: ChannelId | undefined
}

declare module '@squidharness/cordis' {
  interface Context {
    channels: ChannelRegistry
    taskBoard: TaskBoard
  }
}

type ChannelListener = (channels: readonly Channel[]) => void
type TaskListener = (tasks: readonly TaskItem[]) => void

export class ChannelRegistry extends Service {
  private readonly store = new Map<ChannelId, Channel>()
  private readonly listeners = new Set<ChannelListener>()

  constructor(ctx: Context) {
    super(ctx, 'channels')
  }

  register(fields: Omit<Channel, 'id'>): Channel {
    const channel: Channel = { ...fields, id: newChannelId() }
    this.store.set(channel.id, channel)
    this.notify()
    return channel
  }

  unregister(id: ChannelId): void {
    this.store.delete(id)
    this.notify()
  }

  get(id: ChannelId): Channel | undefined {
    return this.store.get(id)
  }

  list(): readonly Channel[] {
    return [...this.store.values()]
  }

  subscribe(channelId: ChannelId, agentId: AgentProfileId): void {
    const channel = this.store.get(channelId)
    if (channel === undefined) return
    if (!channel.subscribedAgents.includes(agentId)) {
      channel.subscribedAgents.push(agentId)
      this.notify()
    }
  }

  unsubscribe(channelId: ChannelId, agentId: AgentProfileId): void {
    const channel = this.store.get(channelId)
    if (channel === undefined) return
    const idx = channel.subscribedAgents.indexOf(agentId)
    if (idx >= 0) {
      channel.subscribedAgents.splice(idx, 1)
      this.notify()
    }
  }

  channelsForAgent(agentId: AgentProfileId): readonly Channel[] {
    return [...this.store.values()].filter(c => c.subscribedAgents.includes(agentId))
  }

  subscribeChanges(listener: ChannelListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    const snapshot = this.list()
    for (const listener of this.listeners) listener(snapshot)
  }
}

export class MessageRouter {
  constructor(private readonly channels: ChannelRegistry) {}

  route(message: IncomingMessage): AgentProfileId | undefined {
    const channel = this.channels.get(message.channelId)
    if (channel === undefined) return undefined
    return channel.subscribedAgents[0]
  }
}

export class TaskBoard extends Service {
  private readonly store = new Map<TaskItemId, TaskItem>()
  private readonly listeners = new Set<TaskListener>()

  constructor(ctx: Context) {
    super(ctx, 'taskBoard')
  }

  create(fields: TaskCreateInput): TaskItem {
    const now = Date.now()
    const item: TaskItem = {
      ...fields,
      id: newTaskItemId(),
      createdAt: now,
      updatedAt: now,
    }
    this.store.set(item.id, item)
    this.notify()
    return item
  }

  update(id: TaskItemId, patch: TaskUpdatePatch): TaskItem | undefined {
    const existing = this.store.get(id)
    if (existing === undefined) return undefined
    const updated: TaskItem = {
      ...existing,
      status: patch.status ?? existing.status,
      priority: patch.priority ?? existing.priority,
      agentId: patch.agentId ?? existing.agentId,
      title: patch.title ?? existing.title,
      updatedAt: Date.now(),
    }
    this.store.set(id, updated)
    this.notify()
    return updated
  }

  get(id: TaskItemId): TaskItem | undefined {
    return this.store.get(id)
  }

  list(opts?: TaskListOptions): readonly TaskItem[] {
    let results = [...this.store.values()]
    if (opts?.agentId !== undefined) results = results.filter(t => t.agentId === opts.agentId)
    if (opts?.status !== undefined) results = results.filter(t => t.status === opts.status)
    if (opts?.channelId !== undefined) results = results.filter(t => t.channelId === opts.channelId)
    return results.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  subscribe(listener: TaskListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    const snapshot = this.list()
    for (const listener of this.listeners) listener(snapshot)
  }
}

export default ChannelRegistry
