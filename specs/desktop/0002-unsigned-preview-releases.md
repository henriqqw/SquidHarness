# 0002 — Unsigned Windows preview releases

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | desktop |
| Owner | Repository maintainers |
| Created | 2026-12-19 |
| Related | [0001 — Windows Desktop GitHub releases](0001-windows-github-releases.md), [Desktop README](../../apps/desktop/README.md) |

## Problem

The Windows GitHub release path requires an EV code-signing token and a mandatory update policy origin before it can package an installer. A maintainer without those resources cannot distribute a Windows installer or exercise automatic updates from GitHub Releases. [AnimeCaos](https://github.com/henriqqw/AnimeCaos) publishes unsigned Windows artifacts and discloses that they are not Authenticode-signed; SQUID needs the same preview distribution path without weakening the signed release requirements.

## Goals

- Package an unsigned Windows x64 NSIS installer with the GitHub Releases updater embedded.
- Omit the mandatory update policy origin and Authenticode signing from unsigned preview builds.
- Create a reviewable release plan from the exact preview artifacts and commit, with the installer, channel manifest, and blockmap.
- Keep signed release validation and ordinary unsigned packaging behavior unchanged.

## Non-goals

- Self-signed certificates, Authenticode signing, or bypassing signature checks for signed packages.
- A mandatory update policy service for preview builds.
- macOS or Linux release changes.
- Downloading or installing an update without the existing user confirmation.

## User-visible behavior

`pnpm --dir apps/desktop run package:win:x64:preview` produces an unsigned NSIS installer whose application reads updates from the configured GitHub repository. `pnpm --dir apps/desktop run publish:github:preview` validates that package and creates a draft GitHub prerelease from the recorded commit with the installer, update manifest, blockmap, and an unsigned-preview notice. After a maintainer publishes the release, installed preview apps discover newer releases through the existing Desktop update UI; downloading and installation still require the existing user actions.

Windows displays its unknown-publisher warning when users run the installer. The packaged `app-update.yml` contains the GitHub provider and no signing publisher name, so the updater verifies downloaded bytes against the release manifest SHA-512 rather than Authenticode. Release notes state that the artifacts are unsigned.

## Acceptance criteria

- **AC-1** — Given a Windows x64 preview request (`--unsigned --github-updates`) with a GitHub repository and production update setting but no signing credentials or policy origin, when packaging validates and builds, then it embeds the GitHub provider without mandatory policy metadata or a signing publisher name, and produces the `-unsigned` NSIS installer.
- **AC-2** — Given an ordinary unsigned Windows request without `--github-updates`, when packaging validates, then it still requires the update policy origin and does not embed an update source.
- **AC-3** — Given the completed unsigned preview record and artifacts from a clean commit, when the preview release command runs, then it creates a draft prerelease at `v<version>` from that commit with the unsigned installer, channel manifest, and blockmap, and the release title and notes identify the build as unsigned.
- **AC-4** — Given a missing record, dirty or mismatched commit, non-production or non-GitHub record, wrong artifact name, missing file, or mismatched size/SHA-512, when the preview release command runs, then it fails before invoking the GitHub CLI. Signed and preview planners reject each other's completion records.
- **AC-5** — Given a published newer preview release, when a prerelease installation checks for updates, then the GitHub provider selects the release's prerelease channel and the existing coordinator exposes it for user-confirmed download and installation; downgrade protection remains enabled.

## Contracts

- Preview mode is the explicit combination of `--unsigned` and `--github-updates` for `win-x64`, exposed by `package:win:x64:preview`. The flag combination remains rejected for non-Windows targets. The packaging process sets the internal `SQUID_DESKTOP_UNSIGNED_PREVIEW=1` marker; `.env.windows` cannot set it.
- Preview builds require `SQUID_DESKTOP_AUTO_UPDATE_ENV=production` and `SQUID_DESKTOP_UPDATE_PROVIDER=github`, with a valid owner/repository. They do not require `SQUID_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN`, signing fields, or a token in the packaged app.
- The build record for a preview adds `unsigned: true`. The release planner selects the unsigned artifact directory and requires the record's unsigned flag to match the selected planner mode.
- Preview artifacts use the existing electron-builder `-unsigned` suffix. The release command requires GitHub CLI authentication and creates a draft; it does not publish the draft.
- No Session events, persistence format, or public SDK types change.

## Design

Packaging adds a preview mode derived from the existing unsigned and GitHub-updates invocation flags. Validation and builder configuration use that mode to skip the policy origin, retain the GitHub publish configuration, and keep signing disabled. The builder emits `app-update.yml` from the GitHub publish configuration without `publisherName`, which keeps the updater's Authenticode requirement inactive while preserving manifest SHA-512 verification.

The release planner takes an explicit preview mode, reads the unsigned artifact directory and completion record, and requires an unsigned record. Signed planning continues to read the signed directory and rejects unsigned records. Preview publication uses the existing GitHub CLI adapter with an unsigned-preview title and a prepended notes warning.

## Risks and mitigations

- Unsigned installers trigger Windows SmartScreen and unknown-publisher warnings; the release title, notes, and documentation disclose this. Users still choose whether to run the installer.
- Without Authenticode, update integrity relies on GitHub release control, TLS, and the manifest SHA-512 check. The packaged app carries no publisher name so signed updates cannot silently downgrade to an unchecked verification mode; signed packages keep their existing publisher check.
- A draft release is not visible to the updater. The workflow requires publishing the verified draft before expecting updates.
- Preview packaging still downloads/builds the complete runtime and installer; local qualification must not be mistaken for signed-release qualification.

## Rollout

Use the preview packaging and release commands for unsigned GitHub prereleases. Keep the signed packaging and release commands for environments with EV signing and a policy origin. Existing installations retain their embedded update source.

## Implementation plan

1. Add failing tests for preview validation, builder configuration, release planning, and invocation parsing.
2. Implement the preview mode, unsigned record, planner checks, and preview package/release scripts.
3. Update Desktop English and Chinese instructions and the translation pairing record.
4. Run focused tests and typecheck, build the installer, inspect `app-update.yml`, and qualify the release feed.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `apps/desktop/tests/package-target.spec.ts`, `apps/desktop/tests/github-installer-config.spec.ts`, `apps/desktop/tests/desktop-package-environment.spec.ts` | ☑ |
| AC-2 | `apps/desktop/tests/package-target.spec.ts`, `apps/desktop/tests/github-installer-config.spec.ts`, `apps/desktop/tests/desktop-package-environment.spec.ts`, `apps/desktop/tests/desktop-policy-environment.spec.ts` | ☑ |
| AC-3, AC-4 | `apps/desktop/tests/desktop-github-release.spec.ts` | ☑ |
| AC-5 | `apps/desktop/tests/github-provider.spec.ts`, `apps/desktop/tests/update-coordinator.spec.ts` | ☑ |

The focused Desktop suite passed 165 tests across 9 files and `pnpm exec tsc -p tsconfig.host.json --noEmit` passed. The clean checkout built `0.2.1-alpha.2.20261220.1`; `Get-AuthenticodeSignature` reports `NotSigned`, the packaged `resources/app-update.yml` contains `provider: github`, `owner: henriqqw`, `repo: SquidHarness`, and `channel: alpha` with no `publisherName`, and the packaged-runtime smoke passed with `--unsigned --preview`. The preview release command created draft `v0.2.1-alpha.2.20261220.1` from commit `6a9516653450c8fda6eee150857ff0992048e6f3` with the installer, `alpha.yml`, and blockmap; the draft was published as a prerelease at <https://github.com/henriqqw/SquidHarness/releases/tag/v0.2.1-alpha.2.20261220.1>. The public release feed lists the tag, the downloaded manifest matches the local manifest, the manifest SHA-512 matches the installer, and the installer URL returns HTTP 200 with 286831634 bytes. Live two-version discovery was not exercised because this is the first preview release; the provider and coordinator tests cover prerelease channel selection and downgrade protection.
