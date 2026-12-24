# 0002 — Engine registry

| Field | Value |
| --- | --- |
| Status | draft |
| Area | agent (new area), core/agent, core/agent-loop, core/session |
| Owner | henriqqw |
| Created | 2026-12-23 |
| Related | [0001 program plan](0001-permanent-agents-program.md), [architecture](../../docs/architecture.md) |

Program milestone **A1**. Introduces the concept of an engine: a named agent driver with its own create, resume and capability flags. The first shipped engine is `squid` (today's `AgentLoop`). External engines (Codex, Claude Code, ACP) are defined in later specs; this spec makes the seat for them.

## Problem

`AgentRegistry` accepts exactly one `AgentFactory` through `setFactory()`, which throws if called twice. Every `ctx.agents.create()` and `ctx.agents.resume()` call goes to that single factory. This means:

1. A second agent driver cannot register. Adding a Codex or Claude Code engine today would require replacing the loop, not extending it.
2. The `SessionHeader` stores no engine id, so a resumed session cannot know which driver owns it.
3. Callers (`session-controller`, `acp/session`) hard-code the assumption that every agent is a `ReactLoopAgent`.

## Goals

- Replace the single `AgentFactory` slot with a named-engine registry that routes `create` and `resume` by engine id.
- Record the engine id in the `SessionHeader` so a resumed or opened session knows which driver it belongs to.
- Register `AgentLoop` as the `squid` engine with no behavior change for existing code.
- Expose per-engine capability flags so the interface can hide features an engine does not support.
- Keep the existing `SubagentProvider` seam untouched. Subagents are one-shot tasks; engines are persistent drivers.

## Non-goals

- Implementing any external engine. Those are specs B1, B2 and B3.
- Changing how subagents (`subagent-codex`, `subagent-claude-code`, `subagent-acp`) work. Their protocol libraries may be reused by later engine specs, but no code moves in this spec.
- Adding agent profiles or the agent creation page. Those are specs A2 and A3.
- Removing `setFactory()` from the public API in this change. It is deprecated in favor of `registerEngine()` and may be removed in a later spec.

## User-visible behavior

- **New sessions** work exactly as before. The session header gains an `engine` field that reads `'squid'` for every session created by the SQUID loop. Existing persisted sessions without the field are treated as `squid` on resume.
- **Resume** routes to the engine recorded in the header. A session whose engine is not registered fails with a message naming the missing engine, instead of the current generic "no agent factory registered" error.
- **The interface** does not change in this spec. The engine id is available for later specs to display.

## Acceptance criteria

**AC-1** — Given only the `squid` engine registered, when `ctx.agents.create()` is called without an engine id, then a session is created with `engine: 'squid'` in its header.

**AC-2** — Given only the `squid` engine registered, when `ctx.agents.create()` is called with `engine: 'squid'`, then the result is identical to AC-1.

**AC-3** — Given only the `squid` engine registered, when `ctx.agents.create()` is called with `engine: 'nonexistent'`, then creation rejects with `'engine "nonexistent" is not registered'`.

**AC-4** — Given a persisted session with `engine: 'squid'` in its header, when `ctx.agents.resume()` is called, then the `squid` engine resumes it.

**AC-5** — Given a persisted session with no `engine` field (pre-migration), when `ctx.agents.resume()` is called, then the `squid` engine resumes it (the missing field defaults to `'squid'`).

**AC-6** — Given a persisted session with `engine: 'codex'` in its header and no `codex` engine registered, when `ctx.agents.resume()` is called, then resume rejects with `'engine "codex" is not registered'`.

**AC-7** — Given a registered engine, when `ctx.agents.engines.get('squid')` is called, then it returns the engine's capability flags.

**AC-8** — Given two calls to `registerEngine` with the same name, then the second call throws `'engine "squid" is already registered'`.

**AC-9** — Given a session created before this change (no `engine` field on disk), when the application starts, then the session opens and resumes without error or migration.

**AC-10** — Given all existing tests, when the test suite runs after this change, then no test fails because of the engine registry.

## Contracts

### New types in `@squidharness/squid-agent`

```ts
/** Identifier for a registered engine. */
export type EngineId = string & { readonly __brand: unique symbol }
export const EngineId = brandString<EngineId>('EngineId')

/**
 * What one engine can do. The interface hides features whose flag is false.
 * All flags default to false for an external engine until its spec sets them.
 */
export interface EngineCapabilities {
  /** The engine can receive steering messages mid-turn. */
  readonly steer: boolean
  /** The engine can process image content in user messages. */
  readonly images: boolean
  /** The engine can fork (seed) a session into a child. */
  readonly fork: boolean
  /** The engine can compact old context in place. */
  readonly compaction: boolean
  /** The engine reports per-request token usage. */
  readonly usage: boolean
  /** The engine can list available models. */
  readonly models: boolean
  /** The engine streams assistant text token by token. */
  readonly streaming: boolean
}

/**
 * One named agent engine. Implements the same create/resume contract as the
 * current AgentFactory but is identified by name and declares its capabilities.
 */
export interface AgentEngine {
  /** Unique engine name. */
  readonly id: EngineId
  /** What this engine supports. */
  readonly capabilities: EngineCapabilities
  /** Create a new agent session. Same contract as AgentFactory.createAgent. */
  createAgent(ownerCtx: Context, options: CreateAgentOptions): Promise<AgentHandle>
  /** Resume a persisted agent session. Same contract as AgentFactory.resume. */
  resume(ownerCtx: Context, options: ResumeAgentOptions): Promise<AgentHandle>
}

/**
 * Engine sub-registry on ctx.agents. Handles engine lifecycle and lookup.
 */
export interface AgentEngineRegistry {
  /** Register a named engine. Returns a disposer that unregisters it. */
  register(engine: AgentEngine): () => void
  /** Look up a registered engine by id. */
  get(id: EngineId): AgentEngine | undefined
  /** All registered engine ids. */
  list(): EngineId[]
  /** The default engine id used when no engine is specified. */
  readonly defaultId: EngineId
}
```

### Changes to `CreateAgentOptions`

```ts
export interface CreateAgentOptions {
  // ... existing fields unchanged ...
  /** Engine to use; defaults to ctx.agents.engines.defaultId. */
  readonly engine?: EngineId
}
```

### Changes to `SessionHeader`

```ts
export interface SessionHeader {
  // ... existing fields unchanged ...
  /**
   * The engine that drives this session's agent. Absent in pre-migration
   * sessions, which default to 'squid' on resume.
   */
  readonly engine?: EngineId
}
```

### Changes to `AgentRegistry`

```ts
export class AgentRegistry extends Service {
  /** Engine sub-registry. */
  readonly engines: AgentEngineRegistry

  /**
   * @deprecated Use engines.register() instead.
   * Kept for backward compatibility during migration. When called, wraps
   * the factory as the 'squid' engine.
   */
  setFactory(factory: AgentFactory): () => void

  /**
   * Create: resolves engine from options.engine or the default, then
   * delegates to that engine's createAgent.
   */
  async create(options: CreateAgentOptions): Promise<AgentHandle>

  /**
   * Resume: reads engine from the persisted SessionHeader (defaulting to
   * 'squid' when absent), then delegates to that engine's resume.
   */
  async resume(options: ResumeAgentOptions): Promise<AgentHandle>
}
```

### Changes to `AgentLoop`

```ts
export class AgentLoop extends Service implements AgentEngine {
  readonly id = EngineId('squid')
  readonly capabilities: EngineCapabilities = {
    steer: true,
    images: true,
    fork: true,
    compaction: true,
    usage: true,
    models: true,
    streaming: true,
  }

  constructor(ctx: Context) {
    // Registers itself via ctx.agents.engines.register(this)
    // instead of ctx.agents.setFactory(this)
  }
}
```

## Design

### Engine resolution flow

```
ctx.agents.create(options)
  │
  ├─ options.engine given?
  │   yes → engines.get(options.engine)
  │   no  → engines.get(engines.defaultId)   // 'squid'
  │
  ├─ engine found?
  │   no  → reject: 'engine "X" is not registered'
  │   yes → engine.createAgent(ownerCtx, options)
  │           └─ injects engine id into session header

ctx.agents.resume(options)
  │
  ├─ read persisted session header
  │   header.engine present? → use it
  │   absent?                → default to 'squid'
  │
  ├─ engines.get(engineId)
  │   no  → reject: 'engine "X" is not registered'
  │   yes → engine.resume(ownerCtx, options)
```

### Where the engine id enters the header

The session store's `createSession` receives its header from the caller. Today `AgentLoop.createAgent` builds the header from `CreateAgentOptions.meta`. After this change it also sets `engine: this.id`. On resume, the engine id is already in the persisted header; `AgentLoop.resume` reads it and validates that it matches.

The `SessionHeader` schema validation (`validateSessionHeader` in `session/src/index.ts`) accepts the new optional `engine` field. Its `z.string().optional()` schema needs no migration: absent means `'squid'` at the resume call site, not inside the header validator.

### Backward compatibility

- **`setFactory`** is kept and deprecated. It wraps the caller as a `squid` engine and calls `engines.register`. A test calling `setFactory` still works. The `'an agent factory is already registered'` error becomes `'engine "squid" is already registered'` through delegation.
- **Persisted sessions without `engine`**: the resume path defaults to `'squid'` before engine lookup. No data migration is needed.
- **Tests**: 20 call sites in tests call `setFactory` with a mock factory. Those keep working through the wrapper. No test file changes in this spec.
- **ACP bridge** (`acp/session.ts`): calls `ctx.agents.create` and `ctx.agents.resume` with no engine field. The default engine handles them, so no change is needed.
- **Session controller** (`api/session-controller`): same as ACP.

### What does NOT change

- `SubagentProvider` and `ctx.subagents`. Subagents are one-shot tasks with a different lifecycle. Engines are persistent drivers.
- The `Agent` interface. An agent's public face is the same regardless of engine.
- `agent/created`, `agent/disposed` and all other events. They fire the same way.
- The tool pipeline. Tools are capabilities of a session scope, not of an engine.
- The LLM provider seam. An engine may use a provider (the `squid` engine uses `ctx.llm`), or may not (a Codex engine uses Codex's own model).

### Alternatives considered

- **Extend AgentFactory instead of replacing it**: the factory contract already matches what an engine needs (createAgent, resume), but the name and the single-slot design lead every reader to think there is one implementation. A new name and a registry communicate intent.
- **Multi-slot with string keys on AgentFactory**: mechanically the same as this design, but `EngineId` and `EngineCapabilities` carry more information, and the name "engine" matches the product vocabulary from the program plan.
- **Engine on meta instead of a header field**: meta is caller-supplied and snapshotted; a header field is authoritative for the session's lifetime and cannot be changed by a caller after creation.

## Risks and mitigations

- **Too many indirections**: the new registry adds one lookup to create/resume. The lookup is a `Map.get()`, which is negligible next to session and model setup.
- **Breaking mocks in tests**: `setFactory` keeps working, so test mocks do not break. When test mocks need to exercise a specific engine, they call `engines.register` directly.
- **Engine id collision**: the registry rejects duplicates at registration time, before any session is created.

## Rollout

1. Add `EngineId`, `EngineCapabilities`, `AgentEngine`, `AgentEngineRegistry` to `@squidharness/squid-agent`.
2. Add `engines` to `AgentRegistry`, route `create` and `resume` through it, deprecate `setFactory`.
3. Add `engine?: EngineId` to `SessionHeader` and its schema.
4. Register `AgentLoop` as `engines.register(this)` with `id: 'squid'` and all capability flags true.
5. Typecheck, test, verify.

## Implementation plan

| Step | What | Size |
| --- | --- | --- |
| 1 | Add types (`EngineId`, `EngineCapabilities`, `AgentEngine`, `AgentEngineRegistry`) to `packages/core/agent/src/` | S |
| 2 | Implement `AgentEngineRegistry` as a private class inside `AgentRegistry`, expose as `this.engines` | M |
| 3 | Route `create` and `resume` through the engine registry; wrap `setFactory` as `engines.register` | M |
| 4 | Add `engine?: EngineId` to `SessionHeader`, update `validateSessionHeader` | S |
| 5 | Change `AgentLoop` to implement `AgentEngine` and register through `engines.register` | S |
| 6 | Add unit tests for engine registry lifecycle, routing, missing engine, backward compat | M |
| 7 | Run typecheck, existing tests, documentation gates | S |

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | Unit: create without engine id → header has `engine: 'squid'` | ☐ |
| AC-2 | Unit: create with `engine: 'squid'` → same result | ☐ |
| AC-3 | Unit: create with unknown engine → rejects with named error | ☐ |
| AC-4 | Unit: resume persisted session with engine field → routes to engine | ☐ |
| AC-5 | Unit: resume persisted session without engine field → defaults to squid | ☐ |
| AC-6 | Unit: resume with unregistered engine → rejects with named error | ☐ |
| AC-7 | Unit: `engines.get('squid')` returns capabilities object | ☐ |
| AC-8 | Unit: duplicate `registerEngine` → throws | ☐ |
| AC-9 | Integration: existing persisted sessions open without error | ☐ |
| AC-10 | CI: full test suite green | ☐ |
