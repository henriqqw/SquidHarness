/** Host egress-control local-state clear failure: a locked path reports state-clear-failed. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'

const rmMock = vi.hoisted(() => ({ fail: false }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rm: async (path: Parameters<typeof actual.rm>[0], options?: Parameters<typeof actual.rm>[1]) => {
      if (rmMock.fail) throw new Error('locked file')
      return actual.rm(path, options)
    },
  }
})

import EgressControlService from '../src/index.ts'

const roots: Context[] = []
afterEach(async () => {
  rmMock.fail = false
  await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose()))
})

function harness(statePath: string) {
  const ctx = new Context()
  roots.push(ctx)
  ctx.provide('subprocess', {
    resolveExecutable: async () => { throw new Error('not found') },
    spawn: () => { throw new Error('spawn is not expected when warp-cli is unavailable') },
  } as never)
  ctx.provide('credentials', {
    describe: async () => ({ configured: false, writable: true }),
    resolve: async () => undefined,
    set: async () => {},
    unset: async () => {},
  } as never)
  const service = new EgressControlService(ctx, {
    warpBinary: 'warp-cli',
    warpStatePaths: [statePath],
    retryDelayMs: 0,
  })
  return { service }
}

it('reports state-clear-failed when a configured path cannot be removed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ah-egress-fail-'))
  try {
    const h = harness(root)
    rmMock.fail = true
    const result = await h.service.clearLocalState()
    expect(result).toMatchObject({
      ok: false,
      action: 'clearLocalState',
      error: 'state-clear-failed',
      removedPaths: 0,
      status: { lastError: 'state-clear-failed' },
    })
    expect(result.detail).toContain(`${root}: locked file`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
