/** Validate the assembled application, including native Office conversion outside ASAR. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { load } from 'js-yaml'
import { resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: {
  unsigned: { type: 'boolean', default: false },
  preview: { type: 'boolean', default: false },
}, allowPositionals: false })
if (values.preview && !values.unsigned) throw new Error('desktop smoke: --preview requires --unsigned')
const target = resolveDesktopBuildTarget()
const windows = target === 'win-x64'
const artifacts = values.unsigned ? paths.unsignedArtifacts : paths.artifacts
const application = windows ? join(artifacts, 'win-unpacked')
  : join(artifacts, target === 'mac-arm64' ? 'mac-arm64' : 'mac', 'SQUID.app', 'Contents')
const resources = join(application, windows ? 'resources' : 'Resources')
const executable = windows ? join(application, 'SQUID.exe') : join(application, 'MacOS', 'SQUID')
const descriptor = await verifyDesktopRuntime(paths.squid, readDesktopRuntime(paths.squid).release.version,
  resolveDesktopPackageTarget(target))
if (windows && !values.unsigned) await verifyWindowsCode(application)
if (values.preview) {
  const configPath = join(resources, 'app-update.yml')
  let configuration: unknown
  try { configuration = load(await readFile(configPath, 'utf8')) }
  catch { throw new Error('desktop smoke: unsigned preview must embed a readable app-update.yml') }
  if (!isRecord(configuration) || configuration.provider !== 'github' || typeof configuration.owner !== 'string'
    || typeof configuration.repo !== 'string' || typeof configuration.channel !== 'string'
    || 'publisherName' in configuration) {
    throw new Error('desktop smoke: unsigned preview app-update.yml must use GitHub updates without a signing publisher name')
  }
}
await smokePreparedRuntime(join(resources, 'app.asar', 'squid'), executable, join(resources, 'runtime'), descriptor)
