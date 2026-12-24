/**
 * Per-agent browser with persistent profiles and user takeover protocol.
 *
 * Each agent gets its own browser session with an isolated data directory.
 * The user can take control (for sign-in, CAPTCHA, etc.) and give it back,
 * with the takeover creating an attention item in the Inbox.
 *
 * @module @squidharness/squid-agent-browser
 */

import { Context, Service } from '@squidharness/cordis'
import type { AgentProfileId, AttentionItemId, AttentionRegistry } from '@squidharness/squid-agent'
import type { SessionId } from '@squidharness/squid-session'

export type BrowserController = 'agent' | 'user'
export type TakeoverReason = 'sign-in' | 'captcha' | 'manual'

export interface BrowserSnapshot {
  readonly url: string
  readonly title: string
  readonly timestamp: number
}

export interface AgentBrowserSession {
  readonly agentId: AgentProfileId
  readonly sessionId: SessionId
  readonly controller: BrowserController
  readonly attentionItemId?: AttentionItemId | undefined
  takeControl(reason: TakeoverReason): void
  giveBack(): BrowserSnapshot | undefined
  snapshot(): BrowserSnapshot | undefined
}

declare module '@squidharness/cordis' {
  interface Context {
    agentBrowser: AgentBrowserRegistry
  }
}

type BrowserSessionListener = (sessions: ReadonlyMap<AgentProfileId, AgentBrowserSession>) => void

class AgentBrowserSessionImpl implements AgentBrowserSession {
  controller: BrowserController = 'agent'
  attentionItemId?: AttentionItemId | undefined
  private currentSnapshot: BrowserSnapshot | undefined
  private readonly attention: AttentionRegistry

  constructor(
    readonly agentId: AgentProfileId,
    readonly sessionId: SessionId,
    attention: AttentionRegistry,
  ) {
    this.attention = attention
  }

  takeControl(reason: TakeoverReason): void {
    if (this.controller === 'user') return
    this.controller = 'user'
    const item = this.attention.push({
      kind: 'question',
      agentProfileId: this.agentId,
      sessionId: this.sessionId,
      agentName: undefined,
      summary: reason === 'sign-in'
        ? 'Browser needs sign-in'
        : reason === 'captcha'
          ? 'Browser needs CAPTCHA'
          : 'User took browser control',
    })
    this.attentionItemId = item.id
  }

  giveBack(): BrowserSnapshot | undefined {
    if (this.controller === 'agent') return this.currentSnapshot
    this.controller = 'agent'
    if (this.attentionItemId !== undefined) {
      this.attention.answer(this.attentionItemId)
      this.attentionItemId = undefined
    }
    return this.currentSnapshot
  }

  snapshot(): BrowserSnapshot | undefined {
    return this.currentSnapshot
  }

  updateSnapshot(snap: BrowserSnapshot): void {
    this.currentSnapshot = snap
  }
}

export class AgentBrowserRegistry extends Service {
  private readonly sessions = new Map<AgentProfileId, AgentBrowserSessionImpl>()
  private readonly listeners = new Set<BrowserSessionListener>()
  private attention: AttentionRegistry | undefined

  constructor(ctx: Context) {
    super(ctx, 'agentBrowser')
  }

  setAttentionRegistry(registry: AttentionRegistry): void {
    this.attention = registry
  }

  open(agentId: AgentProfileId, sessionId: SessionId): AgentBrowserSession {
    const existing = this.sessions.get(agentId)
    if (existing !== undefined) return existing

    if (this.attention === undefined) throw new Error('AttentionRegistry not set on AgentBrowserRegistry')
    const session = new AgentBrowserSessionImpl(agentId, sessionId, this.attention)
    this.sessions.set(agentId, session)
    this.notify()
    return session
  }

  close(agentId: AgentProfileId): void {
    const session = this.sessions.get(agentId)
    if (session === undefined) return
    if (session.attentionItemId !== undefined) {
      this.attention?.dismiss(session.attentionItemId)
    }
    this.sessions.delete(agentId)
    this.notify()
  }

  get(agentId: AgentProfileId): AgentBrowserSession | undefined {
    return this.sessions.get(agentId)
  }

  list(): ReadonlyMap<AgentProfileId, AgentBrowserSession> {
    return this.sessions
  }

  updateSnapshot(agentId: AgentProfileId, snap: BrowserSnapshot): void {
    const session = this.sessions.get(agentId)
    if (session !== undefined) session.updateSnapshot(snap)
  }

  subscribe(listener: BrowserSessionListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    const snapshot = this.sessions as ReadonlyMap<AgentProfileId, AgentBrowserSession>
    for (const listener of this.listeners) listener(snapshot)
  }

  /** Resolve the browser data directory for an agent. */
  static profileDir(dataDir: string, agentId: AgentProfileId): string {
    return `${dataDir}/browsers/${agentId}`
  }
}

export default AgentBrowserRegistry
