/**
 * Multi-turn Codex app-server wire adapter. Builds on the JSON-RPC line
 * transport and adds multi-turn conversation support with an approval callback.
 *
 * The one-shot subagent uses this with auto-decline; the full engine uses it
 * with an approval callback that routes through ctx.attention.
 *
 * @module @squidharness/squid-codex-protocol/wire
 */

import type { Readable, Writable } from 'node:stream'
import type { ContentBlock } from '@squidharness/squid-llm'
import type { SubagentResult } from '@squidharness/squid-subagent'
import { JsonRpcLineTransport } from '@squidharness/squid-sdk-protocol'
import type {
  ApprovalDecisionFn,
  ApprovalRequest,
  CodexPermissionMode,
  CodexToolCallEvent,
  CodexTurnResult,
  CodexWireFailureFacts,
  JsonObject,
} from './types.ts'

const THREAD_PERMISSION_PARAMS: Readonly<Record<CodexPermissionMode, JsonObject>> = {
  never: { approvalPolicy: 'never' },
  'approve-for-me': {
    approvalPolicy: 'on-request',
    approvalsReviewer: 'auto_review',
    sandbox: 'workspace-write',
  },
  'dangerously-bypass-approvals-and-sandbox': {
    approvalPolicy: 'never',
    sandbox: 'danger-full-access',
  },
}

function object(value: unknown, label: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`codex-protocol: app-server returned invalid ${label}`)
  }
  return value as JsonObject
}

function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`codex-protocol: app-server returned invalid ${label}`)
  }
  return value
}

function unattendedDecision(params: JsonObject): 'cancel' | 'decline' {
  const available = params.availableDecisions
  if (available === undefined || available === null) return 'decline'
  if (Array.isArray(available)) {
    if (available.includes('cancel')) return 'cancel'
    if (available.includes('decline')) return 'decline'
  }
  throw new Error('codex-protocol: app-server offered no unattended approval decision')
}

function numericHttpStatus(value: unknown): number | undefined {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= 0
    && value <= 65_535
    ? value
    : undefined
}

interface ParsedFailureInfo {
  readonly category: CodexWireFailureFacts['category']
  readonly httpStatus?: number | undefined
  readonly maxTokens?: true
  readonly sandboxFailure?: true
}

function objectFailureInfo(value: JsonObject): ParsedFailureInfo {
  const keys = Object.keys(value)
  const category = keys[0]
  if (keys.length !== 1 || category === undefined) return { category: 'unknown' }
  const detail = value[category]
  if (detail === null || typeof detail !== 'object' || Array.isArray(detail)) return { category: 'unknown' }
  const fields = detail as JsonObject
  switch (category) {
    case 'httpConnectionFailed':
    case 'responseStreamConnectionFailed':
    case 'responseStreamDisconnected':
    case 'responseTooManyFailedAttempts':
    {
      const httpStatus = numericHttpStatus(fields.httpStatusCode)
      return httpStatus === undefined
        ? { category: 'transport' }
        : { category: 'transport', httpStatus }
    }
    case 'activeTurnNotSteerable':
      return { category: 'product-error' }
    default:
      return { category: 'unknown' }
  }
}

function failureInfo(turn: JsonObject): ParsedFailureInfo {
  if (turn.status !== 'failed') return { category: 'unknown' }
  const error = turn.error
  if (error === null || typeof error !== 'object' || Array.isArray(error)) return { category: 'unknown' }
  const info = (error as JsonObject).codexErrorInfo
  if (typeof info === 'string') {
    switch (info) {
      case 'contextWindowExceeded': return { category: 'limit', maxTokens: true }
      case 'sessionBudgetExceeded':
      case 'usageLimitExceeded': return { category: 'limit' }
      case 'serverOverloaded':
      case 'internalServerError': return { category: 'service' }
      case 'cyberPolicy':
      case 'misalignmentPolicyViolation':
      case 'unauthorized': return { category: 'access-policy' }
      case 'badRequest':
      case 'threadRollbackFailed':
      case 'other': return { category: 'product-error' }
      case 'sandboxError': return { category: 'access-policy', sandboxFailure: true }
      default: return { category: 'unknown' }
    }
  }
  return info !== null && typeof info === 'object' && !Array.isArray(info)
    ? objectFailureInfo(info as JsonObject)
    : { category: 'unknown' }
}

function thrown(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error(`codex-protocol: app-server request aborted: ${String(signal.reason)}`)
}

async function raceAbort<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void pending.catch(() => {})
    throw abortError(signal)
  }
  let rejectAbort!: (error: Error) => void
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
  const onAbort = (): void => { rejectAbort(abortError(signal)) }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    return await Promise.race([pending, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

export interface CodexWireOptions {
  readonly permissionMode: CodexPermissionMode
  readonly model?: string
  readonly onApproval?: ApprovalDecisionFn
  readonly onToolCall?: (event: CodexToolCallEvent) => void
  readonly onText?: (text: string, phase: string | null) => void
}

/**
 * Multi-turn Codex app-server wire connection. Supports creating a thread,
 * running multiple turns on it, and routing approval requests through a callback.
 */
export class CodexWire {
  private readonly transport: JsonRpcLineTransport
  private readonly fatal = Promise.withResolvers<never>()
  private threadId: string | undefined
  private turnId: string | undefined
  private turnCompleted: PromiseWithResolvers<JsonObject> | undefined
  private readonly options: CodexWireOptions
  private lastFinalAnswer: string | undefined
  private lastUnphasedAnswer: string | undefined
  private failure: CodexWireFailureFacts | undefined
  private toolCalls: CodexToolCallEvent[] = []
  private inputEnded = false
  private terminalObserved = false
  private closed = false

  constructor(
    private readonly input: Readable,
    output: Writable,
    options: CodexWireOptions,
  ) {
    this.options = options
    void this.fatal.promise.catch(() => {})
    this.transport = new JsonRpcLineTransport(input, output)
    this.transport.onRequest((method, params) => this.handleServerRequest(method, params))
    this.transport.onNotification((method, params) => {
      try {
        this.handleNotification(method, params)
      } catch (error: unknown) {
        this.fail(thrown(error))
      }
    })
    this.input.on('error', this.onInputError)
    this.input.on('end', this.onInputEnd)
    output.on('error', this.onOutputError)
  }

  start(): void { this.transport.start() }

  get currentThreadId(): string | undefined { return this.threadId }

  endedBeforeTerminal(): boolean {
    return this.inputEnded && !this.terminalObserved
  }

  async initialize(signal: AbortSignal): Promise<void> {
    object(await this.guarded(this.transport.request('initialize', {
      clientInfo: { name: 'squidharness', title: 'SQUID', version: '0.0.1' },
      capabilities: { experimentalApi: false, requestAttestation: false },
    }, signal), signal), 'initialize response')
    this.transport.notify('initialized')
    await this.guarded(this.transport.flush(), signal)
  }

  async startThread(cwd: string, signal: AbortSignal, threadId?: string): Promise<string> {
    const response = object(await this.guarded(this.transport.request('thread/start', {
      cwd,
      ephemeral: threadId === undefined,
      ...threadId !== undefined ? { id: threadId } : {},
      ...this.options.model === undefined ? {} : { model: this.options.model },
      ...THREAD_PERMISSION_PARAMS[this.options.permissionMode],
    }, signal), signal), 'thread/start response')
    const thread = object(response.thread, 'thread/start thread')
    const id = string(thread.id, 'thread/start thread id')
    this.threadId = id
    return id
  }

  async startTurn(texts: readonly string[], signal: AbortSignal): Promise<CodexTurnResult> {
    this.lastFinalAnswer = undefined
    this.lastUnphasedAnswer = undefined
    this.failure = undefined
    this.toolCalls = []
    this.terminalObserved = false

    const completion = Promise.withResolvers<JsonObject>()
    this.turnCompleted = completion
    const threadId = this.threadId as string

    try {
      const response = object(await this.guarded(this.transport.request('turn/start', {
        threadId,
        input: texts.map(text => ({ type: 'text', text, text_elements: [] })),
      }, signal), signal), 'turn/start response')
      const turn = object(response.turn, 'turn/start turn')
      this.turnId = string(turn.id, 'turn/start turn id')
    } catch (error: unknown) {
      this.failure = { stage: 'turn-start', category: 'unknown' }
      throw error
    }

    let terminal: JsonObject
    try {
      const params = await this.guarded(completion.promise, signal)
      terminal = object(params.turn, 'turn/completed turn')
    } catch (error: unknown) {
      if (this.failure === undefined) this.failure = { stage: 'turn', category: 'unknown' }
      throw error
    }

    const status = terminal.status as string
    if (status === 'completed') {
      return {
        status: 'completed',
        texts: this.collectTextArray(),
        toolCalls: this.toolCalls,
      }
    }

    const parsed = failureInfo(terminal)
    this.failure = parsed.httpStatus === undefined
      ? { stage: 'turn', category: parsed.category }
      : { stage: 'turn', category: parsed.category, httpStatus: parsed.httpStatus }

    if (parsed.maxTokens) {
      return {
        status: 'failed',
        texts: this.collectTextArray(),
        toolCalls: this.toolCalls,
        failure: this.failure,
      }
    }

    if (status === 'interrupted') {
      return {
        status: 'interrupted',
        texts: this.collectTextArray(),
        toolCalls: this.toolCalls,
      }
    }

    return {
      status: 'failed',
      texts: this.collectTextArray(),
      toolCalls: this.toolCalls,
      failure: this.failure,
      diagnostic: `codex-protocol: turn ended with status ${status}: ${parsed.category}`,
    }
  }

  /**
   * Run a single turn and return a SubagentResult (one-shot convenience).
   */
  async runOneShotTurn(texts: readonly string[], signal: AbortSignal): Promise<SubagentResult> {
    const result = await this.startTurn(texts, signal)
    const output = this.collectOutput()
    if (result.status === 'completed') {
      return { output, stopReason: 'completed' }
    }
    if (result.failure?.category === 'limit') {
      return { output, stopReason: 'max-tokens' }
    }
    throw new Error(`codex-protocol: turn ended with status ${result.status}`)
  }

  interrupt(): void {
    if (this.threadId === undefined || this.turnId === undefined || this.closed) return
    void this.transport.request('turn/interrupt', {
      threadId: this.threadId,
      turnId: this.turnId,
    }).catch(() => {})
  }

  collectOutput(): ContentBlock[] {
    const selected = this.lastFinalAnswer ?? this.lastUnphasedAnswer
    return selected !== undefined && selected.trim().length > 0
      ? [{ type: 'text', text: selected }]
      : []
  }

  collectFailure(): CodexWireFailureFacts | undefined {
    return this.failure
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.input.off('end', this.onInputEnd)
    this.transport.close()
  }

  private collectTextArray(): string[] {
    const texts: string[] = []
    if (this.lastFinalAnswer !== undefined) texts.push(this.lastFinalAnswer)
    else if (this.lastUnphasedAnswer !== undefined) texts.push(this.lastUnphasedAnswer)
    return texts
  }

  private async guarded<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
    return raceAbort(Promise.race([this.fatal.promise, pending]), signal)
  }

  private fail(error: Error): void { this.fatal.reject(error) }

  private readonly onInputError = (error: Error): void => { this.fail(error) }
  private readonly onOutputError = (error: Error): void => { this.fail(error) }
  private readonly onInputEnd = (): void => {
    this.inputEnded = true
    this.fail(new Error('codex-protocol: app-server protocol stream closed'))
  }

  private async handleServerRequest(method: string, params: JsonObject): Promise<unknown> {
    try {
      if (this.options.onApproval) {
        const kind = this.approvalKind(method)
        if (kind !== undefined) {
          return this.options.onApproval({ kind, params })
        }
      }
      switch (method) {
        case 'item/commandExecution/requestApproval':
        case 'item/fileChange/requestApproval': {
          const decision = unattendedDecision(params)
          return { decision }
        }
        case 'item/permissions/requestApproval':
          return { permissions: {}, scope: 'turn' }
        case 'item/tool/requestUserInput':
          return { answers: {} }
        case 'mcpServer/elicitation/request':
          return { action: 'decline', content: null, _meta: null }
        default:
          throw new Error(`codex-protocol: unsupported app-server request ${JSON.stringify(method)}`)
      }
    } catch (error: unknown) {
      const normalized = thrown(error)
      this.fail(normalized)
      return Promise.reject(normalized)
    }
  }

  private approvalKind(method: string): ApprovalRequest['kind'] | undefined {
    switch (method) {
      case 'item/commandExecution/requestApproval': return 'command-approval'
      case 'item/fileChange/requestApproval': return 'file-approval'
      case 'item/permissions/requestApproval': return 'permission-grant'
      case 'item/tool/requestUserInput': return 'user-input'
      case 'mcpServer/elicitation/request': return 'mcp-elicitation'
      default: return undefined
    }
  }

  private handleNotification(method: string, params: JsonObject): void {
    if (method === 'item/completed') {
      const threadId = string(params.threadId, 'item/completed thread id')
      if (threadId !== this.threadId) return
      const item = object(params.item, 'item/completed item')

      if (item.type === 'commandExecution' || item.type === 'fileChange') {
        const event: CodexToolCallEvent = {
          type: item.type as 'commandExecution' | 'fileChange',
          name: typeof item.name === 'string' ? item.name : undefined,
          status: typeof item.status === 'string' ? item.status : undefined,
          data: item,
        }
        this.toolCalls.push(event)
        this.options.onToolCall?.(event)
      }

      if (item.type !== 'agentMessage') return
      const text = typeof item.text === 'string'
        ? item.text
        : (() => { throw new Error('codex-protocol: invalid agent message') })()
      if (item.phase === 'final_answer') this.lastFinalAnswer = text
      else if (item.phase === null) this.lastUnphasedAnswer = text
      this.options.onText?.(text, typeof item.phase === 'string' ? item.phase : null)
      return
    }

    if (method !== 'turn/completed') return
    const threadId = string(params.threadId, 'turn/completed thread id')
    if (threadId !== this.threadId) return
    const turn = object(params.turn, 'turn/completed turn')
    string(turn.id, 'turn/completed turn id')
    this.terminalObserved = true
    this.turnCompleted?.resolve(params)
  }
}
