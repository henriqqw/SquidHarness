import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dump } from 'js-yaml'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { publishDesktopGithubRelease } from '../scripts/desktop-github-release.ts'

const VERSION = '1.2.3-alpha.4'
const COMMIT = 'a'.repeat(40)
const REPOSITORY = 'owner/project'
const UNSIGNED_NOTES = 'Unsigned preview build. Windows may warn that the publisher is unknown. '
  + 'Updates are verified against the GitHub release manifest SHA-512, not Authenticode.'
const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))) })

interface ReleaseFixture {
  readonly artifactsRoot: string
  readonly installer: string
  readonly blockmap: string
  readonly manifest: string
  readonly record: string
  readonly bytes: Buffer
  readonly installerName: string
}

async function fixture(preview = false): Promise<ReleaseFixture> {
  const root = await mkdtemp(join(tmpdir(), 'desktop-github-release-'))
  directories.push(root)
  const artifactsRoot = join(root, preview ? 'unsigned-artifacts' : 'artifacts')
  await mkdir(artifactsRoot)
  const installerName = `squidharness-${VERSION}-win-x64${preview ? '-unsigned' : ''}.exe`
  const installer = join(artifactsRoot, installerName)
  const bytes = Buffer.from(preview ? 'unsigned installer fixture' : 'signed installer fixture')
  await writeFile(installer, bytes)
  const blockmap = join(artifactsRoot, `${installerName}.blockmap`)
  await writeFile(blockmap, 'installer block map')
  const manifest = join(artifactsRoot, 'alpha.yml')
  await writeFile(manifest, dump({ version: VERSION, path: installerName, files: [{ url: installerName,
    size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') }] }))
  const record = join(artifactsRoot, 'win-x64-release.json')
  await writeFile(record, JSON.stringify({ schemaVersion: 1, target: 'win-x64', version: VERSION,
    environment: 'production', updateProvider: 'github', githubRepository: REPOSITORY,
    commit: COMMIT, dirty: false, ...(preview ? { unsigned: true } : {}) }))
  return { artifactsRoot, installer, blockmap, manifest, record, bytes, installerName }
}

describe('GitHub Desktop release publication', () => {
  it('creates a prerelease draft from the verified build commit with all update assets', async () => {
    const files = await fixture()
    const run = vi.fn((_command: string, _args: readonly string[]) => undefined)
    const result = await publishDesktopGithubRelease({ artifactsRoot: files.artifactsRoot, run })
    expect(result).toMatchObject({ tag: `v${VERSION}`, repository: REPOSITORY, commit: COMMIT,
      version: VERSION, prerelease: true, preview: false })
    expect(result.assets).toEqual([files.manifest, files.installer, files.blockmap])
    expect(run).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledWith('gh', ['release', 'create', `v${VERSION}`, files.manifest, files.installer, files.blockmap,
      '--repo', REPOSITORY, '--target', COMMIT, '--title', `SQUID ${VERSION}`,
      '--generate-notes', '--draft', '--prerelease'])
  })

  it('creates an unsigned preview draft that discloses the missing Authenticode signature', async () => {
    const files = await fixture(true)
    const run = vi.fn((_command: string, _args: readonly string[]) => undefined)
    const result = await publishDesktopGithubRelease({ artifactsRoot: files.artifactsRoot, preview: true, run })
    expect(result).toMatchObject({ tag: `v${VERSION}`, repository: REPOSITORY, commit: COMMIT,
      version: VERSION, prerelease: true, preview: true })
    expect(result.assets).toEqual([files.manifest, files.installer, files.blockmap])
    expect(run).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledWith('gh', ['release', 'create', `v${VERSION}`, files.manifest, files.installer, files.blockmap,
      '--repo', REPOSITORY, '--target', COMMIT, '--title', `SQUID ${VERSION} (unsigned preview)`,
      '--notes', UNSIGNED_NOTES, '--generate-notes', '--draft', '--prerelease'])
  })

  it('creates a stable draft with the latest manifest and without prerelease flags', async () => {
    const files = await fixture()
    const installerName = 'squidharness-1.2.3-win-x64.exe'
    const installer = join(files.artifactsRoot, installerName)
    const bytes = Buffer.from('stable signed installer fixture')
    await writeFile(installer, bytes)
    const blockmap = join(files.artifactsRoot, `${installerName}.blockmap`)
    await writeFile(blockmap, 'stable block map')
    const manifest = join(files.artifactsRoot, 'latest.yml')
    await writeFile(manifest, dump({ version: '1.2.3', path: installerName, files: [{ url: installerName,
      size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') }] }))
    await writeFile(files.record, JSON.stringify({ schemaVersion: 1, target: 'win-x64', version: '1.2.3',
      environment: 'production', updateProvider: 'github', githubRepository: REPOSITORY, commit: COMMIT, dirty: false }))
    const run = vi.fn((_command: string, _args: readonly string[]) => undefined)
    const result = await publishDesktopGithubRelease({ artifactsRoot: files.artifactsRoot, run })
    expect(result).toMatchObject({ tag: 'v1.2.3', version: '1.2.3', prerelease: false, preview: false })
    expect(result.assets).toEqual([manifest, installer, blockmap])
    expect((run.mock.calls[0]?.[1] as readonly string[])).not.toContain('--prerelease')
  })

  it('reports an uncertain remote result without exposing command output', async () => {
    const files = await fixture()
    await expect(publishDesktopGithubRelease({ artifactsRoot: files.artifactsRoot,
      run: () => { throw new Error('sensitive gh output') } }))
      .rejects.toThrow(/inspect the repository for a draft before retrying/u)
  })

  it.each([
    ['dirty package', { dirty: true }],
    ['test policy', { environment: 'test' }],
    ['generic feed', { updateProvider: 'generic' }],
    ['invalid repository', { githubRepository: 'owner/project/other' }],
    ['missing commit', { commit: undefined }],
  ])('refuses a %s before invoking GitHub', async (_label, fields) => {
    const files = await fixture()
    const record = JSON.parse(await readFile(files.record, 'utf8')) as Record<string, unknown>
    await writeFile(files.record, JSON.stringify({ ...record, ...fields }))
    const run = vi.fn((_command: string, _args: readonly string[]) => undefined)
    await expect(publishDesktopGithubRelease({ artifactsRoot: files.artifactsRoot, run })).rejects.toThrow()
    expect(run).not.toHaveBeenCalled()
  })

  it.each(['missing installer', 'missing blockmap', 'missing metadata', 'wrong version', 'wrong checksum'])
  ('refuses %s before creating a release', async (failure) => {
    const files = await fixture()
    if (failure === 'missing installer') await rm(files.installer)
    if (failure === 'missing blockmap') await rm(files.blockmap)
    if (failure === 'missing metadata') await rm(files.manifest)
    if (failure === 'wrong version') await writeFile(files.manifest, dump({ version: '1.2.2', path: `squidharness-${VERSION}-win-x64.exe`,
      files: [{ url: `squidharness-${VERSION}-win-x64.exe`, size: 24, sha512: 'bad' }] }))
    if (failure === 'wrong checksum') await writeFile(files.manifest, dump({ version: VERSION, path: `squidharness-${VERSION}-win-x64.exe`,
      files: [{ url: `squidharness-${VERSION}-win-x64.exe`, size: 24, sha512: 'bad' }] }))
    const run = vi.fn((_command: string, _args: readonly string[]) => undefined)
    await expect(publishDesktopGithubRelease({ artifactsRoot: files.artifactsRoot, run })).rejects.toThrow()
    expect(run).not.toHaveBeenCalled()
  })

  it('requires signed and preview planners to match their completion records', async () => {
    const signed = await fixture()
    await expect(publishDesktopGithubRelease({ artifactsRoot: signed.artifactsRoot, preview: true,
      run: vi.fn() })).rejects.toThrow(/unsigned/u)
    const preview = await fixture(true)
    await expect(publishDesktopGithubRelease({ artifactsRoot: preview.artifactsRoot,
      run: vi.fn() })).rejects.toThrow(/unsigned/u)
  })

  it.each([
    'dirty package', 'test environment', 'generic feed', 'missing unsigned marker',
    'missing installer', 'wrong artifact name', 'wrong checksum',
  ] as const)('refuses preview %s before invoking GitHub', async (failure) => {
    const files = await fixture(true)
    const record = JSON.parse(await readFile(files.record, 'utf8')) as Record<string, unknown>
    if (failure === 'dirty package') await writeFile(files.record, JSON.stringify({ ...record, dirty: true }))
    if (failure === 'test environment') await writeFile(files.record, JSON.stringify({ ...record, environment: 'test' }))
    if (failure === 'generic feed') await writeFile(files.record, JSON.stringify({ ...record, updateProvider: 'generic' }))
    if (failure === 'missing unsigned marker') {
      await writeFile(files.record, JSON.stringify({ ...record, unsigned: undefined }))
    }
    if (failure === 'missing installer') await rm(files.installer)
    if (failure === 'wrong artifact name') {
      const name = `squidharness-${VERSION}-win-x64.exe`
      await writeFile(files.manifest, dump({ version: VERSION, path: name,
        files: [{ url: name, size: files.bytes.length, sha512: createHash('sha512').update(files.bytes).digest('base64') }] }))
    }
    if (failure === 'wrong checksum') {
      await writeFile(files.manifest, dump({ version: VERSION, path: files.installerName,
        files: [{ url: files.installerName, size: files.bytes.length, sha512: 'bad' }] }))
    }
    const run = vi.fn((_command: string, _args: readonly string[]) => undefined)
    await expect(publishDesktopGithubRelease({ artifactsRoot: files.artifactsRoot, preview: true, run })).rejects.toThrow()
    expect(run).not.toHaveBeenCalled()
  })
})
