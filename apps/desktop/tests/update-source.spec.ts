import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readDesktopUpdateProvider } from '../src/update-source.ts'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))) })

async function resources(configuration: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'desktop-update-source-'))
  directories.push(root)
  await writeFile(join(root, 'app-update.yml'), configuration)
  return root
}

describe('packaged Desktop update source', () => {
  it.each(['generic', 'github'] as const)('reads the %s provider', async (provider) => {
    expect(readDesktopUpdateProvider(await resources(`provider: ${provider}\n`))).toBe(provider)
  })

  it('has no provider for an unpackaged process or a package without an update source', async () => {
    const root = await mkdtemp(join(tmpdir(), 'desktop-update-source-'))
    directories.push(root)
    expect(readDesktopUpdateProvider(undefined)).toBeUndefined()
    expect(readDesktopUpdateProvider(root)).toBeUndefined()
  })

  it('rejects malformed provider configuration', async () => {
    const root = await resources('provider: store\n')
    expect(() => readDesktopUpdateProvider(root)).toThrow(/must select the generic or GitHub provider/u)
  })
})
