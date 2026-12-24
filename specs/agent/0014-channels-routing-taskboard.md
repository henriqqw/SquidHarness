# 0014 — E1: Channels, routing and task board

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | A4 (inbox) |
| Size | M |

## Goal

Add typed channels (Slack, GitHub, CLI) that agents subscribe to, a router that dispatches incoming messages to the correct agent, and a task board that tracks work items across agents.

## Design

### Channel

```ts
type ChannelKind = 'slack' | 'github' | 'cli' | 'api' | 'schedule'

interface Channel {
  readonly id: ChannelId
  readonly kind: ChannelKind
  readonly name: string
  readonly config: Record<string, unknown>
  readonly subscribedAgents: readonly AgentProfileId[]
}
```

### ChannelRegistry service

```ts
declare module '@squidharness/cordis' {
  interface Context { channels: ChannelRegistry }
}

class ChannelRegistry extends Service {
  register(channel: Omit<Channel, 'id'>): Channel
  unregister(id: ChannelId): void
  get(id: ChannelId): Channel | undefined
  list(): readonly Channel[]
  subscribe(channelId: ChannelId, agentId: AgentProfileId): void
  unsubscribe(channelId: ChannelId, agentId: AgentProfileId): void
  channelsForAgent(agentId: AgentProfileId): readonly Channel[]
}
```

### MessageRouter

The router receives an incoming message, matches it to channels, and dispatches to the first subscribed agent that can handle the message kind.

```ts
interface IncomingMessage {
  readonly channelId: ChannelId
  readonly sender: string
  readonly text: string
  readonly metadata?: Record<string, unknown>
  readonly timestamp: number
}

class MessageRouter {
  route(message: IncomingMessage): AgentProfileId | undefined
}
```

### Task board

```ts
type TaskStatus = 'pending' | 'active' | 'blocked' | 'done' | 'cancelled'
type TaskPriority = 'low' | 'normal' | 'high' | 'urgent'

interface TaskItem {
  readonly id: TaskItemId
  readonly channelId?: ChannelId
  readonly agentId?: AgentProfileId
  readonly sessionId?: SessionId
  readonly title: string
  readonly status: TaskStatus
  readonly priority: TaskPriority
  readonly createdAt: number
  readonly updatedAt: number
}

class TaskBoard extends Service {
  create(fields: Omit<TaskItem, 'id' | 'createdAt' | 'updatedAt'>): TaskItem
  update(id: TaskItemId, patch: Partial<Pick<TaskItem, 'status' | 'priority' | 'agentId' | 'title'>>): TaskItem | undefined
  list(opts?: { agentId?: string; status?: TaskStatus; channelId?: string }): readonly TaskItem[]
  get(id: TaskItemId): TaskItem | undefined
}
```

## Scope

- ChannelRegistry service with CRUD and agent subscription.
- MessageRouter for dispatching messages.
- TaskBoard for work item tracking.

## Out of scope

- Actual Slack/GitHub integrations (those come with F3).
- Task board UI (separate client package).
