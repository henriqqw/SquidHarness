/** Subprocess provider inside a WSL distribution, delegating to wsl.exe for process lifetime management. */

import { type Readable, type Writable } from 'node:stream'
import { SubprocessRuntime } from '@squidharness/squid-subprocess'
import type {
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessCollectedOutputs,
  SubprocessSpawnSpec,
  SubprocessTerminalHandle,
  SubprocessTerminalSpawnSpec,
} from '@squidharness/squid-subprocess'
import type { WslConnection } from '@squidharness/squid-wsl'

function collectStream(source: Readable, limit: number): { tail: string; totalBytes: number } {
  let total = 0
  const chunks: Buffer[] = []
  source.on('data', (chunk: Buffer) => {
    total += chunk.length
    chunks.push(chunk)
    while (chunks.reduce((s, c) => s + c.length, 0) > limit && chunks.length > 1) chunks.shift()
  })
  return {
    get tail() { return Buffer.concat(chunks).toString('utf-8').slice(-limit) },
    get totalBytes() { return total },
  }
}

class WslProcessHandle implements SubprocessHandle {
  readonly stdin: Writable | undefined
  readonly stdout: Readable | undefined
  readonly stderr: Readable | undefined
  readonly control = undefined
  readonly collected: SubprocessCollectedOutputs
  readonly done: Promise<void>
  readonly streamsClosed: Promise<void>

  private aborted = false
  private readonly child: ReturnType<WslConnection['spawn']>

  constructor(wsl: WslConnection, spec: SubprocessSpawnSpec) {
    this.child = wsl.spawn(spec.argv, { cwd: spec.cwd, env: spec.env as Record<string, string> | undefined })
    this.stdin = spec.stdio.stdin === 'pipe' ? this.child.stdin : undefined
    this.stdout = spec.stdio.stdout === 'pipe' ? this.child.stdout : undefined
    this.stderr = spec.stdio.stderr === 'pipe' ? this.child.stderr : undefined

    const stdoutCol = this.stdout !== undefined ? collectStream(this.stdout, 256 * 1024) : undefined
    const stderrCol = this.stderr !== undefined ? collectStream(this.stderr, 256 * 1024) : undefined

    this.collected = {
      stdout: stdoutCol !== undefined
        ? { read: () => ({ tail: stdoutCol.tail, totalBytes: stdoutCol.totalBytes }) }
        : { read: () => ({ tail: '', totalBytes: 0 }) },
      stderr: stderrCol !== undefined
        ? { read: () => ({ tail: stderrCol.tail, totalBytes: stderrCol.totalBytes }) }
        : { read: () => ({ tail: '', totalBytes: 0 }) },
    }

    this.streamsClosed = new Promise<void>((resolve) => {
      let pending = 0
      if (this.stdout !== undefined) { pending++; this.stdout.on('end', () => { if (--pending === 0) resolve() }) }
      if (this.stderr !== undefined) { pending++; this.stderr.on('end', () => { if (--pending === 0) resolve() }) }
      if (pending === 0) resolve()
    })

    this.done = new Promise<void>((resolve) => {
      this.child.on('close', () => resolve())
    })
  }

  async result(): Promise<SubprocessOutcome> {
    return new Promise((resolve) => {
      this.child.on('close', (code, signal) => {
        resolve({
          exitCode: code ?? (this.aborted ? 137 : 1),
          timedOut: false,
          aborted: this.aborted,
          signal: signal ?? undefined,
        })
      })
    })
  }

  async readOutput(stream: 'stdout' | 'stderr'): Promise<{ tail: string; totalBytes: number }> {
    const col = stream === 'stdout' ? this.collected.stdout : this.collected.stderr
    return col.read()
  }

  terminate(): void {
    this.aborted = true
    this.child.kill('SIGTERM')
    setTimeout(() => { this.child.kill('SIGKILL') }, 3_000)
  }
}

export class WslSubprocessRuntime extends SubprocessRuntime {
  static inject = ['wsl'] as const

  override async resolveExecutable(name: string, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    const result = await this.ctx.wsl.exec(['which', name], { timeout: 5_000, signal })
    if (result.exitCode !== 0) throw new Error(`Executable "${name}" not found in WSL distribution "${this.ctx.wsl.distro}"`)
    return result.stdout.trim()
  }

  override async spawn(spec: SubprocessSpawnSpec): Promise<SubprocessHandle> {
    return new WslProcessHandle(this.ctx.wsl, spec)
  }

  override async spawnTerminal(_spec: SubprocessTerminalSpawnSpec): Promise<SubprocessTerminalHandle> {
    throw new Error('WSL terminal spawn not yet implemented; use the host terminal with wsl.exe')
  }
}

export default WslSubprocessRuntime
