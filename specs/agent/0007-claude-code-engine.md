# 0007 — Claude Code engine

| Field | Value |
| --- | --- |
| Status | draft |
| Area | agent, engine, subagent |
| Owner | henriqqw |
| Created | 2026-12-23 |
| Parent | [0001 Permanent agents program](0001-permanent-agents-program.md) B2 |
| Depends on | [0006 Codex engine and loopback tool server](0006-codex-engine-loopback-tools.md) |
| Related | [subagent-claude-code](../../packages/subagent/subagent-claude-code), [loopback-mcp](../../packages/engine/loopback-mcp), [codex engine](../../packages/engine/codex) |

## Problem

Claude Code runs only as a one-shot subagent today. `subagent-claude-code` invokes the official Agent SDK with a string prompt, collects one result and disposes the process. The user cannot talk to a Claude Code agent, continue a conversation, resume after a restart, approve or deny tool calls from the Inbox, or give it SQUID tools through the loopback MCP server.

The Agent SDK already supports multi-turn conversations through an `AsyncIterable<SDKUserMessage>` prompt, session persistence through `persistSession: true`, session resume through `resume: sessionId`, and interactive tool approval through the `canUseTool` callback. None of that reaches the user through the subagent path.

A full Claude Code engine turns every Claude Code agent into a permanent, multi-turn, approvable, stoppable citizen of the agent registry, using the same loopback MCP server that the Codex engine uses.

## Goals

- Register a `claude-code` engine on `ctx.agents.engines` that implements `AgentEngine.createAgent` and `AgentEngine.resume`.
- Keep the Claude Code subprocess alive between turns using the SDK's streaming-input mode (`AsyncIterable<SDKUserMessage>` prompt).
- Surface every Claude Code tool approval request through `ctx.attention` using the SDK's `canUseTool` callback, so it appears in the Inbox.
- Expose SQUID tools to the Claude Code process through the existing `LoopbackMcpServer`, configured as an MCP server in the SDK options.
- Stream text, tool-call events and status through the same Session log events the SQUID engine uses.
- Let the user send follow-up messages that become new user turns on the same session.
- Restart cleanly: when SQUID starts with a persisted Claude Code session, resume the SDK session using `resume: sessionId`.
- Report structured failure facts so the client can show actionable errors.

## Non-goals

- Embedding Claude Code as a library. The process is a black box; SQUID maps its SDK interface.
- Sharing the Claude Code process across agents. Each agent owns one process and one session.
- Running Claude Code's built-in tools under SQUID's sandbox. Claude Code manages its own permission mode; SQUID maps the access level to the SDK's permission mode (shared rule 3).
- Automatic model selection from Claude Code's model list. The user picks the model in the agent profile; `setModel()` applies it.

## Design

### Architecture

```text
┌─────────────────────────────────────────────────────────────────┐
│                        AgentRegistry                            │
│  engines: { squid: AgentLoop, codex: CodexEngine,               │
│             claude-code: ClaudeCodeEngine }                      │
└───────────────────────────┬─────────────────────────────────────┘
                            │ createAgent / resume
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│                   ClaudeCodeEngine                              │
│  implements AgentEngine                                         │
│  id: EngineId('claude-code')                                    │
│  capabilities: { steer: true, images: false, fork: true,        │
│                  compaction: false, usage: true,                 │
│                  models: true, streaming: true }                 │
└───────────────────────────┬─────────────────────────────────────┘
                            │ spawns & manages
                            ▼
┌──────────────────────────────────────────────┐  SDK    ┌─────────────┐
│          ClaudeCodeAgentAdapter               │◄──────►│ claude.exe  │
│  implements Agent                             │        │ (Agent SDK) │
│  owns: query, process, inputStream, sessionId │        └─────────────┘
│  maps: SDKMessage → Session log               │              │
│  maps: canUseTool → ctx.attention             │              │
│  hosts: LoopbackMcpServer ────────────────────┼── MCP ► ctx.tools
└──────────────────────────────────────────────┘
```

### ClaudeCodeEngine

A Cordis plugin that registers itself on `ctx.agents.engines` as `EngineId('claude-code')`. It implements `AgentEngine`:

- **`createAgent(ownerCtx, options)`**: creates an async-iterable input channel, spawns the SDK `query()` with the channel as prompt and `persistSession: true`, and returns an `AgentHandle` wrapping a `ClaudeCodeAgentAdapter`.
- **`resume(ownerCtx, options)`**: reads the persisted `claudeCodeSessionId` from the Session header, spawns the SDK `query()` with `resume: sessionId` plus a fresh input channel, and returns an `AgentHandle` wrapping a new adapter that continues the conversation.
- **capabilities**: `steer: true` (the user can send follow-up messages), `streaming: true` (turn text streams), `fork: true` (SDK supports session forking), `usage: true` (SDK reports token usage), `models: true` (SDK supports model switching). `images: false`, `compaction: false` for now.

### ClaudeCodeAgentAdapter

Implements the `Agent` interface that the registry and UI consume:

| Agent method | SDK mapping |
| --- | --- |
| `send(message)` | Push an `SDKUserMessage` into the async-iterable input channel |
| `cancel({ kind })` | Call `query.interrupt()` |
| `whenIdle()` | Resolves when the current turn completes (next `result` message) or no turn is active |
| `status` | `'idle'` / `'running'` / `'waiting'` / `'stopped'` derived from SDK message stream |
| `inbox` | Delegates to `ctx.attention` items filtered by this session |
| `steer(instruction)` | Push a steer message into the input channel (same as send but tagged) |

The adapter owns the `Query` object from the SDK. It consumes the `AsyncGenerator<SDKMessage>` output stream in a background loop and translates messages into Session log events:

| SDK message type | Session event |
| --- | --- |
| `assistant` | `message` event with `source: 'assistant'` and streaming text |
| `result` (subtype `success`) | `turn-end` event |
| `result` (subtype `error_*`) | `turn-end` event with error; push to `ctx.attention` |
| `system` (subtype `tool_use`) | `tool-call` event with name, input, output |
| `system` (subtype `permission_denied`) | Log permission denial diagnostic |
| Partial assistant (`SDKPartialAssistantMessage`) | Streamed text chunks for live display |

### Input channel

A custom `AsyncIterable<SDKUserMessage>` backed by an internal queue with a `push(message)` method and a `close()` method. When the user sends a message, the adapter pushes it into the queue. The SDK's `query()` consumes from the iterable, sending each message as a new user turn to the Claude Code subprocess. Closing the iterable ends the session cleanly.

```typescript
interface InputChannel extends AsyncIterable<SDKUserMessage> {
  push(message: SDKUserMessage): void
  close(): void
}
```

### Approval routing

The SDK's `canUseTool` callback receives every tool call before execution. The engine maps this to `ctx.attention`:

1. The `canUseTool` callback creates a `Promise<CanUseToolResult>` and pushes an attention item to `ctx.attention` with kind `'approval'`, the tool name, its input, and a resolver function.
2. The user sees the approval in the Inbox and answers it.
3. The resolver settles the promise, returning `{ behavior: 'allow' }` or `{ behavior: 'deny', message }` to the SDK.
4. The SDK continues or denies the tool call.

For access levels that auto-approve:

| SQUID access level | SDK permission mode | canUseTool behavior |
| --- | --- | --- |
| Read only | `dontAsk` | Deny all writes |
| Workspace | `dontAsk` + `canUseTool` routes to attention | Approval per call |
| Autonomous | `auto` | SDK classifier auto-approves |
| Full access | `bypassPermissions` | No callback |

### Loopback MCP server

Reuses `LoopbackMcpServer` from `packages/engine/loopback-mcp` (spec 0006). The server starts alongside the Claude Code process. The engine configures it as an MCP server in the SDK options, using the SDK's `mcpServers` option to point the subprocess at the loopback server's stdio pair.

### Session header

The Session header gains an optional `claudeCodeSessionId: string` field, written at session creation and read at resume. This stores the SDK session UUID so the Claude Code process can rebuild its conversation state on restart.

### Error handling

The adapter maps SDK failure results to `ctx.attention.push({ kind: 'error', ... })` so failures appear in the Inbox with the stage and an actionable summary. A dead process triggers an automatic restart attempt using `resume`; a second failure within 30 seconds marks the agent as stopped.

### Process lifecycle

| Event | Action |
| --- | --- |
| Agent created | Create input channel, `query()` with channel as prompt |
| User sends message | Push `SDKUserMessage` into channel |
| Turn completes | Update status to idle, emit turn-end event |
| User cancels | `query.interrupt()`, wait for result message |
| Agent stopped | Close input channel, `query.close()`, wait for process exit |
| SQUID starts with persisted session | `query()` with `resume: sessionId` plus fresh channel |
| Process crashes | Push error to attention, attempt restart with resume once |

### Reuse from subagent-claude-code

The existing `subagent-claude-code` package contains process management (`ManagedClaudeCodeProcess`, `claudeSpawnSpec`, `sdkEnvironmentOverlay`) that the engine reuses. These are already factored into clean functions. The engine imports them from the subagent package as internal utilities, or they move to a shared `claude-code-protocol` package if the import creates a circular dependency.

The one-shot subagent continues to work unchanged. The engine and the subagent serve different roles: the engine is for persistent, multi-turn agents; the subagent is for quick, one-shot tasks within a Session.

## Implementation

### Packages

| Package | Role | New/Modified |
| --- | --- | --- |
| `packages/engine/claude-code` | `ClaudeCodeEngine` plugin, `ClaudeCodeAgentAdapter` | New |
| `packages/subagent/claude-code-protocol` | Shared process management, SDK option builders, failure types | New (extracted from subagent-claude-code) |
| `packages/subagent/subagent-claude-code` | One-shot subagent (imports from claude-code-protocol) | Modified (imports moved) |
| `packages/engine/loopback-mcp` | Reused for SQUID tool proxy | Unchanged |
| `packages/core/session/src/types.ts` | Add `claudeCodeSessionId` to SessionHeader | Modified |
| `packages/api/session-controller/src/index.ts` | No new endpoints (engineCapabilities and answerAttentionItem from spec 0006 suffice) | Unchanged |
| `packages/bundle/web-app/cordis.patch.yml` | Register `claude-code-engine` | Modified |
| `packages/bundle/web-app/package.json` | Add `@squidharness/squid-claude-code-engine` dependency | Modified |

### Steps

1. **Create `claude-code-protocol` package.** Extract `ManagedClaudeCodeProcess`, `claudeSpawnSpec`, `sdkEnvironmentOverlay`, `ClaudeCodeFailure`, failure types and `scrubbedParentEnv` wrappers from `subagent-claude-code/src/process.ts` and `subagent-claude-code/src/run.ts`. Add the `InputChannel` class (async-iterable message queue). Add SDK option builders for multi-turn mode (streaming input, approval routing, MCP server configuration). Keep the one-shot `consumeClaudeQuery` and `startClaudeCodeRun` paths in the subagent package.

2. **Update `subagent-claude-code` to import from `claude-code-protocol`.** The one-shot subagent imports process management and failure types from the new package. Its behavior does not change. All existing tests must pass.

3. **Create `claude-code` engine package.** `ClaudeCodeEngine` implements `AgentEngine`, registers on `ctx.agents.engines` as `EngineId('claude-code')`. `ClaudeCodeAgentAdapter` implements the `Agent` interface. The adapter owns the SDK `Query`, the `InputChannel`, the process, the loopback server, and the attention integration. It consumes the SDK message stream and maps events to Session log entries.

4. **Add `claudeCodeSessionId` to Session header.** Add the optional field to `SessionHeader` in `packages/core/session/src/types.ts`. Write it when the SDK reports its session UUID, read it at resume.

5. **Register in bundle.** Add `claude-code-engine` to `cordis.patch.yml` and the bundle `package.json`.

6. **Tests.** Unit tests for the input channel (push, close, back-pressure). Unit tests for SDK message mapping to Session events. Integration tests for the engine lifecycle (create, send, cancel, resume). Mock the SDK subprocess with a fake message stream.

7. **Typecheck.** Both `tsconfig.host.json` and `tsconfig.client.json` pass.

## Acceptance criteria

- **AC-B2-1** — Given a Claude Code engine registered and an Anthropic API key configured, when the user creates an agent with engine `claude-code`, then the subprocess starts, the agent appears in the Agents panel, and the user can send a message that streams a response.
- **AC-B2-2** — Given a running Claude Code turn that calls a tool requiring approval, when the approval appears in the Inbox and the user clicks Approve, then the Claude Code process receives the approval and continues the turn.
- **AC-B2-3** — Given a Claude Code agent with a completed turn, when the user sends a second message, then it becomes a new user turn on the same session and the agent responds with context from the first turn.
- **AC-B2-4** — Given a Claude Code agent with a running turn, when the user clicks Stop, then `interrupt()` is called, the turn ends, and the agent status becomes idle.
- **AC-B2-5** — Given a persisted Claude Code session, when SQUID restarts, then the agent resumes with a fresh process using `resume: sessionId`, and the user can continue the conversation.
- **AC-B2-6** — Given a Claude Code agent with loopback tools configured, when the Claude Code process calls a SQUID tool through MCP, then the call routes through `ctx.tools.call()` and appears in the Session log.
- **AC-B2-7** — Given a Claude Code agent whose process crashes, then an error item appears in the Inbox, one restart with resume is attempted, and a second crash within 30 seconds marks the agent as stopped.
- **AC-B2-8** — Given the one-shot `subagent-claude-code` provider after the protocol extraction, when it runs a task, then all existing subagent-claude-code tests pass without change.

## Risks

- **Agent SDK version coupling.** The engine pins to the same `@anthropic-ai/claude-agent-sdk` version as the one-shot subagent (0.3.263). A version mismatch or breaking change in the streaming-input protocol is detected at startup and reported. The existing subagent's pinned version and the engine's version stay in sync through the shared `claude-code-protocol` package.
- **Session resume reliability.** The SDK may fail to restore a session from its persistence. The engine retries once with a fresh session and warns the user that history is lost.
- **Streaming-input mode stability.** The `AsyncIterable<SDKUserMessage>` prompt path is less exercised than the one-shot string prompt. The engine falls back to one-query-per-turn if the streaming path fails to initialize.
- **Sign-in terms.** As noted in the program plan, Claude Code uses an Anthropic API key. The engine configuration requires an `ANTHROPIC_API_KEY` environment variable, documented in the agent creation flow.
