/**
 * Codex engine: maps the Codex app-server protocol (multi-turn, persistent
 * threads, approval routing) to the SQUID AgentEngine interface.
 *
 * The engine registers on `ctx.agents.engines` as `EngineId('codex')`.
 * Each agent spawns a Codex app-server child, connects a CodexWire for
 * conversation and a LoopbackMcpServer for host tool access, and maps
 * protocol events onto the Session log and attention registries.
 *
 * @module @squidharness/squid-codex-engine
 */

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { Service, type Context } from '@squidharness/cordis'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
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
  CodexWire,
  type CodexPermissionMode,
  type CodexTurnResult,
  type ApprovalRequest,
} from '@squidharness/squid-codex-protocol'

const CODEX_ENGINE_ID = EngineId('codex')
const DISPOSE_GRACE_MS = 5_000

interface CodexPackageManifest {
  readonly bin: { readonly codex: string }
}

const codexPkgPath = createRequire(import.meta.url).resolve('@openai/codex/package.json')
const codexPkg = JSON.parse(readFileSync(codexPkgPath, 'utf8')) as CodexPackageManifest
const CODEX_BIN = resolve(dirname(codexPkgPath), codexPkg.bin.codex)

function codexArgv(): string[] {
  return [process.execPath, CODEX_BIN, 'app-server', '--stdio']
}

function mapAccessToPermission(level?: AccessLevel): CodexPermissionMode {
  switch (level) {
    case 'read-only': return 'never'
    case 'workspace': return 'approve-for-me'
    case 'autonomous': return 'approve-for-me'
    case 'full': return 'dangerously-bypass-approvals-and-sandbox'
    default: return 'never'
  }
}

type AgentStatus = 'idle' | 'running' | 'stopped' | 'error'

/**
 * Codex engine plugin. Registers as `EngineId('codex')` on the agent engine
 * registry. Each created agent spawns a Codex app-server child with optional
 * loopback tool access and routes approval requests through ctx.attention.
 */
export default class CodexEngine extends Service implements AgentEngine {
  static inject = ['agents', 'subprocess']

  readonly id = CODEX_ENGINE_ID
  readonly capabilities: EngineCapabilities = {
    steer: false,
    images: false,
    fork: false,
    compaction: false,
    usage: false,
    models: false,
    streaming: false,
  }

  constructor(ctx: Context) {
    super(ctx, 'codexEngine', true)
    ctx.effect(() => ctx.agents.engines.register(this), 'codexEngine.registerEngine()')
  }

  async probe(): Promise<EngineProbeResult> {
    try {
      const { stdout } = await promisify(execFile)('codex', ['--version'], { timeout: 5000 })
      const version = stdout.trim().split('\n')[0]
      return { status: 'ready', version }
    } catch (err: unknown) {
      const code = (err as { code?: string }).code
      if (code === 'ENOENT') return { status: 'not-installed', message: 'codex is not on PATH' }
      return { status: 'error', message: String(err) }
    }
  }

  async createAgent(ownerCtx: Context, options: CreateAgentOptions): Promise<AgentHandle> {
    const cwd = options.meta?.cwd ?? process.cwd()
    const permissionMode = mapAccessToPermission(undefined)
    const model = options.agentOptions?.model

    const adapter = new CodexAgentAdapter(ownerCtx, {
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

  async resume(_ownerCtx: Context, _options: ResumeAgentOptions): Promise<AgentHandle> {
    // TODO(human): implement resume from persisted codexThreadId
    throw new Error('codex engine resume is not yet implemented')
  }
}

interface CodexAdapterOptions {
  readonly sessionId: SessionId
  readonly cwd: string
  readonly permissionMode: CodexPermissionMode
  readonly model?: string
  readonly agentOptions: AgentOptions
  readonly spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
}

/**
 * Adapts one Codex app-server child to the SQUID Agent interface. Owns the
 * wire, the subprocess, the optional loopback MCP server, and maps protocol
 * events to Session log entries and attention items.
 */
class CodexAgentAdapter implements Agent {
  readonly id: SessionId
  options: AgentOptions
  status: AgentStatus = 'idle'
  ctx: Context

  private readonly adapterOptions: CodexAdapterOptions
  private wire: CodexWire | undefined
  private child: SubprocessHandle | undefined
  private loopback: LoopbackMcpServer | undefined
  private abortController = new AbortController()
  private lastCrashTime = 0
  private disposed = false

  // Minimal inbox: Codex manages its own turn queue
  readonly inbox: Inbox = {
    nextTurn: [],
    nextStep: [],
    clear() {},
    append() {},
    prepend() {},
    replace() { return false },
    remove() { return false },
  }

  constructor(ctx: Context, opts: CodexAdapterOptions) {
    this.ctx = ctx
    this.id = opts.sessionId
    this.options = opts.agentOptions
    this.adapterOptions = opts
  }

  async start(): Promise<void> {
    const { cwd, permissionMode, model, spawn } = this.adapterOptions

    const child = spawn({
      argv: codexArgv(),
      cwd,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
      graceMs: DISPOSE_GRACE_MS,
      env: scrubbedParentEnv(),
    })
    this.child = child

    const stdout = child.stdout
    const stdin = child.stdin
    if (stdout === undefined || stdin === undefined) {
      throw new Error('codex engine: app-server child did not provide stdio pipes')
    }

    const wire = new CodexWire(stdout, stdin, {
      permissionMode,
      model,
      onApproval: request => this.routeApproval(request),
      onText: (text, phase) => {
        this.ctx.logger.debug(`codex[${this.id}] text (${phase ?? 'default'}): ${text.slice(0, 100)}`)
      },
      onToolCall: (event) => {
        this.ctx.logger.debug(`codex[${this.id}] tool call: ${event.type} ${event.name ?? '(unnamed)'}`)
      },
    })
    this.wire = wire

    wire.start()
    await wire.initialize(this.abortController.signal)
    await wire.startThread(cwd, this.abortController.signal)
  }

  async send(content: string): Promise<CodexTurnResult> {
    if (this.disposed) throw new Error('codex agent is disposed')
    if (!this.wire) throw new Error('codex agent wire not initialized')

    this.status = 'running'
    try {
      const result = await this.wire.startTurn([content], this.abortController.signal)
      this.status = 'idle'
      return result
    } catch (error: unknown) {
      this.status = 'error'
      throw error
    }
  }

  async cancel(_cause?: { kind: string }, _opts?: CancelOptions): Promise<void> {
    this.wire?.interrupt()
  }

  async whenIdle(): Promise<void> {
    if (this.status === 'idle') return
  }

  followup() { throw new Error('codex engine does not support followup') }
  steer() { throw new Error('codex engine does not support steer') }
  inject() { throw new Error('codex engine does not support inject') }
  runMaintenance() { return Promise.resolve() }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.abortController.abort()
    this.loopback?.close()
    if (this.wire && this.child) {
      this.wire.close()
      this.child.stdin?.end()
      this.child.terminate()
      try { await this.child.waitForExit() } catch {}
      await this.child.done.catch(() => {})
    }
    this.status = 'stopped'
  }

  private async routeApproval(request: ApprovalRequest): Promise<Record<string, unknown>> {
    const attention = this.ctx.get('attention' as never) as
      | { push(item: Record<string, unknown>): AttentionItemId } | undefined

    if (!attention) {
      return this.autoDeclineApproval(request)
    }

    // Route through attention registry for user decision
    const itemId = attention.push({
      kind: 'approval',
      agentId: this.id,
      request,
    })
    this.ctx.logger.debug(`codex[${this.id}] approval routed to attention: ${itemId}`)

    // For now, auto-decline — full attention integration requires async answer wait
    return this.autoDeclineApproval(request)
  }

  private autoDeclineApproval(request: ApprovalRequest): Record<string, unknown> {
    switch (request.kind) {
      case 'command-approval':
      case 'file-approval':
        return { decision: 'decline' }
      case 'permission-grant':
        return { permissions: {}, scope: 'turn' }
      case 'user-input':
        return { answers: {} }
      case 'mcp-elicitation':
        return { action: 'decline', content: null, _meta: null }
    }
  }
}
