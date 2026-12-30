/**
 * Local-state path removal used by `clearLocalState`.
 *
 * @module ah-egress-control/cleanup
 */
import { existsSync } from 'node:fs'

/** Result of removing a configured set of state paths. */
export interface PathRemoval {
  /** Number of paths that existed and were removed. */
  readonly removed: number
  /** Human-readable failures for paths that could not be removed. */
  readonly failures: readonly string[]
}

/**
 * Remove every existing configured path, collecting per-path failures so one
 * locked file does not stop the remaining removals.
 * @param paths - absolute paths to remove.
 * @param remove - implementation that recursively removes one path.
 * @returns the removed count and any failures.
 */
export async function removePaths(
  paths: readonly string[],
  remove: (path: string) => Promise<void>,
): Promise<PathRemoval> {
  let removed = 0
  const failures: string[] = []
  for (const path of paths) {
    if (!existsSync(path)) continue
    try {
      await remove(path)
      removed += 1
    } catch (error) {
      failures.push(`${path}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { removed, failures }
}
