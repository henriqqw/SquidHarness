/**
 * Egress route lanes for Squid Infinity. WARP runs only as an isolated local
 * proxy (`mode proxy`) passed to OpenCode, probes, and egress checks; Proton is
 * an exclusive system tunnel that pauses and restores Mullvad when Infinity
 * paused it. Mullvad observation is read-only.
 * @module @squidharness/squid-experimental-infinity/lanes
 */

import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ResolvedInfinityConfig } from './config.ts'
import { InfinityFailure } from './errors.ts'
import { internals } from './internals.ts'
import { isSameEgressBlock, parseEgressIp } from './egress.ts'
import { pickRandom, templateUsesServer } from './process.ts'
import { isErrno } from './state.ts'
import type {
  InfinityRuntimeState, LaneHealth, LaneId, RouteView,
} from './types.ts'

/** Default per-command deadline for CLI calls. */
const COMMAND_TIMEOUT_MS = 30_000
/** Deadline for a quick status command. */
const STATUS_TIMEOUT_MS = 8_000

/** Known install locations for the WARP CLI. */
function warpKnownPaths(): string[] {
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
    return [
      join(programFiles, 'Cloudflare', 'Cloudflare WARP', 'warp-cli.exe'),
      join('C:\\Program Files (x86)', 'Cloudflare', 'Cloudflare WARP', 'warp-cli.exe'),
    ]
  }
  return ['/usr/local/bin/warp-cli', '/usr/bin/warp-cli', '/opt/homebrew/bin/warp-cli']
}

/** Known install locations for the Mullvad CLI. */
function mullvadKnownPaths(): string[] {
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
    return [join(programFiles, 'Mullvad VPN', 'resources', 'mullvad.exe')]
  }
  if (process.platform === 'darwin') {
    return ['/Applications/Mullvad VPN.app/Contents/MacOS/mullvad']
  }
  return ['/usr/bin/mullvad', '/usr/local/bin/mullvad']
}

/** Known install locations for the OpenCode CLI. */
export function opencodeKnownPaths(): string[] {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
    const appData = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
    const desktopBase = join(localAppData, 'Programs', 'ai.opencode.desktop')
    const paths = [
      join(desktopBase, 'resources', 'opencode-cli.exe'),
      join(desktopBase, 'opencode-cli.exe'),
    ]
    const cliVersionsDir = join(appData, 'ai.opencode.desktop', 'cli')
    try {
      for (const entry of readdirSync(cliVersionsDir)) {
        const candidate = join(cliVersionsDir, entry, 'opencode-cli.exe')
        if (existsSync(candidate)) paths.push(candidate)
      }
    } catch { /* directory may not exist */ }
    return paths
  }
  return ['/usr/local/bin/opencode', '/usr/bin/opencode']
}

/** Discover one executable through the test seam. */
function discover(configured: string, name: string, knownPaths: readonly string[]): string | null {
  return internals.resolveExecutable(configured, name, knownPaths)
}

/** Run one bounded command through the test seam. */
function run(command: readonly string[], timeoutMs: number, signal: AbortSignal, env?: Record<string, string>) {
  return internals.runCommand(command, {
    timeoutMs,
    signal,
    ...env === undefined ? {} : { env },
  })
}

/** Whether a command result is a clean exit. */
function ok(result: Awaited<ReturnType<typeof run>>): boolean {
  return result.code === 0 && !result.timedOut && !result.aborted && result.error === undefined
}

/** Compact command output for diagnostics. */
function output(result: Awaited<ReturnType<typeof run>>): string {
  return `${result.stdout} ${result.stderr} ${result.error ?? ''}`.replace(/\s+/g, ' ').trim().slice(0, 240)
}

/** Parse WARP status JSON or text. */
export function parseWarpStatus(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed === 'object' && parsed !== null && 'status' in parsed && typeof parsed.status === 'string') {
      return parsed.status
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  const json = /"status"\s*:\s*"([^"]+)"/i.exec(text)
  if (json !== null) return json[1] ?? ''
  const plain = /Status update:\s*([a-z]+)/i.exec(text)
  if (plain !== null) return plain[1] ?? ''
  const firstLine = text.trim().split(/\r?\n/)[0] ?? ''
  const cleaned = firstLine.replace(/^status:\s*/i, '').trim()
  return cleaned
}

/** Parse Mullvad status JSON or text. */
export function parseMullvadConnected(text: string): boolean | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>
      for (const field of ['state', 'status']) {
        const value = record[field]
        if (typeof value === 'string') {
          const lower = value.toLowerCase()
          if (lower === 'connected') return true
          if (lower === 'disconnected' || lower === 'connecting' || lower === 'disconnecting') return false
        }
      }
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  for (const line of trimmed.split(/\r?\n/)) {
    const lower = line.trim().toLowerCase()
    if (lower === 'connected' || lower.startsWith('connected ')) return true
    if (lower === 'disconnected' || lower.startsWith('disconnected ')) return false
  }
  return null
}

/** Read-only Mullvad connection state. */
export class MullvadControl {
  private readonly cli: string | null

  /**
   * @param config - resolved configuration.
   */
  constructor(config: ResolvedInfinityConfig) {
    this.cli = discover(config.mullvadCliPath, 'mullvad', mullvadKnownPaths())
  }

  /** @returns whether the Mullvad CLI was found. */
  get installed(): boolean {
    return this.cli !== null
  }

  /**
   * Observe Mullvad's current state without changing it.
   * @param signal - cancellation.
   * @returns installed and connected facts.
   */
  async observe(signal: AbortSignal): Promise<{ installed: boolean; connected: boolean }> {
    if (this.cli === null) return { installed: false, connected: false }
    const result = await run([this.cli, 'status', '--json'], STATUS_TIMEOUT_MS, signal)
    const parsed = parseMullvadConnected(`${result.stdout}\n${result.stderr}`)
    if (parsed !== null) return { installed: true, connected: parsed }
    // Older CLIs answer plain text or do not support --json.
    const plain = await run([this.cli, 'status'], STATUS_TIMEOUT_MS, signal)
    return { installed: true, connected: parseMullvadConnected(`${plain.stdout}\n${plain.stderr}`) ?? false }
  }

  /**
   * Disconnect Mullvad before an exclusive Proton tunnel.
   * @param signal - cancellation.
   */
  async disconnect(signal: AbortSignal): Promise<void> {
    if (this.cli === null) return
    const result = await run([this.cli, 'disconnect'], COMMAND_TIMEOUT_MS, signal)
    if (!ok(result)) {
      throw new InfinityFailure('MULLVAD_DISCONNECT', `Could not pause Mullvad: ${output(result)}`)
    }
  }

  /**
   * Reconnect Mullvad after Infinity paused it.
   * @param signal - cancellation.
   */
  async connect(signal: AbortSignal): Promise<void> {
    if (this.cli === null) return
    const result = await run([this.cli, 'connect'], COMMAND_TIMEOUT_MS, signal)
    if (!ok(result)) {
      throw new InfinityFailure('MULLVAD_CONNECT', `Could not restore Mullvad: ${output(result)}`)
    }
  }
}

/** Shared lane behavior. */
export interface Lane {
  /** Lane identifier. */
  readonly id: LaneId
  /** Whether the lane's tools are present. */
  readonly installed: boolean
  /** Whether the lane is configured and can be enabled. */
  readonly available: boolean
  /** Actionable reason the lane is unavailable. */
  readonly unavailableDetail: string | undefined
  /** Proxy URL used for this lane's OpenCode/egress traffic, if any. */
  readonly proxyUrl: string | undefined
  /** Environment entries merged into OpenCode CLI children for this lane. */
  childEnvironment(): Record<string, string>
  /**
   * Prepare the route for traffic without rotating identity.
   * @param signal - cancellation.
   */
  prepare(signal: AbortSignal): Promise<void>
  /**
   * Release the route and undo side effects owned by Infinity.
   * @param signal - cancellation.
   */
  release(signal: AbortSignal): Promise<void>
  /**
   * Rotate the route's network identity, verifying candidates with the supplied predicate.
   * @param verify - candidate verification (IP block plus optional quota probe).
   * @param signal - cancellation.
   * @returns old and new egress IPs.
   */
  rotate(verify: (oldIp: string, candidate: string) => Promise<boolean>, signal: AbortSignal): Promise<{ oldIp: string; newIp: string }>
  /**
   * Observe whether the route is usable.
   * @param signal - cancellation.
   * @returns health with actionable detail.
   */
  health(signal: AbortSignal): Promise<LaneHealth>
  /**
   * Read the egress IP through the route.
   * @param signal - cancellation.
   * @returns the observed egress IP.
   */
  egressIp(signal: AbortSignal): Promise<string>
  /**
   * Describe the current route state for the Settings card.
   * @param active - whether this lane is the active prepared route.
   * @param signal - cancellation.
   * @returns the public route view.
   */
  view(active: boolean, signal: AbortSignal): Promise<RouteView>
}

/** Read an egress IP through an optional proxy using the test seam. */
async function egress(
  config: ResolvedInfinityConfig,
  proxy: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  const text = await internals.fetchText(config.ipCheckUrl, {
    proxy, timeoutMs: STATUS_TIMEOUT_MS, signal,
  })
  const parsed = parseEgressIp(text)
  if (parsed === null) {
    throw new InfinityFailure('EGRESS_UNPARSEABLE', 'The egress IP response did not contain an IP address.')
  }
  return parsed
}

/** Delay that settles early when the signal aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    if (signal.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new InfinityFailure('ABORTED', 'Operation cancelled.'))
      return
    }
    const timer = setTimeout(() => { resolvePromise() }, Math.max(0, ms))
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason instanceof Error ? signal.reason : new InfinityFailure('ABORTED', 'Operation cancelled.'))
    }, { once: true })
  })
}

/** WARP isolated-proxy lane. */
export class WarpLane implements Lane {
  readonly id = 'warp' as const
  private readonly cli: string | null
  private prepared = false

  /**
   * @param config - resolved configuration.
   */
  constructor(private readonly config: ResolvedInfinityConfig) {
    this.cli = discover(config.warpCliPath, 'warp-cli', warpKnownPaths())
  }

  /** @returns whether the WARP CLI was found. */
  get installed(): boolean {
    return this.cli !== null
  }

  /** @returns whether WARP can be enabled. */
  get available(): boolean {
    return this.cli !== null
  }

  /** @returns actionable reason WARP is unavailable. */
  get unavailableDetail(): string | undefined {
    return this.cli === null
      ? 'warp-cli was not found. Install Cloudflare WARP or set warpCliPath.'
      : undefined
  }

  /** @returns isolated proxy URL used only by Infinity traffic. */
  get proxyUrl(): string {
    return `http://127.0.0.1:${String(this.config.warpProxyPort)}`
  }

  /** @returns proxy variables for the OpenCode CLI only. */
  childEnvironment(): Record<string, string> {
    if (!this.prepared) return {}
    const proxy = this.proxyUrl
    return {
      HTTP_PROXY: proxy,
      HTTPS_PROXY: proxy,
      http_proxy: proxy,
      https_proxy: proxy,
      NO_PROXY: '127.0.0.1,localhost,::1',
      no_proxy: '127.0.0.1,localhost,::1',
    }
  }

  /** Run one WARP CLI command. */
  private async warp(args: readonly string[], signal: AbortSignal, timeoutMs = COMMAND_TIMEOUT_MS) {
    if (this.cli === null) throw new InfinityFailure('WARP_UNAVAILABLE', 'warp-cli was not found.')
    return run([this.cli, ...args], timeoutMs, signal)
  }

  /** Require a WARP CLI command to succeed. */
  private async requireWarp(args: readonly string[], signal: AbortSignal, code: string, timeoutMs = COMMAND_TIMEOUT_MS): Promise<void> {
    const result = await this.warp(args, signal, timeoutMs)
    if (!ok(result)) throw new InfinityFailure(code, `warp-cli ${args[0] ?? ''} failed: ${output(result)}`)
  }

  /** Read the current WARP status. */
  private async status(signal: AbortSignal): Promise<string> {
    const result = await this.warp(['-j', 'status'], signal, STATUS_TIMEOUT_MS)
    return parseWarpStatus(`${result.stdout}\n${result.stderr}`)
  }

  /** Wait until WARP reports Connected. */
  private async waitConnected(signal: AbortSignal): Promise<boolean> {
    const deadline = Date.now() + Math.max(30_000, Math.min(this.config.attempts * this.config.checkIntervalMs, 60_000))
    for (;;) {
      if (/^connected$/i.test(await this.status(signal))) return true
      if (Date.now() >= deadline) return false
      await pause(this.config.checkIntervalMs, signal)
    }
  }

  /**
   * Switch WARP to isolated proxy mode and connect it without changing system routes.
   * @param signal - cancellation.
   */
  async prepare(signal: AbortSignal): Promise<void> {
    if (!this.available) throw new InfinityFailure('WARP_UNAVAILABLE', this.unavailableDetail ?? 'warp-cli was not found.')
    const preStatus = await this.status(signal)
    if (/registration.?missing/i.test(preStatus)) {
      const reg = await this.warp(['--accept-tos', 'registration', 'new'], signal)
      if (!ok(reg)) throw new InfinityFailure('WARP_PREPARE', `WARP registration failed: ${output(reg)}`)
    }
    await this.requireWarp(['proxy', 'port', String(this.config.warpProxyPort)], signal, 'WARP_PREPARE')
    const label = this.config.warpProtocol === 'wireguard' ? 'WireGuard' : 'MASQUE'
    await this.requireWarp(['tunnel', 'protocol', 'set', label], signal, 'WARP_PREPARE')
    await this.requireWarp(['mode', 'proxy'], signal, 'WARP_PREPARE')
    const settingsResult = await this.warp(['settings'], signal)
    if (ok(settingsResult) && !/mode.*proxy/i.test(output(settingsResult))) {
      throw new InfinityFailure('WARP_PREPARE', `WARP settings do not confirm proxy mode: ${output(settingsResult)}`)
    }
    const status = await this.status(signal)
    if (!/^connected$/i.test(status)) {
      const connect = await this.warp(['--accept-tos', 'connect'], signal)
      if (!ok(connect)) throw new InfinityFailure('WARP_CONNECT', `WARP did not connect: ${output(connect)}`)
      if (!await this.waitConnected(signal)) {
        throw new InfinityFailure('WARP_CONNECT', 'WARP did not report Connected after connecting.')
      }
    }
    await this.verifyProxyPort(signal)
    this.prepared = true
  }

  private async verifyProxyPort(signal: AbortSignal): Promise<void> {
    const { createConnection } = await import('node:net')
    const port = this.config.warpProxyPort
    await new Promise<void>((resolve, reject) => {
      const sock = createConnection({ port, host: '127.0.0.1' }, () => {
        sock.destroy()
        resolve()
      })
      sock.on('error', (err: Error) => {
        sock.destroy()
        reject(new InfinityFailure('WARP_PREPARE', `WARP proxy port ${port} is not accepting connections: ${err.message}`))
      })
      const onAbort = () => {
        sock.destroy()
        reject(new InfinityFailure('WARP_PREPARE', 'Aborted while verifying WARP proxy port.'))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      sock.on('close', () => signal.removeEventListener('abort', onAbort))
    })
  }

  /**
   * Disconnect WARP while staying in proxy mode; never enables `tun`.
   * @param signal - cancellation.
   */
  async release(signal: AbortSignal): Promise<void> {
    if (this.cli === null) {
      this.prepared = false
      return
    }
    const result = await this.warp(['--accept-tos', 'disconnect'], signal, 15_000)
    this.prepared = false
    if (!ok(result)) throw new InfinityFailure('WARP_RELEASE', `warp-cli disconnect failed: ${output(result)}`)
  }

  /**
   * Rotate WARP identity by refreshing its registration, then verify the new IP.
   * @param verify - candidate verification.
   * @param signal - cancellation.
   * @returns old and accepted egress IPs.
   */
  async rotate(
    verify: (oldIp: string, candidate: string) => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<{ oldIp: string; newIp: string }> {
    const oldIp = await this.egressIp(signal)
    let last = ''
    for (let attempt = 0; attempt < this.config.warpAttempts; attempt += 1) {
      signal.throwIfAborted()
      await this.warp(['--accept-tos', 'disconnect'], signal, 15_000).catch(() => undefined)
      const deleted = await this.warp(['--accept-tos', 'registration', 'delete'], signal)
      if (!ok(deleted) && !/not registered|no registration|not found/i.test(output(deleted))) {
        last = output(deleted)
      }
      const created = await this.warp(['--accept-tos', 'registration', 'new'], signal)
      if (!ok(created)) {
        last = output(created)
        continue
      }
      await this.warp(['tunnel', 'rotate-keys'], signal).catch(() => undefined)
      await this.warp(['tunnel', 'endpoint', 'reset'], signal).catch(() => undefined)
      await this.requireWarp(['mode', 'proxy'], signal, 'WARP_ROTATE')
      const connect = await this.warp(['--accept-tos', 'connect'], signal)
      if (!ok(connect) || !await this.waitConnected(signal)) {
        last = output(connect)
        await this.warp(['--accept-tos', 'disconnect'], signal, 15_000).catch(() => undefined)
        continue
      }
      let candidate: string
      try {
        candidate = await this.egressIp(signal)
      } catch (error) {
        last = error instanceof Error ? error.message : String(error)
        await this.warp(['--accept-tos', 'disconnect'], signal, 15_000).catch(() => undefined)
        continue
      }
      if (isSameEgressBlock(oldIp, candidate, this.config.cidrPrefixV4, this.config.cidrPrefixV6)) {
        last = `egress IP ${candidate} is still inside the previous /${String(this.config.cidrPrefixV4)} block`
        await this.warp(['--accept-tos', 'disconnect'], signal, 15_000).catch(() => undefined)
        continue
      }
      if (!await verify(oldIp, candidate)) {
        last = `candidate ${candidate} was rejected by the quota probe`
        await this.warp(['--accept-tos', 'disconnect'], signal, 15_000).catch(() => undefined)
        continue
      }
      this.prepared = true
      return { oldIp, newIp: candidate }
    }
    throw new InfinityFailure(
      'WARP_ROTATE_FAILED',
      `WARP did not produce an accepted new egress IP after ${String(this.config.warpAttempts)} attempt(s)${last === '' ? '' : `: ${last}`}`,
    )
  }

  /**
   * Check that WARP reports a connected isolated route.
   * @param signal - cancellation.
   * @returns health.
   */
  async health(signal: AbortSignal): Promise<LaneHealth> {
    if (!this.available) return { ok: false, detail: this.unavailableDetail ?? 'warp-cli was not found.' }
    const status = await this.status(signal)
    if (/^connected$/i.test(status)) return { ok: true }
    return { ok: false, detail: `WARP is not connected (status: ${status || 'unknown'}).` }
  }

  /**
   * Read the egress IP through the isolated proxy.
   * @param signal - cancellation.
   * @returns the observed IP.
   */
  egressIp(signal: AbortSignal): Promise<string> {
    return egress(this.config, this.proxyUrl, signal)
  }

  /**
   * Describe the route for the card.
   * @param active - whether this lane is the active prepared route.
   * @param signal - cancellation.
   * @returns the route view.
   */
  async view(active: boolean, signal: AbortSignal): Promise<RouteView> {
    if (!this.available) {
      return { available: false, installed: this.installed, state: 'unavailable', detail: this.unavailableDetail ?? '' }
    }
    if (active) {
      const healthy = await this.health(signal)
      return healthy.ok
        ? { available: true, installed: true, state: 'connected', detail: `proxy ${this.proxyUrl}` }
        : { available: true, installed: true, state: 'error', detail: healthy.detail ?? '' }
    }
    return { available: true, installed: true, state: 'ready' }
  }
}

/** Proton exclusive-tunnel lane. */
export class ProtonLane implements Lane {
  readonly id = 'proton' as const
  private readonly mullvad: MullvadControl

  /**
   * @param config - resolved configuration.
   * @param runtime - mutable runtime side-effect record owned by the controller.
   */
  constructor(
    private readonly config: ResolvedInfinityConfig,
    private readonly runtime: InfinityRuntimeState,
  ) {
    this.mullvad = new MullvadControl(config)
  }

  /** @returns whether a Proton connect command executable resolves. */
  get installed(): boolean {
    if (!this.config.protonConfigured) return false
    const first = this.config.protonConnectTemplate[0] ?? ''
    if (first === '') return false
    return discover(first, first, []) !== null
  }

  /** @returns whether Proton has a usable command pair. */
  get available(): boolean {
    return this.installed
  }

  /** @returns actionable reason Proton is unavailable. */
  get unavailableDetail(): string | undefined {
    if (!this.config.protonConfigured) {
      return 'Proton is not configured. Set protonConnectRandomCmd and protonDisconnectCmd.'
    }
    if (!this.installed) {
      const first = this.config.protonConnectTemplate[0] ?? ''
      return `The Proton command executable '${first}' was not found.`
    }
    return undefined
  }

  /** @returns no proxy URL; Proton is the system tunnel. */
  get proxyUrl(): string | undefined {
    return undefined
  }

  /** @returns no extra environment for the OpenCode CLI. */
  childEnvironment(): Record<string, string> {
    return {}
  }

  /** Run a command template through the external-command seam. */
  private template(
    tokens: readonly string[],
    signal: AbortSignal,
    timeoutMs = COMMAND_TIMEOUT_MS,
    server?: string,
  ) {
    const command = tokens.map(token => token.replaceAll('{server}', server ?? ''))
    return run(command, timeoutMs, signal)
  }

  /** Choose the next Proton server id, if the configured connect template uses one. */
  private async pickServer(signal: AbortSignal, previous?: string): Promise<string | undefined> {
    if (this.config.protonServerListTemplate.length === 0) return undefined
    const list = await this.template(this.config.protonServerListTemplate, signal, STATUS_TIMEOUT_MS)
    if (!ok(list)) throw new InfinityFailure('PROTON_SERVERS', `Could not list Proton servers: ${output(list)}`)
    const servers = list.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    return pickRandom(servers, previous)
  }

  /**
   * Pause Mullvad when needed, then connect Proton; a failed activation restores Mullvad.
   * @param signal - cancellation.
   */
  async prepare(signal: AbortSignal): Promise<void> {
    if (!this.available) throw new InfinityFailure('PROTON_UNAVAILABLE', this.unavailableDetail ?? 'Proton is not configured.')
    const mullvad = await this.mullvad.observe(signal)
    if (mullvad.connected) {
      if (!this.config.pauseMullvadForProton) {
        throw new InfinityFailure(
          'MULLVAD_CONFLICT',
          'Mullvad is connected and pauseMullvadForProton is off. Disconnect Mullvad before enabling Proton.',
        )
      }
      await this.mullvad.disconnect(signal)
      this.runtime.mullvadPausedByInfinity = true
    }
    const server = this.config.protonConnect && this.config.protonConnect.usesServer
      ? await this.pickServer(signal)
      : undefined
    const connect = await this.template(this.config.protonConnectTemplate, signal, COMMAND_TIMEOUT_MS, server)
    if (!ok(connect)) {
      await this.restoreMullvad(signal).catch(() => undefined)
      throw new InfinityFailure('PROTON_CONNECT', `Proton did not connect: ${output(connect)}`)
    }
  }

  /** Restore Mullvad only when Infinity paused it. */
  private async restoreMullvad(signal: AbortSignal): Promise<void> {
    if (!this.runtime.mullvadPausedByInfinity) return
    await this.mullvad.connect(signal)
    this.runtime.mullvadPausedByInfinity = false
  }

  /**
   * Disconnect Proton and restore Mullvad only when Infinity paused it.
   * @param signal - cancellation.
   */
  async release(signal: AbortSignal): Promise<void> {
    if (!this.config.protonConfigured) {
      await this.restoreMullvad(signal)
      return
    }
    const disconnect = await this.template(this.config.protonDisconnectTemplate, signal)
    let failure: InfinityFailure | undefined
    if (!ok(disconnect)) {
      failure = new InfinityFailure('PROTON_RELEASE', `Proton did not disconnect: ${output(disconnect)}`)
    }
    try {
      await this.restoreMullvad(signal)
    } catch (error) {
      failure ??= error instanceof InfinityFailure
        ? error
        : new InfinityFailure('MULLVAD_CONNECT', error instanceof Error ? error.message : String(error))
    }
    if (failure !== undefined) throw failure
  }

  /**
   * Rotate Proton by switching servers and verifying the new egress IP.
   * @param verify - candidate verification.
   * @param signal - cancellation.
   * @returns old and accepted egress IPs.
   */
  async rotate(
    verify: (oldIp: string, candidate: string) => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<{ oldIp: string; newIp: string }> {
    if (!this.available) throw new InfinityFailure('PROTON_UNAVAILABLE', this.unavailableDetail ?? 'Proton is not configured.')
    const usesServer = this.config.protonConnect?.usesServer === true
    const oldIp = await this.egressIp(signal)
    let last = ''
    let previous: string | undefined
    for (let attempt = 0; attempt < this.config.protonAttempts; attempt += 1) {
      signal.throwIfAborted()
      const disconnected = await this.template(this.config.protonDisconnectTemplate, signal)
      if (!ok(disconnected)) last = output(disconnected)
      const server = usesServer ? await this.pickServer(signal, previous) : undefined
      previous = server ?? previous
      const connect = await this.template(this.config.protonConnectTemplate, signal, COMMAND_TIMEOUT_MS, server)
      if (!ok(connect)) {
        last = output(connect)
        continue
      }
      if (this.config.protonStatusTemplate.length > 0) {
        await this.waitConnected(signal)
      }
      let candidate: string
      try {
        candidate = await this.egressIp(signal)
      } catch (error) {
        last = error instanceof Error ? error.message : String(error)
        continue
      }
      if (isSameEgressBlock(oldIp, candidate, this.config.cidrPrefixV4, this.config.cidrPrefixV6)) {
        last = `egress IP ${candidate} is still inside the previous /${String(this.config.cidrPrefixV4)} block`
        continue
      }
      if (!await verify(oldIp, candidate)) {
        last = `candidate ${candidate} was rejected by the quota probe`
        continue
      }
      return { oldIp, newIp: candidate }
    }
    throw new InfinityFailure(
      'PROTON_ROTATE_FAILED',
      `Proton did not produce an accepted new egress IP after ${String(this.config.protonAttempts)} attempt(s)${last === '' ? '' : `: ${last}`}`,
    )
  }

  /** Wait for the optional Proton status command to report connected. */
  private async waitConnected(signal: AbortSignal): Promise<void> {
    const deadline = Date.now() + Math.min(this.config.attempts * this.config.checkIntervalMs, 60_000)
    for (;;) {
      const result = await this.template(this.config.protonStatusTemplate, signal, STATUS_TIMEOUT_MS)
      const text = `${result.stdout}\n${result.stderr}`.toLowerCase()
      if (/\bconnected\b/.test(text) && !/\bdisconnected\b/.test(text)) return
      if (Date.now() >= deadline) return
      await pause(this.config.checkIntervalMs, signal)
    }
  }

  /**
   * Check Proton configuration and optional status command.
   * @param signal - cancellation.
   * @returns health.
   */
  async health(signal: AbortSignal): Promise<LaneHealth> {
    if (!this.available) return { ok: false, detail: this.unavailableDetail ?? 'Proton is not configured.' }
    if (this.config.protonStatusTemplate.length === 0) return { ok: true }
    const result = await this.template(this.config.protonStatusTemplate, signal, STATUS_TIMEOUT_MS)
    if (!ok(result)) return { ok: false, detail: `Proton status failed: ${output(result)}` }
    const text = `${result.stdout}\n${result.stderr}`.toLowerCase()
    if (/\bdisconnected\b/.test(text)) return { ok: false, detail: 'Proton reports disconnected.' }
    return { ok: true }
  }

  /**
   * Read the direct egress IP (Proton carries system traffic).
   * @param signal - cancellation.
   * @returns the observed IP.
   */
  egressIp(signal: AbortSignal): Promise<string> {
    return egress(this.config, undefined, signal)
  }

  /**
   * Describe the route for the card.
   * @param active - whether this lane is the active prepared route.
   * @param signal - cancellation.
   * @returns the route view.
   */
  async view(active: boolean, signal: AbortSignal): Promise<RouteView> {
    if (!this.available) {
      return { available: false, installed: this.installed, state: 'unavailable', detail: this.unavailableDetail ?? '' }
    }
    if (active) {
      const healthy = await this.health(signal)
      return healthy.ok
        ? { available: true, installed: true, state: 'connected' }
        : { available: true, installed: true, state: 'error', detail: healthy.detail ?? '' }
    }
    return { available: true, installed: true, state: 'ready' }
  }
}

/** Whether an error is an abort signal outcome. */
export function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true
  return error instanceof Error && (error.name === 'AbortError' || error instanceof Error && isErrno(error, 'ABORT_ERR'))
}

/**
 * Resolve the OpenCode CLI path.
 * @param config - resolved configuration.
 * @returns the executable path, or null.
 */
export function resolveOpencodeCli(config: ResolvedInfinityConfig): string | null {
  return discover(config.opencodeCliPath, 'opencode-cli', opencodeKnownPaths())
}

/**
 * Resolve whether a Proton template uses a server placeholder.
 * @param config - resolved configuration.
 * @returns true when the configured connect template contains `{server}`.
 */
export function protonUsesServer(config: ResolvedInfinityConfig): boolean {
  return templateUsesServer(config.protonConnectTemplate)
}
