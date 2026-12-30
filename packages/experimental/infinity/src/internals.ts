/**
 * Test seam for external host .commands and network lookups. Production uses
 * the real subprocess runner, executable discovery, and HTTP client; tests
 * replace only these nondeterministic external inputs.
 * @module @squidharness/squid-experimental-infinity/internals
 */

import type { CommandResult, RunCommandOptions } from './process.ts'
import { resolveExecutable, runCommand, runCommandViaConsole } from './process.ts'
import { fetchText } from './egress.ts'

/** Injectable external dependencies. */
export interface InfinityInternals {
  /** Run one bounded command. */
  runCommand(command: readonly string[], options: RunCommandOptions): Promise<CommandResult>
  /** Run a command via console (Start-Process on Windows) for CLIs that hang on pipe. */
  runCommandViaConsole(command: readonly string[], options: RunCommandOptions): Promise<CommandResult>
  /** Resolve an executable or CLI path. */
  resolveExecutable(configured: string, name: string, knownPaths: readonly string[]): string | null
  /** Fetch a small text body, optionally through an HTTP proxy. */
  fetchText(url: string, options: { proxy: string | undefined; timeoutMs: number; signal?: AbortSignal }): Promise<string>
}

/** Mutable test seam; production values are the real implementations. */
export const internals: InfinityInternals = {
  runCommand,
  runCommandViaConsole,
  resolveExecutable,
  fetchText,
}
