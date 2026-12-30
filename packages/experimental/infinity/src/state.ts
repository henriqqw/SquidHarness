/**
 * Durable Squid Infinity files: master/route state, runtime side effects,
 * history, quota markers, and the host-wide rotation lock. Every write is
 * atomic; state, runtime, history, and lock files are owner-only.
 * @module @squidharness/squid-experimental-infinity/state
 */

import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { InfinityFailure } from './errors.ts'
import type {
  HistoryEntry, InfinityRuntimeState, PersistedInfinityState,
} from './types.ts'

/** Supported on-disk format version. */
export const STATE_VERSION = 1 as const

/**
 * Whether a value is a plain JSON object.
 * @param value - candidate value.
 * @returns true for a non-array object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read a UTF-8 file, returning null when it does not exist.
 * @param path - file path.
 * @returns file contents or null.
 */
export async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return null
    throw error
  }
}

/**
 * Whether an unknown value is a Node errno exception with the given code.
 * @param error - caught value.
 * @param code - errno code.
 * @returns true when the error carries that code.
 */
export function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === code
}

/**
 * Remove a file, ignoring ENOENT.
 * @param path - file path.
 */
export async function removeIfExists(path: string): Promise<void> {
  try {
    await rm(path, { force: true })
  } catch (error) {
    if (!isErrno(error, 'ENOENT')) throw error
  }
}

/**
 * Create the parent directory of a file.
 * @param path - file path.
 */
export async function ensureParent(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
}

/**
 * Write a UTF-8 file atomically with owner-only permissions.
 * @param path - destination path.
 * @param text - complete file content.
 * @param mode - file mode; defaults to 0600.
 */
export async function writeFileAtomic(path: string, text: string, mode = 0o600): Promise<void> {
  await ensureParent(path)
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, text, { encoding: 'utf8', mode })
    try {
      await chmod(temp, mode)
    } catch (error) {
      // Windows ACLs may refuse POSIX chmod; the file was still created owner-only.
      if (!isErrno(error, 'EPERM') && !isErrno(error, 'ENOSYS')) throw error
    }
    await rename(temp, path)
  } catch (error) {
    await removeIfExists(temp).catch(() => {
      // The primary write failure is the reportable one; temp cleanup is best effort.
    })
    throw error
  }
}

/**
 * Default state for a fresh install.
 * @returns disabled state with no route.
 */
export function defaultPersistedState(): PersistedInfinityState {
  return { version: STATE_VERSION, enabled: false, lane: 'none', updatedAt: new Date().toISOString() }
}

/** Validate and normalize a persisted state object. */
function parsePersistedState(value: unknown): PersistedInfinityState | null {
  if (!isRecord(value)) return null
  const { version, enabled, lane, updatedAt } = value
  if (version !== STATE_VERSION || typeof enabled !== 'boolean' || typeof updatedAt !== 'string') return null
  if (lane !== 'none' && lane !== 'warp' && lane !== 'proton') return null
  return { version: STATE_VERSION, enabled, lane, updatedAt }
}

/**
 * Read the persisted master/route state, creating nothing on disk.
 * @param stateFile - absolute state file path.
 * @returns the persisted state, or the fresh-install default when absent.
 */
export async function readPersistedState(stateFile: string): Promise<PersistedInfinityState> {
  const text = await readTextIfExists(stateFile)
  if (text === null) return defaultPersistedState()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new InfinityFailure('INFINITY_STATE_INVALID', 'The Squid Infinity state file is not valid JSON.', { cause: error })
  }
  const state = parsePersistedState(parsed)
  if (state === null) {
    throw new InfinityFailure(
      'INFINITY_STATE_INVALID',
      'The Squid Infinity state file does not match the supported version 1 fields.',
    )
  }
  return state
}

/**
 * Persist master/route state atomically.
 * @param stateFile - absolute state file path.
 * @param state - state to write.
 */
export async function writePersistedState(
  stateFile: string,
  state: PersistedInfinityState,
): Promise<void> {
  await writeFileAtomic(stateFile, `${JSON.stringify(state, null, 2)}\n`)
}

/** Default runtime facts. */
export function defaultRuntimeState(): InfinityRuntimeState {
  return { version: 1, warpPreviousMode: null, mullvadPausedByInfinity: false }
}

/**
 * Read runtime side-effect facts recorded for restart recovery.
 * @param stateFile - state file path whose sibling runtime file is read.
 * @returns runtime facts, or defaults when absent or unrecognized.
 */
export async function readRuntimeState(stateFile: string): Promise<InfinityRuntimeState> {
  const text = await readTextIfExists(runtimeFile(stateFile))
  if (text === null) return defaultRuntimeState()
  try {
    const value: unknown = JSON.parse(text)
    if (!isRecord(value)) return defaultRuntimeState()
    const { version, warpPreviousMode, mullvadPausedByInfinity } = value
    if (version !== 1 || typeof mullvadPausedByInfinity !== 'boolean') return defaultRuntimeState()
    if (warpPreviousMode !== null && warpPreviousMode !== 'tun') return defaultRuntimeState()
    return { version: 1, warpPreviousMode, mullvadPausedByInfinity }
  } catch (error) {
    // A corrupt runtime record cannot prove side effects; recovery treats it as absent.
    if (error instanceof SyntaxError) return defaultRuntimeState()
    throw error
  }
}

/**
 * Persist runtime side-effect facts atomically.
 * @param stateFile - state file path whose sibling runtime file is written.
 * @param runtime - runtime facts.
 */
export async function writeRuntimeState(stateFile: string, runtime: InfinityRuntimeState): Promise<void> {
  await writeFileAtomic(runtimeFile(stateFile), `${JSON.stringify(runtime, null, 2)}\n`)
}

/**
 * Sibling runtime file path.
 * @param stateFile - state file path.
 * @returns runtime file path.
 */
export function runtimeFile(stateFile: string): string {
  return `${stateFile}.runtime`
}

/**
 * Sibling history file path.
 * @param stateFile - state file path.
 * @returns history file path.
 */
export function historyFile(stateFile: string): string {
  return `${stateFile}.history`
}

/**
 * Sibling lock file path.
 * @param stateFile - state file path.
 * @returns lock file path.
 */
export function lockFile(stateFile: string): string {
  return `${stateFile}.lock`
}

/** Validate one history entry from disk. */
function parseHistoryEntry(value: unknown): HistoryEntry | null {
  if (!isRecord(value)) return null
  const { at, action, route, ok, durationMs, oldIp, newIp, error } = value
  if (typeof at !== 'string' || typeof durationMs !== 'number' || typeof ok !== 'boolean') return null
  if (action !== 'prepare' && action !== 'release' && action !== 'rotate' && action !== 'test') return null
  if (route !== 'none' && route !== 'warp' && route !== 'proton') return null
  if (oldIp !== undefined && typeof oldIp !== 'string') return null
  if (newIp !== undefined && typeof newIp !== 'string') return null
  let parsedError: HistoryEntry['error']
  if (error !== undefined) {
    if (!isRecord(error) || typeof error.code !== 'string' || typeof error.message !== 'string') return null
    parsedError = { code: error.code, message: error.message }
  }
  return {
    at, action, route, ok, durationMs,
    ...oldIp === undefined ? {} : { oldIp },
    ...newIp === undefined ? {} : { newIp },
    ...parsedError === undefined ? {} : { error: parsedError },
  }
}

/**
 * Read rotation/test history.
 * @param stateFile - state file path.
 * @returns valid entries in chronological order.
 */
export async function readHistory(stateFile: string): Promise<HistoryEntry[]> {
  const text = await readTextIfExists(historyFile(stateFile))
  if (text === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new InfinityFailure('INFINITY_HISTORY_INVALID', 'The Squid Infinity history file is not valid JSON.', { cause: error })
  }
  if (!Array.isArray(parsed)) {
    throw new InfinityFailure('INFINITY_HISTORY_INVALID', 'The Squid Infinity history file must be a JSON array.')
  }
  const entries: HistoryEntry[] = []
  for (const item of parsed) {
    const entry = parseHistoryEntry(item)
    if (entry !== null) entries.push(entry)
  }
  return entries
}

/**
 * Append a history entry, trim to the retained limit, and write atomically.
 * @param stateFile - state file path.
 * @param entry - new entry.
 * @param limit - maximum retained entries; newest win.
 * @returns the retained history, oldest first.
 */
export async function appendHistory(
  stateFile: string,
  entry: HistoryEntry,
  limit: number,
): Promise<HistoryEntry[]> {
  const existing = await readHistory(stateFile).catch((error: unknown) => {
    // A damaged history must not block rotations; it is replaced by the new entry.
    if (error instanceof InfinityFailure) return []
    throw error
  })
  const retained = [...existing, entry].slice(-Math.max(1, limit))
  await writeFileAtomic(historyFile(stateFile), `${JSON.stringify(retained, null, 2)}\n`)
  return retained
}

/**
 * Replace the retained history with an empty array.
 * @param stateFile - state file path.
 */
export async function clearHistory(stateFile: string): Promise<void> {
  await writeFileAtomic(historyFile(stateFile), '[]\n')
}

/** Held rotation lock with heartbeat. */
export interface RotationLock {
  /** Refresh the lock's mtime and content while the holder is alive. */
  heartbeat(): Promise<void>
  /** Release the lock; idempotent. */
  release(): Promise<void>
}

/** On-disk lock document. */
interface LockDocument {
  pid: number
  host: string
  token: string
  acquiredAt: string
}

/**
 * Acquire the host-wide rotation lock, reclaiming a stale lock.
 * @param stateFile - state file path whose sibling lock is used.
 * @param staleMs - age after which a lock without heartbeat is stale.
 * @returns the held lock, or null when a live holder owns it.
 */
export async function acquireRotationLock(stateFile: string, staleMs: number): Promise<RotationLock | null> {
  const path = lockFile(stateFile)
  await ensureParent(path)
  const token = randomUUID()
  const doc: LockDocument = {
    pid: process.pid, host: hostname(), token, acquiredAt: new Date().toISOString(),
  }
  let acquired = false
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(path, 'wx', 0o600)
      try {
        await handle.writeFile(`${JSON.stringify(doc)}\n`, 'utf8')
      } finally {
        await handle.close()
      }
      acquired = true
      break
    } catch (error) {
      if (!isErrno(error, 'EEXIST')) throw error
      const info = await stat(path).catch((statError: unknown) => {
        if (isErrno(statError, 'ENOENT')) return null
        throw statError
      })
      if (info === null) continue
      if (Date.now() - info.mtimeMs < staleMs) return null
      // The holder stopped heartbeating; reclaim once and retry exclusively.
      await removeIfExists(path)
    }
  }
  if (!acquired) return null
  let released = false
  const heartbeatPath = async (): Promise<void> => {
    if (released) return
    try {
      await writeFile(path, `${JSON.stringify({ ...doc, heartbeatAt: new Date().toISOString() })}\n`, {
        encoding: 'utf8', mode: 0o600,
      })
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw error
    }
  }
  const timer = setInterval(() => {
    void heartbeatPath().catch(() => {
      // Best-effort heartbeat; the next rotation attempt observes lock age.
    })
  }, Math.max(1000, Math.floor(staleMs / 3)))
  if (typeof timer.unref === 'function') timer.unref()
  return {
    heartbeat: heartbeatPath,
    async release(): Promise<void> {
      if (released) return
      released = true
      clearInterval(timer)
      try {
        const text = await readFile(path, 'utf8')
        const parsed: unknown = JSON.parse(text)
        if (isRecord(parsed) && parsed.token === token) await removeIfExists(path)
      } catch (error) {
        // A vanished or damaged lock is already released.
        if (!isErrno(error, 'ENOENT') && !(error instanceof SyntaxError)) throw error
      }
    },
  }
}

/**
 * Quota marker file candidates for an OpenCode state directory.
 * @param stateDir - OpenCode state directory.
 * @returns current and legacy marker paths.
 */
export function quotaMarkerPaths(stateDir: string): { current: string; legacy: string } {
  return {
    current: join(stateDir, 'free-limit-until.txt'),
    legacy: join(stateDir, 'threads', '.quota-retry'),
  }
}

/**
 * Read the newest active quota-marker deadline.
 * @param stateDir - OpenCode state directory.
 * @returns epoch milliseconds when a marker is still active; otherwise null.
 */
export async function readQuotaMarker(stateDir: string): Promise<number | null> {
  const paths = quotaMarkerPaths(stateDir)
  let newest: number | null = null
  for (const path of [paths.current, paths.legacy]) {
    const text = await readTextIfExists(path)
    if (text === null) continue
    const value = Number.parseInt(text.trim(), 10)
    if (!Number.isFinite(value)) continue
    if (value > Date.now() && (newest === null || value > newest)) newest = value
  }
  return newest
}

/**
 * Persist the quota marker in both current and legacy locations.
 * @param stateDir - OpenCode state directory.
 * @param until - marker deadline in epoch milliseconds.
 */
export async function writeQuotaMarker(stateDir: string, until: number): Promise<void> {
  const paths = quotaMarkerPaths(stateDir)
  await writeFileAtomic(paths.current, `${Math.floor(until)}\n`)
  await writeFileAtomic(paths.legacy, `${Math.floor(until)}\n`)
}

/**
 * Remove current and legacy quota markers.
 * @param stateDir - OpenCode state directory.
 */
export async function clearQuotaMarkers(stateDir: string): Promise<void> {
  const paths = quotaMarkerPaths(stateDir)
  await removeIfExists(paths.current)
  await removeIfExists(paths.legacy)
}

/**
 * Wipe OpenCode state while preserving `chat/opencode.json`, then clear markers.
 * @param stateDir - OpenCode state directory.
 */
export async function wipeOpencodeState(stateDir: string): Promise<void> {
  for (const name of ['cache', 'config', 'data', 'state', 'threads']) {
    await rm(join(stateDir, name), { recursive: true, force: true })
  }
  await clearQuotaMarkers(stateDir)
}
