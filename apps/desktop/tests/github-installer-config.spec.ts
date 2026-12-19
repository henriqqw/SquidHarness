import { describe, expect, it, vi } from 'vitest'

vi.mock('../scripts/windows-sign.mjs', async (importOriginal) => {
  const original = await importOriginal<typeof import('../scripts/windows-sign.mjs')>()
  return {
    ...original,
    createWindowsTokenSigner: vi.fn(() => vi.fn(async () => undefined)),
    installWindowsNsisBootstrapSigner: vi.fn(),
    resolveWindowsUpdatePublisher: vi.fn(() => 'CN=SQUID, O=SQUID, C=US'),
  }
})

describe('Windows GitHub release packaging', () => {
  const base = {
    SQUID_DESKTOP_APP_ID: 'com.example.squid',
    SQUID_DESKTOP_AUTO_UPDATE_ENV: 'production',
    SQUID_DESKTOP_UPDATE_PROVIDER: 'github',
    SQUID_DESKTOP_GITHUB_REPOSITORY: 'owner/project',
    SQUID_DESKTOP_TARGET_PLATFORM: 'win32',
    SQUID_DESKTOP_TARGET_ARCH: 'x64',
  }

  it('embeds the configured public GitHub repository and SemVer channel', async () => {
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig({
      ...base,
      SQUID_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://policy.example.com',
      SQUID_DESKTOP_WINDOWS_CER_FILE: 'public.cer',
      SQUID_DESKTOP_WINDOWS_SIGNTOOL: 'signtool.exe',
      SQUID_DESKTOP_WINDOWS_KEY_CONTAINER: 'container',
      SQUID_DESKTOP_WINDOWS_TOKEN_PIN: 'pin',
      SQUID_DESKTOP_UNSIGNED: '0',
    }, 'win32', 'x64')
    expect(config.win.target).toEqual(['nsis'])
    expect(config.win.verifyUpdateCodeSignature).toBe(true)
    expect(config.nsis.differentialPackage).toBe(true)
    expect(config.publish).toEqual([{ provider: 'github', owner: 'owner', repo: 'project', channel: 'alpha' }])
    expect(config.extraMetadata).toHaveProperty('squidMandatoryUpdatePolicy')
  })

  it('embeds GitHub updates without signing or mandatory policy for an unsigned preview', async () => {
    const { createWindowsTokenSigner } = await import('../scripts/windows-sign.mjs')
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    vi.mocked(createWindowsTokenSigner).mockClear()
    const config = createElectronBuilderConfig({
      ...base,
      SQUID_DESKTOP_UNSIGNED: '1',
      SQUID_DESKTOP_UNSIGNED_PREVIEW: '1',
    }, 'win32', 'x64')
    expect(createWindowsTokenSigner).not.toHaveBeenCalled()
    expect(config.win.forceCodeSigning).toBe(false)
    expect(config.win.verifyUpdateCodeSignature).toBe(false)
    expect(config.publish).toEqual([{ provider: 'github', owner: 'owner', repo: 'project', channel: 'alpha' }])
    expect(config.extraMetadata).not.toHaveProperty('squidMandatoryUpdatePolicy')
    expect(config.artifactName).toContain('-unsigned')
    expect(config.directories.output).toMatch(/unsigned-artifacts/u)
  })

  it('keeps ordinary unsigned Windows packaging without an update source and still requires policy', async () => {
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    expect(() => createElectronBuilderConfig({ ...base, SQUID_DESKTOP_UNSIGNED: '1' }, 'win32', 'x64'))
      .toThrow(/SQUID_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN/u)
    const config = createElectronBuilderConfig({
      ...base,
      SQUID_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://policy.example.com',
      SQUID_DESKTOP_UNSIGNED: '1',
    }, 'win32', 'x64')
    expect(config.publish).toBeNull()
    expect(config.win.verifyUpdateCodeSignature).toBe(false)
    expect(config.extraMetadata).toHaveProperty('squidMandatoryUpdatePolicy')
  })
})
