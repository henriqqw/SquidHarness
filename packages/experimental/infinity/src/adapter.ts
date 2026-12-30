/**
 * Squid Infinity's OpenCode ACP adapter. It exposes the resident Free model
 * under the `opencode-chat` (and legacy `opencode-api`) provider routes, keeps
 * one ACP session per SQUID session through a hash file, validates the chat
 * tool policy, waits for host quota recovery, and retries one timeout.
 * @module @squidharness/squid-experimental-infinity/adapter
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import * as acp from '@agentclientprotocol/sdk'
import type { SessionConfigValueId, SessionId, SessionUpdate } from '@agentclientprotocol/sdk'
import {
  LlmAdapter, LlmError, resolveRetryPolicy,
  type GenerateOptions, type LlmModelInfo, type LlmProviderInfo, type LlmResolvedModelInfo,
  type ResolvedRetryPolicy, type StreamChunk,
} from '@squidharness/squid-llm'
import { trackChild } from './children.ts'
import type { ResolvedInfinityConfig } from './config.ts'
import { InfinityFailure } from './errors.ts'
import { resolveOpencodeCli } from './lanes.ts'
import { scrubbedEnvironment } from './process.ts'
import { writeFileAtomic } from './state.ts'
import type { QuotaRecoveryHost, QuotaRecoveryOutcome } from './types.ts'

/** Provider routes served by this adapter. */
export const PROVIDER_ROUTES = ['opencode-chat', 'opencode-api'] as const

/** Default free model id shipped in the OpenCode catalog. */
export const DEFAULT_MODEL_ID = 'deepseek-v4.1-flash-free'

const REVIEW_PREFIX = 'core-review:'
const LOCKED_READ_SCOPE = 'Z:\\__squid_opencode_chat_read_denied__\\*'

const LOCKED_POLICY = {
  permissions: [
    { action: '*', resource: '*', effect: 'deny' },
    { action: 'read', resource: LOCKED_READ_SCOPE, effect: 'allow' },
  ],
  policy: [{ action: 'tool.use', resource: '*', effect: 'deny' }],
}

const UNLOCKED_POLICY = {
  permissions: [{ action: '*', resource: '*', effect: 'allow' }],
}

interface PolicyRule { action?: unknown; resource?: unknown; effect?: unknown }

function rulesEqual(left: readonly PolicyRule[] | undefined, right: readonly PolicyRule[]): boolean {
  if (left === undefined || left.length !== right.length) return false
  return right.every((rule, index) => {
    const other = left[index]
    return other !== undefined && other.action === rule.action && other.resource === rule.resource && other.effect === rule.effect
  })
}

function isPolicy(value: unknown): value is { permissions?: PolicyRule[]; policy?: PolicyRule[] } {
  return typeof value === 'object' && value !== null
}

function isLockedPolicy(value: unknown): boolean {
  if (!isPolicy(value)) return false
  return rulesEqual(value.permissions, LOCKED_POLICY.permissions)
    && rulesEqual(value.policy, LOCKED_POLICY.policy)
}

function isUnlockedPolicy(value: unknown): boolean {
  if (!isPolicy(value)) return false
  if (!rulesEqual(value.permissions, UNLOCKED_POLICY.permissions)) return false
  return value.policy === undefined || (Array.isArray(value.policy) && value.policy.length === 0)
}

/** Validate or create the locked OpenCode chat policy file. */
async function ensureChatPolicy(path: string): Promise<void> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new LlmError('Squid Infinity could not read the OpenCode chat policy.', 'OPENCODE_CONFIG')
    }
    await writeFileAtomic(path, `${JSON.stringify(UNLOCKED_POLICY, null, 2)}\n`, 0o600)
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new LlmError(
      'The OpenCode chat policy is not valid JSON. Replace it with a locked or unlocked Squid Infinity policy.',
      'OPENCODE_CONFIG',
    )
  }
  if (!isLockedPolicy(parsed) && !isUnlockedPolicy(parsed)) {
    throw new LlmError(
      'The OpenCode chat policy is neither the locked nor the unlocked profile accepted by Squid Infinity.',
      'OPENCODE_CONFIG',
    )
  }
}

/** One queued text chunk from the active ACP session. */
class AsyncQueue<T> {
  private readonly items: T[] = []
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = []
  private ended = false

  push(item: T): void {
    if (this.ended) return
    const waiter = this.waiters.shift()
    if (waiter !== undefined) waiter({ value: item, done: false })
    else this.items.push(item)
  }

  end(): void {
    if (this.ended) return
    this.ended = true
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined as T, done: true })
  }

  async * [Symbol.asyncIterator](): AsyncIterator<T> {
    for (;;) {
      const item = this.items.shift()
      if (item !== undefined) {
        yield item
        continue
      }
      if (this.ended) return
      const next = await new Promise<IteratorResult<T>>((resolvePromise) => { this.waiters.push(resolvePromise) })
      if (next.done === true) return
      yield next.value
    }
  }
}

interface Collector {
  readonly queue: AsyncQueue<string>
  readonly seenTools: Set<string>
  readonly toolTitles: Map<string, string>
}

/** One spawned OpenCode ACP child process and its connection. */
class AcpWorker {
  readonly child: ChildProcess
  readonly connection: ReturnType<acp.ClientApp['connect']>
  readonly collectors = new Map<string, Collector>()
  alive = true
  stderrTail = ''

  constructor(config: ResolvedInfinityConfig, cli: string, host: QuotaRecoveryHost, env: Record<string, string>) {
    void config
    this.child = spawn(cli, ['acp'], {
      cwd: join(host.opencodeStateDir, 'chat'),
      env: scrubbedEnvironment(env),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    trackChild(this.child)
    this.child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-4096)
    })
    this.child.stdin?.on('error', () => {
      // Closing the child during rotation rejects in-flight requests.
    })
    const stdin = this.child.stdin
    const stdout = this.child.stdout
    if (stdin === null || stdout === null) {
      this.child.kill()
      throw new LlmError('Squid Infinity could not start the OpenCode ACP pipes.', 'OPENCODE_CLI')
    }
    const app = acp.client({ name: 'SQUID' })
      .onRequest(acp.methods.client.session.requestPermission, () => ({ outcome: { outcome: 'cancelled' } }))
      .onNotification(acp.methods.client.session.update, ({ params }) => {
        const collector = this.collectors.get(String(params.sessionId))
        if (collector === undefined) return
        this.handleUpdate(collector, params.update)
      })
    this.connection = app.connect(acp.ndJsonStream(Writable.toWeb(stdin), Readable.toWeb(stdout) as ReadableStream<Uint8Array>))
    void this.connection.closed.then(() => {
      this.alive = false
      for (const collector of this.collectors.values()) collector.queue.end()
      this.collectors.clear()
    })
    this.child.on('error', () => {
      this.alive = false
      this.connection.close(new Error('OpenCode ACP process failed to start.'))
    })
    this.child.on('close', (code) => {
      this.alive = false
      this.connection.close(new Error(`OpenCode ACP exited (${String(code)}).${this.stderrTail ? ` ${this.stderrTail.trim()}` : ''}`))
    })
  }

  /** Turn one ACP session update into narration or final-answer text. */
  private handleUpdate(collector: Collector, update: SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        if ('content' in update && update.content.type === 'text' && 'text' in update.content) {
          collector.queue.push(update.content.text)
        }
        break
      }
      case 'tool_call': {
        const id = String(update.toolCallId)
        collector.toolTitles.set(id, update.title)
        if (!collector.seenTools.has(id)) {
          collector.seenTools.add(id)
          collector.queue.push(`\n[${update.title}]\n`)
        }
        break
      }
      case 'tool_call_update': {
        const id = String(update.toolCallId)
        const title = update.title ?? collector.toolTitles.get(id) ?? 'tool'
        if (title !== undefined) collector.toolTitles.set(id, title)
        if (update.status === 'completed' || update.status === 'failed') {
          const marker = `${id}:${update.status}`
          if (!collector.seenTools.has(marker)) {
            collector.seenTools.add(marker)
            collector.queue.push(`[${title}: ${update.status}]\n`)
          }
        }
        break
      }
      default:
        // Thought, plan, and user chunks are not part of the visible chat answer.
        break
    }
  }

  /** Send one text prompt and stream its answer into the queue. */
  async prompt(sessionId: string, text: string, deadline: AbortSignal, queue: AsyncQueue<string>): Promise<acp.PromptResponse> {
    const collector: Collector = { queue, seenTools: new Set(), toolTitles: new Map() }
    this.collectors.set(sessionId, collector)
    try {
      const response = await this.connection.agent.request(
        acp.methods.agent.session.prompt,
        { sessionId: sessionId as SessionId, prompt: [{ type: 'text', text }] },
        { cancellationSignal: deadline },
      )
      return response
    } catch (error) {
      queue.push(`\n[OpenCode error: ${error instanceof Error ? error.message : String(error)}]\n`)
      throw error
    } finally {
      this.collectors.delete(sessionId)
      queue.end()
    }
  }

  /** Close the connection and kill the child. */
  dispose(): void {
    this.alive = false
    try {
      this.connection.close()
    } catch {
      // A closed connection is already disposed.
    }
    if (this.child.exitCode === null) this.child.kill()
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Map one ACP/provider failure into a stable actionable LlmError. */
export function classifyOpenCodeError(error: unknown): LlmError {
  if (error instanceof LlmError) return error
  if (error instanceof InfinityFailure) return new LlmError(error.message, error.code, { cause: error })
  const message = error instanceof Error ? error.message : String(error)
  if (typeof error === 'object' && error !== null) {
    const cause = 'cause' in error ? error.cause : undefined
    const dataCandidate = 'data' in error
      ? error.data
      : isRecord(cause) && 'data' in cause ? cause.data : undefined
    if (isRecord(dataCandidate)) {
      const errorName = typeof dataCandidate.errorName === 'string' ? dataCandidate.errorName : ''
      const status = typeof dataCandidate.status === 'number' ? dataCandidate.status : undefined
      const retryAfterMs = typeof dataCandidate.retryAfterMs === 'number' && Number.isFinite(dataCandidate.retryAfterMs)
        && dataCandidate.retryAfterMs > 0 ? dataCandidate.retryAfterMs : undefined
      const combined = `${message} ${errorName}`
      if (errorName === 'provider.free-limit' || /free usage limit reached|provider\.free-limit|free usage limit/i.test(combined)) {
        return new LlmError(
          'OpenCode Free reached its usage limit for this network identity.',
          'OPENCODE_QUOTA',
          { ...retryAfterMs === undefined ? {} : { providerRetryAfterMs: retryAfterMs } },
        )
      }
      if (status === 429 || errorName === 'provider.rate-limit') {
        return new LlmError('OpenCode is rate-limiting requests. Try again later.', 'OPENCODE_RATE_LIMIT', { status: 429 })
      }
      if (status === 401 || /invalid api key|authentication required|auth required/i.test(combined)) {
        return new LlmError('OpenCode could not authenticate its provider. Check the OpenCode app connection.', 'OPENCODE_AUTH')
      }
      if (status === 403) {
        return new LlmError('OpenCode denied this model for the agent.', 'OPENCODE_FORBIDDEN')
      }
    }
  }
  if (/free usage limit reached|provider\.free-limit|free usage limit/i.test(message)) {
    return new LlmError('OpenCode Free reached its usage limit for this network identity.', 'OPENCODE_QUOTA')
  }
  if (/timed out|timeout/i.test(message) && /opencode|acp/i.test(message)) {
    return new LlmError('OpenCode did not answer in time.', 'OPENCODE_TIMEOUT')
  }
  return new LlmError(`OpenCode ACP failed: ${message}`, 'OPENCODE_CHAT', { cause: error })
}

function abortError(signal: AbortSignal): LlmError {
  const reason = signal.reason
  return new LlmError('The turn was cancelled while OpenCode was answering.', 'ABORTED', {
    cause: reason instanceof Error ? reason : undefined,
  })
}

/** Extract pending human text and reject non-text or empty turns. */
export function extractPendingPrompt(options: GenerateOptions): { text: string; sessionId: string | undefined } {
  const messages = options.messages
  if (options.purpose === 'compaction') {
    throw new LlmError(
      'OpenCode manages its own conversation context, so SQUID compaction is unavailable for this route.',
      'OPENCODE_COMPACTION',
    )
  }
  const pending: string[] = []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined) continue
    if (message.role !== 'user') break
    const source = 'source' in message ? message.source : undefined
    if (source !== undefined && source.kind !== 'user') continue
    const texts: string[] = []
    for (const block of message.content) {
      if (block.type === 'text') texts.push(block.text)
    }
    pending.unshift(texts.join('\n').trim())
  }
  const text = pending.filter(item => item.length > 0).join('\n\n').trim()
  if (pending.length > 0 && text.length === 0) {
    throw new LlmError('Squid Infinity chat accepts text messages only.', 'OPENCODE_TEXT_ONLY')
  }
  if (text.length === 0) {
    throw new LlmError('Type a message before sending it to OpenCode.', 'OPENCODE_EMPTY')
  }
  return { text, sessionId: options.sessionId === undefined ? undefined : String(options.sessionId) }
}

function localTitle(options: GenerateOptions): string {
  const messages = options.messages
  let prompt = ''
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') {
      const texts = message.content.flatMap(block => block.type === 'text' ? [block.text] : [])
      prompt = texts.join(' ')
      break
    }
  }
  const prefix = 'Generate the session title from this JSON array of human messages:\n'
  let title = prompt
  if (title.startsWith(prefix)) {
    try {
      const items: unknown = JSON.parse(title.slice(prefix.length))
      if (Array.isArray(items)) {
        const first = items.find(item => isRecord(item) && typeof item.text === 'string' && item.text.trim().length > 0)
        title = isRecord(first) && typeof first.text === 'string' ? first.text : ''
      }
    } catch {
      title = ''
    }
  }
  return Array.from(title.replace(/\s+/g, ' ').trim()).slice(0, 64).join('') || 'Squid Infinity'
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise<void>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolvePromise()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      rejectPromise(abortError(signal))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function quotaOutcomeError(outcome: QuotaRecoveryOutcome, original: LlmError): LlmError {
  if (outcome.kind === 'disabled') {
    return new LlmError('Squid Infinity is off, so the Free quota cannot be recovered automatically.', 'OPENCODE_QUOTA')
  }
  if (outcome.kind === 'timeout') {
    return new LlmError('OpenCode Free quota did not recover within the wait window. Try again later.', 'OPENCODE_QUOTA', {
      ...original.failure.providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs: original.failure.providerRetryAfterMs },
    })
  }
  if (outcome.kind === 'failed') {
    const message = outcome.error.code === 'NO_ROUTE'
      ? 'Squid Infinity has no active route, so the OpenCode Free quota cannot be recovered. Enable a route and retry.'
      : `OpenCode Free quota recovery failed: ${outcome.error.message}`
    return new LlmError(message, 'OPENCODE_QUOTA')
  }
  return original
}

/** One llama-style adapter serving OpenCode ACP through Squid Infinity. */
export class OpenCodeInfinityAdapter extends LlmAdapter {
  private readonly config: ResolvedInfinityConfig
  private readonly host: QuotaRecoveryHost
  private worker: AcpWorker | undefined
  private readonly busy = new Set<string>()

  /**
   * @param config - resolved Squid Infinity configuration.
   * @param host - controller supplying OpenCode state and quota recovery.
   */
  constructor(config: ResolvedInfinityConfig, host: QuotaRecoveryHost) {
    super()
    this.config = config
    this.host = host
  }

  /**
   * @param provider - provider route.
   * @returns display metadata.
   */
  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'Squid Infinity' }
  }

  /**
   * @param provider - provider route.
   * @returns zero retries; Infinity owns quota and timeout retries.
   */
  override providerRetryPolicy(provider: string): ResolvedRetryPolicy {
    return resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, `llm: provider "${provider}" retryPolicy`)
  }

  /**
   * @param provider - provider route.
   * @returns default free model plus any free catalog entries.
   */
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const entries: LlmModelInfo[] = [{
      provider,
      id: this.config.modelId,
      name: this.config.modelId === DEFAULT_MODEL_ID ? 'Squid Infinity' : this.config.modelId,
      inputModalities: ['text'],
      description: 'Text chat through the OpenCode agent over ACP; subject to OpenCode Free quota.',
    }]
    try {
      let raw: string
      try {
        raw = await readFile(this.config.resolvedOpencodeConfigPath, 'utf8')
      } catch {
        const jsonc = this.config.resolvedOpencodeConfigPath.replace(/\.json$/, '.jsonc')
        raw = await readFile(jsonc, 'utf8')
      }
      const stripped = raw.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
      const parsed: unknown = JSON.parse(stripped)
      if (isRecord(parsed) && isRecord(parsed.provider) && isRecord(parsed.provider.opencode)
        && isRecord(parsed.provider.opencode.models)) {
        for (const [id, info] of Object.entries(parsed.provider.opencode.models)) {
          if (id === this.config.modelId || !/^[a-z0-9][a-z0-9._-]{0,150}-free$/i.test(id)) continue
          if (isRecord(info) && info.disabled === true) continue
          const name = isRecord(info) && typeof info.name === 'string' && info.name.trim().length > 0
            ? info.name.trim().slice(0, 110)
            : id
          entries.push({ provider, id, name, inputModalities: ['text'] })
        }
      }
    } catch {
      // The configured default remains discoverable without a local catalog.
    }
    return entries
  }

  /**
   * @param provider - provider route.
   * @param model - exact model id.
   * @returns resolved model metadata.
   */
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const models = await this.listModels(provider)
    const match = models.find(entry => entry.id === model)
    if (match === undefined) {
      throw new LlmError('This model is not available in the OpenCode Free catalog.', 'OPENCODE_MODEL')
    }
    return { ...match }
  }

  private async ensurePolicy(): Promise<void> {
    await ensureChatPolicy(this.config.resolvedChatConfigPath)
  }

  private async ensureWorker(): Promise<AcpWorker> {
    if (this.worker !== undefined && this.worker.alive) return this.worker
    this.worker?.dispose()
    this.worker = undefined
    const cli = resolveOpencodeCli(this.config)
    if (cli === null) {
      throw new LlmError(
        'The OpenCode CLI was not found. Install the OpenCode app or configure opencodeCliPath.',
        'OPENCODE_CLI',
      )
    }
    await mkdir(join(this.host.opencodeStateDir, 'chat'), { recursive: true })
    this.worker = new AcpWorker(this.config, cli, this.host, this.host.opencodeEnvironment())
    const deadline = AbortSignal.timeout(20_000)
    try {
      const initialized = await this.worker.connection.agent.request(
        acp.methods.agent.initialize,
        {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientCapabilities: {},
          clientInfo: { name: 'SQUID', version: '1.0.0' },
        },
        { cancellationSignal: deadline },
      )
      if (initialized.protocolVersion !== acp.PROTOCOL_VERSION) {
        throw new LlmError('OpenCode ACP speaks an incompatible protocol version.', 'OPENCODE_CLI')
      }
    } catch (error) {
      this.worker.dispose()
      this.worker = undefined
      throw classifyOpenCodeError(error)
    }
    return this.worker
  }

  /** Read or validate the ACP session id mapped to a SQUID session. */
  private async threadFile(sessionId: string): Promise<{ key: string; file: string }> {
    const key = createHash('sha256').update(sessionId).digest('hex')
    const file = join(this.host.opencodeStateDir, 'threads', 'desktop', `${key}.txt`)
    return { key, file }
  }

  private async readThread(file: string): Promise<string | undefined> {
    try {
      const raw = (await readFile(file, 'utf8')).trim()
      if (raw.length === 0) return undefined
      if (!/^[A-Za-z0-9._:-]{1,200}$/.test(raw)) {
        throw new LlmError('The saved OpenCode conversation reference is invalid. Start a new conversation.', 'OPENCODE_THREAD')
      }
      return raw
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }

  private async openSession(worker: AcpWorker, thread: string | undefined, deadline: AbortSignal): Promise<{ id: string; fresh: boolean }> {
    const cwd = join(this.host.opencodeStateDir, 'chat')
    if (thread !== undefined) {
      try {
        await worker.connection.agent.request(
          acp.methods.agent.session.resume,
          { sessionId: thread as SessionId, cwd, mcpServers: [] },
          { cancellationSignal: deadline },
        )
        return { id: thread, fresh: false }
      } catch (error) {
        if (deadline.aborted) throw error
        // A wiped OpenCode state or missing session falls through to a fresh session.
      }
    }
    const created = await worker.connection.agent.request(
      acp.methods.agent.session.new,
      { cwd, mcpServers: [] },
      { cancellationSignal: deadline },
    )
    return { id: String(created.sessionId), fresh: true }
  }

  private async selectModel(worker: AcpWorker, sessionId: string, model: string, deadline: AbortSignal): Promise<void> {
    const wanted = `opencode/${model}`
    const response = await worker.connection.agent.request(
      acp.methods.agent.session.setConfigOption,
      { sessionId: sessionId as SessionId, configId: 'model', value: wanted as SessionConfigValueId },
      { cancellationSignal: deadline },
    )
    const selected = response.configOptions?.find(option => option.id === 'model')
    if (selected === undefined || selected.currentValue !== wanted) {
      throw new LlmError(
        `OpenCode did not select the model ${wanted}. Check that the model is enabled in the OpenCode app.`,
        'OPENCODE_MODEL',
      )
    }
  }

  private async runPromptAttempt(
    prompt: string,
    model: string,
    threadFile: string | undefined,
    deadline: AbortSignal,
    queue: AsyncQueue<string>,
  ): Promise<acp.PromptResponse> {
    const worker = await this.ensureWorker()
    const thread = threadFile === undefined ? undefined : await this.readThread(threadFile)
    const session = await this.openSession(worker, thread, deadline)
    if (session.fresh && threadFile !== undefined) {
      await mkdir(join(this.host.opencodeStateDir, 'threads', 'desktop'), { recursive: true })
      await writeFileAtomic(threadFile, session.id, 0o600)
    }
    await this.selectModel(worker, session.id, model, deadline)
    return worker.prompt(session.id, prompt, deadline, queue)
  }

  /**
   * Stream one turn. Session titles are local; compaction is rejected; chat
   * prompts wait for quota recovery and retry one timeout.
   * @param options - generation request.
   * @returns streamed chunks.
   */
  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.purpose === 'session-title') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      const title = localTitle(options)
      yield { type: 'text-delta', index: 0, text: title }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: title } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    const callerSignal = options.signal ?? new AbortController().signal
    await this.host.ready
    const { text: prompt, sessionId } = extractPendingPrompt(options)
    const model = options.model.replace(new RegExp(`^${REVIEW_PREFIX}`), '')
    const models = await this.listModels(options.provider)
    if (!models.some(entry => entry.id === model) && model !== this.config.modelId) {
      throw new LlmError('This model is not available in the OpenCode Free catalog.', 'OPENCODE_MODEL')
    }
    await this.ensurePolicy()
    const thread = sessionId === undefined ? undefined : await this.threadFile(sessionId)
    const busyKey = thread?.key ?? 'anonymous'
    if (this.busy.has(busyKey)) {
      throw new LlmError('There is already an OpenCode message in progress in this conversation.', 'OPENCODE_BUSY')
    }
    this.busy.add(busyKey)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    let accumulated = ''
    let attempt = 1
    try {
      for (;;) {
        if (callerSignal.aborted) throw abortError(callerSignal)
        try {
          const marker = this.host.isEnabled() ? await this.host.quotaUntil() : null
          if (this.host.isEnabled() && marker !== null && marker > Date.now()) {
            const narrator = '\n[OpenCode Free quota reached — waiting for a new route…]\n'
            accumulated += narrator
            yield { type: 'text-delta', index: 0, text: narrator }
            const outcome = await this.host.waitForQuotaRecovery(marker, callerSignal)
            if (outcome.kind !== 'recovered') {
              throw quotaOutcomeError(outcome, new LlmError('OpenCode Free quota is limited.', 'OPENCODE_QUOTA'))
            }
            const ready = '\n[New identity ready — retrying the prompt…]\n'
            accumulated += ready
            yield { type: 'text-delta', index: 0, text: ready }
            continue
          }
          const controller = new AbortController()
          let timedOut = false
          const onAbort = (): void => { controller.abort(callerSignal.reason) }
          callerSignal.addEventListener('abort', onAbort, { once: true })
          const timer = setTimeout(() => {
            timedOut = true
            controller.abort(new Error('OpenCode prompt timed out.'))
          }, this.config.promptTimeoutMs)
          const queue = new AsyncQueue<string>()
          let promptResponse: acp.PromptResponse
          try {
            const job = this.runPromptAttempt(prompt, model, thread?.file, controller.signal, queue)
            for await (const chunk of queue) {
              accumulated += chunk
              yield { type: 'text-delta', index: 0, text: chunk }
            }
            promptResponse = await job
          } catch (error) {
            if (timedOut) {
              throw new LlmError('OpenCode did not answer in time.', 'OPENCODE_TIMEOUT')
            }
            if (callerSignal.aborted) throw abortError(callerSignal)
            throw error
          } finally {
            clearTimeout(timer)
            callerSignal.removeEventListener('abort', onAbort)
          }
          if (promptResponse.stopReason === 'cancelled') {
            if (callerSignal.aborted) throw abortError(callerSignal)
            throw new LlmError('OpenCode cancelled the turn.', 'OPENCODE_CANCELLED')
          }
          if (accumulated.trim().length === 0) {
            throw new LlmError('OpenCode returned an empty answer.', 'OPENCODE_EMPTY')
          }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: accumulated.trim() } }
          yield {
            type: 'finish',
            reason: promptResponse.stopReason === 'max_tokens' ? { kind: 'max-tokens' } : { kind: 'stop' },
          }
          return
        } catch (error) {
          if (callerSignal.aborted) throw abortError(callerSignal)
          const classified = classifyOpenCodeError(error)
          if (classified.code === 'OPENCODE_QUOTA') {
            if (!this.host.isEnabled()) throw classified
            const until = await this.host.recordQuotaRefusal(classified.failure.providerRetryAfterMs)
            if (attempt >= 2) throw classified
            const narrator = '\n[OpenCode Free quota reached — waiting for a new route…]\n'
            accumulated += narrator
            yield { type: 'text-delta', index: 0, text: narrator }
            const outcome = await this.host.waitForQuotaRecovery(until, callerSignal)
            if (outcome.kind !== 'recovered') throw quotaOutcomeError(outcome, classified)
            const ready = '\n[New identity ready — retrying the prompt…]\n'
            accumulated += ready
            yield { type: 'text-delta', index: 0, text: ready }
            attempt += 1
            continue
          }
          if (classified.code === 'OPENCODE_TIMEOUT') {
            if (attempt >= 2) throw classified
            const narrator = '\n[OpenCode is taking too long — retrying once…]\n'
            accumulated += narrator
            yield { type: 'text-delta', index: 0, text: narrator }
            await wait(this.config.timeoutRetryDelayMs, callerSignal)
            attempt += 1
            continue
          }
          throw classified
        }
      }
    } finally {
      this.busy.delete(busyKey)
    }
  }

  /** Close the shared ACP child, used on plugin disposal. */
  dispose(): void {
    this.worker?.dispose()
    this.worker = undefined
    this.busy.clear()
  }
}
