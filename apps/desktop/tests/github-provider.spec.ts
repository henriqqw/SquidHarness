import { dump } from 'js-yaml'
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor.js'
import { NsisUpdater } from 'electron-updater'
import { GitHubProvider } from 'electron-updater/out/providers/GitHubProvider.js'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getVersion: () => '1.2.3' } }))

function fixture(currentVersion: string, latestVersion: string, allowPrerelease: boolean, unsigned = false) {
  const requests: string[] = []
  const channel = allowPrerelease ? 'alpha' : 'latest'
  const tag = `v${latestVersion}`
  const installerName = `squidharness-${latestVersion}-win-x64${unsigned ? '-unsigned' : ''}.exe`
  const manifest = dump({ version: latestVersion, path: installerName, files: [{
    url: installerName, size: 12, sha512: 'AA==',
  }] })
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>SQUID ${latestVersion}</title><link href="https://github.com/owner/project/releases/tag/${tag}"/></entry></feed>`
  const executor = new ElectronHttpExecutor()
  vi.spyOn(executor, 'request').mockImplementation(async (options) => {
    const path = options.path ?? ''
    requests.push(path)
    if (path.endsWith('/releases.atom')) return atom
    if (path.endsWith('/releases/latest')) return JSON.stringify({ tag_name: tag })
    if (path.endsWith(`/${channel}.yml`)) return manifest
    throw new Error('unexpected mocked GitHub request')
  })
  const updater = new NsisUpdater(undefined, {
    version: currentVersion, name: 'github-provider-test', isPackaged: true,
    appUpdateConfigPath: 'unused', userDataPath: 'unused', baseCachePath: 'unused',
    whenReady: async () => {}, quit: () => {}, relaunch: () => {}, onQuit: () => {},
  })
  updater.allowPrerelease = allowPrerelease
  const provider = new GitHubProvider({ provider: 'github', owner: 'owner', repo: 'project', channel }, updater, {
    isUseMultipleRangeRequest: false,
    platform: 'win32',
    executor,
  })
  return { provider, requests, tag, installerName }
}

describe('electron-updater GitHub release discovery', () => {
  it('finds the prerelease channel and installer asset for a prerelease installation', async () => {
    const f = fixture('1.2.3-alpha.1', '1.2.4-alpha.1', true)
    const update = await f.provider.getLatestVersion()
    expect(update).toMatchObject({ version: '1.2.4-alpha.1', tag: f.tag })
    expect(f.requests).toEqual(['/owner/project/releases.atom', '/owner/project/releases/download/v1.2.4-alpha.1/alpha.yml'])
    expect(f.provider.resolveFiles(update).map(file => file.url.pathname)).toEqual([
      '/owner/project/releases/download/v1.2.4-alpha.1/squidharness-1.2.4-alpha.1-win-x64.exe',
    ])
  })

  it('finds only the stable release manifest for a stable installation', async () => {
    const f = fixture('1.2.3', '1.2.4', false)
    const update = await f.provider.getLatestVersion()
    expect(update).toMatchObject({ version: '1.2.4', tag: f.tag })
    expect(f.requests).toEqual(['/owner/project/releases.atom', '/owner/project/releases/latest',
      '/owner/project/releases/download/v1.2.4/latest.yml'])
  })

  it('finds the prerelease channel and unsigned installer for a preview installation', async () => {
    const f = fixture('1.2.3-alpha.2.20261220.1', '1.2.3-alpha.2.20261221.1', true, true)
    const update = await f.provider.getLatestVersion()
    expect(update).toMatchObject({ version: '1.2.3-alpha.2.20261221.1', tag: f.tag })
    expect(f.provider.resolveFiles(update).map(file => file.url.pathname)).toEqual([
      `/owner/project/releases/download/v1.2.3-alpha.2.20261221.1/${f.installerName}`,
    ])
    expect(f.installerName).toMatch(/-unsigned\.exe$/u)
  })
})
