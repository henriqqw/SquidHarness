/**
 * Subprocess runtime inside a WSL distribution.
 * Delegates process spawning through wsl.exe.
 *
 * @module @squidharness/squid-subprocess-wsl
 */

import { SubprocessRuntime } from '@squidharness/squid-subprocess'
import type {
  SubprocessHandle,
  SubprocessSpawnSpec,
  SubprocessTerminalEnvironment,
  SubprocessTerminalHandle,
  SubprocessTerminalSpawnSpec,
} from '@squidharness/squid-subprocess'

export class WslSubprocessRuntime extends SubprocessRuntime {
  static inject = ['wsl'] as const

  async resolveExecutable(
    _command: string,
    _env?: Readonly<Record<string, string>>,
    _signal?: AbortSignal,
  ): Promise<string> {
    throw new Error('WSL subprocess runtime not yet implemented')
  }

  async terminalEnvironment(_signal?: AbortSignal): Promise<SubprocessTerminalEnvironment> {
    throw new Error('WSL subprocess runtime not yet implemented')
  }

  spawn(_spec: SubprocessSpawnSpec): SubprocessHandle {
    throw new Error('WSL subprocess runtime not yet implemented')
  }

  async spawnTerminal(_spec: SubprocessTerminalSpawnSpec): Promise<SubprocessTerminalHandle> {
    throw new Error('WSL subprocess runtime not yet implemented')
  }
}
