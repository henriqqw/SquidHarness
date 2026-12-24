# 0011 — C2: Shared browser with takeover

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | A4 (inbox and stop-all) |
| Size | L |

## Goal

Each agent gets a persistent browser profile. The right Sidebar shows the agent's browser live while it works. The user can take control at any time and give it back, with sign-in pages creating an Inbox attention item.

## Design

### AgentBrowser service

A new `ctx.agentBrowser` service manages per-agent browser instances:

```ts
declare module '@squidharness/cordis' {
  interface Context { agentBrowser: AgentBrowserRegistry }
}

interface AgentBrowserSession {
  readonly agentId: string
  readonly controller: 'agent' | 'user'
  takeControl(): void
  giveBack(): void
  snapshot(): Promise<BrowserSnapshot>
}

interface BrowserSnapshot {
  readonly url: string
  readonly title: string
  readonly timestamp: number
}
```

### Takeover protocol

1. While an agent runs browser tools, the sidebar frame shows "Agent is in control" with a [Take control] button.
2. Clicking Take control pauses the agent's browser tool calls and gives the user mouse and keyboard.
3. The user can browse, sign in, fill a CAPTCHA, etc. What they type is not logged and does not reach the model.
4. [Give back] resumes with a fresh page snapshot sent to the agent.
5. A sign-in page or CAPTCHA creates a takeover attention item in the Inbox (from spec 0005).

### Attention integration

Browser takeover requests are attention items:
- `type: 'browser-takeover'`
- `agentId`, `url`, `reason` ('sign-in' | 'captcha' | 'manual')
- Answering in the Inbox or in the browser sidebar both resolve the item.

### Browser profile storage

Each agent gets its own browser data directory under the SQUID data folder: `<data>/browsers/<agentId>/`. This isolates cookies, storage and cache between agents, and from the user's own browser.

### Client components

- `AgentBrowserOverlay`: shows controller state, Take control / Give back buttons
- `AgentBrowserController`: manages the takeover state machine, creates attention items

## Scope

- AgentBrowserRegistry service with per-agent sessions.
- Takeover state machine (agent → user → agent).
- Attention item integration for sign-in and CAPTCHA detection.
- BFF endpoints for browser state.
- Client overlay and controller.

## Out of scope

- Chromium installation (separate concern).
- Recording or replaying browser sessions.
- Multi-tab management per agent.
