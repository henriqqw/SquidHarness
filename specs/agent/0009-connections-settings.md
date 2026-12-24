# 0009 — B4: Connections settings for agent programs and MCP servers

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | A3 (0004 agents navigation) |
| Area | client, api, mcp, engine |
| Size | M |

## Problem

The engine registry (spec 0002) and the three engine adapters (specs 0006-0008) exist in the host but are invisible to the user. There is no way to see which agent programs are installed, whether they can connect, or what version they report. MCP servers are configured through JSON patch files and have no settings page: the user cannot add, remove, test or assign them to agents without editing YAML. The Models page covers model providers but not the other two connection types (agent programs and MCP servers), so the user cannot manage all external dependencies in one place.

## Goal

A single Connections area in Settings with three sections: **Model providers** (the existing Models page, moved), **Agent programs** (one card per registered engine that is not the built-in `squid` engine) and **MCP servers** (the servers currently loaded through `mcp-client`). Each section shows status, allows testing the connection, and links problems to a next step.

## Design

### Navigation

Settings gains a **Connections** entry that replaces the current **Models** entry. The page has three collapsible sections.

### Agent programs section

One card per engine from `ctx.agents.engines.list()`, excluding `squid`. Each card shows:

| Field | Source |
| --- | --- |
| Name | Engine id (`codex`, `claude-code`, `acp`) |
| Display label | A static map in the client package |
| Status | `ready`, `not-installed`, `needs-key`, `error` |
| Version | Returned by a new `probe()` method on `AgentEngine` |
| Last checked | Timestamp of the latest probe |

**Test** runs `probe()` and updates the card. The card links to the program's setup documentation (a static URL per engine).

### Engine probe

`AgentEngineRegistry` gains:

```ts
interface AgentEngineRegistry {
  // existing
  register(engine: AgentEngine): () => void
  get(id: EngineId): AgentEngine | undefined
  list(): EngineId[]
  readonly defaultId: EngineId
  // new
  probe(id: EngineId): Promise<EngineProbeResult>
}

interface EngineProbeResult {
  readonly status: 'ready' | 'not-installed' | 'needs-key' | 'error'
  readonly version?: string
  readonly message?: string
}
```

Each engine implements an optional `probe(): Promise<EngineProbeResult>` method. If the engine does not implement it, the registry returns `{ status: 'ready' }` (the engine is loaded, so it registered). The three external engines implement probe:

- **Codex**: spawns `codex --version`, parses output, checks for auth.
- **Claude Code**: spawns `claude --version`, parses output, checks for auth.
- **ACP**: returns `ready` with no version (ACP is a protocol, not one program; version comes per-session from `initialize`).

### MCP servers section

One card per MCP server currently configured. Each card shows:

| Field | Source |
| --- | --- |
| Name | The server's configured name |
| Transport | `stdio` or `streamable-http` |
| Status | `connected`, `connecting`, `error`, `stopped` |
| Tools | Count of tools the server advertises |
| Agents | Which agent profiles reference this server |

**Test** reconnects the server and re-fetches its tool list. **Remove** removes the server from the workspace config (with confirmation). **Add MCP server** opens a form for name, transport type, command/URL, args and env.

### BFF endpoints

New namespace `connections` on the BFF:

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `connections/engines` | — | `EngineCard[]` |
| POST | `connections/engines/:id/probe` | — | `EngineProbeResult` |
| GET | `connections/mcp-servers` | — | `McpServerCard[]` |
| POST | `connections/mcp-servers/:name/test` | — | `McpTestResult` |
| POST | `connections/mcp-servers` | `McpServerConfig` | `McpServerCard` |
| DELETE | `connections/mcp-servers/:name` | — | `void` |

### Client package

A new `@squidharness/squid-client-ui-settings-connections-v2` package (the existing `ui-settings-connectors` stays for GitHub; this is a separate section). Contains:

- `ConnectionsSection.tsx` — the three-section page
- `EngineProgramCard.tsx` — one card per engine
- `McpServerCard.tsx` — one card per MCP server
- `AddMcpServerDialog.tsx` — form for adding a server
- `connections-controller.ts` — BFF calls and local state
- `locales.ts` — locale keys

The existing Models section component is imported and rendered as the first section, so the Models page is not duplicated.

## Implementation steps

1. Add `probe()` to `AgentEngineRegistry` interface and `EngineRegistryImpl`, with the default fallback.
2. Implement `probe()` on `CodexEngine`, `ClaudeCodeEngine` and `AcpEngine`.
3. Create BFF controller `packages/api/connections-controller/` with the engine and MCP server endpoints.
4. Create client package `packages/client/ui-settings-connections-v2/` with the three-section page.
5. Register the new settings section in the web-app bundle, adding a Connections entry to Settings navigation.
6. Typecheck both host and client configs.
7. Run tests.

## Acceptance criteria

- AC-1 — The Connections page lists the `codex`, `claude-code` and `acp` engines with their status.
- AC-2 — Pressing Test on an engine card updates its status and version.
- AC-3 — MCP servers configured in the workspace appear with their tool count and connection status.
- AC-4 — Add MCP server creates a working server entry that appears on the page.
- AC-5 — Remove MCP server removes the entry after confirmation.
- AC-6 — The existing Models section renders inside Connections without duplication.
- AC-7 — An engine that is not installed shows `not-installed` and a link to setup docs.
