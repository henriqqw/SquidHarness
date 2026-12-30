/**
 * The bundle's substance is its patch file: the `squid.bundle.patch` manifest
 * field must name a real, parseable patch list.
 */

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as yaml from 'js-yaml'
import { entryListSchema } from '@squidharness/cordis-plugin-include'
import { evaluate } from '@squidharness/cordis-plugin-loader'

describe('squid-base bundle', () => {
  it('declares a parseable patch list through the squid.bundle.patch manifest field', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as {
      dependencies?: Record<string, string>
      squid?: { bundle?: { patch?: string } }
    }
    expect(manifest.squid?.bundle?.patch).toBe('./cordis.patch.yml')
    const parsed = yaml.load(
      readFileSync(resolve(root, manifest.squid!.bundle!.patch!), 'utf8'),
      { schema: entryListSchema },
    )
    expect(Array.isArray(parsed)).toBe(true)
    // The base layer is one insert list over the empty profile root.
    const rows = (parsed as { insert?: { id?: string; config?: Record<string, unknown>; disabled?: boolean }[] }[]).flatMap(
      patch => patch.insert ?? [],
    )
    expect(rows.length).toBeGreaterThan(50)
    expect(rows.some(row => row.id === 'agent-loop')).toBe(true)
    // Spec 0002: the shipped base never sends Session data or telemetry off the machine on its own.
    for (const id of ['otel', 'session-telemetry-otel', 'session-log-deepseek', 'plugin-package-inventory-deepseek']) {
      expect(rows.find(row => row.id === id)).toBeUndefined()
    }
    expect(manifest.dependencies).not.toHaveProperty('@squidharness/squid-session-telemetry-otel')
    expect(manifest.dependencies).not.toHaveProperty('@squidharness/squid-session-log-deepseek')
    expect(rows.find(row => row.id === 'hmr')).toMatchObject({
      config: { root: [] },
    })
    expect(rows.filter(row => row.id === 'subagent-codex')).toHaveLength(0)
    expect(rows.filter(row => row.id === 'subagent-claude-code')).toHaveLength(0)
    expect(rows.find(row => row.id === 'web')?.config).toMatchObject({ fetchProvider: 'http' })
    expect(rows.find(row => row.id === 'web-fetch-http')).toBeDefined()
    expect(rows.find(row => row.id === 'tool-web')?.config).toMatchObject({ fetch: true })
    expect(manifest.dependencies).not.toHaveProperty('@squidharness/squid-subagent-codex')
    expect(manifest.dependencies).not.toHaveProperty('@squidharness/squid-subagent-claude-code')
    expect(manifest.dependencies).toHaveProperty('@squidharness/squid-web-fetch-http')
    // Spec llm/0002: fallback ships inert; the chain is empty unless the user lists routes.
    expect(rows.find(row => row.id === 'llm-fallback')).toEqual({ id: 'llm-fallback', name: '@squidharness/squid-llm-fallback' })
    expect(manifest.dependencies).toHaveProperty('@squidharness/squid-llm-fallback')
  })

  it('selects the keyless OpenCode Free default and registers its model catalog', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = yaml.load(
      readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'),
      { schema: entryListSchema },
    )
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const rows = parsed.flatMap((patch): { id?: string; config?: Record<string, unknown> }[] =>
      typeof patch === 'object' && patch !== null
        ? (patch as { insert?: { id?: string; config?: Record<string, unknown> }[] }).insert ?? []
        : [],
    )
    for (const id of ['agent-default-model', 'llm-vision-bridge']) {
      expect(rows.find(row => row.id === id)?.config).toMatchObject({
        provider: 'opencode-free',
        model: 'deepseek-v4.1-flash-free',
      })
    }
    const llm = rows.find(row => row.id === 'llm-pi-ai')?.config as {
      providers?: Record<string, {
        displayName?: string
        api?: string
        baseURL?: string
        requestIdentity?: string
        models?: { id?: string }[]
      }>
    } | undefined
    const opencode = llm?.providers?.['opencode-free']
    expect(opencode).toMatchObject({
      displayName: 'OpenCode Free',
      api: 'openai-completions',
      baseURL: 'https://opencode.ai/inference/openai/v1',
      requestIdentity: 'opencode',
    })
    expect(opencode?.models?.map(model => model.id)).toContain('deepseek-v4.1-flash-free')
    expect(rows.find(row => row.id === 'egress-control')).toBeDefined()
  })

  it('gates each shell stack by platform with a symmetric disabled expression', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = yaml.load(
      readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'),
      { schema: entryListSchema },
    )
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const rows = parsed.flatMap((patch): Record<string, unknown>[] =>
      typeof patch === 'object' && patch !== null
        ? (patch as { insert?: Record<string, unknown>[] }).insert ?? []
        : [],
    )
    // Symmetric gating: each stack's executor and tool rows carry the same
    // platform fact, inverted between the bash and pwsh twins, so exactly one
    // shell stack mounts per host. Evaluate with a platform-scoped context
    // (the `with` scope shadows the global `process`) so both outcomes pin on
    // every host.
    for (const [id, win32, linux] of [
      ['bash-sandbox', true, false],
      ['tool-bash', true, false],
      ['pwsh-sandbox', false, true],
      ['tool-pwsh', false, true],
    ] as const) {
      const row = rows.find(candidate => candidate.id === id)
      if (row === undefined) throw new Error(`base patch must mount ${id}`)
      const expression = (row.disabled as { __jsExpr?: string } | undefined)?.__jsExpr
      if (expression === undefined) throw new Error(`${id} must gate on a !!js disabled expression`)
      expect(Boolean(evaluate({ process: { platform: 'win32' } }, expression)), `${id} on win32`).toBe(win32)
      expect(Boolean(evaluate({ process: { platform: 'linux' } }, expression)), `${id} on linux`).toBe(linux)
    }
    // The platform layer folded into these rows: no separate patch file ships.
    expect(existsSync(resolve(root, 'windows.cordis.patch.yml'))).toBe(false)
  })
})
