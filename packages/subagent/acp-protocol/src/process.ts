/**
 * Cooperative teardown ladder for an out-of-process ACP agent.
 *
 * @module @squidharness/squid-acp-protocol
 */

import type { SubprocessHandle } from '@squidharness/squid-subprocess'

async function rangeExitsWithin(child: SubprocessHandle, ms: number): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, ms)
  try {
    return await child.waitForExit(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Cooperative teardown: stdin EOF (child flushes), then terminate() escalation.
 * Resolves only at whole-range quiescence.
 */
export async function disposeAcpChild(child: SubprocessHandle, eofGraceMs: number): Promise<void> {
  const failures: Error[] = []
  child.stdin?.end()
  let exited = false
  try {
    exited = await rangeExitsWithin(child, eofGraceMs)
  } catch (error: unknown) {
    failures.push(error instanceof Error ? error : new Error(String(error)))
  }
  if (exited) return
  child.terminate()
  try {
    await child.waitForExit()
  } catch (error: unknown) {
    failures.push(error instanceof Error ? error : new Error(String(error)))
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, 'ACP subprocess teardown failed')
}
