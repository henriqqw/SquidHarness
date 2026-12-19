/** Validate and create a reviewable GitHub Release from one verified Windows package. */

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { lstat, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { load } from 'js-yaml'
import { prerelease, valid } from 'semver'
import { desktopBuildRecordFilename } from './desktop-auto-update-environment.mjs'
import { desktopTargetBuildPaths } from './desktop-build-paths.mjs'

/** One validated Windows release and the files GitHub will attach. */
export interface DesktopGithubReleasePlan {
  readonly version: string
  readonly tag: string
  readonly repository: string
  readonly commit: string
  readonly prerelease: boolean
  readonly preview: boolean
  readonly assets: readonly string[]
}

/** Runs one GitHub CLI command without exposing authentication in its arguments. */
export type DesktopGithubReleaseCommand = (command: string, args: readonly string[]) => void

/** Filesystem and process seams used by the release planner and publisher. */
export interface DesktopGithubReleaseOptions {
  readonly artifactsRoot?: string
  readonly recordPath?: string
  readonly environment?: NodeJS.ProcessEnv
  readonly preview?: boolean
  readonly run?: DesktopGithubReleaseCommand
}

interface UpdateFileInfo {
  readonly filename: string
  readonly size: number
  readonly sha512: string
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`desktop GitHub release: ${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function stringField(value: unknown, label: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(`desktop GitHub release: ${label} must be a non-empty string`)
  return value
}

function repositoryName(value: unknown): string {
  const repository = stringField(value, 'githubRepository')
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/u.test(repository)
    || repository.endsWith('/.') || repository.endsWith('/..')) {
    throw new Error('desktop GitHub release: githubRepository must use owner/repository syntax')
  }
  return repository
}

function updateFileInfo(value: unknown, version: string, preview: boolean): UpdateFileInfo {
  const file = object(value, 'update manifest file')
  const filename = stringField(file.url ?? file.path, 'update manifest file URL')
  const expected = `squidharness-${version}-win-x64${preview ? '-unsigned' : ''}.exe`
  if (filename !== basename(filename) || filename !== expected) {
    throw new Error(`desktop GitHub release: update manifest must reference ${expected}`)
  }
  if (typeof file.size !== 'number' || !Number.isSafeInteger(file.size) || file.size <= 0) {
    throw new Error('desktop GitHub release: update manifest file size must be positive')
  }
  const sha512 = stringField(file.sha512, 'update manifest file SHA-512')
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(sha512)) {
    throw new Error('desktop GitHub release: update manifest file SHA-512 must be base64')
  }
  return { filename, size: file.size, sha512 }
}

async function verifyInstaller(artifactsRoot: string, info: UpdateFileInfo): Promise<string> {
  const path = join(artifactsRoot, info.filename)
  const details = await lstat(path).catch(() => undefined)
  if (details === undefined || !details.isFile() || details.isSymbolicLink()) {
    throw new Error('desktop GitHub release: the update installer is missing or is not a regular file')
  }
  if (details.size !== info.size) throw new Error('desktop GitHub release: installer size does not match its update manifest')
  const hash = createHash('sha512')
  try { for await (const chunk of createReadStream(path)) hash.update(chunk) }
  catch { throw new Error('desktop GitHub release: installer could not be read for SHA-512 verification') }
  if (hash.digest('base64') !== info.sha512) throw new Error('desktop GitHub release: installer SHA-512 does not match its update manifest')
  return path
}

async function requireRegularFile(artifactsRoot: string, filename: string): Promise<string> {
  const path = join(artifactsRoot, filename)
  const details = await lstat(path).catch(() => undefined)
  if (details === undefined || !details.isFile() || details.isSymbolicLink()) {
    throw new Error(`desktop GitHub release: required artifact ${filename} is missing or not a regular file`)
  }
  return path
}

/**
 * Validate the completed package record and every file the release will advertise.
 * @param options - Optional package paths and repository context.
 * @returns A release plan safe to pass to the GitHub CLI.
 */
export async function planDesktopGithubRelease(options: DesktopGithubReleaseOptions = {}): Promise<DesktopGithubReleasePlan> {
  const preview = options.preview === true
  const artifactsRoot = options.artifactsRoot
    ?? desktopTargetBuildPaths('win-x64')[preview ? 'unsignedArtifacts' : 'artifacts']
  const recordPath = options.recordPath ?? join(artifactsRoot, desktopBuildRecordFilename('win-x64'))
  let recordValue: unknown
  try { recordValue = JSON.parse(await readFile(recordPath, 'utf8')) }
  catch { throw new Error('desktop GitHub release: no readable Windows completion record was found') }
  const record = object(recordValue, 'Windows completion record')
  if (record.unsigned !== undefined && typeof record.unsigned !== 'boolean') {
    throw new Error('desktop GitHub release: completion record unsigned flag must be boolean')
  }
  if ((record.unsigned === true) !== preview) {
    throw new Error('desktop GitHub release: completion record unsigned flag must match the selected release command')
  }
  const version = stringField(record.version, 'version')
  if (record.schemaVersion !== 1 || record.target !== 'win-x64' || valid(version) !== version) {
    throw new Error('desktop GitHub release: completion record must identify one valid win-x64 version')
  }
  if (record.environment !== 'production' || record.updateProvider !== 'github') {
    throw new Error('desktop GitHub release: package must use production settings and the GitHub updater')
  }
  if (record.dirty !== false) throw new Error('desktop GitHub release: package must come from a clean checkout')
  const commit = stringField(record.commit, 'commit')
  if (!/^[a-f0-9]{40}$/u.test(commit)) throw new Error('desktop GitHub release: commit must be a full lowercase Git object ID')
  const repository = repositoryName(record.githubRepository)
  const expectedRepository = options.environment?.SQUID_DESKTOP_GITHUB_REPOSITORY?.trim()
    || options.environment?.GITHUB_REPOSITORY?.trim()
  if (expectedRepository !== undefined && expectedRepository !== '' && repository !== expectedRepository) {
    throw new Error('desktop GitHub release: package repository differs from the selected GitHub repository')
  }

  const channel = prerelease(version)?.[0]
  const manifestName = `${typeof channel === 'string' ? channel : 'latest'}.yml`
  const manifestPath = await requireRegularFile(artifactsRoot, manifestName)
  let manifestValue: unknown
  try { manifestValue = load(await readFile(manifestPath, 'utf8')) }
  catch { throw new Error(`desktop GitHub release: cannot read ${manifestName}`) }
  const manifest = object(manifestValue, manifestName)
  if (manifest.version !== version) throw new Error(`desktop GitHub release: ${manifestName} version does not match the package record`)
  if (!Array.isArray(manifest.files) || manifest.files.length !== 1) {
    throw new Error(`desktop GitHub release: ${manifestName} must contain exactly one installer`)
  }
  const installerInfo = updateFileInfo(manifest.files[0], version, preview)
  if (manifest.path !== undefined && manifest.path !== installerInfo.filename) {
    throw new Error(`desktop GitHub release: ${manifestName}.path does not match its installer`)
  }
  const installer = await verifyInstaller(artifactsRoot, installerInfo)
  const blockmap = await requireRegularFile(artifactsRoot, `${installerInfo.filename}.blockmap`)
  return {
    version,
    tag: `v${version}`,
    repository,
    commit,
    prerelease: prerelease(version) !== null,
    preview,
    assets: [manifestPath, installer, blockmap],
  }
}

function githubCommand(command: string, args: readonly string[]): void {
  execFileSync(command, [...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/**
 * Create one draft release only after all local package checks pass.
 * @param options - Package paths, repository context, and an optional command runner.
 * @returns The validated release plan after GitHub accepted the draft.
 */
export async function publishDesktopGithubRelease(options: DesktopGithubReleaseOptions = {}): Promise<DesktopGithubReleasePlan> {
  const plan = await planDesktopGithubRelease(options)
  const title = plan.preview ? `SQUID ${plan.version} (unsigned preview)` : `SQUID ${plan.version}`
  const notes = plan.preview
    ? ['--notes', 'Unsigned preview build. Windows may warn that the publisher is unknown. '
      + 'Updates are verified against the GitHub release manifest SHA-512, not Authenticode.']
    : []
  const args = ['release', 'create', plan.tag, ...plan.assets, '--repo', plan.repository, '--target', plan.commit,
    '--title', title, ...notes, '--generate-notes', '--draft', ...(plan.prerelease ? ['--prerelease'] : [])]
  try { (options.run ?? githubCommand)('gh', args) }
  catch { throw new Error('desktop GitHub release: GitHub CLI failed; inspect the repository for a draft before retrying') }
  return plan
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) {
  const preview = process.argv.slice(2).includes('--preview')
  publishDesktopGithubRelease({ environment: process.env, preview })
    .then(plan => process.stdout.write(`desktop GitHub release: draft ${plan.tag}${plan.preview ? ' (unsigned preview)' : ''} created with ${plan.assets.length} verified assets\n`))
    .catch((error) => {
      const message = error instanceof Error && error.message.startsWith('desktop GitHub release:')
        ? error.message
        : 'desktop GitHub release: failed; inspect the repository for a draft before retrying'
      process.stderr.write(`${message}\n`)
      process.exitCode = 1
    })
}
