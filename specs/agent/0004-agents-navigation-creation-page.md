# 0004 — Agents navigation, creation page and agent page

| Field | Value |
| --- | --- |
| Status | draft |
| Area | client, agent, api |
| Owner | henriqqw |
| Created | 2026-12-23 |
| Parent | [0001 Permanent agents program](0001-permanent-agents-program.md) (A3) |
| Depends on | [0003 Agent profiles, templates and access levels](0003-agent-profiles.md) |

The backend stores agent profiles and resolves them into session composition. This spec adds the user-visible surface: the Agents entry in the left sidebar, the creation flow, the agent page and the agent settings.

## Problem

Agent profiles exist only as data records. The user cannot see, create, edit or interact with an agent. The left sidebar shows only workspaces and sessions; there is no entry point for agents.

## Goals

- An Agents section in the left sidebar that lists every active agent.
- A creation flow that starts from a template or a one-sentence description.
- An agent page with tabs for Chat, Activity, Memory (placeholder), Routines (placeholder) and Settings.
- Full CRUD: create, edit, duplicate, archive and delete an agent from the interface.
- Backward compatibility: users who never create an agent see no change.

## Non-goals

- Memory tab contents (spec D1).
- Routines tab contents (spec F1).
- Channels, tasks or multi-agent orchestration (spec E1).
- External engine selection (spec B1–B3).
- Inbox surface (spec A4).

## Design

### Left sidebar: Agents section

A new entry registers in `sidebar.panellist` with id `agents` and order 50 (above workspace entries, below any future Inbox). Its icon is a pixel-art agent glyph from the retro terminal identity system. When no agent exists, the section is hidden; a **New agent** action in `sidebar.footer.action` is always available.

Clicking the Agents entry opens the Agents panel in the `main` keyed slot. The panel lists active (non-archived) agents, each row showing:

- Pixel avatar (or first-letter fallback).
- Name and role (one line each, role truncated).
- Status glyph: idle (dot), running (spinner), stopped (dash), error (bang).
- Unread mark when the latest session has unread messages.

The list is sorted by last activity (most recent first). A search bar filters by name. The **+ New agent** button at the top opens the creation flow.

### Creation flow

The creation page has two entry points:

1. **From template**: a grid of the five built-in templates (Research, Developer, Reviewer, QA, Coordinator) plus a blank card. Each card shows the name, one-line description and default access level. Clicking one pre-fills the profile form.
2. **From description**: a text field where the user types one sentence. The user's default model drafts the profile fields from that sentence. The drafted values pre-fill the same form. This step is optional and can be skipped.

The profile form has five collapsible sections, all expanded on first create:

1. **Identity**: name (required), avatar picker (pixel grid or upload), role (one line), instructions (multiline, with a placeholder from the template).
2. **Engine and model**: engine picker (only `squid` for now, grayed-out slots for future engines), model picker from configured providers, with a "Test connection" button.
3. **Tools and resources**: project folders (directory picker), MCP servers (from configured list with checkboxes), browser toggle, suggested tools from the template shown as pre-checked.
4. **Access level**: four radio cards, each with the level name, one-sentence description from the program plan and the mapped permissions. Full access shows a one-time acknowledgement dialog before it can be selected.
5. **Review and create**: a summary card showing all choices. **Create agent** button. After creation, navigates to the new agent's page.

The form validates:
- Name is non-empty and unique among active agents.
- At least one model provider is configured and reachable.
- Full access is acknowledged when selected.

### Agent page

The agent page opens when an agent is selected from the Agents panel. It registers in the `main` keyed slot with key `agent:<profileId>`.

**Header**: pixel avatar, name, role, engine badge, access-level badge, status with elapsed time, **Stop** button (disabled when idle).

**Tabs**:

| Tab | Contents | Source |
| --- | --- | --- |
| Chat | Current session and session history list; new session button | Sessions filtered by `agentProfile` header field |
| Activity | Timeline of actions grouped by session: commands run, files changed, pages visited, tokens used, cost | Session log events |
| Memory | Placeholder: "Memory will be available after spec D1" | — |
| Routines | Placeholder: "Routines will be available after spec F1" | — |
| Settings | The same profile form from creation, with **Save**, **Duplicate**, **Archive** and **Delete** | AgentProfileStore via BFF |

#### Chat tab

The session list shows each session's first user message (truncated), creation date and status glyph. Clicking a session opens it in the conversation area (the existing conversation surface, with the agent's profile id in the session header). The **New session** button creates a session with the agent's resolved composition (engine, preset, access level) and navigates to it.

When a session belongs to an agent, the conversation header shows the agent's avatar and name instead of the generic session identity.

#### Activity tab

Grouped by session, most recent first. Each session section is collapsible and shows:
- Duration and total tokens.
- A list of tool calls with name, target and result status (success/error).
- File changes with path and diff stat.
- Cost estimate based on the session's model pricing.

The activity tab reads only from the session log and computes no new state. It is a read-only projection.

#### Settings tab

The profile form from creation, pre-filled with current values. Changes are not applied to running sessions; a notice reads: "Changes apply from the next session. Running sessions keep their current settings."

**Save** calls `AgentProfileStore.update` through the BFF. **Duplicate** calls `AgentProfileStore.duplicate` and navigates to the new agent's settings. **Archive** moves the agent to an archived state; its sessions become read-only. **Delete** shows a confirmation dialog naming the agent and the number of sessions that will become orphaned (not deleted), then calls `archive` followed by a permanent deletion after the user confirms a second time.

### BFF endpoints

The session-controller BFF gains an `agents` namespace:

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/agents` | — | `AgentProfile[]` (non-archived) |
| GET | `/agents/:id` | — | `AgentProfile` |
| POST | `/agents` | `AgentProfileDraft` | `AgentProfile` |
| PATCH | `/agents/:id` | `Partial<AgentProfileDraft>` | `AgentProfile` |
| POST | `/agents/:id/archive` | — | `void` |
| POST | `/agents/:id/unarchive` | — | `void` |
| POST | `/agents/:id/duplicate` | `Partial<AgentProfileDraft>?` | `AgentProfile` |
| GET | `/agents/templates` | — | `AgentTemplate[]` |
| POST | `/agents/from-template` | `{ templateId, overrides? }` | `AgentProfile` |

All endpoints call the `AgentProfileStore` service on the host context. The store is registered as a Cordis service so the BFF resolves it from `ctx`.

### Client package

A new `packages/client/ui-agents/` package with:

- `AgentsPanelIcon.tsx` — the `sidebar.panellist` registration.
- `AgentsPanel.tsx` — the `main` keyed-slot panel listing agents.
- `AgentPage.tsx` — the agent page with header and tabs.
- `AgentCreateFlow.tsx` — the creation flow (template grid + profile form).
- `AgentProfileForm.tsx` — the five-section form, reused by create and settings.
- `AgentChatTab.tsx`, `AgentActivityTab.tsx`, `AgentSettingsTab.tsx` — tab contents.
- `AgentMemoryPlaceholder.tsx`, `AgentRoutinesPlaceholder.tsx` — placeholder tabs.

The package registers through `ctx.slots.inject` as a standard client plugin. It depends on `@squidharness/squid-agent` for types and on the BFF client for API calls.

### Session integration

When creating a session from an agent, the client passes the profile id to `ensureSession` (the `agentProfileId` parameter added in spec 0003). The session-controller resolves the composition and writes `agentProfile` into the session header.

The conversation header checks the `agentProfile` field on the session header. When present, it queries the agent profile from the BFF cache and shows the agent's avatar and name. When the profile is not found (deleted agent), it falls back to the default session header.

## Acceptance criteria

- **AC-1** — When no agent exists, the Agents sidebar entry is hidden; `sidebar.footer.action` still shows "New agent".
- **AC-2** — Creating an agent from the Developer template pre-fills name "Developer", access "Workspace", and the template's suggested tools.
- **AC-3** — After creation, the agent appears in the Agents panel and the agent page opens.
- **AC-4** — Starting a new session from the agent's Chat tab produces a session whose header contains the agent's profile id, engine and preset.
- **AC-5** — The conversation header shows the agent's avatar and name for sessions belonging to that agent.
- **AC-6** — Editing an agent's instructions in Settings and saving does not affect a running session.
- **AC-7** — Archiving an agent removes it from the Agents panel; its sessions remain readable.
- **AC-8** — Duplicating an agent creates a new agent with "(copy)" appended to the name and navigates to its settings.
- **AC-9** — The full access acknowledgement dialog appears exactly once per agent when selecting the Full access level.
- **AC-10** — A user who creates no agent sees no change in the sidebar or conversation flow.

## Implementation steps

1. Create `packages/client/ui-agents/` with package.json, tsconfig.json and entry point.
2. Register the `sidebar.panellist` entry and the `main` keyed-slot panel.
3. Implement `AgentsPanel.tsx` with the agent list, search and "New agent" button.
4. Implement `AgentCreateFlow.tsx` with template grid and profile form.
5. Implement `AgentProfileForm.tsx` with the five collapsible sections.
6. Add BFF endpoints in `session-controller` for the agents namespace.
7. Implement `AgentPage.tsx` with header, tabs and the Chat/Activity/Settings tabs.
8. Wire session creation from the Chat tab through `ensureSession` with `agentProfileId`.
9. Update the conversation header to show agent identity when `agentProfile` is present.
10. Add the agent page to the preset composition so the bundle includes it.
11. Run typecheck, existing tests, and manual verification in the browser.

## Risks

- **Large surface area.** This is the largest spec in milestone A. Each tab is a separate component, and the creation flow has significant form logic. Splitting into sub-PRs (sidebar + list, creation flow, agent page, BFF endpoints) is recommended.
- **Template-from-description needs a model call.** The first version can ship without the description-to-profile feature, using only template selection and blank creation. The model-drafted profile is a refinement.
- **Activity tab performance.** Reading all tool calls from the session log for a long-running agent could be slow. Pagination and lazy loading are needed from the start.
