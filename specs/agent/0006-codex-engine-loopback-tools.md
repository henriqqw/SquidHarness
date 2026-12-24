# 0006 — Codex engine and loopback tool server

| Field | Value |
| --- | --- |
| Status | draft |
| Area | agent, subagent, engine, tools |
| Owner | henriqqw |
| Created | 2026-12-23 |
| Parent | [0001 Permanent agents program](0001-permanent-agents-program.md) B1 |
| Depends on | [0002 Engine registry](0002-engine-registry.md) |
| Related | [subagent-codex](../../packages/subagent/subagent-codex), [sdk-protocol](../../packages/sdk/protocol), [agent-loop](../../packages/core/agent-loop) |

## Problem

Codex runs only as a one-shot subagent today. `subagent-codex` spawns `codex app-server --stdio`, sends one turn, and throws the thread away. The user cannot talk to a Codex agent, continue a conversation, approve or deny its actions from the Inbox, or give it SQUID tools (memory, browser, channel). The Codex app-server protocol already supports thread resume, multi-turn conversations, approval requests and tool calls, but none of that reaches the user through the subagent path.

A full Codex engine turns every Codex agent into a permanent, multi-turn, approvable, stoppable citizen of the agent registry.

## Goals

- Register a `codex` engine on `ctx.agents.engines` that implements `AgentEngine.createAgent` and `AgentEngine.resume`.
- Keep the app-server process alive between turns so a Codex agent holds a persistent thread.
- Surface every Codex approval request (command, file, permission) through `ctx.attention` so it appears in the Inbox.
- Expose SQUID tools (memory, browser, channel, file search) to the Codex process through a loopback MCP server that calls `ctx.tools`, so guards, approvals and logging apply (shared rule 3).
- Stream text, tool-call events and status through the same Session log events the SQUID engine uses.
- Let the user send follow-up messages that become new turns on the same thread.
- Restart cleanly: when SQUID starts with a persisted Codex session, reconnect the app-server process and resume the thread.
- Report structured failure facts (stage, category, HTTP status) so the client can show actionable errors.

## Non-goals

- Embedding Codex as a library. The Codex process is a black box; SQUID maps its protocol.
- Sharing the Codex process across agents. Each agent owns one process and one thread.
- Running Codex tools under SQUID's sandbox. The Codex process runs its own tools under its own sandbox; SQUID maps the access level to Codex's permission mode (shared rule 3).
- Automatic model selection from Codex's model list. The user picks the model in the agent profile.

## Design

### Architecture

```text
┌─────────────────────────────────────────────────────────────┐
│                        AgentRegistry                        │
│  engines: { squid: AgentLoop, codex: CodexEngine }          │
└──────────────────────────┬──────────────────────────────────┘
                           │ createAgent / resume
                           ▼
┌─────────────────────────────────────────────────────────────┐
│                      CodexEngine                            │
│  implements AgentEngine                                     │
│  id: EngineId('codex')                                      │
│  capabilities: { steer: true, images: false, fork: false,   │
│                  compaction: false, usage: false,            │
│                  models: false, streaming: true }            │
└──────────────────────────┬──────────────────────────────────┘
                           │ spawns & manages
                           ▼
┌──────────────────────────────────────┐  stdio   ┌───────────┐
│          CodexAgentAdapter           │◄────────►│ codex     │
│  implements Agent                    │          │ app-server│
│  owns: wire, process, thread, turns  │          │ --stdio   │
│  maps: events → Session log          │          └───────────┘
│  maps: approvals → ctx.attention     │                │
│  hosts: LoopbackMcpServer ───────────┼── MCP ──► ctx.tools
└──────────────────────────────────────┘
```

### CodexEngine

A Cordis plugin that registers itself on `ctx.agents.engines` as `EngineId('codex')`. It implements `AgentEngine`:

- **`createAgent(ownerCtx, options)`**: spawns a fresh `codex app-server --stdio` child through `ctx.subprocess`, runs the initialize/initialized handshake, creates an ephemeral thread, and returns an `AgentHandle` wrapping a `CodexAgentAdapter`.
- **`resume(ownerCtx, options)`**: spawns a fresh app-server, initializes, and creates a non-ephemeral thread that reuses the persisted `codexThreadId` from the Session header. The Codex process rebuilds its own state from its persisted thread.
- **capabilities**: `steer: true` (the user can send follow-up messages), `streaming: true` (turn text streams), all others false for now. `images`, `fork`, `compaction`, `usage` and `models` can be added in later specs without changing the engine interface.

### CodexAgentAdapter

Implements the `Agent` interface that the registry and UI consume:

| Agent method | Codex mapping |
| --- | --- |
| `send(message)` | `turn/start` with the message text |
| `cancel({ kind })` | `turn/interrupt` on the active turn |
| `whenIdle()` | resolves when the current turn completes or no turn is active |
| `status` | `'idle'` / `'running'` / `'waiting'` / `'stopped'` derived from turn state |
| `inbox` | delegates to `ctx.attention` items filtered by this session |

The adapter owns the `CodexAppServerWire` (reused from `subagent-codex`, extracted to a shared library). It translates protocol notifications into Session log events:

| Codex notification | Session event |
| --- | --- |
| `item/completed` (agentMessage) | `message` event with `source: 'assistant'` |
| `item/completed` (commandExecution) | `tool-call` event with `name`, `input`, `output` |
| `item/completed` (fileChange) | `tool-call` event with file path and diff |
| `turn/completed` | `turn-end` event |
| approval request | `ctx.attention.push({ kind: 'approval', ... })` |

When the user answers an Inbox approval item, the adapter sends the decision back to the app-server as the response to the pending JSON-RPC request.

### Wire extraction

`subagent-codex/src/wire.ts` moves to a new shared package `packages/subagent/codex-protocol` that both the one-shot subagent and the full engine import. The wire gains two additions:

1. **Multi-turn**: `startTurn(texts)` replaces the single-use `runTurn`. Each call submits a `turn/start` and returns a promise that resolves on `turn/completed`. The wire tracks the active turn and rejects concurrent turns.
2. **Approval callback**: instead of auto-declining every request, the wire accepts an `onApproval(method, params): Promise<JsonObject>` callback. The engine sets this to route through `ctx.attention`.

The one-shot subagent continues to auto-decline and collect a single final answer, using the same wire with a no-op callback.

### Loopback MCP server

A lightweight MCP server that runs in the SQUID process and exposes selected `ctx.tools` entries to the Codex child over a second stdio pair (or a named pipe). The Codex process connects to it as an MCP server in its configuration.

The loopback server:

- Exposes tools the agent profile grants: `memory_search`, `memory_save`, `browser_navigate`, `browser_screenshot`, `channel_post`, plus any MCP server tools the profile lists.
- Routes every call through `ctx.tools.call()`, so guards, approvals and logging apply.
- Strips tool results of any injection markers before sending them to the child.
- Has no tool of its own; it is a proxy.

The server starts alongside the app-server process and shuts down when the adapter disposes.

### Session header

The Session header gains an optional `codexThreadId: string` field, written at thread creation and read at resume. This is the only Codex-specific durable state; the rest lives in the Codex process's own persistence.

### Access level mapping

| SQUID access level | Codex permission mode |
| --- | --- |
| Read only | `never` |
| Workspace | `approve-for-me` |
| Autonomous | `approve-for-me` (approvals auto-approved by SQUID) |
| Full access | `dangerously-bypass-approvals-and-sandbox` |

### Error handling

The adapter maps Codex failure facts to `ctx.attention.push({ kind: 'error', ... })` so failures appear in the Inbox with the stage, category and an actionable summary. A dead process triggers an automatic restart attempt; a second failure within 30 seconds marks the agent as stopped.

### Process lifecycle

| Event | Action |
| --- | --- |
| Agent created | Spawn app-server, initialize, create thread |
| User sends message | `turn/start` on the existing thread |
| Turn completes | Update status to idle, emit turn-end event |
| User cancels | `turn/interrupt`, wait for turn/completed |
| Agent stopped | Close wire, terminate process (graceful then signal) |
| SQUID starts with persisted session | Spawn fresh app-server, initialize, resume thread |
| Process crashes | Push error to attention, attempt restart once |

## Implementation

### Packages

| Package | Role | New/Modified |
| --- | --- | --- |
| `packages/subagent/codex-protocol` | Shared wire, protocol types | New |
| `packages/engine/codex` | `CodexEngine` plugin, `CodexAgentAdapter` | New |
| `packages/engine/loopback-mcp` | Loopback MCP server for external engines | New |
| `packages/subagent/subagent-codex` | One-shot subagent (imports from codex-protocol) | Modified |
| `packages/core/agent/src/engine.ts` | No change (EngineId, EngineCapabilities already exist) | Unchanged |
| `packages/core/agent/src/index.ts` | No change (AgentEngine, registry already exist) | Unchanged |
| `packages/api/session-controller/src/index.ts` | Add `engineCapabilities` and `answerAttentionItem` endpoints | Modified |
| `packages/bundle/web-app/cordis.patch.yml` | Register `codex-engine` and `loopback-mcp` | Modified |

### Steps

1. **Create `codex-protocol` package.** Extract `CodexAppServerWire`, protocol types and helpers from `subagent-codex/src/wire.ts`. Add multi-turn support (`startTurn` replacing single-use `runTurn`). Add the `onApproval` callback signature. Keep the one-shot path as a convenience wrapper.

2. **Update `subagent-codex` to import from `codex-protocol`.** The one-shot subagent imports the shared wire and protocol types from the new package. Its behavior does not change. All existing tests must pass.

3. **Create `loopback-mcp` package.** A generic loopback MCP server that accepts a `ctx.tools` reference and a list of tool names to expose. It listens on a stdio pair (stdin/stdout of a spawned pipe pair) and implements the MCP `tools/list` and `tools/call` methods. Each `tools/call` routes through `ctx.tools.call()`. The server is reusable by any external engine (Claude Code, ACP).

4. **Create `codex` engine package.** `CodexEngine` implements `AgentEngine`, registers on `ctx.agents.engines` as `EngineId('codex')`. `CodexAgentAdapter` implements the `Agent` interface. The adapter owns the wire, the process, the loopback server, and the attention integration. It maps Codex events to Session log events and approval requests to `ctx.attention`.

5. **Add `codexThreadId` to Session header.** Add the optional field to `SessionHeader` in `packages/core/session/src/types.ts`. Write it at thread creation, read it at resume.

6. **Add BFF endpoints.** Add `engineCapabilities(engineId)` to return the engine's capabilities for the client UI, and `answerAttentionItem(itemId, decision)` to send an approval decision back through the adapter.

7. **Register in bundle.** Add `codex-engine` and `loopback-mcp` to `cordis.patch.yml` and the bundle `package.json`.

8. **Tests.** Unit tests for the shared protocol (multi-turn, approval callback). Integration tests for the engine lifecycle (create, send, cancel, resume). Mock the app-server process with a fake stdio pair.

9. **Typecheck.** Both `tsconfig.host.json` and `tsconfig.client.json` pass.

## Acceptance criteria

- **AC-B1-1** — Given a Codex engine registered and an API key configured, when the user creates an agent with engine `codex`, then the app-server starts, the agent appears in the Agents panel, and the user can send a message that streams a response.
- **AC-B1-2** — Given a running Codex turn that requests command approval, when the approval appears in the Inbox and the user clicks Approve, then the Codex process receives the approval and continues the turn.
- **AC-B1-3** — Given a Codex agent with a completed turn, when the user sends a second message, then it becomes a new turn on the same thread and the agent responds with context from the first turn.
- **AC-B1-4** — Given a Codex agent with a running turn, when the user clicks Stop, then `turn/interrupt` is sent, the turn ends, and the agent status becomes idle.
- **AC-B1-5** — Given a persisted Codex session, when SQUID restarts, then the agent resumes with a fresh process and the same thread id, and the user can continue the conversation.
- **AC-B1-6** — Given a Codex agent with loopback tools configured (e.g. `memory_search`), when the Codex process calls `memory_search` through MCP, then the call routes through `ctx.tools.call()` and appears in the Session log.
- **AC-B1-7** — Given a Codex agent whose process crashes, then an error item appears in the Inbox, one restart is attempted, and a second crash within 30 seconds marks the agent as stopped.
- **AC-B1-8** — Given the one-shot `subagent-codex` provider after the wire extraction, when it runs a task, then all existing subagent-codex tests pass without change.

## Risks

- **Codex protocol changes.** The wire is pinned to app-server 0.153.4 protocol. A version mismatch is detected at initialize and reported as an error, not silently degraded.
- **Thread resume reliability.** The Codex process may fail to restore a thread from its own persistence. The engine retries once with a fresh ephemeral thread and warns the user that history is lost.
- **Loopback MCP latency.** Tool calls cross a process boundary twice (Codex → loopback → ctx.tools → loopback → Codex). For I/O-bound tools this is negligible; for CPU-bound tools the overhead is acceptable because the Codex process is already out-of-process.
- **Sign-in terms.** As noted in the program plan, Codex starts with API keys only. The engine configuration requires an `OPENAI_API_KEY` environment variable, documented in the agent creation flow.
