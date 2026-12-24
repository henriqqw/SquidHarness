/**
 * Codex engine stub: will be implemented when Codex protocol is integrated.
 *
 * @module @squidharness/squid-codex-engine
 */

import { Service, type Context } from '@squidharness/cordis'
import type {
  AgentEngine,
  AgentHandle,
  CreateAgentOptions,
  ResumeAgentOptions,
  EngineProbeResult,
  EngineCapabilities,
} from '@squidharness/squid-agent'
import { EngineId } from '@squidharness/squid-agent'

export const CODEX_ENGINE_ID = EngineId('codex')

const capabilities: EngineCapabilities = {
  steer: false,
  images: false,
  fork: false,
  compaction: false,
  usage: false,
  models: false,
  streaming: false,
}

declare module '@squidharness/cordis' {
  interface Context {
    codexEngine: CodexEngine
  }
}

export class CodexEngine extends Service implements AgentEngine {

  static inject = ['agents'] as const

  readonly id = CODEX_ENGINE_ID
  readonly capabilities = capabilities

  constructor(ctx: Context) {
    super(ctx, 'codexEngine')
    ctx.agents.engines.register(this)
  }

  async createAgent(_ownerCtx: Context, _options: CreateAgentOptions): Promise<AgentHandle> {
    throw new Error('Codex engine not yet implemented')
  }

  async resume(_ownerCtx: Context, _options: ResumeAgentOptions): Promise<AgentHandle> {
    throw new Error('Codex engine not yet implemented')
  }

  async probe(): Promise<EngineProbeResult> {
    return { status: 'not-installed', message: 'Codex engine not yet configured' }
  }
}
