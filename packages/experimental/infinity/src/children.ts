/**
 * Registry of OpenCode CLI child processes spawned by Squid Infinity. A
 * rotation stops only these SQUID-descended children before wiping state so
 * the next prompt starts with the new route environment.
 * @module @squidharness/squid-experimental-infinity/children
 */

import type { ChildProcess } from 'node:child_process'

const tracked = new Set<ChildProcess>()

/**
 * Track one spawned OpenCode CLI child.
 * @param child - spawned child process.
 * @returns a disposer that stops tracking the child.
 */
export function trackChild(child: ChildProcess): () => void {
  tracked.add(child)
  const remove = (): void => { tracked.delete(child) }
  child.once('close', remove)
  child.once('error', remove)
  return () => { remove() }
}

/**
 * Stop every tracked OpenCode CLI child and wait briefly for exits.
 * @returns the number of children signalled.
 */
export async function killTrackedChildren(): Promise<number> {
  const children = [...tracked]
  const waits: Promise<void>[] = []
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) {
      tracked.delete(child)
      continue
    }
    waits.push(new Promise<void>((resolvePromise) => {
      const timer = setTimeout(() => { resolvePromise() }, 2500)
      if (typeof timer.unref === 'function') timer.unref()
      child.once('close', () => {
        clearTimeout(timer)
        resolvePromise()
      })
    }))
    try {
      child.kill()
    } catch (error) {
      // A child that already exited is removed by its close event.
      if (!(error instanceof Error)) throw error
    }
  }
  await Promise.all(waits)
  return children.length
}
