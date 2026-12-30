/** Helper contracts of egress-control: WARP status parsing, limit classification,
 * platform defaults, path cleanup, and config resolution. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LlmFailure } from '@squidharness/squid-llm'
import { removePaths } from '../src/cleanup.ts'
import { delay, resolveConfig } from '../src/index.ts'
import { errorMessage, isRetryableFailure, parseWarpStatus, warpStateOf } from '../src/parse.ts'
import { defaultStatePaths, defaultWarpCandidates } from '../src/platform.ts'

describe('parseWarpStatus', () => {
  it('parses a status document with and without a reason', () => {
    expect(parseWarpStatus('{"status":"Connected"}')).toEqual({ status: 'Connected' })
    expect(parseWarpStatus('{"status":"Disconnected","reason":"Not registered"}')).toEqual({
      status: 'Disconnected',
      reason: 'Not registered',
    })
  })

  it('returns undefined for non-JSON, non-object, missing status, or non-string reason output', () => {
    expect(parseWarpStatus('not json')).toBeUndefined()
    expect(parseWarpStatus('null')).toBeUndefined()
    expect(parseWarpStatus('[]')).toBeUndefined()
    expect(parseWarpStatus('{"status":3}')).toBeUndefined()
    expect(parseWarpStatus('{"status":"Connected","reason":null}')).toEqual({ status: 'Connected' })
  })
})

describe('warpStateOf', () => {
  it('maps daemon status strings', () => {
    expect(warpStateOf('Connected')).toBe('connected')
    expect(warpStateOf('Disconnected')).toBe('disconnected')
    expect(warpStateOf('Connecting')).toBe('unknown')
  })
})

describe('isRetryableFailure', () => {
  const failure = (over: Partial<LlmFailure>): LlmFailure => ({ code: 'PROVIDER', message: 'x', ...over })

  it('accepts every limit code and status', () => {
    expect(isRetryableFailure(failure({ code: 'RATE_LIMIT' }))).toBe(true)
    expect(isRetryableFailure(failure({ code: 'QUOTA' }))).toBe(true)
    expect(isRetryableFailure(failure({ status: 402 }))).toBe(true)
    expect(isRetryableFailure(failure({ status: 403 }))).toBe(true)
    expect(isRetryableFailure(failure({ status: 429 }))).toBe(true)
  })

  it('rejects unrelated failures', () => {
    expect(isRetryableFailure(failure({ code: 'AUTH', status: 401 }))).toBe(false)
    expect(isRetryableFailure(failure({ code: 'PROVIDER', status: 500 }))).toBe(false)
  })
})

describe('errorMessage', () => {
  it('reads messages from Error and non-Error thrown values', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('plain')).toBe('plain')
  })
})

describe('platform defaults', () => {
  it('selects WARP candidates per platform', () => {
    expect(defaultWarpCandidates('win32')).toEqual(['C:\\Program Files\\Cloudflare\\Cloudflare WARP\\warp-cli.exe'])
    expect(defaultWarpCandidates('darwin')).toEqual(['/usr/local/bin/warp-cli', '/opt/homebrew/bin/warp-cli'])
    expect(defaultWarpCandidates('linux')).toEqual(['/usr/bin/warp-cli', '/usr/local/bin/warp-cli'])
  })

  it('selects local-state paths per platform', () => {
    expect(defaultStatePaths('win32', 'D:\\ProgramData')).toEqual(['D:\\ProgramData\\Cloudflare'])
    expect(defaultStatePaths('win32', undefined)).toEqual(['C:\\ProgramData\\Cloudflare'])
    expect(defaultStatePaths('darwin', undefined)).toEqual(['/Library/Application Support/Cloudflare'])
    expect(defaultStatePaths('linux', undefined)).toEqual(['/var/lib/cloudflare-warp', '/etc/cloudflare-warp'])
  })
})

describe('removePaths', () => {
  it('skips nonexistent paths, removes existing ones, and collects per-path failures', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-egress-test-'))
    try {
      const a = join(root, 'a')
      const b = join(root, 'b')
      const c = join(root, 'c')
      writeFileSync(a, 'a')
      writeFileSync(b, 'b')
      writeFileSync(c, 'c')
      const removed: string[] = []
      const outcome = await removePaths([join(root, 'missing'), a, b, c], async (path) => {
        if (path === b) throw new Error('locked')
        removed.push(path)
      })
      expect(removed).toEqual([a, c])
      expect(outcome.removed).toBe(2)
      expect(outcome.failures).toEqual([`${b}: locked`])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('treats a non-Error removal failure textually', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-egress-test-'))
    try {
      const existing = join(root, 'existing')
      writeFileSync(existing, 'x')
      const outcome = await removePaths([existing], async () => {
        throw 'plain failure'
      })
      expect(outcome.failures[0]).toBe(`${existing}: plain failure`)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('delay', () => {
  it('returns immediately for non-positive delays and already-aborted signals', async () => {
    const controller = new AbortController()
    expect(await delay(0, controller.signal)).toBe(true)
    controller.abort()
    expect(await delay(60_000, controller.signal)).toBe(false)
  })

  it('waits the full delay when not aborted and settles early on abort', async () => {
    const complete = new AbortController()
    expect(await delay(5, complete.signal)).toBe(true)

    const cancelled = new AbortController()
    const pending = delay(60_000, cancelled.signal)
    cancelled.abort()
    expect(await pending).toBe(false)
  })
})

describe('resolveConfig', () => {
  const defaultPaths = defaultStatePaths(process.platform, process.env.ProgramData)

  it('applies documented defaults and dedupes key references', () => {
    const resolved = resolveConfig({ keyRefs: ['WARP_LICENSE_KEY', 'EXTRA_KEY', 'EXTRA_KEY'] })
    expect(resolved.warpBinary).toBeUndefined()
    expect(resolved.warpStatePaths).toEqual(defaultPaths)
    expect(resolved.licenseCredentialRef).toBe('WARP_LICENSE_KEY')
    expect(resolved.keyRefs).toEqual(['WARP_LICENSE_KEY', 'EXTRA_KEY'])
    expect(resolved.commandTimeoutMs).toBe(20_000)
    expect(resolved.autoRetry).toBe(true)
    expect(resolved.maxAutoRetries).toBe(3)
    expect(resolved.retryDelayMs).toBe(1_000)
  })

  it('keeps explicit configuration', () => {
    const resolved = resolveConfig({
      warpBinary: 'warp-cli',
      warpStatePaths: ['/tmp/a'],
      licenseCredentialRef: 'MY_WARP_KEY',
      commandTimeoutMs: 5_000,
      autoRetry: false,
      maxAutoRetries: 0,
      retryDelayMs: 0,
    })
    expect(resolved.warpBinary).toBe('warp-cli')
    expect(resolved.warpStatePaths).toEqual(['/tmp/a'])
    expect(resolved.licenseCredentialRef).toBe('MY_WARP_KEY')
    expect(resolved.keyRefs).toEqual(['MY_WARP_KEY'])
    expect(resolved.commandTimeoutMs).toBe(5_000)
    expect(resolved.autoRetry).toBe(false)
    expect(resolved.maxAutoRetries).toBe(0)
    expect(resolved.retryDelayMs).toBe(0)
  })
})
