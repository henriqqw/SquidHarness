# 0018 — F3: Tray, start with the computer, webhooks and GitHub triggers

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | F1 (event queue) |
| Size | M |

## Goal

Add a system tray icon (Windows/macOS/Linux), auto-start on login, a local webhook server for external triggers, and GitHub webhook event handling.

## Design

### TrayManager service

Manages the system tray icon and menu. Integrates with the existing Electron/Tauri host.

```ts
interface TrayMenuItem {
  readonly label: string
  readonly action: string
  readonly enabled?: boolean
}

class TrayManager extends Service {
  setMenu(items: readonly TrayMenuItem[]): void
  setTooltip(text: string): void
  setBadge(count: number): void
  onAction(handler: (action: string) => void): () => void
}
```

### AutoStart service

Manages OS-level auto-start registration.

```ts
class AutoStartManager extends Service {
  enable(): Promise<void>
  disable(): Promise<void>
  isEnabled(): Promise<boolean>
}
```

Platform-specific:
- Windows: registry key `HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run`
- macOS: login item via `osascript`
- Linux: `.desktop` file in `~/.config/autostart/`

### WebhookServer service

A lightweight HTTP server that listens for incoming webhook payloads and dispatches them to the event queue.

```ts
interface WebhookConfig {
  port: number
  secret?: string   // HMAC-SHA256 verification
}

class WebhookServer extends Service {
  start(config: WebhookConfig): Promise<void>
  stop(): Promise<void>
  readonly port: number | undefined
}
```

Incoming webhooks are routed as events:
- POST `/webhook/<topic>` → enqueues event with topic and JSON body as payload
- Validates `X-Hub-Signature-256` header when secret is configured

### GitHubTrigger service

Processes GitHub webhook events and creates appropriate channel messages or task items.

```ts
type GitHubEventType = 'push' | 'pull_request' | 'issues' | 'issue_comment' | 'workflow_run' | 'release'

interface GitHubTriggerRule {
  readonly id: TriggerRuleId
  readonly event: GitHubEventType
  readonly repository?: string   // owner/repo filter
  readonly agentId: AgentProfileId
  readonly action?: string       // e.g. 'opened', 'closed'
}

class GitHubTriggerRegistry extends Service {
  addRule(fields: Omit<GitHubTriggerRule, 'id'>): GitHubTriggerRule
  removeRule(id: TriggerRuleId): void
  listRules(): readonly GitHubTriggerRule[]
  match(event: GitHubEventType, repository: string, action?: string): readonly GitHubTriggerRule[]
}
```

## Scope

- TrayManager interface (host-side implementation is Electron/Tauri specific).
- AutoStartManager with platform detection stubs.
- WebhookServer with HMAC validation and event queue dispatch.
- GitHubTriggerRegistry with rule matching.

## Out of scope

- Actual Electron/Tauri tray implementation (depends on host layer).
- OAuth flows for GitHub app installation.
- Webhook tunneling (ngrok/cloudflare).
