/**
 * Host egress control: WARP status and registration repair, user-supplied
 * credential management, proxy-identity rotation shared with LLM adapters, and
 * automatic retry after a provider limit response.
 *
 * @module @squidharness/squid-egress-control
 */
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { Context, Events } from '@squidharness/cordis'
import z from '@squidharness/schemastery'
import { TypertRemoteService, Remote } from '@squidharness/squid-typert-protocol'
import { credentialRef } from '@squidharness/squid-credentials'
import type { RequestErrorAction } from '@squidharness/squid-agent'
import type {} from '@squidharness/squid-subprocess'
import { removePaths } from './cleanup.ts'
import { errorMessage, isRetryableFailure, parseWarpStatus, warpStateOf } from './parse.ts'
import { defaultStatePaths, defaultWarpCandidates } from './platform.ts'
import type {
  AutoRetryStatus,
  EgressActionName,
  EgressActionResult,
  EgressErrorCode,
  EgressKeyInfo,
  EgressRotationControl,
  EgressStatus,
  WarpConnectionState,
  WarpStatus,
} from './types.ts'

export type * from './types.ts'

const DEFAULT_LICENSE_REF = 'WARP_LICENSE_KEY'
const DEFAULT_COMMAND_TIMEOUT_MS = 20_000
const DEFAULT_MAX_AUTO_RETRIES = 3
const DEFAULT_RETRY_DELAY_MS = 1_000
const COMMAND_OUTPUT_BYTES = 64 * 1024
const COMMAND_GRACE_MS = 1_000

/** Configuration of the Host egress-control service. */
export interface Config {
  /** Explicit `warp-cli` path or command; when set, PATH and platform candidates are not tried. */
  warpBinary?: string
  /** Local state paths removed by `clearLocalState`; defaults per platform. */
  warpStatePaths?: string[]
  /** Credential reference holding the WARP license key. */
  licenseCredentialRef?: string
  /** Additional credential references managed from the keys dialog. */
  keyRefs?: string[]
  /** Timeout for one `warp-cli` invocation. */
  commandTimeoutMs?: number
  /** Whether limit failures rotate identity and request one retry. */
  autoRetry?: boolean
  /** Automatic retries allowed for one Turn step. */
  maxAutoRetries?: number
  /** Delay before an automatic retry, giving the new registration time to settle. */
  retryDelayMs?: number
}

interface ResolvedConfig {
  readonly warpBinary?: string
  readonly warpStatePaths: readonly string[]
  readonly licenseCredentialRef: string
  readonly keyRefs: readonly string[]
  readonly commandTimeoutMs: number
  readonly autoRetry: boolean
  readonly maxAutoRetries: number
  readonly retryDelayMs: number
}

interface WarpCommandResult {
  readonly ok: boolean
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  /** Failure detail when the subprocess could not run. */
  readonly failure?: string
}

interface ActionOutcome {
  readonly ok: boolean
  readonly error?: EgressErrorCode
  readonly detail?: string
  readonly removedPaths?: number
}

/**
 * Resolve service configuration, applying documented defaults in one place.
 * @param config - validated plugin configuration.
 * @returns the resolved configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  const licenseCredentialRef = config.licenseCredentialRef ?? DEFAULT_LICENSE_REF
  const keyRefs = [...new Set([licenseCredentialRef, ...(config.keyRefs ?? [])])]
  const configuredPaths = config.warpStatePaths ?? []
  const warpStatePaths = configuredPaths.length > 0
    ? configuredPaths
    : defaultStatePaths(process.platform, process.env.ProgramData)
  return {
    ...(config.warpBinary !== undefined ? { warpBinary: config.warpBinary } : {}),
    warpStatePaths,
    licenseCredentialRef,
    keyRefs,
    commandTimeoutMs: config.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
    autoRetry: config.autoRetry ?? true,
    maxAutoRetries: config.maxAutoRetries ?? DEFAULT_MAX_AUTO_RETRIES,
    retryDelayMs: config.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
  }
}

function commandFailure(result: WarpCommandResult, command: string): string {
  const detail = result.failure ?? result.stderr.trim()
  if (detail.length > 0) return `${command}: ${detail}`
  return `${command} failed with exit code ${String(result.exitCode)}`
}

/**
 * Wait for a bounded delay that ends early when the signal aborts.
 * @param ms - delay in milliseconds.
 * @param signal - cancellation signal.
 * @returns true when the full delay elapsed, false when aborted.
 */
export function delay(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  if (ms <= 0) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Host egress control service: WARP status and repair, rotation seam, and automatic retry. */
export default class EgressControlService extends TypertRemoteService implements EgressRotationControl {
  static inject = ['subprocess', 'credentials']

  static Config: z<Config> = z.object({
    warpBinary: z.string().default('warp-cli'),
    warpStatePaths: z.array(z.string()).default([]),
    licenseCredentialRef: z.string().default(DEFAULT_LICENSE_REF),
    keyRefs: z.array(z.string()).default([]),
    commandTimeoutMs: z.number().step(1).min(1_000).max(120_000).default(DEFAULT_COMMAND_TIMEOUT_MS),
    autoRetry: z.boolean().default(true),
    maxAutoRetries: z.number().step(1).min(0).max(20).default(DEFAULT_MAX_AUTO_RETRIES),
    retryDelayMs: z.number().step(1).min(0).max(60_000).default(DEFAULT_RETRY_DELAY_MS),
  })

  private readonly resolved: ResolvedConfig
  private binary: string | undefined
  private knownProxies: readonly string[] = []
  private proxyIndex = 0
  private rotations = 0
  private lastRotationAt: string | undefined
  private lastError: EgressErrorCode | undefined
  private autoRetries = 0
  private retriesBySession = new WeakMap<object, Map<string, number>>()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'egress')
    this.resolved = resolveConfig(config)
    ctx.on('agent/request-error', async (payload, next) => this.recover(payload, next))
  }

  /**
   * Report WARP, identity, and automatic-retry status for the chat bar.
   * @returns the current egress status.
   */
  @Remote('status')
  async status(): Promise<EgressStatus> {
    return this.snapshot()
  }

  /**
   * Advance the proxy identity and re-register WARP so the next request leaves
   * through a new address.
   * @returns the action outcome with fresh status.
   */
  @Remote('rotate')
  async rotate(): Promise<EgressActionResult> {
    return this.perform('rotate', () => this.rotateIdentity())
  }

  /**
   * Ensure a WARP registration exists from the configured license key and
   * connect the daemon, reusing an existing registration when present.
   * @returns the action outcome with fresh status.
   */
  @Remote('repairWarp')
  async repairWarp(): Promise<EgressActionResult> {
    return this.perform('repairWarp', async () => {
      const binary = await this.resolveBinary()
      if (binary === undefined) return { ok: false, error: 'warp-unavailable' }
      await this.runWarp(binary, ['disconnect'])
      const shown = await this.runWarp(binary, ['registration', 'show'])
      if (!shown.ok) {
        const created = await this.runWarp(binary, ['--accept-tos', 'registration', 'new'])
        if (!created.ok) {
          return { ok: false, error: 'warp-failed', detail: commandFailure(created, 'registration new') }
        }
      }
      const licenseFailure = await this.applyLicense(binary)
      if (licenseFailure !== undefined) return { ok: false, error: 'warp-failed', detail: licenseFailure }
      const connected = await this.runWarp(binary, ['connect'])
      if (!connected.ok) {
        return { ok: false, error: 'warp-failed', detail: commandFailure(connected, 'connect') }
      }
      return { ok: true }
    })
  }

  /**
   * Disconnect WARP, delete its registration, remove configured local state
   * paths, and reset the local rotation counters.
   * @returns the action outcome with fresh status and removed path count.
   */
  @Remote('clearLocalState')
  async clearLocalState(): Promise<EgressActionResult> {
    return this.perform('clearLocalState', async () => {
      const binary = await this.resolveBinary()
      if (binary !== undefined) {
        await this.runWarp(binary, ['disconnect'])
        await this.runWarp(binary, ['registration', 'delete'])
      }
      const removal = await removePaths(
        this.resolved.warpStatePaths,
        path => rm(path, { recursive: true, force: true }),
      )
      this.resetLocalState()
      if (removal.failures.length > 0) {
        return {
          ok: false,
          error: 'state-clear-failed',
          detail: removal.failures.join('; '),
          removedPaths: removal.removed,
        }
      }
      return { ok: true, removedPaths: removal.removed }
    })
  }

  /**
   * List the credential references managed from the keys dialog.
   * @returns presence and writability facts without values.
   */
  @Remote('keys')
  async keys(): Promise<EgressKeyInfo[]> {
    const infos: EgressKeyInfo[] = []
    for (const ref of this.resolved.keyRefs) {
      const info = await this.ctx.credentials.describe(credentialRef(ref))
      infos.push({
        ref,
        configured: info.configured,
        writable: info.writable,
        ...(info.source !== undefined ? { source: info.source } : {}),
      })
    }
    return infos
  }

  /**
   * Store a replacement value for one managed credential reference.
   * @param ref - managed reference name.
   * @param value - non-empty replacement value.
   * @returns the action outcome with fresh status.
   */
  @Remote('setKey')
  async setKey(ref: string, value: string): Promise<EgressActionResult> {
    return this.perform('setKey', async () => {
      if (!this.resolved.keyRefs.includes(ref)) return { ok: false, error: 'unknown-key' }
      const trimmed = value.trim()
      if (trimmed.length === 0) return { ok: false, error: 'invalid-key' }
      try {
        await this.ctx.credentials.set(credentialRef(ref), trimmed)
      } catch (error) {
        return { ok: false, error: 'credentials-failed', detail: errorMessage(error) }
      }
      return { ok: true }
    })
  }

  /**
   * Remove one managed credential reference from the writable source.
   * @param ref - managed reference name.
   * @returns the action outcome with fresh status.
   */
  @Remote('unsetKey')
  async unsetKey(ref: string): Promise<EgressActionResult> {
    return this.perform('unsetKey', async () => {
      if (!this.resolved.keyRefs.includes(ref)) return { ok: false, error: 'unknown-key' }
      try {
        await this.ctx.credentials.unset(credentialRef(ref))
      } catch (error) {
        return { ok: false, error: 'credentials-failed', detail: errorMessage(error) }
      }
      return { ok: true }
    })
  }

  /**
   * Proxy selected for the next attempt through this identity's index.
   * @param proxies - the profile's configured proxy URLs.
   * @returns the selected proxy, or undefined for a direct request.
   */
  currentProxy(proxies: readonly string[]): string | undefined {
    this.knownProxies = [...proxies]
    if (proxies.length === 0) return undefined
    return proxies[this.proxyIndex % proxies.length]
  }

  /**
   * Advance the shared proxy index after a limit response.
   * @param proxies - the profile's configured proxy URLs.
   */
  advance(proxies: readonly string[]): void {
    this.knownProxies = [...proxies]
    this.advanceProxyIndex()
    this.markRotated()
  }

  private async recover(
    payload: Parameters<Events['agent/request-error']>[0],
    next: () => Promise<RequestErrorAction>,
  ): Promise<RequestErrorAction> {
    const downstream = await next()
    if (downstream !== undefined) return downstream
    if (!this.resolved.autoRetry || !isRetryableFailure(payload.failure)) return undefined
    const retries = this.retriesFor(payload.agent.session)
    const step = `${payload.turn}:${payload.step}`
    const used = retries.get(step) ?? 0
    if (used >= this.resolved.maxAutoRetries) return undefined
    retries.set(step, used + 1)
    const rotation = await this.rotateIdentity(payload.signal)
    if (!rotation.ok || payload.signal.aborted) return undefined
    if (!await delay(this.resolved.retryDelayMs, payload.signal)) return undefined
    this.autoRetries += 1
    return { kind: 'retry' }
  }

  private retriesFor(session: object): Map<string, number> {
    let retries = this.retriesBySession.get(session)
    if (retries === undefined) {
      retries = new Map()
      this.retriesBySession.set(session, retries)
    }
    return retries
  }

  private async rotateIdentity(signal?: AbortSignal): Promise<ActionOutcome> {
    try {
      this.advanceProxyIndex()
      const binary = await this.resolveBinary(signal)
      if (binary === undefined) {
        if (this.knownProxies.length === 0) return { ok: false, error: 'no-identity' }
        this.markRotated()
        return { ok: true }
      }
      const failure = await this.reRegister(binary, signal)
      if (failure !== undefined) return { ok: false, error: 'warp-failed', detail: failure }
      this.markRotated()
      return { ok: true }
    } catch (error) {
      return { ok: false, error: 'warp-failed', detail: errorMessage(error) }
    }
  }

  private async reRegister(binary: string, signal?: AbortSignal): Promise<string | undefined> {
    await this.runWarp(binary, ['disconnect'], signal)
    await this.runWarp(binary, ['registration', 'delete'], signal)
    const created = await this.runWarp(binary, ['--accept-tos', 'registration', 'new'], signal)
    if (!created.ok) return commandFailure(created, 'registration new')
    const licenseFailure = await this.applyLicense(binary, signal)
    if (licenseFailure !== undefined) return licenseFailure
    const connected = await this.runWarp(binary, ['connect'], signal)
    if (!connected.ok) return commandFailure(connected, 'connect')
    return undefined
  }

  private async applyLicense(binary: string, signal?: AbortSignal): Promise<string | undefined> {
    const credential = await this.ctx.credentials.resolve(credentialRef(this.resolved.licenseCredentialRef))
    if (credential === undefined) return undefined
    const licensed = await this.runWarp(binary, ['registration', 'license', credential.value], signal)
    return licensed.ok ? undefined : commandFailure(licensed, 'registration license')
  }

  private async perform(action: EgressActionName, body: () => Promise<ActionOutcome>): Promise<EgressActionResult> {
    let outcome: ActionOutcome
    try {
      outcome = await body()
    } catch (error) {
      outcome = { ok: false, error: 'warp-failed', detail: errorMessage(error) }
    }
    this.lastError = outcome.ok ? undefined : outcome.error
    const status = await this.snapshot()
    return {
      ok: outcome.ok,
      action,
      status,
      ...(outcome.removedPaths !== undefined ? { removedPaths: outcome.removedPaths } : {}),
      ...(outcome.error !== undefined ? { error: outcome.error } : {}),
      ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}),
    }
  }

  private async snapshot(): Promise<EgressStatus> {
    const warp = await this.readWarpStatus()
    const autoRetry: AutoRetryStatus = {
      enabled: this.resolved.autoRetry,
      maxPerStep: this.resolved.maxAutoRetries,
      retries: this.autoRetries,
    }
    return {
      warp,
      identity: {
        proxyCount: this.knownProxies.length,
        proxyIndex: this.proxyIndex,
        rotations: this.rotations,
      },
      autoRetry,
      ...(this.lastRotationAt !== undefined ? { lastRotationAt: this.lastRotationAt } : {}),
      ...(this.lastError !== undefined ? { lastError: this.lastError } : {}),
    }
  }

  private async readWarpStatus(signal?: AbortSignal): Promise<WarpStatus> {
    const binary = await this.resolveBinary(signal)
    if (binary === undefined) return { available: false, state: 'unavailable' }
    const result = await this.runWarp(binary, ['-j', 'status'], signal)
    if (!result.ok) {
      return { available: true, state: 'unknown', binary, detail: commandFailure(result, 'status') }
    }
    const parsed = parseWarpStatus(result.stdout)
    if (parsed === undefined) {
      return { available: true, state: 'unknown', binary, detail: result.stdout.trim() }
    }
    const state: WarpConnectionState = warpStateOf(parsed.status)
    if (state === 'connected') return { available: true, state, binary }
    if (parsed.reason !== undefined) return { available: true, state, binary, detail: parsed.reason }
    return { available: true, state, binary, detail: parsed.status }
  }

  private async resolveBinary(signal?: AbortSignal): Promise<string | undefined> {
    if (this.binary !== undefined) return this.binary
    const candidates = this.resolved.warpBinary !== undefined
      ? [this.resolved.warpBinary]
      : ['warp-cli', ...defaultWarpCandidates(process.platform)]
    for (const candidate of candidates) {
      try {
        const resolved = await this.ctx.subprocess.resolveExecutable(candidate, undefined, signal)
        this.binary = resolved
        return resolved
      } catch (error) {
        // An unresolved candidate is the normal unavailable case; try the next candidate.
        this.ctx.logger.debug('egress: warp-cli candidate %s unresolved: %s', candidate, errorMessage(error))
      }
    }
    return undefined
  }

  private async runWarp(binary: string, argv: readonly string[], signal?: AbortSignal): Promise<WarpCommandResult> {
    const timeout = AbortSignal.timeout(this.resolved.commandTimeoutMs)
    const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
    try {
      const handle = this.ctx.subprocess.spawn({
        argv: [binary, ...argv],
        cwd: homedir(),
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: COMMAND_OUTPUT_BYTES },
          stderr: { maxBytes: COMMAND_OUTPUT_BYTES },
        },
        graceMs: COMMAND_GRACE_MS,
        signal: combined,
      })
      const outcome = await handle.done
      const stdout = handle.collected.stdout?.readFrom(0).text ?? ''
      const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
      return {
        ok: outcome.exitCode === 0 && outcome.signal === null,
        exitCode: outcome.exitCode,
        stdout,
        stderr,
      }
    } catch (error) {
      return {
        ok: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        failure: errorMessage(error),
      }
    }
  }

  private advanceProxyIndex(): void {
    if (this.knownProxies.length > 1) {
      this.proxyIndex = (this.proxyIndex + 1) % this.knownProxies.length
    }
  }

  private markRotated(): void {
    this.rotations += 1
    this.lastRotationAt = new Date().toISOString()
  }

  private resetLocalState(): void {
    this.knownProxies = []
    this.proxyIndex = 0
    this.rotations = 0
    this.autoRetries = 0
    this.lastRotationAt = undefined
    this.retriesBySession = new WeakMap()
  }
}

declare module '@squidharness/cordis' {
  interface Context {
    /** Host-wide WARP, credential, and egress-rotation control. */
    egress: EgressControlService
  }
}
