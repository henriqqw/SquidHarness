/** WSL connection owner: distribution discovery, path translation and command execution inside a named distribution. */

import { execFile, spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { promisify } from 'node:util'
import { Context, Service } from '@squidharness/cordis'
import schema from '@squidharness/schemastery'

const run = promisify(execFile)

export interface WslDistroInfo {
  readonly name: string
  readonly defaultUser: string
  readonly version: 1 | 2
}

export interface WslExecResult {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

export interface WslExecOptions {
  readonly cwd?: string
  readonly env?: Record<string, string>
  readonly timeout?: number
  readonly signal?: AbortSignal
}

export interface WslSpawnOptions {
  readonly cwd?: string
  readonly env?: Record<string, string>
  readonly signal?: AbortSignal
}

export interface Config {
  readonly distro: string
  readonly workspace: string
}

export const Config: schema<Config> = schema.object({
  distro: schema.string().required(),
  workspace: schema.string().required().default('/home'),
})

declare module '@squidharness/cordis' {
  interface Context { wsl: WslConnection }
}

export class WslConnection extends Service {
  static Config = Config

  readonly distro: string
  readonly workspace: string
  readonly ready: Promise<WslDistroInfo>

  constructor(ctx: Context, config: Config) {
    super(ctx, 'wsl')
    this.distro = config.distro
    this.workspace = config.workspace
    this.ready = this.probe()
  }

  private async probe(): Promise<WslDistroInfo> {
    const { stdout } = await run('wsl.exe', ['-d', this.distro, '--', 'echo', 'ok'], { timeout: 10_000 })
    if (stdout.trim() !== 'ok') throw new Error(`WSL distribution "${this.distro}" did not respond`)

    const { stdout: whoami } = await run('wsl.exe', ['-d', this.distro, '--', 'whoami'], { timeout: 5_000 })
    const defaultUser = whoami.trim()

    let version: 1 | 2 = 2
    try {
      const { stdout: list } = await run('wsl.exe', ['--list', '--verbose'], { timeout: 5_000 })
      const line = list.split('\n').find(l => l.includes(this.distro))
      if (line !== undefined && line.includes('1')) version = 1
    } catch {
      // --list --verbose may not be available on older WSL; default to 2
    }

    return { name: this.distro, defaultUser, version }
  }

  async exec(argv: readonly string[], opts?: WslExecOptions): Promise<WslExecResult> {
    const args = ['-d', this.distro]
    if (opts?.cwd !== undefined) args.push('--cd', opts.cwd)
    args.push('--')
    if (opts?.env !== undefined) {
      args.push('env')
      for (const [key, value] of Object.entries(opts.env)) args.push(`${key}=${value}`)
    }
    args.push(...argv)

    try {
      const { stdout, stderr } = await run('wsl.exe', args, {
        timeout: opts?.timeout ?? 30_000,
        signal: opts?.signal,
      })
      return { stdout, stderr, exitCode: 0 }
    } catch (err: unknown) {
      const e = err as { stdout?: string; stderr?: string; code?: number | string }
      if (typeof e.code === 'number' || (typeof e.code === 'string' && e.stdout !== undefined)) {
        return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', exitCode: typeof e.code === 'number' ? e.code : 1 }
      }
      throw err
    }
  }

  spawn(argv: readonly string[], opts?: WslSpawnOptions): ChildProcessWithoutNullStreams {
    const args = ['-d', this.distro]
    if (opts?.cwd !== undefined) args.push('--cd', opts.cwd)
    args.push('--')
    if (opts?.env !== undefined) {
      args.push('env')
      for (const [key, value] of Object.entries(opts.env)) args.push(`${key}=${value}`)
    }
    args.push(...argv)

    return nodeSpawn('wsl.exe', args, { signal: opts?.signal, stdio: ['pipe', 'pipe', 'pipe'] })
  }

  windowsPath(linuxPath: string): string {
    return `\\\\wsl.localhost\\${this.distro}${linuxPath}`
  }

  linuxPath(windowsPath: string): string {
    const prefix = `\\\\wsl.localhost\\${this.distro}`
    const prefixAlt = `\\\\wsl$\\${this.distro}`
    if (windowsPath.startsWith(prefix)) return windowsPath.slice(prefix.length).replaceAll('\\', '/')
    if (windowsPath.startsWith(prefixAlt)) return windowsPath.slice(prefixAlt.length).replaceAll('\\', '/')
    throw new Error(`Path "${windowsPath}" is not under WSL distribution "${this.distro}"`)
  }

  static async listDistributions(): Promise<string[]> {
    try {
      const { stdout } = await run('wsl.exe', ['--list', '--quiet'], { timeout: 5_000 })
      return stdout.split('\n').map(l => l.trim()).filter(l => l.length > 0 && l !== 'docker-desktop' && l !== 'docker-desktop-data')
    } catch {
      return []
    }
  }
}

export default WslConnection
