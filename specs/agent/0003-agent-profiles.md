# 0003 — Agent profiles, templates and access levels

| Field | Value |
| --- | --- |
| Status | draft |
| Area | agent, storage, preset, interaction, api |
| Owner | henriqqw |
| Created | 2026-12-23 |
| Parent | [0001 — Permanent agents program](0001-permanent-agents-program.md) (A2) |
| Depends on | [0002 — Engine registry](0002-engine-registry.md) (A1) |
| Related | [architecture](../../docs/architecture.md) |

## Problem

A user who wants a researcher, a developer and a reviewer creates a new Session each time. The model, preset, permissions, instructions and working directory are picked at every conversation start and cannot be recalled later. Nothing ties a set of Sessions to one role; the user carries context between conversations by hand.

The engine registry (spec 0002) lets Sessions name their engine, but nothing yet represents the permanent identity that owns those Sessions.

## Goals

- An `AgentProfile` record that stores name, avatar, role instructions, engine, model route, access level, folder grants, MCP server grants, budget limits and a preset reference.
- Five built-in templates (Research, Developer, Reviewer, QA, Coordinator) that the user can create from, edit and duplicate.
- Four access levels (Read only, Workspace, Autonomous, Full access) mapped to the existing sandbox mode and approval policy knobs.
- A profile store backed by `storage-domain` with CRUD, duplication and archival.
- A Session created from a profile inherits its resolved settings at creation time; editing a profile never changes the meaning of an already-running Session.
- A profile-free Session works exactly as today (AC-10 from spec 0001).

## Non-goals

- The agent creation page, agent page and navigation (spec A3 owns them).
- Inbox integration (spec A4).
- Memory association (spec D1).
- Channel membership (spec E1).

## Contracts

### AgentProfileId

A branded string that identifies a profile across its lifetime.

```ts
type AgentProfileId = Branded<'AgentProfileId'>
```

### AccessLevel

The four levels from the program plan, as a union. Each level maps to a `SandboxMode` and an `ApprovalPolicy`.

```ts
type AccessLevel = 'read-only' | 'workspace' | 'autonomous' | 'full'
```

| Level | SandboxMode | ApprovalPolicy | Description |
| --- | --- | --- | --- |
| `read-only` | `deny-writes` | `ask` | Read files, sandbox denies writes, asks when unsure |
| `workspace` | `workspace` | `ask` | Writes in its folders, sandboxed, asks to leave them |
| `autonomous` | `workspace` | `auto-review` | Writes in its folders, automatic review, denied actions ask |
| `full` | `off` | `auto` | No sandbox, does not ask |

### AgentTemplate

A template is a read-only profile shape with sensible defaults, used as the starting point for `createFromTemplate`.

```ts
interface AgentTemplate {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly defaultAccessLevel: AccessLevel
  readonly defaultModelClass: 'fast' | 'balanced' | 'strongest'
  readonly suggestedTools: readonly string[]
  readonly roleInstructions: string
  readonly deliverables: string
}
```

The five built-in templates: Research, Developer, Reviewer, QA, Coordinator, with defaults from the program plan table.

### AgentProfile

The durable record. Stored through `storage-domain`.

```ts
interface AgentProfile {
  readonly id: AgentProfileId
  readonly name: string
  readonly avatar?: string
  readonly role?: string
  readonly instructions?: string
  readonly engine: EngineId
  readonly modelRoute?: ModelRoute
  readonly accessLevel: AccessLevel
  readonly preset?: string
  readonly folders?: readonly string[]
  readonly mcpServers?: readonly string[]
  readonly budgetTokensPerRun?: number
  readonly budgetTokensPerDay?: number
  readonly templateId?: string
  readonly archived: boolean
  readonly createdAt: number
  readonly updatedAt: number
}
```

`ModelRoute` is an existing concept: it names a provider and model without coupling to a specific provider id. When omitted the deployment default applies.

### AgentProfileStore

The service that owns CRUD over profiles, exposed as `ctx.agentProfiles`.

```ts
interface AgentProfileStore {
  create(draft: AgentProfileDraft): Promise<AgentProfile>
  get(id: AgentProfileId): Promise<AgentProfile | undefined>
  update(id: AgentProfileId, patch: Partial<AgentProfileDraft>): Promise<AgentProfile>
  archive(id: AgentProfileId): Promise<void>
  unarchive(id: AgentProfileId): Promise<void>
  list(): Promise<readonly AgentProfile[]>
  duplicate(id: AgentProfileId, overrides?: Partial<AgentProfileDraft>): Promise<AgentProfile>
  resolve(id: AgentProfileId): Promise<ResolvedAgentComposition>
  readonly templates: readonly AgentTemplate[]
  createFromTemplate(templateId: string, overrides?: Partial<AgentProfileDraft>): Promise<AgentProfile>
}
```

`AgentProfileDraft` is `Omit<AgentProfile, 'id' | 'archived' | 'createdAt' | 'updatedAt'>`.

### ResolvedAgentComposition

The resolved bundle of options that the session-controller passes to `agents.create`.

```ts
interface ResolvedAgentComposition {
  readonly profile: AgentProfile
  readonly agentOptions: AgentOptions
  readonly meta: {
    readonly engine: string
    readonly agentPreset?: string
  }
  readonly sandboxMode: SandboxMode
  readonly approvalPolicy: ApprovalPolicy
}
```

### Session header

The existing `SessionHeader.agentPreset` stays. A new optional `agentProfile?: AgentProfileId` field records which profile created the Session. It is metadata only: the Session's composition is already frozen in its preset binding and permission events.

### Events

| Event | Payload | Mode |
| --- | --- | --- |
| `agent-profile/created` | `AgentProfile` | emit |
| `agent-profile/updated` | `{ id, patch, result }` | emit |
| `agent-profile/archived` | `{ id }` | emit |

## Acceptance criteria

- **AC-1** — Given a new installation, `ctx.agentProfiles.templates` returns five templates whose `id`, `defaultAccessLevel` and `defaultModelClass` match the program plan table.
- **AC-2** — Given a call to `createFromTemplate('developer')`, the returned profile has `accessLevel: 'workspace'` and `engine: DEFAULT_ENGINE_ID`, and a subsequent `get(id)` returns the same record.
- **AC-3** — Given a profile with `accessLevel: 'read-only'`, when `resolve(id)` is called, then `sandboxMode` is `'deny-writes'` and `approvalPolicy` is `'ask'`.
- **AC-4** — Given a profile with `accessLevel: 'full'`, when it is created, then a boolean `fullAccessAcknowledged` must be true in the draft, otherwise the call rejects.
- **AC-5** — Given a running Session created from a profile, when the profile's instructions are edited, then the running Session's system prompt does not change.
- **AC-6** — Given `duplicate(id)`, the returned profile has a new id, the same field values (except name gets a "(copy)" suffix and `archived` is false), and is independently editable.
- **AC-7** — Given a profile-free Session (no profile id in creation options), behavior is identical to the current product and no agent-profile code runs in the Session hot path.
- **AC-8** — Given `archive(id)`, the profile is excluded from `list()` but `get(id)` still returns it. Sessions created from it remain readable. `unarchive(id)` restores it to the list.
- **AC-9** — Given a fresh storage with no profiles, `list()` returns an empty array, `templates` returns five entries, and Session creation without a profile works unchanged.
- **AC-10** — Given `update(id, { accessLevel: 'full' })`, the call rejects unless `fullAccessAcknowledged` is true in the patch.

## Design

### Storage

One `storage-domain` table named `agent-profile` with `AgentProfileId` keys and `AgentProfile` values. The zod schema validates every write. The backend follows the deployment's configured storage route (JSON for desktop, SQLite when available).

### Profile → Session flow

1. The UI calls `agentProfiles.resolve(id)`.
2. `resolve` reads the profile, maps `accessLevel` to `sandboxMode` + `approvalPolicy`, resolves the `modelRoute` to concrete `AgentOptions` through `ctx.llm`, reads the `preset` reference, and returns a `ResolvedAgentComposition`.
3. The session-controller's `create` path receives the resolved composition and passes `meta.engine`, `meta.agentPreset` and `meta.agentProfile` to `agents.create`, which flows through to the `SessionHeader`.
4. The resolved sandbox mode and approval policy are written as Session events (`sandbox/mode` and `approval/policy`) in the Session's setup callback, so they are durable and replay correctly.
5. The profile's `instructions` enter the system prompt through a new, optional `agentProfileInstructions` variable that the system-prompt service reads from the Session's `agentProfile` metadata.

### Access level mapping

`resolveAccessLevel(level: AccessLevel)` is a pure function:

```ts
function resolveAccessLevel(level: AccessLevel): { sandboxMode: SandboxMode; approvalPolicy: ApprovalPolicy } {
  switch (level) {
    case 'read-only': return { sandboxMode: 'deny-writes', approvalPolicy: 'ask' }
    case 'workspace': return { sandboxMode: 'workspace', approvalPolicy: 'ask' }
    case 'autonomous': return { sandboxMode: 'workspace', approvalPolicy: 'auto-review' }
    case 'full': return { sandboxMode: 'off', approvalPolicy: 'auto' }
  }
}
```

The exact `SandboxMode` and `ApprovalPolicy` values are taken from `squid-sandbox-policy` and `squid-user-approval`, which already own these enums.

### Templates

Templates are code constants, not stored records. They ship inside the `agent-profile` package and are immutable. The UI reads `ctx.agentProfiles.templates` and builds the creation form from them. A template proposes a model *class* (fast, balanced, strongest), and the UI resolves it to a concrete provider and model from the user's configured providers, never a fixed vendor.

### Full access guard

Creating or updating a profile to `accessLevel: 'full'` requires `fullAccessAcknowledged: true` in the draft or patch. The store rejects the write otherwise. This is the data-layer gate; the UI shows a one-time acknowledgement dialog whose confirmation sets the flag. This prevents programmatic escalation without user awareness.

### Archival

Archiving soft-deletes the profile. `list()` skips archived profiles; `get()` still returns them so Sessions that reference them can display the name and role. `unarchive()` restores it.

### Backward compatibility

- `CreateAgentOptions.meta` gains an optional `agentProfile?: string` alongside the existing `agentPreset`.
- `SessionHeader` gains an optional `agentProfile?: string`.
- The session format codecs (v2 and v4) add `agentProfile` to their allowed optional fields.
- All new fields are optional. When absent, the Session was created without a profile, and no profile-related code runs in its hot path.

## Implementation plan

| Step | Description |
| --- | --- |
| 1 | Add `AgentProfileId` branded type to `packages/core/agent/src/engine.ts` (alongside `EngineId`) |
| 2 | Create `packages/agent/agent-profile/` package with types, templates, access level mapping and `AgentProfileStore` service backed by `storage-domain` |
| 3 | Add `agentProfile?: string` to `SessionHeader`, `CreateSessionOptions.meta`, `CreateAgentOptions.meta`, `ResumeAgentOptions` and the session format codecs |
| 4 | Add the `resolve` method that maps a profile to `ResolvedAgentComposition` |
| 5 | Wire `session-controller` to accept a profile id, call `resolve`, and pass the composition to `agents.create` |
| 6 | Add `agentProfileInstructions` system-prompt variable that reads from the Session's profile metadata |
| 7 | Add unit tests for the store, templates, access level mapping, resolve and the full-access guard |
| 8 | Run typecheck and existing tests |

## Verification

| Criterion | Method |
| --- | --- |
| AC-1 | Unit test reads `templates` and asserts the five entries |
| AC-2 | Unit test calls `createFromTemplate` and `get` |
| AC-3 | Unit test calls `resolve` with a read-only profile |
| AC-4 | Unit test asserts rejection without `fullAccessAcknowledged` |
| AC-5 | Integration: profile edit after Session creation does not change the Session's prompt |
| AC-6 | Unit test calls `duplicate` and verifies independence |
| AC-7 | Existing tests pass without profiles; new test confirms no profile code in the Session setup path when no profile is given |
| AC-8 | Unit test for archive/unarchive/list/get |
| AC-9 | Unit test with empty store |
| AC-10 | Unit test for update to full access |
