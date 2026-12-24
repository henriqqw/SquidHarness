/**
 * ACP engine stub: will be implemented when third-party ACP providers are integrated.
 *
 * @module @squidharness/squid-acp-engine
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

export const ACP_ENGINE_ID = EngineId('acp')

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
    acpEngine: AcpEngine
  }
}

export class AcpEngine extends Service implements AgentEngine {

  static inject = ['agents'] as const

  readonly id = ACP_ENGINE_ID
  readonly capabilities = capabilities

  constructor(ctx: Context) {
    super(ctx, 'acpEngine')
    ctx.agents.engines.register(this)
  }

  async createAgent(_ownerCtx: Context, _options: CreateAgentOptions): Promise<AgentHandle> {
    throw new Error('ACP engine not yet implemented')
  }

  async resume(_ownerCtx: Context, _options: ResumeAgentOptions): Promise<AgentHandle> {
    throw new Error('ACP engine not yet implemented')
  }

  async probe(): Promise<EngineProbeResult> {
    return { status: 'not-installed', message: 'ACP engine not yet configured' }
  }
}
