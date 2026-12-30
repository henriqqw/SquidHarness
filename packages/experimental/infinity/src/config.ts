/**
 * Validated Squid Infinity host configuration and its resolved path/command
 * defaults. Every deployment-varying choice is a Config field.
 * @module @squidharness/squid-experimental-infinity/config
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import z from '@squidharness/schemastery'
import { squidHomePath } from '@squidharness/squid-home-paths'
import { tokenizeCommand, templateUsesServer } from './process.ts'
import type { InfinityCommandTemplate } from './types.ts'

/** Configurable host settings, all changeable from `cordis.yml`. */
export interface Config {
  /** Persisted state file; empty uses `$SQUID_HOME/infinity.json`. */
  readonly stateFile: string
  /** OpenCode state directory; empty uses `$SQUID_HOME/opencode-chat`. */
  readonly opencodeStateDir: string
  /** OpenCode CLI path; empty searches PATH and known install locations. */
  readonly opencodeCliPath: string
  /** OpenCode global config path; empty uses `~/.config/opencode/opencode.json`. */
  readonly opencodeConfigPath: string
  /** Locked chat policy file; empty uses `<opencodeStateDir>/chat/opencode.json`. */
  readonly chatConfigPath: string
  /** OpenCode model id forwarded to ACP `session/set_config_option`. */
  readonly modelId: string
  /** WARP CLI path; empty searches PATH and known install locations. */
  readonly warpCliPath: string
  /** Local WARP proxy port used only by Infinity's CLI, probe, and egress checks. */
  readonly warpProxyPort: number
  /** WARP protocol for the isolated proxy (`masque` or `wireguard`). */
  readonly warpProtocol: string
  /** Route attempts per rotation or prepare. */
  readonly warpAttempts: number
  /** Mullvad CLI path; empty searches PATH and known install locations. */
  readonly mullvadCliPath: string
  /** Whether enabling Proton may pause a connected Mullvad tunnel. */
  readonly pauseMullvadForProton: boolean
  /** Proton connect-command template; empty leaves the route unavailable. */
  readonly protonConnectRandomCmd: string
  /** Proton disconnect-command template; required when Proton is configured. */
  readonly protonDisconnectCmd: string
  /** Optional Proton status-command template. */
  readonly protonStatusCmd: string
  /** Optional Proton server-list command; each non-empty stdout line is a candidate `{server}`. */
  readonly protonServerListCmd: string
  /** Proton attempts per rotation or prepare. */
  readonly protonAttempts: number
  /** Egress IP lookup endpoint. */
  readonly ipCheckUrl: string
  /** Optional trace endpoint used to read the egress identity. */
  readonly traceUrl: string
  /** Whether a rotation runs the OpenCode PONG quota probe after the IP check. */
  readonly quotaProbe: boolean
  /** Quota-probe command template; empty derives a command from the OpenCode CLI. */
  readonly quotaProbeCmd: string
  /** Per-probe deadline in milliseconds. */
  readonly quotaProbeTimeoutMs: number
  /** Marker polling interval in milliseconds. */
  readonly checkIntervalMs: number
  /** Maximum successful rotations in one hour. */
  readonly maxRotationsPerHour: number
  /** Minimum delay between rotations in milliseconds. */
  readonly minRotationIntervalMs: number
  /** Route attempts per rotation. */
  readonly attempts: number
  /** Per-prompt deadline in milliseconds. */
  readonly promptTimeoutMs: number
  /** Bound on waiting for host quota recovery in milliseconds. */
  readonly quotaWaitMs: number
  /** Recovery polling interval in milliseconds. */
  readonly quotaPollMs: number
  /** Delay before retrying once after a prompt timeout. */
  readonly timeoutRetryDelayMs: number
  /** Whether a rotation wipes OpenCode state. */
  readonly resetOpencodeState: boolean
  /** Age after which a rotation lock without heartbeat is stale. */
  readonly lockStaleMs: number
  /** IPv4 prefix used to reject an egress IP on the same network. */
  readonly cidrPrefixV4: number
  /** IPv6 prefix used to reject an egress IP on the same network. */
  readonly cidrPrefixV6: number
}

const boundedInt = (min: number, max: number, fallback: number) =>
  z.number().step(1).min(min).max(max).default(fallback)

/** Validated Config schema. */
export const Config: z<Config> = z.object({
  stateFile: z.string().default(''),
  opencodeStateDir: z.string().default(''),
  opencodeCliPath: z.string().default(''),
  opencodeConfigPath: z.string().default(''),
  chatConfigPath: z.string().default(''),
  modelId: z.string().default('deepseek-v4.1-flash-free'),
  warpCliPath: z.string().default(''),
  warpProxyPort: boundedInt(1, 65535, 40000),
  warpProtocol: z.string().default('masque'),
  warpAttempts: boundedInt(1, 20, 6),
  mullvadCliPath: z.string().default(''),
  pauseMullvadForProton: z.boolean().default(true),
  protonConnectRandomCmd: z.string().default(''),
  protonDisconnectCmd: z.string().default(''),
  protonStatusCmd: z.string().default(''),
  protonServerListCmd: z.string().default(''),
  protonAttempts: boundedInt(1, 20, 6),
  ipCheckUrl: z.string().default('https://api.ipify.org?format=json'),
  traceUrl: z.string().default('https://opencode.ai/cdn-cgi/trace'),
  quotaProbe: z.boolean().default(true),
  quotaProbeCmd: z.string().default(''),
  quotaProbeTimeoutMs: boundedInt(1000, 600_000, 45_000),
  checkIntervalMs: boundedInt(250, 600_000, 2000),
  maxRotationsPerHour: boundedInt(1, 100, 6),
  minRotationIntervalMs: boundedInt(0, 86_400_000, 30_000),
  attempts: boundedInt(1, 20, 6),
  promptTimeoutMs: boundedInt(1000, 3_600_000, 600_000),
  quotaWaitMs: boundedInt(1000, 86_400_000, 480_000),
  quotaPollMs: boundedInt(100, 60_000, 2000),
  timeoutRetryDelayMs: boundedInt(0, 600_000, 30_000),
  resetOpencodeState: z.boolean().default(true),
  lockStaleMs: boundedInt(1000, 86_400_000, 120_000),
  cidrPrefixV4: boundedInt(8, 32, 24),
  cidrPrefixV6: boundedInt(16, 128, 48),
})

/** Paths and command templates resolved once from Config at plugin load. */
export interface ResolvedInfinityConfig extends Config {
  /** Absolute state file path. */
  readonly resolvedStateFile: string
  /** Absolute OpenCode state directory. */
  readonly resolvedOpencodeStateDir: string
  /** Absolute chat policy file path. */
  readonly resolvedChatConfigPath: string
  /** Absolute OpenCode global config path. */
  readonly resolvedOpencodeConfigPath: string
  /** Tokenized Proton connect template. */
  readonly protonConnectTemplate: readonly string[]
  /** Tokenized Proton disconnect template. */
  readonly protonDisconnectTemplate: readonly string[]
  /** Tokenized Proton status template. */
  readonly protonStatusTemplate: readonly string[]
  /** Tokenized Proton server-list template. */
  readonly protonServerListTemplate: readonly string[]
  /** Public summary of the Proton connect template. */
  readonly protonConnect: InfinityCommandTemplate | null
  /** Whether Proton has a usable connect and disconnect pair. */
  readonly protonConfigured: boolean
}

/**
 * Resolve relative-to-home configuration defaults and tokenize command templates.
 * @param config - validated Config values.
 * @returns the resolved configuration; throws on an invalid protocol value or partial Proton pair.
 */
export function resolveConfig(config: Config): ResolvedInfinityConfig {
  if (config.warpProtocol !== 'masque' && config.warpProtocol !== 'wireguard') {
    throw new Error(`squid-infinity: warpProtocol must be 'masque' or 'wireguard', got '${config.warpProtocol}'`)
  }
  const stateFile = config.stateFile.trim() === '' ? squidHomePath('infinity.json') : config.stateFile
  const opencodeStateDir = config.opencodeStateDir.trim() === ''
    ? squidHomePath('opencode-chat')
    : config.opencodeStateDir
  const chatConfigPath = config.chatConfigPath.trim() === ''
    ? join(opencodeStateDir, 'chat', 'opencode.json')
    : config.chatConfigPath
  const opencodeConfigPath = config.opencodeConfigPath.trim() === ''
    ? join(homedir(), '.config', 'opencode', 'opencode.json')
    : config.opencodeConfigPath
  const protonConnectTemplate = tokenizeCommand(config.protonConnectRandomCmd)
  const protonDisconnectTemplate = tokenizeCommand(config.protonDisconnectCmd)
  const protonStatusTemplate = tokenizeCommand(config.protonStatusCmd)
  const protonServerListTemplate = tokenizeCommand(config.protonServerListCmd)
  const protonConnect = protonConnectTemplate.length === 0
    ? null
    : {
      executable: protonConnectTemplate[0] ?? '',
      usesServer: templateUsesServer(protonConnectTemplate),
    }
  const protonConfigured = protonConnect !== null && protonDisconnectTemplate.length > 0
  if ((protonConnectTemplate.length > 0) !== (protonDisconnectTemplate.length > 0)) {
    throw new Error('squid-infinity: protonConnectRandomCmd and protonDisconnectCmd must be configured together')
  }
  return {
    ...config,
    resolvedStateFile: stateFile,
    resolvedOpencodeStateDir: opencodeStateDir,
    resolvedChatConfigPath: chatConfigPath,
    resolvedOpencodeConfigPath: opencodeConfigPath,
    protonConnectTemplate,
    protonDisconnectTemplate,
    protonStatusTemplate,
    protonServerListTemplate,
    protonConnect,
    protonConfigured,
  }
}
