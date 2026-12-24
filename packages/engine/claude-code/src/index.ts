/**
 * Claude Code engine stub: will be implemented when Claude Code SDK is integrated.
 *
 * @module @squidharness/squid-claude-code-engine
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

export const CLAUDE_CODE_ENGINE_ID = EngineId('claude-code')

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
    claudeCodeEngine: ClaudeCodeEngine
  }
}

export class ClaudeCodeEngine extends Service implements AgentEngine {

  static inject = ['agents'] as const

  readonly id = CLAUDE_CODE_ENGINE_ID
  readonly capabilities = capabilities

  constructor(ctx: Context) {
    super(ctx, 'claudeCodeEngine')
    ctx.agents.engines.register(this)
  }

  async createAgent(_ownerCtx: Context, _options: CreateAgentOptions): Promise<AgentHandle> {
    throw new Error('Claude Code engine not yet implemented')
  }

  async resume(_ownerCtx: Context, _options: ResumeAgentOptions): Promise<AgentHandle> {
    throw new Error('Claude Code engine not yet implemented')
  }

  async probe(): Promise<EngineProbeResult> {
    return { status: 'not-installed', message: 'Claude Code engine not yet configured' }
  }
}
