import { useSyncExternalStore } from 'react'

export interface EngineCardView {
  readonly id: string
  readonly displayLabel: string
  readonly isBuiltin: boolean
  readonly status: 'ready' | 'not-installed' | 'needs-key' | 'error' | 'unknown'
  readonly version?: string | undefined
  readonly message?: string | undefined
  readonly probing: boolean
}

const ENGINE_LABELS: Record<string, string> = {
  squid: 'SQUID (built-in)',
  codex: 'OpenAI Codex',
  'claude-code': 'Claude Code',
  acp: 'ACP (Agent Client Protocol)',
}

export interface ConnectionsRemote {
  listEngines(): Promise<Array<{ id: string; isBuiltin: boolean }>>
  probeEngine(id: string): Promise<{ status: string; version?: string; message?: string }>
}

export class ConnectionsController {
  private engines: EngineCardView[] = []
  private listeners = new Set<() => void>()
  private readonly remote: ConnectionsRemote

  constructor(remote: ConnectionsRemote) {
    this.remote = remote
  }

  async load(): Promise<void> {
    try {
      const list = await this.remote.listEngines()
      this.engines = list.map(e => ({
        id: e.id,
        displayLabel: ENGINE_LABELS[e.id] ?? e.id,
        isBuiltin: e.isBuiltin,
        status: 'unknown',
        probing: false,
      }))
      this.notify()
    } catch {
      this.engines = []
      this.notify()
    }
  }

  async probeEngine(id: string): Promise<void> {
    this.engines = this.engines.map(e =>
      e.id === id ? { ...e, probing: true } : e,
    )
    this.notify()
    try {
      const result = await this.remote.probeEngine(id)
      this.engines = this.engines.map(e =>
        e.id === id ? {
          ...e,
          probing: false,
          status: result.status as EngineCardView['status'],
          version: result.version,
          message: result.message,
        } : e,
      )
    } catch {
      this.engines = this.engines.map(e =>
        e.id === id ? { ...e, probing: false, status: 'error', message: 'probe failed' } : e,
      )
    }
    this.notify()
  }

  snapshot(): readonly EngineCardView[] {
    return this.engines
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  inject(): { useEngines: typeof useSyncExternalStore<readonly EngineCardView[]>; probeEngine: (id: string) => void } {
    const subscribe = (cb: () => void): (() => void) => this.subscribe(cb)
    const getSnapshot = (): readonly EngineCardView[] => this.snapshot()
    return {
      useEngines: sel => useSyncExternalStore(subscribe, () => sel(getSnapshot())),
      probeEngine: (id: string) => { void this.probeEngine(id) },
    }
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }

  dispose(): void {
    this.listeners.clear()
  }
}
