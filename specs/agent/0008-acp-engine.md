# 0008 — B3: ACP engine with a compatibility list

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 — Permanent agents program](./0001-permanent-agents-program.md) |
| Depends on | [0002 — Engine registry](./0002-engine-registry.md), [0006 — Codex engine](./0006-codex-engine.md) |
| Area | engine, subagent, acp |
| Size | L |
| Created | 2026-12-23 |

## Context

The Agent Client Protocol (ACP) is a standard JSON-RPC protocol for driving external agent programs. SQUID already implements both sides: `packages/acp/acp` is the ACP server that exposes SQUID agents to external clients, and `packages/subagent/subagent-acp` is the one-shot ACP client that drives an external agent as a subagent. The subagent backend starts a fresh process, runs one prompt, collects the answer and tears down.

This spec lifts external ACP agents to permanent engine status: persistent sessions with multi-turn conversation, resume after restart, approval routing through `ctx.attention`, streaming update notifications, and SQUID tool access through the loopback MCP server. Any program that speaks the ACP protocol becomes a permanent agent engine.

Because ACP is an open standard and each child program has its own capabilities, behavior and quirks, the engine ships with a compatibility list that records which programs have been tested, what works and what does not. An untested program runs with a warning; a known-broken one is blocked.

## Design

### New package: `packages/engine/acp-protocol`

Shared types and utilities extracted from `subagent-acp/src/run.ts`, parallel to the pattern in `codex-protocol` and `claude-code-protocol`:

- `AcpFailure`, `AcpFailureFacts`, `failureDiagnostic()`, `acpStopReason()`, `acpContentText()`, `toAcpPrompt()` — failure classification and content mapping.
- `disposeAcpChild()` — cooperative teardown ladder (EOF grace, then terminate).
- `PermissionPolicy` type and `permissionRequestKind()`.
- Re-exports from `@agentclientprotocol/sdk` that the engine needs.

The subagent-acp package gains a dependency on `acp-protocol` but keeps its own copies of `run.ts` internals (same pattern as codex and claude-code: intentional duplication marked with `jscpd:ignore`).

### New package: `packages/engine/acp`

`AcpEngine extends Service implements AgentEngine`, registered as `EngineId('acp')`.

**Capabilities:**
```
steer: false   — ACP has no mid-turn steering mechanism
images: false  — prompt image support varies by child; false as baseline
fork: false    — ACP has no fork primitive
compaction: false
usage: false   — ACP does not report token usage
models: false  — the child owns its model
streaming: true — session/update notifications stream text chunks
```

**AcpAgentAdapter** implements the `Agent` interface. It owns:
1. A child subprocess spawned via `ctx.subprocess.spawn` from the engine config's command and args.
2. An ACP client connection (`@agentclientprotocol/sdk` client app) over stdio.
3. A remote ACP session (created with `session/new`, resumed with `session/resume`).
4. An optional `LoopbackMcpServer` for SQUID tool access, mounted as an MCP server in the ACP session config.
5. Approval routing: `session/requestPermission` callbacks route through `ctx.attention` for workspace-level access, auto-allow for full access, auto-deny for read-only.

**Multi-turn flow:**
- `send(content)` → `agent.request(methods.agent.session.prompt, { sessionId, prompt })`. Unlike the one-shot subagent, the session stays open between prompts.
- `cancel()` → `agent.notify(methods.agent.session.cancel, { sessionId })`.
- `dispose()` → `agent.request(methods.agent.session.close, { sessionId })`, then `disposeAcpChild()`.
- `resume()` → spawn child, `initialize`, then `agent.request(methods.agent.session.resume, { sessionId })` using the stored `acpSessionId` from the SessionHeader.

**Session header:**
`SessionHeader` gains `acpSessionId?: string`, written after `session/new` returns the child's session id, and read at resume.

### Compatibility list

A static registry in `packages/engine/acp/src/compatibility.ts`:

```typescript
interface AcpCompatEntry {
  /** Display name for the UI. */
  name: string
  /** Glob or regex matching the agentInfo.name from initialize. */
  match: string | RegExp
  /** Known capability limits. */
  capabilities?: Partial<EngineCapabilities>
  /** Whether this program is known to work. */
  status: 'tested' | 'untested' | 'broken'
  /** Human-readable notes (displayed in Connections). */
  notes?: string
}
```

Initial entries:
- `squidharness-acp` (another SQUID instance) — tested.
- `devin` — untested, notes mention that its ACP support is experimental.
- Any unrecognized `agentInfo.name` — untested, warning shown.

The compatibility check runs after `initialize` and before `session/new`. A broken entry rejects creation with a clear message. An untested entry logs a warning and pushes an attention item.

### Bundle registration

The web-app bundle gets the `acp-engine` row and dependency, same as codex-engine and claude-code-engine.

### Config

The engine is configured per-agent through the agent profile, not globally. The profile stores:
- `command: string` — the executable to spawn.
- `args: string[]` — arguments.
- `env: Record<string, string>` — extra environment variables.
- `permission: 'reject' | 'allow'` — default auto-answer policy for the child's permission requests.
- `disposeGraceMs?: number` — process teardown grace.

These match the existing `subagent-acp` Config shape, so the UI can reuse the same controls.

## Implementation steps

### Step 1 — Create `packages/engine/acp-protocol`

Extract shared types from `subagent-acp/src/run.ts`:
- `AcpFailureFacts`, `AcpFailure`, `failureDiagnostic()`, `acpStopReason()`, `acpContentText()`, `toAcpPrompt()`.
- `disposeAcpChild()`, `PermissionPolicy`, `permissionRequestKind()`.
- `DEFAULT_DISPOSE_EOF_GRACE_MS`, `DEFAULT_DISPOSE_GRACE_MS`.
- package.json with `@agentclientprotocol/sdk` dependency, tsconfig.json with references.

### Step 2 — Wire `subagent-acp` dependency

Add `@squidharness/squid-acp-protocol` to `subagent-acp/package.json` dependencies and its tsconfig reference. The subagent keeps its own copies (same pattern as codex/claude-code).

### Step 3 — Create `packages/engine/acp`

- package.json with dependencies: `@agentclientprotocol/sdk`, `squid-acp-protocol`, `squid-loopback-mcp`.
- tsconfig.json with references to core/agent, llm, session, tools, subprocess, engine/loopback-mcp, engine/acp-protocol.
- `cordis.patch.yml` with `$import: ['@squidharness/squid-acp-engine']`.
- `src/compatibility.ts` — the static compatibility registry.
- `src/index.ts` — `AcpEngine extends Service implements AgentEngine` with `AcpAgentAdapter`.

### Step 4 — Add `acpSessionId` to SessionHeader

In `packages/core/session/src/types.ts`, add `readonly acpSessionId?: string` alongside `codexThreadId` and `claudeCodeSessionId`.

### Step 5 — Register in the web-app bundle

Add `acp-engine` row to `packages/bundle/web-app/cordis.patch.yml` and dependency to its `package.json`.

### Step 6 — Typecheck

Run `node --max-old-space-size=6144 ./node_modules/typescript/bin/tsc -b tsconfig.host.json` and `tsconfig.client.json`.

### Step 7 — Run existing tests

Run `pnpm run test` to verify no regressions. The ACP test suite (`packages/acp/acp/tests/`) must still pass.

## Acceptance criteria

1. `AcpEngine` registers on `ctx.agents.engines` as `EngineId('acp')` with the declared capabilities.
2. `createAgent` spawns a child process, runs `initialize` and `session/new`, and returns a working `AgentHandle`.
3. `resume` spawns a child, runs `initialize` and `session/resume` using the stored `acpSessionId`.
4. `send()` drives a `session/prompt` request; `cancel()` sends `session/cancel`.
5. `dispose()` sends `session/close` and runs the cooperative teardown ladder.
6. `session/requestPermission` callbacks route through `ctx.attention` at workspace level.
7. The compatibility check warns on untested programs and blocks broken ones.
8. Both tsconfigs pass clean and existing tests do not regress.
