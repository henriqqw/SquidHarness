/**
 * Platform defaults for the WARP executable and its local state directories.
 *
 * @module ah-egress-control/platform
 */
import { join } from 'node:path'

/**
 * Default executable candidates for a platform, used after the explicit config
 * value and the bare `warp-cli` PATH lookup.
 * @param platform - Node's current platform identifier.
 * @returns absolute candidate paths in lookup order.
 */
export function defaultWarpCandidates(platform: NodeJS.Platform): readonly string[] {
  if (platform === 'win32') return ['C:\\Program Files\\Cloudflare\\Cloudflare WARP\\warp-cli.exe']
  if (platform === 'darwin') return ['/usr/local/bin/warp-cli', '/opt/homebrew/bin/warp-cli']
  return ['/usr/bin/warp-cli', '/usr/local/bin/warp-cli']
}

/**
 * Default local-state paths removed by `clearLocalState`.
 * @param platform - Node's current platform identifier.
 * @param programData - Windows `ProgramData` directory when defined.
 * @returns absolute paths in removal order.
 */
export function defaultStatePaths(platform: NodeJS.Platform, programData: string | undefined): readonly string[] {
  if (platform === 'win32') return [join(programData ?? 'C:\\ProgramData', 'Cloudflare')]
  if (platform === 'darwin') return ['/Library/Application Support/Cloudflare']
  return ['/var/lib/cloudflare-warp', '/etc/cloudflare-warp']
}
