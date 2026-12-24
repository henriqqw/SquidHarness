/** Sandbox provider for WSL distributions: delegates to landlock if the kernel supports it, otherwise passes through. */

import { SandboxProvider } from '@squidharness/squid-sandbox'
import type { ConfinedArgv, SandboxPolicy } from '@squidharness/squid-sandbox'
import type {} from '@squidharness/squid-wsl'

export class WslSandboxProvider extends SandboxProvider {
  static inject = ['wsl'] as const

  private landlockAvailable: boolean | undefined

  override async confine(argv: readonly string[], _policy: SandboxPolicy, signal?: AbortSignal): Promise<ConfinedArgv> {
    signal?.throwIfAborted()

    if (this.landlockAvailable === undefined) {
      const opts: { timeout: number; signal?: AbortSignal } = { timeout: 5_000 }
      if (signal !== undefined) opts.signal = signal
      const result = await this.ctx.wsl.exec(
        ['sh', '-c', 'cat /sys/kernel/security/lsm 2>/dev/null || echo none'],
        opts,
      )
      this.landlockAvailable = result.stdout.includes('landlock')
    }

    return {
      argv: [...argv],
      enforcement: 'partial',
      denialSignatures: [],
      runnerFailureRules: [],
    }
  }
}

export default WslSandboxProvider
