/** Read the update provider embedded by electron-builder. */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { load } from 'js-yaml'

/** Supported Desktop update providers. */
export type DesktopUpdateProvider = 'generic' | 'github'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read the provider from one packaged resources directory.
 * @param resourcesPath - Electron resources directory, or undefined for an unpackaged process.
 * @returns The embedded update provider, or undefined when no update config exists.
 */
export function readDesktopUpdateProvider(resourcesPath: string | undefined): DesktopUpdateProvider | undefined {
  if (resourcesPath === undefined) return undefined
  const configPath = join(resourcesPath, 'app-update.yml')
  if (!existsSync(configPath)) return undefined
  const configuration: unknown = load(readFileSync(configPath, 'utf8'))
  if (!isRecord(configuration) || (configuration.provider !== 'generic' && configuration.provider !== 'github')) {
    throw new Error('desktop update: packaged app-update.yml must select the generic or GitHub provider')
  }
  return configuration.provider
}
