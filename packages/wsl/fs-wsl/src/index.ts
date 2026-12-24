/** Filesystem provider inside a WSL distribution, delegating file operations through wsl.exe. */

import { FileSystem, FsError } from '@squidharness/squid-fs'
import type {
  FsDirEntry,
  FsEditOutcome,
  FsEditRequest,
  FsInfo,
  FsPathInfo,
  FsTarget,
  FsVersion,
  FsWriteOutcome,
} from '@squidharness/squid-fs'
import type { SandboxExecutionPolicy, SandboxMode } from '@squidharness/squid-sandbox'
import type {} from '@squidharness/squid-sandbox-policy'
import type {} from '@squidharness/squid-wsl'

interface WslFsTarget extends FsTarget {
  readonly targetKey: string
}

export class WslFileSystem extends FileSystem {
  static inject = ['wsl', 'sandboxPolicy'] as const

  override get sandboxMode(): SandboxMode { return this.ctx.sandboxPolicy.defaultMode }

  override async resolve(path: string, opts?: { cwd?: string; signal?: AbortSignal }): Promise<FsTarget> {
    opts?.signal?.throwIfAborted()
    const cwd = opts?.cwd ?? this.ctx.wsl.workspace
    const result = await this.ctx.wsl.exec(['realpath', '-m', '--', path], { cwd, signal: opts?.signal })
    if (result.exitCode !== 0) throw new FsError(`Cannot resolve "${path}": ${result.stderr.trim()}`, 'FS_IO_ERROR')
    const resolved = result.stdout.trim()
    return { targetKey: resolved } as WslFsTarget
  }

  override processPath(target: FsTarget): string { return String(target.targetKey) }

  override fileUrl(target: FsTarget): string {
    return `file://${this.ctx.wsl.windowsPath(this.processPath(target)).replaceAll('\\', '/')}`
  }

  override contains(parent: FsTarget, child: FsTarget): boolean {
    const parentPath = this.processPath(parent)
    const childPath = this.processPath(child)
    return childPath === parentPath || childPath.startsWith(parentPath + '/')
  }

  override async stat(target: FsTarget, signal?: AbortSignal): Promise<FsInfo | undefined> {
    signal?.throwIfAborted()
    const path = this.processPath(target)
    const result = await this.ctx.wsl.exec(
      ['stat', '--format', '%s %Y %F', '--', path],
      { signal },
    )
    if (result.exitCode !== 0) return undefined
    const parts = result.stdout.trim().split(' ')
    const size = parseInt(parts[0] ?? '0', 10)
    const mtime = parseInt(parts[1] ?? '0', 10)
    const typeStr = parts.slice(2).join(' ')
    const isDirectory = typeStr === 'directory'
    const isSymlink = typeStr.includes('symbolic link')
    return {
      size,
      modifiedMs: mtime * 1_000,
      isDirectory,
      isSymlink,
      version: { etag: `${mtime}-${size}` } as FsVersion,
    } as FsInfo
  }

  override async lstat(path: string, opts?: { cwd?: string }, signal?: AbortSignal): Promise<FsPathInfo | undefined> {
    signal?.throwIfAborted()
    const cwd = opts?.cwd ?? this.ctx.wsl.workspace
    const result = await this.ctx.wsl.exec(
      ['stat', '-L', '--format', '%s %Y %F', '--', path],
      { cwd, signal },
    )
    if (result.exitCode !== 0) return undefined
    return { exists: true } as FsPathInfo
  }

  override async readText(target: FsTarget, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    const path = this.processPath(target)
    const result = await this.ctx.wsl.exec(['cat', '--', path], { signal })
    if (result.exitCode !== 0) throw new FsError(`Cannot read "${path}": ${result.stderr.trim()}`, 'FS_NOT_FOUND')
    return result.stdout
  }

  override async readBytes(target: FsTarget, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array> {
    signal?.throwIfAborted()
    const path = this.processPath(target)
    const result = await this.ctx.wsl.exec(['head', '-c', String(maxBytes), '--', path], { signal })
    if (result.exitCode !== 0) throw new FsError(`Cannot read bytes from "${path}"`, 'FS_IO_ERROR')
    return new TextEncoder().encode(result.stdout)
  }

  override async readByteRange(target: FsTarget, range: { offset: number; length: number }, signal?: AbortSignal): Promise<Uint8Array> {
    signal?.throwIfAborted()
    const path = this.processPath(target)
    const result = await this.ctx.wsl.exec(
      ['dd', `if=${this.processPath(target)}`, 'bs=1', `skip=${range.offset}`, `count=${range.length}`, 'status=none'],
      { signal },
    )
    if (result.exitCode !== 0) throw new FsError(`Cannot read byte range from "${path}"`, 'FS_IO_ERROR')
    return new TextEncoder().encode(result.stdout)
  }

  override async listDir(target: FsTarget, signal?: AbortSignal): Promise<FsDirEntry[]> {
    signal?.throwIfAborted()
    const path = this.processPath(target)
    const result = await this.ctx.wsl.exec(
      ['sh', '-c', `ls -1A --indicator-style=slash -- "${path}"`],
      { signal },
    )
    if (result.exitCode !== 0) throw new FsError(`Cannot list "${path}"`, 'FS_NOT_DIRECTORY')
    return result.stdout.trim().split('\n').filter(l => l.length > 0).map((entry) => {
      const isDir = entry.endsWith('/')
      const name = isDir ? entry.slice(0, -1) : entry
      return { name, isDirectory: isDir, isSymlink: false } as FsDirEntry
    })
  }

  override async writeText(
    target: FsTarget,
    text: string,
    signal?: AbortSignal,
    sandboxPolicy?: SandboxExecutionPolicy,
    actor?: object,
  ): Promise<FsWriteOutcome> {
    signal?.throwIfAborted()
    void sandboxPolicy
    void actor
    const path = this.processPath(target)
    const child = this.ctx.wsl.spawn(['tee', path])
    child.stdin.write(text)
    child.stdin.end()
    await new Promise<void>((resolve, reject) => {
      child.on('close', (code) => { if (code === 0) resolve(); else reject(new FsError(`Write failed for "${path}"`, 'FS_IO_ERROR')) })
    })
    return { written: true } as FsWriteOutcome
  }

  override async editText(
    target: FsTarget,
    edits: readonly FsEditRequest[],
    _versionGuard?: FsVersion,
    signal?: AbortSignal,
    sandboxPolicy?: SandboxExecutionPolicy,
    actor?: object,
  ): Promise<FsEditOutcome> {
    signal?.throwIfAborted()
    void sandboxPolicy
    void actor
    let content = await this.readText(target, signal)
    for (const edit of edits) {
      const idx = content.indexOf(edit.oldText)
      if (idx === -1) return { applied: false, reason: `Old text not found: "${edit.oldText.slice(0, 60)}"` } as FsEditOutcome
      content = content.slice(0, idx) + edit.newText + content.slice(idx + edit.oldText.length)
    }
    await this.writeText(target, content, signal, sandboxPolicy, actor)
    return { applied: true } as FsEditOutcome
  }

  override async makeDirectory(target: FsTarget, signal?: AbortSignal, _sandboxPolicy?: SandboxExecutionPolicy): Promise<void> {
    signal?.throwIfAborted()
    const path = this.processPath(target)
    const result = await this.ctx.wsl.exec(['mkdir', '-p', '--', path], { signal })
    if (result.exitCode !== 0) throw new FsError(`Cannot create directory "${path}": ${result.stderr.trim()}`, 'FS_IO_ERROR')
  }

  override async deleteFile(target: FsTarget, signal?: AbortSignal, _sandboxPolicy?: SandboxExecutionPolicy): Promise<void> {
    signal?.throwIfAborted()
    const path = this.processPath(target)
    const result = await this.ctx.wsl.exec(['rm', '-f', '--', path], { signal })
    if (result.exitCode !== 0) throw new FsError(`Cannot delete "${path}": ${result.stderr.trim()}`, 'FS_IO_ERROR')
  }
}

export default WslFileSystem
