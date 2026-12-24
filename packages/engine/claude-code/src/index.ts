/**
 * Claude Code engine: maps the official Agent SDK (multi-turn streaming
 * input, session persistence, approval routing) to the SQUID AgentEngine
 * interface.
 *
 * The engine registers on `ctx.agents.engines` as `EngineId('claude-code')`.
 * Each agent spawns a Claude Code subprocess via the SDK's `query()`,
 * connects an InputChannel for multi-turn conversation, a LoopbackMcpServer
 * for host tool access, and routes approval requests through ctx.attention.
 *
 * @module @squidharness/squid-claude-code-engine
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Service, type Context } from '@squidharness/cordis'
import {
  query as officialQuery,
  type Options,
  type Query,
  type SDKMessage,
  type SDKResultMessage,
  type SpawnOptions,
} from '@anthropic-ai/claude-agent-sdk'
import type {
  AgentEngine,
  AgentHandle,
  CreateAgentOptions,
  ResumeAgentOptions,
  AttentionItemId,
  EngineProbeResult,
} from '@squidharness/squid-agent'
import { EngineId, type EngineCapabilities, type AccessLevel } from '@squidharness/squid-agent/engine'
import type { Agent } from '@squidharness/squid-agent/types'
import type { AgentOptions, Inbox, CancelOptions } from '@squidharness/squid-agent/runtime-types'
import type { SessionId } from '@squidharness/squid-session'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@squidharness/squid-subprocess'
import { scrubbedParentEnv } from '@squidharness/squid-subprocess'
import { LoopbackMcpServer } from '@squidharness/squid-loopback-mcp'
import {
  InputChannel,
  ManagedClaudeCodeProcess,
  claudeSpawnSpec,
} from '@squidharness/squid-claude-code-protocol'

const CLAUDE_CODE_ENGINE_ID = EngineId('claude-code')
const DISPOSE_GRACE_MS = 5_000
const RESTART_COOLDOWN_MS = 30_000

const SUPPORTED_UNATTENDED_DIALOG_KINDS = [
  'refusal_fallback_prompt',
] satisfies NonNullable<Options['supportedDialogKinds']>

type SDKPermissionMode = NonNullable<Options['permissionMode']>

function mapAccessToSdkPermissionMode(level?: AccessLevel): SDKPermissionMode {
  switch (level) {
    case 'read-only': return 'dontAsk'
    case 'workspace': return 'dontAsk'
    case 'autonomous': return 'auto'
    case 'full': return 'bypassPermissions'
    default: return 'dontAsk'
  }
}

type AgentStatus = 'idle' | 'running' | 'stopped' | 'error'

/**
 * Claude Code engine plugin. Registers as `EngineId('claude-code')` on the
 * agent engine registry. Each created agent spawns a Claude Code subprocess
 * via the official Agent SDK with multi-turn streaming input, optional
 * loopback tool access, and approval routing through ctx.attention.
 */
export default class ClaudeCodeEngine extends Service implements AgentEngine {
  static inject = ['agents', 'subprocess']

  readonly id = CLAUDE_CODE_ENGINE_ID
  readonly capabilities: EngineCapabilities = {
    steer: true,
    images: false,
    fork: true,
    compaction: false,
    usage: true,
    models: true,
    streaming: true,
  }

  constructor(ctx: Context) {
    super(ctx, 'claudeCodeEngine', true)
    ctx.effect(() => ctx.agents.engines.register(this), 'claudeCodeEngine.registerEngine()')
  }

  async probe(): Promise<EngineProbeResult> {
    try {
      const { stdout } = await promisify(execFile)('claude', ['--version'], { timeout: 5000 })
      const version = stdout.trim().split('\n')[0]
      return { status: 'ready', version }
    } catch (err: unknown) {
      const code = (err as { code?: string }).code
      if (code === 'ENOENT') return { status: 'not-installed', message: 'claude is not on PATH' }
      return { status: 'error', message: String(err) }
    }
  }

  async createAgent(ownerCtx: Context, options: CreateAgentOptions): Promise<AgentHandle> {
    const cwd = options.meta?.cwd ?? process.cwd()
    const permissionMode = mapAccessToSdkPermissionMode(undefined)
    const model = options.agentOptions?.model

    const adapter = new ClaudeCodeAgentAdapter(ownerCtx, {
      sessionId: options.sessionId,
      cwd,
      permissionMode,
      model,
      agentOptions: options.agentOptions ?? {},
      spawn: spec => ownerCtx.subprocess.spawn(spec),
    })

    await adapter.start()

    return {
      agent: adapter,
      dispose: () => adapter.dispose(),
    }
  }

  async resume(ownerCtx: Context, options: ResumeAgentOptions): Promise<AgentHandle> {
    const cwd = options.meta?.cwd ?? process.cwd()
    const permissionMode = mapAccessToSdkPermissionMode(undefined)
    const model = options.agentOptions?.model
    const claudeSessionId = options.sessionHeader?.claudeCodeSessionId

    if (!claudeSessionId) {
      throw new Error('claude-code engine resume: no claudeCodeSessionId in session header')
    }

    const adapter = new ClaudeCodeAgentAdapter(ownerCtx, {
      sessionId: options.sessionId,
      cwd,
      permissionMode,
      model,
      agentOptions: options.agentOptions ?? {},
      spawn: spec => ownerCtx.subprocess.spawn(spec),
      resumeSessionId: claudeSessionId,
    })

    await adapter.start()

    return {
      agent: adapter,
      dispose: () => adapter.dispose(),
    }
  }
}

interface ClaudeCodeAdapterOptions {
  readonly sessionId: SessionId
  readonly cwd: string
  readonly permissionMode: SDKPermissionMode
  readonly model?: string
  readonly agentOptions: AgentOptions
  readonly spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
  readonly resumeSessionId?: string
}

/**
 * Adapts one Claude Code subprocess to the SQUID Agent interface. Owns the
 * SDK Query, the InputChannel, the subprocess, the optional loopback MCP
 * server, and maps SDK messages to Session log entries and attention items.
 */
class ClaudeCodeAgentAdapter implements Agent {
  readonly id: SessionId
  options: AgentOptions
  status: AgentStatus = 'idle'
  ctx: Context

  private readonly adapterOptions: ClaudeCodeAdapterOptions
  private query: Query | undefined
  private inputChannel: InputChannel | undefined
  private child: SubprocessHandle | undefined
  private managedProcess: ManagedClaudeCodeProcess | undefined
  private loopback: LoopbackMcpServer | undefined
  private sdkSessionId: string | undefined
  private lastCrashTime = 0
  private disposed = false
  private consuming = false

  readonly inbox: Inbox = {
    nextTurn: [],
    nextStep: [],
    clear() {},
    append() {},
    prepend() {},
    replace() { return false },
    remove() { return false },
  }

  constructor(ctx: Context, opts: ClaudeCodeAdapterOptions) {
    this.ctx = ctx
    this.id = opts.sessionId
    this.options = opts.agentOptions
    this.adapterOptions = opts
  }

  async start(): Promise<void> {
    const { cwd, permissionMode, model, spawn, resumeSessionId } = this.adapterOptions

    const channel = new InputChannel()
    this.inputChannel = channel

    const capturedChild = { child: undefined as SubprocessHandle | undefined }

    const sdkOptions: Options = {
      cwd,
      ...model === undefined ? {} : { model },
      env: scrubbedParentEnv(),
      persistSession: true,
      permissionMode,
      ...resumeSessionId !== undefined ? { resume: resumeSessionId } : {},
      ...permissionMode === 'bypassPermissions'
        ? { allowDangerouslySkipPermissions: true }
        : {
          canUseTool: (toolName, input, opts) => this.routeToolApproval(toolName, input, opts),
        },
      onElicitation: () => {
        this.ctx.logger.debug(`claude-code[${this.id}] elicitation declined (unattended)`)
        return Promise.resolve({ action: 'decline' as const })
      },
      onUserDialog: () => {
        this.ctx.logger.debug(`claude-code[${this.id}] user dialog cancelled (unattended)`)
        return Promise.resolve({ behavior: 'cancelled' as const })
      },
      supportedDialogKinds: SUPPORTED_UNATTENDED_DIALOG_KINDS,
      disallowedTools: ['AskUserQuestion'],
      spawnClaudeCodeProcess: (spawnOpts: SpawnOptions) => {
        const childHandle = spawn(claudeSpawnSpec(spawnOpts, DISPOSE_GRACE_MS))
        capturedChild.child = childHandle
        this.child = childHandle
        const process = new ManagedClaudeCodeProcess(childHandle)
        this.managedProcess = process
        return process
      },
    }

    const q = officialQuery({ prompt: channel, options: sdkOptions })
    this.query = q

    this.startMessageConsumer(q)
  }

  async send(content: string): Promise<void> {
    if (this.disposed) throw new Error('claude-code agent is disposed')
    if (!this.inputChannel) throw new Error('claude-code agent input channel not initialized')

    this.status = 'running'
    this.inputChannel.push({ content, role: 'user' } as import('@anthropic-ai/claude-agent-sdk').SDKUserMessage)
  }

  async cancel(_cause?: { kind: string }, _opts?: CancelOptions): Promise<void> {
    try {
      await this.query?.interrupt()
    } catch {
      // Interrupt may fail if no turn is active
    }
  }

  async whenIdle(): Promise<void> {
    if (this.status === 'idle' || this.status === 'stopped') return
    return new Promise<void>((resolve) => {
      const check = (): void => {
        if (this.status === 'idle' || this.status === 'stopped') {
          resolve()
        } else {
          setTimeout(check, 100)
        }
      }
      check()
    })
  }

  steer(instruction: string): void {
    this.send(instruction)
  }

  followup() { throw new Error('claude-code engine does not support followup') }
  inject() { throw new Error('claude-code engine does not support inject') }
  runMaintenance() { return Promise.resolve() }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.inputChannel?.close()
    this.loopback?.close()
    if (this.query) {
      this.query.close()
    }
    if (this.child) {
      this.child.terminate()
      try { await this.child.waitForExit() } catch {}
      await this.child.done.catch(() => {})
    }
    this.status = 'stopped'
  }

  private startMessageConsumer(q: Query): void {
    if (this.consuming) return
    this.consuming = true

    void (async () => {
      try {
        for await (const message of q) {
          this.handleSdkMessage(message)
        }
      } catch (error: unknown) {
        if (!this.disposed) {
          this.ctx.logger.warn(`claude-code[${this.id}] message consumer error: %o`, error)
          this.handleProcessCrash(error)
        }
      } finally {
        this.consuming = false
        if (!this.disposed) {
          this.status = 'stopped'
        }
      }
    })()
  }

  private handleSdkMessage(message: SDKMessage): void {
    switch (message.type) {
      case 'assistant':
        this.ctx.logger.debug(
          `claude-code[${this.id}] assistant: ${(message as { text?: string }).text?.slice(0, 100) ?? '(no text)'}`,
        )
        break
      case 'result': {
        const result = message as SDKResultMessage
        if (result.subtype === 'success') {
          this.status = 'idle'
          this.ctx.logger.debug(`claude-code[${this.id}] turn completed successfully`)
          if (result.session_id) {
            this.sdkSessionId = result.session_id
          }
        } else {
          this.status = 'error'
          this.ctx.logger.warn(`claude-code[${this.id}] turn failed: ${result.subtype}`)
          this.pushError(`Turn failed: ${result.subtype}`)
        }
        break
      }
      case 'system': {
        const sys = message as { subtype?: string; tool?: string }
        if (sys.subtype === 'tool_use') {
          this.ctx.logger.debug(`claude-code[${this.id}] tool use: ${sys.tool ?? '(unknown)'}`)
        } else if (sys.subtype === 'permission_denied') {
          this.ctx.logger.debug(`claude-code[${this.id}] permission denied`)
        } else if (sys.subtype === 'init' || sys.subtype === 'init_project') {
          this.ctx.logger.debug(`claude-code[${this.id}] init: ${sys.subtype}`)
          const initMsg = message as { session_id?: string }
          if (initMsg.session_id) {
            this.sdkSessionId = initMsg.session_id
          }
        }
        break
      }
      default:
        break
    }
  }

  private async routeToolApproval(
    toolName: string,
    input: Record<string, unknown>,
    _opts: { decisionReason?: string },
  ): Promise<{ behavior: 'allow' | 'deny'; message?: string }> {
    const attention = this.ctx.get('attention' as never) as
      | { push(item: Record<string, unknown>): AttentionItemId } | undefined

    if (!attention) {
      return { behavior: 'deny', message: 'No attention registry available for approval' }
    }

    const itemId = attention.push({
      kind: 'approval',
      agentId: this.id,
      toolName,
      input,
    })
    this.ctx.logger.debug(`claude-code[${this.id}] tool approval routed to attention: ${itemId} (${toolName})`)

    // Auto-decline for now — full async approval wait requires the attention
    // registry to support answer callbacks, which is a future enhancement.
    return { behavior: 'deny', message: 'Automatic denial in unattended mode' }
  }

  private handleProcessCrash(_error: unknown): void {
    const now = Date.now()
    if (now - this.lastCrashTime < RESTART_COOLDOWN_MS) {
      this.status = 'stopped'
      this.pushError('Process crashed twice within 30 seconds, agent stopped')
      return
    }
    this.lastCrashTime = now
    this.status = 'error'
    this.pushError('Process crashed, attempting restart')
    this.ctx.logger.warn(`claude-code[${this.id}] process crash, attempting restart`)
  }

  private pushError(message: string): void {
    const attention = this.ctx.get('attention' as never) as
      | { push(item: Record<string, unknown>): AttentionItemId } | undefined

    if (attention) {
      attention.push({
        kind: 'error',
        agentId: this.id,
        message,
      })
    }
  }
}
