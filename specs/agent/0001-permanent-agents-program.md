# 0001 — Permanent agents: program plan

| Field | Value |
| --- | --- |
| Status | draft |
| Area | agent (new), core, subagent, llm, storage, client, api |
| Owner | henriqqw |
| Created | 2026-12-23 |
| Related | [architecture](../../docs/architecture.md), [Agent Teams](../../docs/subsystems/agent-team.md), [privacy/0002](../privacy/0002-user-data-privacy-by-default.md), [client/0005 retro terminal identity](../client/0005-retro-terminal-identity.md), [client/0014 multi-pane split view](../client/0014-multi-pane-split-view.md), [multimodal/0001 vision, browser, desktop](../multimodal/0001-vision-browser-desktop.md) |

This is the program plan. It fixes the product model, the shared rules and the order of work. Each row of the [implementation plan](#implementation-plan) gets its own spec, with its own approval, before its code starts.

## Problem

SQUID is organized around Sessions. A user who wants a researcher, a developer and a reviewer has to set up a new conversation each time, choose the model, preset and permissions again, and carry results between conversations by hand. Nothing an agent learned in one Session reaches the next one.

The parts exist but do not form one product. Codex, Claude Code and ACP agents run only as one-shot subagents that return final text, refuse approvals and cannot continue. Agent Teams lives inside one Lead Session and is not in a shipped bundle. Browser use needs a source checkout and a patch file, and it drives a different browser from the one in the Sidebar. MCP servers have no settings page. Agent commands use PowerShell on Windows, while WSL is available only in the user's own terminal. Webhook calls are lost in a crash, and a workflow cannot continue after a restart.

## Goals

- **Permanent agents**: a named agent with a role, instructions, model, tools, access level, folders and memory, which owns many Sessions.
- **Specialists by template**: Research, Developer, Reviewer, QA and Coordinator, each editable and duplicable.
- **Any engine**: SQUID's own loop with any configured model provider, or an external agent program (Codex, Claude Code, any ACP agent) with streaming, continuation and human approval.
- **Real access to the machine**: files, shell and terminals on Windows, in a WSL distribution, on macOS or on Linux, with an access level per agent that goes up to Full access.
- **One browser** that the user sees and the agent controls, with sign-ins that persist and a clear handover between the two.
- **Teams**: channels where several agents share a goal, split tasks, work in separate worktrees and review each other.
- **Long-term memory** that the user can read, edit and delete.
- **Unattended work**: routines and workflows that survive a restart, with budgets and a record of each run.
- **One place to answer**: an Inbox with everything that waits for the user.

## Non-goals

- A SQUID cloud, central accounts, a hosted relay or telemetry. Everything runs on the user's machine.
- Copying OpenBot. It is a product reference only: its PolyForm Noncommercial license is incompatible with this MIT repository, so no code, text or asset comes from it.
- CRM, payments, a plugin marketplace, native mobile applications and messaging apps. Messaging and remote access can follow as separate programs.
- Removing plain Sessions. A user who never creates an agent keeps today's product unchanged.

## Product model

| Concept | Meaning | Relation |
| --- | --- | --- |
| **Agent** | A permanent identity: name, avatar, role, instructions, engine, access, tools, folders, memory, budget | Owns many Sessions |
| **Engine** | What runs the agent's turns: SQUID with a model route, or an external agent program | One per agent; a Session keeps the engine it started with |
| **Session** | One conversation and its durable log, as today | Belongs to no agent or one agent |
| **Project** | Today's Workspace: a folder and its repository | Shared by agents, Sessions and channels |
| **Channel** | A shared conversation with a goal, members and a task board | Has many agents; each member works in its own Session |
| **Task** | A unit of work with an owner, state, blockers and expected result | Belongs to a channel |
| **Routine** | A trigger plus an instruction for an agent or a channel | Each run is a recorded Session or channel task |
| **Memory** | One short fact with a scope and a source | Belongs to an agent, a project or the user |

An engine is not a model provider. OpenAI, Anthropic, Google, OpenRouter, DeepSeek and any OpenAI-compatible or Anthropic-compatible endpoint are **providers** for the SQUID engine, and `llm-pi-ai` already covers them. Codex, Claude Code and ACP programs are **engines** with their own loop, tools and sign-in. The interface shows both in one picker, in two labelled groups.

## User-visible behavior

### Navigation

The left Sidebar gains four entries above the existing Workspace list: **Inbox**, **Agents**, **Channels** and **Routines**. Agents lists each agent with its avatar, a status glyph and unread mark. The center stays the conversation area with tabs and split panes. The right Sidebar keeps Files, Source Control, Terminal, Browser and Preview, and follows the focused pane: focusing the QA agent shows the QA agent's browser and terminal.

```text
┌ SQUID ─────────┬ # checkout-fix ───────────────────────────────┬ Browser · QA ───────┐
│ Inbox        2 │ Goal: fix the double charge          [Pause]  │ localhost:3000/cart │
│ AGENTS         │                                               │ QA is in control    │
│  ⣾ Dev         │ you     fix the double charge on retry        │ [Take control]      │
│  ! QA          │ lead    → Dev: fix   → QA: verify             │ ┌─────────────────┐ │
│  • Research    │ dev     patch ready in dev/checkout-fix       │ │  live page      │ │
│  ◷ Critic      │ critic  2 findings, 1 blocking        [Diff]  │ │                 │ │
│ CHANNELS       │                                               │ └─────────────────┘ │
│  # checkout-fix│ TASKS  done 1 · running 1 · waiting 1         │ Files Git Term Brow │
│ PROJECTS       │ ───────────────────────────────────────────── │                     │
│  shop          │ > message, @agent or /command                 │                     │
└────────────────┴───────────────────────────────────────────────┴─────────────────────┘
```

### Inbox

Inbox is the answer to "what needs me?". It has two groups: **Waiting for you** (approvals, questions, plan reviews, browser takeovers, budget stops) and **Finished** (results, failures, routine reports). Each row names the agent, the project and the one action it needs, and can be answered in place. The same item stays in its conversation; answering in either place settles both. The badge counts only what waits.

### Creating an agent

**New agent** offers a template or one sentence describing the job, from which the user's default model drafts the profile. A single page then shows the full profile with sensible values, so the user can create at once or adjust:

1. **Identity**: name, pixel avatar, role, instructions.
2. **Runs on**: engine and model, with a connection check and a clear state (ready, needs a key, not installed).
3. **Can use**: project folders, environment (this computer or a WSL distribution), browser, MCP servers, skills.
4. **Access**: the four levels below, described by what they allow.
5. **Try it**: one test message before saving.

### Agent page

The header has the avatar, status, engine, access level and **Stop**. Tabs: **Chat** (current Session and history), **Activity** (what it did, by run: commands, files, pages, cost), **Memory**, **Routines** and **Settings**. Changing instructions or tools applies from the next Session; the page says so beside the Save button. Deleting an agent keeps its Sessions as read-only history unless the user also deletes them.

### Agent templates

| Template | Does | Default access | Tools | Must deliver |
| --- | --- | --- | --- | --- |
| **Research** | Finds, reads and compares sources | Read only | Web search and fetch, browser, files (read) | Brief with sources, confidence and open questions |
| **Developer** | Plans, edits, tests, opens the PR | Workspace | Files, shell, terminal, Git, LSP, GitHub | Diff in its own worktree, checks run and their output |
| **Reviewer** | Criticizes a plan, diff or text; never edits it | Read only | Files, Git, LSP, read-only shell | Findings with severity, location and a failing example |
| **QA** | Runs the product and tries to break it | Workspace, test files | Browser, shell, terminal, desktop (optional) | Steps, expected and actual result, screenshot, verdict |
| **Coordinator** | Turns a goal into tasks, assigns and combines | Read only | Channel and task tools | Plan, assignments, final summary |

A template proposes a model by class (fast, balanced, strongest) from what the user configured, never a fixed vendor. When two providers are available, the Reviewer template suggests a different one from the Developer's, because a second model is less likely to repeat the first one's mistake.

### Access levels

| Level | Files | Shell | When it is unsure |
| --- | --- | --- | --- |
| **Read only** | Read | Sandbox denies writes | Asks |
| **Workspace** (default) | Writes in its folders | Sandboxed to its folders | Asks to leave them |
| **Autonomous** | Writes in its folders | Runs with automatic review | A denied action asks the user |
| **Full access** | Everything the user account can do, WSL included | No sandbox | Does not ask |

Levels map to the existing permission presets, so there is one permission system. Full access is a permanent choice for one agent after one acknowledgement that names the consequences; it never becomes the default for new agents. In every level the user keeps **Stop**, **Stop all agents**, budgets and the Activity record. SQUID's own outward actions (open a PR, call an MCP tool marked as writing, send a webhook) have a separate **Ask before publishing** switch, on by default. The switch cannot see what an arbitrary shell command publishes in Full access, and its help text says so.

### Browser

Each agent has one browser with a persistent profile, separate from the user's own browser. The right Sidebar shows it live. While the agent works, the frame reads **QA is in control** and highlights the element it acts on. **Take control** pauses the agent's browser tools and gives the user mouse and keyboard; **Give back** resumes with a fresh page snapshot. A sign-in page or a CAPTCHA creates a takeover item in the Inbox. What the user types during a takeover is not logged and does not reach the model. Attaching to the user's real Chrome stays available as an explicit, per-agent option.

### Channels and tasks

- A message goes to the agents it mentions; else to the owner of the task it replies to; else, with one open task, to that task's owner; else to the Coordinator, which decides with a model. The channel shows why each agent got the message, so a wrong choice is visible and can be corrected.
- Members see the channel goal, a summary, recent messages and their own task. They do not see each other's reasoning or tool traffic.
- Tasks appear as a board: waiting, running, in review, done. A task card links the Session, the diff, the checks and the cost.
- A writing task gets its own worktree and branch. Merging is an explicit step, by the user or by an agent allowed to do it; a conflict creates a task, never a silent overwrite.
- The default **Build** recipe is: Research (optional) → plan approved by the user → Developer → automatic checks → Reviewer → QA → PR. A blocking finding returns the task to the Developer, at most three rounds, then the user decides.

### Memory

The Memory tab lists facts with scope, source and date; each can be edited, pinned, moved or deleted. A chat shows a small **Remembered** row with Undo when something is saved. **Review conversations for memories** is off by default; its switch states which model it uses and its cost to date.

### Routines

A routine has a trigger (time, webhook, GitHub event, another run finishing, or manual), an instruction, a target and limits. Its page shows the next run, and for each past run its state, duration, cost and Session. **Run now** and **Pause** are always visible. Routines run only while SQUID runs; Desktop offers **Start with the computer** and **Keep running in the tray**, both off by default, and a missed run says that it was missed and why.

### Connections

Settings gains one **Connections** area: **Model providers** (today's Models page), **Agent programs** (Codex, Claude Code, ACP agents: installed version, sign-in state, Test), **MCP servers** (add, test, see tools, choose agents) and **Browser** (install Chromium with one click, clear a profile).

### UX rules for every surface

- State is never color alone: the glyphs of [client/0005](../client/0005-retro-terminal-identity.md) carry it, and signal red stays reserved for primary actions, selection and critical states.
- Every running thing shows who runs it, on what, for how long, at what cost, and how to stop it.
- Every surface has designed empty, loading, offline, needs-setup and failed states. An error names the cause and one next step.
- Simple first: an agent works after choosing a template and a model. Advanced fields stay folded.
- Everything is reachable by keyboard and the command palette, with accessible names from the locale dictionaries.
- Below 720 px one pane shows at a time, and Inbox, chat and Stop work completely.

## Shared rules

1. **Plugins, not a second application.** Every part mounts through Cordis. The loop changes only where a child spec says so.
2. **The log stays the source of truth.** A SQUID-engine request stays fully reconstructable. For an external engine SQUID cannot see the program's internal prompt, so the guarantee is smaller and explicit: everything SQUID sent, everything the program reported, its version and its native session id are logged. The Session header names the engine, and the interface marks such Sessions as **External**.
3. **One path for SQUID tools.** External engines receive memory, channel, browser and other SQUID tools through a loopback MCP server that calls `ctx.tools`, so guards, approvals and logging apply. An external program's own tools run under its own sandbox; SQUID maps the access level to that program's settings and shows its approval requests, but SQUID guards do not cover them.
4. **Agents do not grant themselves access.** Engine, access level, folders, MCP servers and budget change only through the user interface or an approval.
5. **Outside text is data.** Web pages, webhook bodies, MCP results and channel messages from other agents are labelled with their source and cannot change access. An agent that reads the open web and also has Full access gets a warning at setup.
6. **Sign-in belongs to the vendor.** SQUID never reads, stores or transports an external program's login tokens.
7. **Nothing leaves the machine without the user's configuration.** Each new destination is documented in [privacy](../../docs/privacy.md) in the same change.
8. **Bounded by default.** Limits on concurrent agents, delegation depth, review rounds, tokens and time per run are validated `Config` fields. Reaching a limit pauses and asks; it does not discard work.

## Acceptance criteria

- **AC-1** — Given a new installation with one model provider, when the user creates an agent from the Developer template, then it answers in chat without editing a file, and after a restart it keeps its name, instructions, access, Sessions and memory.
- **AC-2** — Given agents on the SQUID, Codex, Claude Code and ACP engines, when each runs a turn, then its text streams, its approval request can be answered in the Inbox, **Stop** ends it, and a second message continues the same conversation after a restart.
- **AC-3** — Given a Session whose engine is no longer installed, when it is opened, then its history is readable, sending is blocked with the reason, and no other engine takes over.
- **AC-4** — Given a Windows host with a WSL distribution, when an agent uses that environment, then its files, shell, terminal and Git all act inside the distribution.
- **AC-5** — Given an agent using its browser, when the user takes control, signs in and gives back, then the agent continues on the signed-in page and no typed text is in the log or in a model request.
- **AC-6** — Given a fact saved in one Session, when a new Session of that agent needs it, then the agent can use it, the log records that it reached the model, and after deletion no later request contains it.
- **AC-7** — Given a channel with a Developer, Reviewer and QA, when the user states a goal, then tasks are assigned, the Developer works in a separate worktree, a blocking finding returns the task, and the loop stops at its limit with a question to the user.
- **AC-8** — Given a routine whose trigger arrives twice, when the host stops during the run and starts again, then one run exists, it is marked interrupted, and it continues or asks according to its setting instead of silently repeating.
- **AC-9** — Given any number of working agents, when the user presses **Stop all agents**, then no new turn, tool call or run starts, and child processes end or are reported as still running.
- **AC-10** — Given a user who creates no agent, when they use Sessions, presets and subagents, then behavior and recorded snapshots do not change.

## Contracts

New capabilities. Names are proposals that the child specs settle.

| Capability | Service | Durable data |
| --- | --- | --- |
| Engines | `ctx.agentEngines`: `register(engine)`, `list()`, `probe(id)`; an engine provides `create`, `resume` and its capability flags | Engine id in the Session header; external binding event |
| Agents | `ctx.agentProfiles`: create, update, archive, resolve a profile into creation options | Profile records through `storage-domain`; profile id and revision in the Session |
| Memory | `ctx.memory`: search, save, update, forget; tools `memory_search`, `memory_save`, `memory_forget` | Records with scope, source and state; a Session event for memory that enters a request |
| Channels | `ctx.channels`: post, route, assign, complete | Channel log, membership, task graph |
| Automation | `ctx.automation`: accept an event, claim, record, retry | Event queue, runs, attempts, workflow step results |
| Environments | A `wsl` provider set for the existing filesystem, subprocess and sandbox capabilities | Environment id on the profile and Session |
| Browser | `ctx.agentBrowser`: open, act, snapshot, take over, give back | Browser profile folder; takeover events without typed text |
| Attention | `ctx.attention`: one projection over approvals, questions, takeovers and stops | Derived from the owning logs |

- **Session log.** New required events and header fields go through the persistence-type review; a new reader-visible meaning bumps `SESSION_FORMAT_VERSION` only under the existing rule. Sessions without the new fields read as SQUID-engine Sessions with no agent.
- **Remote.** The BFF gains `agents`, `engines`, `memory`, `channels`, `automation`, `browser` and `attention` namespaces. Lists send changes, not whole views, which removes the current Agent Teams broadcast limit.
- **SDK.** TypeScript and Python SDKs can select an agent by id; their expected outputs change in the same pull request.

## Design

### Engines

`AgentRegistry` accepts one `AgentFactory`, which `agent-loop` registers. A new `agent-engines` package takes that seat, and `agent-loop` becomes the `squid` engine. Creation picks the engine from the request, resume picks it from the Session header, and a missing engine fails loudly. `subagent-codex`, `subagent-claude-code` and `subagent-acp` keep their one-shot role; their protocol code moves to shared libraries that the engines reuse, so there is one Codex client, not two.

An external engine implements the existing `Agent` interface: inbox, status, `cancel`, `whenIdle`. Its adapter turns program events into the same durable turn, message and tool events the interface already renders, and maps approval requests to `ctx.approval`. Capability flags (steer, images, fork, compaction, usage, model list) let the interface hide what a program lacks. Codex comes first, because its app-server protocol has thread resume and approval requests and the repository already tests against it. ACP comes last of the three: it reaches the most programs, but each program needs its own compatibility record.

### Agents, memory and channels

A profile references an agent preset for its plugin set and adds identity, engine, access, grants and budgets on top, so presets remain the only composition mechanism. The resolved profile is copied into the Session at creation; editing an agent never changes the meaning of an old log.

Memory needs text search, which `storage-domain` does not offer, so it gets a SQLite provider with full-text search. Pinned facts enter the context at Session start within a fixed budget; the rest arrive through `memory_search`. Embeddings are not in the first version. Secrets are masked before saving, and a fact that comes from outside text is saved as a proposal the user accepts.

A channel has its own log instead of living in a Lead Session, which removes the single point of failure of Agent Teams. Its task graph, revisions and write-scope warnings are reused from there. Each member has a separate Session per channel. When channels ship, Agent Teams is retired through an upgrade guide.

### Environments and browser

The SSH group already pairs filesystem, subprocess and sandbox providers for one remote host. The WSL environment follows that model through `wsl.exe`, with one owner for path translation. The Playwright runtime moves from experimental to product use; the Host owns the Chromium process and sends frames to the client, so Web and Desktop show the same browser and the iframe limits do not apply. The existing Sidebar browser stays for the user's own browsing.

### Automation

An event is stored before it is acknowledged and carries a deduplication key. A run is claimed with a lease, retried with a delay up to a limit, and then marked failed in the Inbox. Delivery is at least once; an agent's side effects cannot be made exactly once, so a run interrupted after its first writing tool call asks by default instead of starting over. Workflows store each completed step result and reuse it when they continue. `schedule` stays the clock and becomes one trigger source.

### Alternatives considered

- **Adopt OpenBot's structure** (a central service over external programs): rejected. It gives up replaceable parts and the full request log, and its license forbids reuse here.
- **External programs only as subagents**: rejected. The user cannot talk to them, continue them or approve their actions.
- **Channels inside a Lead Session**: rejected. The channel would end with its lead and could not outlive a model or engine change.
- **Build everything before release**: rejected. Each milestone below is useful alone.

## Risks and mitigations

- **Vendor sign-in terms.** Anthropic asks developers of products built on its Agent SDK to use API keys and does not allow offering Claude.ai login in them ([Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance)). Google states that third-party software using Gemini CLI OAuth to reach its services violates its terms ([Gemini CLI terms](https://www.geminicli.com/docs/resources/tos-privacy)). Claude and Gemini therefore start with API keys, and other programs are checked one by one before their engine ships.
- **Full access plus web content.** A page can try to instruct an agent. Research defaults to Read only, outside text keeps its source label, and setup warns about the combination. This lowers the risk and does not remove it.
- **Protocol changes in external programs.** Versions are pinned and tested, `probe` reports an unverified version, and an unknown request is refused, not guessed.
- **Cost growth with several agents.** Budgets per run, agent and channel; a review-round limit; routing by rule before routing by model; cost visible on each task.
- **Edits colliding.** One worktree per writing task and an explicit merge.
- **Wrong or hostile memories.** Source on every fact, proposals for outside text, Undo, and a full list the user controls.
- **Too much at once.** Milestones ship in order, and a later one starts only after the exit test of the one it depends on.

## Rollout

New parts ship in an **Agents** bundle, switched off, then on by default for Web and Desktop after milestone B. Headless, SDK and ACP profiles do not change. Agent Teams stays available until channels replace it. Each stored format gets a version and a migration from its first release, because `storage-domain` has none today.

## Implementation plan

Sizes are relative: S, M, L.

| Milestone | Child spec | Size | Depends on |
| --- | --- | --- | --- |
| **A. First useful agent** | A1 Engine registry with the `squid` engine only | M | — |
| | A2 Agent profiles, templates and access levels | L | A1 |
| | A3 Agents navigation, creation page and agent page | L | A2 |
| | A4 Inbox and **Stop all agents** | M | A2 |
| **B. Every engine** | B1 Codex engine and the loopback tool server | L | A1 |
| | B2 Claude Code engine | M | B1 |
| | B3 ACP engine with a compatibility list | L | B1 |
| | B4 Connections: agent programs and MCP servers | M | A3 |
| **C. Hands** | C1 WSL environment | L | A2 |
| | C2 Shared browser with takeover | L | A4 |
| **D. Memory** | D1 Memory store, tools and tab | M | A2 |
| | D2 Optional conversation review | S | D1 |
| **E. Teams** | E1 Channels, routing and task board | L | A4 |
| | E2 Worktree per task, merge step and **Build** recipe | L | E1 |
| **F. Unattended** | F1 Durable event queue and routines | L | A4 |
| | F2 Workflows that continue after a restart | M | F1 |
| | F3 Tray, start with the computer, webhooks and GitHub triggers | M | F1 |

B, C and D are independent after A and can run in parallel. Exit test for A: the owner uses Research, Developer and Reviewer agents for a week of real work instead of plain Sessions. Exit test for E: a real issue in this repository goes from goal to pull request through the **Build** recipe.

### Decisions the owner makes before approval

1. **Order.** Recommended: agents on SQUID's own engine first (A), then external programs (B), because A is useful alone and tests the interface without protocol risk.
2. **Default access.** Recommended: Workspace for new agents, Full access chosen per agent.
3. **Claude and Gemini.** Recommended: API key only, until each vendor's terms are confirmed for subscription use.
4. **Merging.** Recommended: the user approves each merge; an agent may be allowed per project later.

## Verification

Each criterion is proven by the child specs that own it; this table closes when all of them do.

| Criterion | Owning child specs | Verified |
| --- | --- | --- |
| AC-1 | A2, A3, D1 | ☐ |
| AC-2 | A4, B1, B2, B3 | ☐ |
| AC-3 | A1 | ☐ |
| AC-4 | C1 | ☐ |
| AC-5 | C2 | ☐ |
| AC-6 | D1 | ☐ |
| AC-7 | E1, E2 | ☐ |
| AC-8 | F1 | ☐ |
| AC-9 | A4 | ☐ |
| AC-10 | A1, A2 | ☐ |
