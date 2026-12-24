/**
 * Filesystem provider inside a WSL distribution.
 * Delegates file operations through wsl.exe.
 *
 * @module @squidharness/squid-fs-wsl
 */

import { FileSystem, FsError } from '@squidharness/squid-fs'
import type {
  FsDirEntry,
  FsEditOutcome,
  FsEditRequest,
  FsInfo,
  FsPathInfo,
  FsTarget,
  FsVersion,
  FsWriteIntent,
  FsWriteOutcome,
} from '@squidharness/squid-fs'
import type { SandboxExecutionPolicy } from '@squidharness/squid-sandbox'
export class WslFileSystem extends FileSystem {
  static inject = ['wsl'] as const

  async resolve(_path: string, _opts?: { cwd?: string; signal?: AbortSignal }): Promise<FsTarget> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  processPath(_target: FsTarget): string {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  fileUrl(_target: FsTarget): string {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  contains(_parent: FsTarget, _child: FsTarget): boolean {
    return false
  }

  async stat(_target: FsTarget, _signal?: AbortSignal): Promise<FsInfo | undefined> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  async lstat(_path: string, _opts?: { cwd?: string }, _signal?: AbortSignal): Promise<FsPathInfo | undefined> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  async readText(_target: FsTarget, _signal?: AbortSignal): Promise<string> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  async streamText(_target: FsTarget, _signal?: AbortSignal): Promise<AsyncIterable<string>> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  async readBytes(_target: FsTarget, _signal: AbortSignal | undefined, _maxBytes: number): Promise<Uint8Array> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  async readByteRange(_target: FsTarget, _range: { offset: number; length: number }, _signal?: AbortSignal): Promise<Uint8Array> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  async listDir(_target: FsTarget, _signal?: AbortSignal): Promise<FsDirEntry[]> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  async writeText(
    _target: FsTarget,
    _content: string,
    _expected?: FsWriteIntent,
    _signal?: AbortSignal,
    _sandboxPolicy?: SandboxExecutionPolicy,
  ): Promise<FsWriteOutcome> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }

  async editText(
    _target: FsTarget,
    _edit: FsEditRequest,
    _expected?: { version: FsVersion },
    _signal?: AbortSignal,
    _sandboxPolicy?: SandboxExecutionPolicy,
  ): Promise<FsEditOutcome> {
    throw new FsError('WSL filesystem not yet implemented', 'FS_UNSUPPORTED')
  }
}
