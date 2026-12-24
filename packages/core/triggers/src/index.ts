/**
 * External triggers: system tray, auto-start, webhook server and GitHub
 * event matching. Incoming events are dispatched to the event queue.
 *
 * @module @squidharness/squid-triggers
 */

import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHmac, randomUUID } from 'node:crypto'
import { platform } from 'node:os'
import { Context, Service } from '@squidharness/cordis'
import Schema from '@squidharness/schemastery'
import { brandString } from '@squidharness/squid-brand'
import type { Branded } from '@squidharness/squid-brand'
import type { AgentProfileId } from '@squidharness/squid-agent'
import type { EventQueue } from '@squidharness/squid-event-queue'

export type TriggerRuleId = Branded<'TriggerRuleId'>
function newTriggerRuleId(): TriggerRuleId { return brandString<TriggerRuleId>(randomUUID()) }

// ── Tray ────────────────────────────────────────────────────────────────

export interface TrayMenuItem {
  readonly label: string
  readonly action: string
  readonly enabled?: boolean | undefined
}

type TrayActionHandler = (action: string) => void

declare module '@squidharness/cordis' {
  interface Context {
    tray: TrayManager
    autoStart: AutoStartManager
    webhookServer: WebhookServer
    githubTriggers: GitHubTriggerRegistry
  }
}

export class TrayManager extends Service {
  private menu: readonly TrayMenuItem[] = []
  private tooltip = ''
  private badge = 0
  private readonly actionHandlers = new Set<TrayActionHandler>()

  constructor(ctx: Context) {
    super(ctx, 'tray')
  }

  setMenu(items: readonly TrayMenuItem[]): void {
    this.menu = items
  }

  getMenu(): readonly TrayMenuItem[] {
    return this.menu
  }

  setTooltip(text: string): void {
    this.tooltip = text
  }

  getTooltip(): string {
    return this.tooltip
  }

  setBadge(count: number): void {
    this.badge = count
  }

  getBadge(): number {
    return this.badge
  }

  onAction(handler: TrayActionHandler): () => void {
    this.actionHandlers.add(handler)
    return () => { this.actionHandlers.delete(handler) }
  }

  emitAction(action: string): void {
    for (const handler of this.actionHandlers) handler(action)
  }
}

// ── Auto-start ──────────────────────────────────────────────────────────

export class AutoStartManager extends Service {
  private enabled = false

  constructor(ctx: Context) {
    super(ctx, 'autoStart')
  }

  async enable(): Promise<void> {
    this.enabled = true
  }

  async disable(): Promise<void> {
    this.enabled = false
  }

  async isEnabled(): Promise<boolean> {
    return this.enabled
  }

  static detectPlatform(): 'windows' | 'macos' | 'linux' {
    const p = platform()
    if (p === 'win32') return 'windows'
    if (p === 'darwin') return 'macos'
    return 'linux'
  }
}

// ── Webhook server ──────────────────────────────────────────────────────

export interface WebhookConfig {
  port: number
  secret?: string
}

const WebhookConfigSchema: Schema<WebhookConfig> = Schema.object({
  port: Schema.number().default(9876),
  secret: Schema.string(),
})

export class WebhookServer extends Service {
  static Config = WebhookConfigSchema
  private server: Server | undefined
  private activePort: number | undefined
  private secret: string | undefined
  static inject = ['eventQueue'] as const

  constructor(ctx: Context) {
    super(ctx, 'webhookServer')
  }

  get port(): number | undefined {
    return this.activePort
  }

  async start(config: WebhookConfig): Promise<void> {
    if (this.server !== undefined) return
    this.secret = config.secret
    const server = createServer((req, res) => { this.handleRequest(req, res) })
    this.server = server
    await new Promise<void>((resolve) => {
      server.listen(config.port, () => {
        this.activePort = config.port
        resolve()
      })
    })
  }

  async stop(): Promise<void> {
    const server = this.server
    if (server === undefined) return
    await new Promise<void>((resolve, reject) => {
      server.close((err) => { if (err) reject(err); else resolve() })
    })
    this.server = undefined
    this.activePort = undefined
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'POST') {
      res.writeHead(405)
      res.end('Method Not Allowed')
      return
    }

    const urlParts = (req.url ?? '').split('/')
    if (urlParts.length < 3 || urlParts[1] !== 'webhook') {
      res.writeHead(404)
      res.end('Not Found')
      return
    }

    const topic = urlParts[2]
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    req.on('end', () => {
      const body = Buffer.concat(chunks)

      if (this.secret !== undefined) {
        const signature = req.headers['x-hub-signature-256'] as string | undefined
        if (!this.verifySignature(body, signature)) {
          res.writeHead(401)
          res.end('Invalid signature')
          return
        }
      }

      let payload: Record<string, unknown>
      try {
        payload = JSON.parse(body.toString('utf-8')) as Record<string, unknown>
      } catch {
        res.writeHead(400)
        res.end('Invalid JSON')
        return
      }

      const queue: EventQueue = this.ctx.eventQueue
      queue.enqueue(`webhook.${topic}`, payload)

      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"ok":true}')
    })
  }

  private verifySignature(body: Buffer, signature: string | undefined): boolean {
    if (this.secret === undefined) return true
    if (signature === undefined) return false
    const expected = 'sha256=' + createHmac('sha256', this.secret).update(body).digest('hex')
    return signature === expected
  }
}

// ── GitHub triggers ─────────────────────────────────────────────────────

export type GitHubEventType = 'push' | 'pull_request' | 'issues' | 'issue_comment' | 'workflow_run' | 'release'

export interface GitHubTriggerRule {
  readonly id: TriggerRuleId
  readonly event: GitHubEventType
  readonly repository?: string | undefined
  readonly agentId: AgentProfileId
  readonly action?: string | undefined
}

export class GitHubTriggerRegistry extends Service {
  private readonly rules = new Map<TriggerRuleId, GitHubTriggerRule>()

  constructor(ctx: Context) {
    super(ctx, 'githubTriggers')
  }

  addRule(fields: Omit<GitHubTriggerRule, 'id'>): GitHubTriggerRule {
    const rule: GitHubTriggerRule = { ...fields, id: newTriggerRuleId() }
    this.rules.set(rule.id, rule)
    return rule
  }

  removeRule(id: TriggerRuleId): void {
    this.rules.delete(id)
  }

  listRules(): readonly GitHubTriggerRule[] {
    return [...this.rules.values()]
  }

  match(event: GitHubEventType, repository: string, action?: string): readonly GitHubTriggerRule[] {
    return [...this.rules.values()].filter((rule) => {
      if (rule.event !== event) return false
      if (rule.repository !== undefined && rule.repository !== repository) return false
      if (rule.action !== undefined && rule.action !== action) return false
      return true
    })
  }
}

export default TrayManager
