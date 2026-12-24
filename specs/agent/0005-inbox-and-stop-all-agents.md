# 0005 — Inbox and Stop all agents

| Field | Value |
| --- | --- |
| Status | draft |
| Area | agent, client, api |
| Owner | henriqqw |
| Created | 2026-12-23 |
| Parent | [0001 Permanent agents program](0001-permanent-agents-program.md) A4 |
| Depends on | [0003 Agent profiles](0003-agent-profiles.md), [0004 Navigation](0004-agents-navigation-creation-page.md) |

## Problem

When several agents are running, the user has no single place to see what needs attention. Approvals, questions and takeover requests are buried inside each Session, and stopping everything requires cancelling each agent one by one. The program plan names Inbox as the answer to "what needs me?" and Stop all agents as the safety net that ends all work at once.

## Goals

- An Inbox sidebar panel that collects every item that waits for the user (approvals, questions, errors, budget stops) and every completed result, across all agents and Sessions.
- Answer or dismiss an Inbox item in place, which settles the same item in its owning Session.
- A Stop all agents action that cancels every running agent and prevents new turns from starting until the user resumes.
- A badge on the Inbox sidebar icon showing the count of waiting items.

## Non-goals

- Channel task routing (spec E1).
- Routine run notifications (spec F1).
- Browser takeover items (spec C2).
- Push notifications outside the application window.

## Design

### Attention service

A new `AttentionRegistry` service on the host context collects items from agent Sessions. It does not store its own log; instead it projects from each running Session's existing events and state.

```ts
interface AttentionItem {
  readonly id: AttentionItemId
  readonly kind: 'approval' | 'question' | 'error' | 'budget-stop' | 'result'
  readonly agentProfileId?: AgentProfileId
  readonly sessionId: SessionId
  readonly agentName?: string
  readonly summary: string
  readonly createdAt: number
  readonly state: 'waiting' | 'answered' | 'dismissed'
}

interface AttentionRegistry {
  list(): readonly AttentionItem[]
  waiting(): readonly AttentionItem[]
  subscribe(listener: (items: readonly AttentionItem[]) => void): () => void
  dismiss(id: AttentionItemId): void
}
```

The registry derives its content from two sources:

1. **Agent activity projections** already emitted by SessionController (turn state, approval requests).
2. **Agent events** emitted on the Cordis context bus (errors, budget exhaustion, completed results).

Each item holds the Session id so the UI can navigate to the source conversation. The `dismiss` action marks the item as handled without answering it in the Session; `answer` happens through the existing Session Remote methods and the attention item reacts to the Session state change.

### Stop all agents

A single method on `AgentRegistry`:

```ts
stopAll(): { stopped: SessionId[]; failed: SessionId[] }
```

This iterates `agents.list()`, calls cancel on each, and collects the results. It also sets a `halted` flag that makes `create` and `resume` reject until the user calls `resume()`. The UI shows a persistent banner while halted.

The BFF exposes two new Remote methods on SessionController:

- `stopAllAgents()` — calls `ctx.agents.stopAll()` and returns the outcome.
- `resumeAgents()` — clears the halted flag.

### Inbox client panel

A new `ui-inbox` client package, registered at `sidebar.panellist` with `id: 'inbox'` and `order: 5` (above Agents). The panel has two sections:

1. **Waiting for you** — items where `state === 'waiting'`, newest first. Each row shows the agent name, the Session project, the item kind icon and a one-line summary. Approval items have Accept/Deny buttons inline; question items have a text input; error and budget items have a Dismiss button.
2. **Recent** — the last 50 items where `state !== 'waiting'`, showing the outcome.

The sidebar icon badge shows `waiting().length`, hidden when zero.

Answering an approval calls `ctx.remote.session.prompt(...)` on the owning Session, which is the existing approval flow. The attention item moves from Waiting to Recent when the Session state changes.

### Stop all button

The Agents panel header and the Inbox panel header both show a **Stop all** button when at least one agent is running. The button calls `ctx.remote.session.stopAllAgents()`. While halted, the button changes to **Resume** and calls `ctx.remote.session.resumeAgents()`. A banner below the sidebar header reads "All agents stopped" while halted.

## Implementation steps

1. **Create `AttentionItemId` branded type** in `packages/core/agent/src/engine.ts`, following the `AgentProfileId` pattern.
2. **Create `packages/core/agent/src/attention.ts`** with `AttentionItem` interface and `AttentionRegistry` class that holds a Map of items and exposes `list`, `waiting`, `subscribe`, `dismiss`.
3. **Register `attention` on the Cordis Context** in `packages/core/agent/src/index.ts`, same pattern as `agentProfiles`.
4. **Add `stopAll` and `resumeAll` to `AgentRegistry`** in `packages/core/agent/src/index.ts`. `stopAll` iterates the store, calls the existing cancel path on each agent, sets a `halted` flag. `resumeAll` clears the flag.
5. **Add BFF endpoints** to `SessionController`: `listAttentionItems`, `dismissAttentionItem`, `stopAllAgents`, `resumeAgents`, `watchAttention` (stream). Add the error code `session/agents-halted` to the error map.
6. **Create `packages/client/ui-inbox/`** package following the `ui-agents` pattern: `package.json`, `tsconfig.json`, `tsdown.config.ts`, `src/index.ts`, `src/client/index.ts`.
7. **Implement `InboxPanel.tsx`** with Waiting and Recent sections, item rows with inline action buttons, and empty/loading states.
8. **Implement `InboxPanelIcon.tsx`** with a badge showing the waiting count.
9. **Add Stop all / Resume button** to the Agents panel header and Inbox panel header.
10. **Register `ui-inbox` in the bundle** (`cordis.patch.yml` and `packages/bundle/web-app/package.json`).
11. **Typecheck and tests** — host and client tsc, agent tests, session-controller tests.

## Acceptance criteria

- AC-1 — Given two agents running, when one requests an approval, then the Inbox badge shows 1 and the Waiting section lists the approval with inline Accept/Deny.
- AC-2 — Given an approval item in the Inbox, when the user clicks Accept, then the approval resolves in the owning Session and the item moves to Recent.
- AC-3 — Given three agents running, when the user clicks Stop all, then all agents cancel within one second and no new turn starts until Resume is clicked.
- AC-4 — Given the halted state, when the user clicks Resume and sends a message to an agent, then the agent processes it normally.
- AC-5 — Given no agents running and no pending items, then the Inbox badge is hidden and the panel shows an empty state.
- AC-6 — Given an error in an agent turn, then the Inbox shows the error with agent name, project and a Dismiss button.
- AC-7 — Existing session cancel, prompt and agent lifecycle tests pass without changes (zero regressions).
