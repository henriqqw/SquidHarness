/**
 * ACP engine: maps the Agent Client Protocol to the SQUID AgentEngine
 * interface for persistent multi-turn agents.
 *
 * Any program speaking the ACP protocol becomes a permanent agent engine.
 * The engine spawns a child process, runs the ACP handshake, creates or
 * resumes a session, and routes prompts, cancellations and approvals
 * through the standard Agent interface.
 *
 * @module @squidharness/squid-acp-engine
 */

import { Readable as NodeReadable, Writable as NodeWritable } from 'node:stream'
import { Service, type Context } from '@squidharness/cordis'
import {
  client as createAcpClientApp,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ClientContext,
} from '@agentclientprotocol/sdk'
import type {
  AgentEngine,
  AgentHandle,
  CreateAgentOptions,
  ResumeAgentOptions,
  EngineProbeResult,
} from '@squidharness/squid-agent'
import { EngineId, type EngineCapabilities } from '@squidharness/squid-agent/engine'
import type { Agent } from '@squidharness/squid-agent/types'
import type { AgentOptions, AgentStatus, Inbox, CancelOptions } from '@squidharness/squid-agent/runtime-types'
import type { SessionId } from '@squidharness/squid-session'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@squidharness/squid-subprocess'
import { scrubbedParentEnv } from '@squidharness/squid-subprocess'
import {
  disposeAcpChild,
  acpContentText,
  acpStopReason,
  permissionRequestKind,
  DEFAULT_DISPOSE_EOF_GRACE_MS,
  DEFAULT_DISPOSE_GRACE_MS,
} from '@squidharness/squid-acp-protocol'
import { checkCompatibility } from './compatibility.ts'

const ACP_ENGINE_ID = EngineId('acp')

export default class AcpEngine extends Service implements AgentEngine {
  static inject = ['agents', 'subprocess']

  readonly id = ACP_ENGINE_ID
  readonly capabilities: EngineCapabilities = {
    steer: false,
    images: false,
    fork: false,
    compaction: false,
    usage: false,
    models: false,
    streaming: true,
  }

  constructor(ctx: Context) {
    super(ctx, 'acpEngine', true)
    ctx.effect(() => ctx.agents.engines.register(this), 'acpEngine.registerEngine()')
  }

  async probe(): Promise<EngineProbeResult> {
    return { status: 'ready', message: 'ACP is a protocol; version comes per-session from initialize' }
  }

  async createAgent(ownerCtx: Context, options: CreateAgentOptions): Promise<AgentHandle> {
    const cwd = options.meta?.cwd ?? process.cwd()
    const meta = options.meta ?? {}
    const command = (meta as Record<string, unknown>).command as string | undefined
    const args = ((meta as Record<string, unknown>).args as string[] | undefined) ?? []
    const env = ((meta as Record<string, unknown>).env as Record<string, string> | undefined) ?? {}

    if (command === undefined) {
      throw new Error('acp engine createAgent: meta.command is required')
    }

    const adapter = new AcpAgentAdapter(ownerCtx, {
      sessionId: options.sessionId,
      cwd,
      command,
      args,
      env,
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
    const meta = options.meta ?? {}
    const command = (meta as Record<string, unknown>).command as string | undefined
    const args = ((meta as Record<string, unknown>).args as string[] | undefined) ?? []
    const env = ((meta as Record<string, unknown>).env as Record<string, string> | undefined) ?? {}
    const acpSessionId = options.sessionHeader?.acpSessionId

    if (command === undefined) {
      throw new Error('acp engine resume: meta.command is required')
    }
    if (acpSessionId === undefined) {
      throw new Error('acp engine resume: no acpSessionId in session header')
    }

    const adapter = new AcpAgentAdapter(ownerCtx, {
      sessionId: options.sessionId,
      cwd,
      command,
      args,
      env,
      agentOptions: options.agentOptions ?? {},
      spawn: spec => ownerCtx.subprocess.spawn(spec),
      resumeSessionId: acpSessionId,
    })

    await adapter.start()

    return {
      agent: adapter,
      dispose: () => adapter.dispose(),
    }
  }
}

interface AcpAdapterOptions {
  readonly sessionId: SessionId
  readonly cwd: string
  readonly command: string
  readonly args: string[]
  readonly env: Record<string, string>
  readonly agentOptions: AgentOptions
  readonly spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
  readonly resumeSessionId?: string
}

class AcpAgentAdapter implements Agent {
  readonly id: SessionId
  options: AgentOptions
  status: AgentStatus = 'idle'
  ctx: Context

  private readonly adapterOptions: AcpAdapterOptions
  private child: SubprocessHandle | undefined
  private conn: ClientContext | undefined
  private remoteSessionId: string | undefined
  private disposed = false
  private prompting = false

  readonly inbox: Inbox = {
    nextTurn: [],
    nextStep: [],
    clear() {},
    append() {},
    prepend() {},
    replace() { return false },
    remove() { return false },
  }

  constructor(ctx: Context, opts: AcpAdapterOptions) {
    this.ctx = ctx
    this.id = opts.sessionId
    this.options = opts.agentOptions
    this.adapterOptions = opts
  }

  async start(): Promise<void> {
    const { cwd, command, args, env, spawn, resumeSessionId } = this.adapterOptions

    const child = spawn({
      argv: [command, ...args],
      cwd,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
      graceMs: DEFAULT_DISPOSE_GRACE_MS,
      env: { ...scrubbedParentEnv(), ...env },
    })
    this.child = child

    const stdout = child.stdout
    const stdin = child.stdin
    if (stdout === undefined || stdin === undefined) {
      throw new Error('acp engine: child did not provide stdio pipes')
    }

    const clientApp = createAcpClientApp({ name: 'squidharness-acp-engine' })
      .onNotification(methods.client.session.update, ({ params }) => {
        const update = params.update
        if (update.sessionUpdate === 'agent_message_chunk') {
          const text = acpContentText(update.content)
          if (text.length > 0) {
            this.ctx.logger.debug(`acp[${this.id}] text: ${text.slice(0, 100)}`)
          }
        }
        return Promise.resolve()
      })
      .onRequest(methods.client.session.requestPermission, ({ params }) => {
        return this.routePermission(params)
      })

    const connection = clientApp.connect(ndJsonStream(
      NodeWritable.toWeb(stdin) as WritableStream<Uint8Array>,
      NodeReadable.toWeb(stdout) as ReadableStream<Uint8Array>,
    ))
    this.conn = connection.agent

    const initResult = await this.conn.request(methods.agent.initialize, {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
    })

    const agentName = initResult.agentInfo?.name ?? 'unknown'
    const compat = checkCompatibility(agentName)
    if (compat.status === 'broken') {
      await this.dispose()
      throw new Error(compat.message ?? `ACP agent "${agentName}" is not compatible`)
    }
    if (compat.status === 'untested' && compat.message !== undefined) {
      this.ctx.logger.warn(`acp[${this.id}] ${compat.message}`)
      this.pushAttention('warning', compat.message)
    }

    if (resumeSessionId !== undefined) {
      await this.conn.request(methods.agent.session.resume, {
        sessionId: resumeSessionId,
        cwd,
      })
      this.remoteSessionId = resumeSessionId
    } else {
      const session = await this.conn.request(methods.agent.session.new, {
        cwd,
        mcpServers: [],
      })
      const returnedId: unknown = Reflect.get(session, 'sessionId')
      if (typeof returnedId !== 'string') {
        throw new Error('acp engine: child returned no session id')
      }
      this.remoteSessionId = returnedId
    }
  }

  async send(content: string): Promise<{ stopReason: StopReason }> {
    if (this.disposed) throw new Error('acp agent is disposed')
    if (!this.conn || !this.remoteSessionId) throw new Error('acp agent not initialized')

    this.status = 'running'
    this.prompting = true
    try {
      const result = await this.conn.request(methods.agent.session.prompt, {
        sessionId: this.remoteSessionId,
        prompt: [{ type: 'text' as const, text: content }],
      })
      this.status = 'idle'
      const mapped = acpStopReason(result.stopReason)
      this.ctx.logger.debug(`acp[${this.id}] turn done: ${mapped}`)
      return result
    } catch (error: unknown) {
      this.ctx.logger.warn(`acp[${this.id}] prompt failed: %o`, error)
      this.status = 'idle'
      throw error
    } finally {
      this.prompting = false
    }
  }

  cancel(_cause?: { kind: string }, _opts?: CancelOptions): void {
    if (this.conn && this.remoteSessionId) {
      void this.conn.notify(methods.agent.session.cancel, {
        sessionId: this.remoteSessionId,
      }).catch(() => {})
    }
  }

  async whenIdle(): Promise<void> {
    if (!this.prompting) return
    return new Promise<void>((resolve) => {
      const check = (): void => {
        if (!this.prompting || this.disposed) {
          resolve()
        } else {
          setTimeout(check, 100)
        }
      }
      check()
    })
  }

  steer() { throw new Error('acp engine does not support steer') }
  followup() { throw new Error('acp engine does not support followup') }
  inject() { throw new Error('acp engine does not support inject') }
  runMaintenance() { return Promise.resolve() }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true

    if (this.conn && this.remoteSessionId) {
      try {
        await this.conn.request(methods.agent.session.close, {
          sessionId: this.remoteSessionId,
        })
      } catch {
        // Child may already be gone
      }
    }

    if (this.child) {
      try {
        await disposeAcpChild(this.child, DEFAULT_DISPOSE_EOF_GRACE_MS)
      } catch {
        // Best-effort teardown
      }
    }

    this.status = 'idle'
  }

  private async routePermission(
    params: {
      sessionId: string
      toolCall: { kind?: string | null; toolCallId?: string }
      options: Array<{ optionId: string; kind: string }>
    },
  ): Promise<{ outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' } }> {
    const kind = permissionRequestKind(params.toolCall.kind)
    this.ctx.logger.debug(`acp[${this.id}] permission request: ${kind}`)

    this.pushAttention('approval', `ACP tool permission: ${kind}`)

    return { outcome: { outcome: 'cancelled' } }
  }

  private pushAttention(kind: string, message: string): void {
    const attention = this.ctx.get('attention' as never) as
      | { push(item: Record<string, unknown>): AttentionItemId } | undefined

    if (attention) {
      attention.push({
        kind,
        agentId: this.id,
        message,
      })
    }
  }
}
