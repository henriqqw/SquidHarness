# 0001 — Windows Desktop GitHub releases

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | desktop |
| Owner | Repository maintainers |
| Created | 2026-12-19 |
| Related | [Desktop architecture](../../docs/architecture.md#desktop-application) |

## Problem

Windows already builds a signed NSIS installer and checks a generic update feed, but it has no GitHub Releases distribution path. A release maintainer cannot create a reviewable GitHub release from the verified installer, and a packaged Windows app cannot discover updates from GitHub Releases.

## Goals

- Package the Windows x64 NSIS installer with a GitHub Releases update source resolved from the repository context.
- Create a draft GitHub Release containing the exact signed installer and metadata needed by `electron-updater`.
- Keep automatic update checks, user-authorized download and install, current signature verification, and downgrade protection.

## Non-goals

- Change macOS or the existing generic update feed.
- Publish a release automatically without maintainer review.
- Download or install an update without the existing user confirmation.

## User-visible behavior

The packaged Windows app checks GitHub Releases on its existing schedule and shows available versions through the existing Desktop update UI. Users still choose when to download and install. The Windows installer and its update metadata are attached to a draft release; the update becomes discoverable after a maintainer publishes that release.

## Acceptance criteria

- **AC-1** — Given a signed Windows build and a configured GitHub repository, when electron-builder packages it, then the application embeds a GitHub update source for that repository and emits metadata matching the version channel.
- **AC-2** — Given a matching signed Windows build record and complete installer artifacts, when the release command runs, then it creates a draft release from the recorded commit with a SemVer tag and attaches the installer, channel manifest, and installer blockmap used for differential downloads.
- **AC-3** — Given a missing, dirty, unsigned, test-policy, mismatched, or incomplete build, when the release command runs, then it fails before creating or modifying a GitHub release.
- **AC-4** — Given a GitHub prerelease or stable installation, when its coordinator is initialized, then it permits prereleases only for a prerelease installation; the existing generic Nightly provider continues to allow prerelease updates. Downgrade protection remains enabled.
- **AC-5** — Given a published newer GitHub release, when the app's existing scheduled or manual check runs, then the update appears in the existing UI and download or installation still requires the existing user actions.

## Contracts

- `SQUID_DESKTOP_GITHUB_REPOSITORY` optionally selects the public `owner/repository` for a local build; `GITHUB_REPOSITORY` supplies it in GitHub Actions. GitHub mode requires one valid repository identifier and no access token in the packaged app.
- GitHub updater tags use `v<semver>` so `electron-updater` can select the matching release and channel manifest. The existing `desktop-v<semver>` source tag remains unchanged.
- Only signed `win-x64` packages using the production policy can create a draft. The release command requires GitHub CLI authentication but does not publish the draft.
- No Session events, persistence format, or public SDK types change.

## Design

Windows release packaging selects electron-builder's GitHub provider while macOS and existing generic Windows packaging retain their current provider. The coordinator leaves the feed channel unset so the embedded provider configuration controls metadata lookup. GitHub prerelease permission follows the installed version, while the existing generic Nightly feed keeps its current prerelease behavior. A tested release planner validates the packaging completion record and metadata before a small GitHub CLI adapter creates a draft at the packaged commit.

## Risks and mitigations

- GitHub's public release feed requires a valid SemVer release tag and matching channel manifest; planner and provider-configuration tests cover both.
- A draft is not visible to installed apps; documentation requires publishing it after review.
- Existing installations retain the update feed embedded in their installer. This feature does not migrate them from another feed.
- Signed installer creation still requires the existing Windows signing environment and cannot be qualified without that hardware and identity.

## Rollout

Use the Windows GitHub-release packaging and draft command for new releases. Review and publish the draft in GitHub only after installer qualification. Previously packaged applications continue to use their embedded feed.

## Implementation plan

1. Add GitHub provider and channel resolution with focused failing tests.
2. Add a release planner and mocked GitHub CLI publication tests that reject unsafe or mismatched inputs before side effects.
3. Update Desktop release instructions and their Chinese counterpart.
4. Run focused unit tests, Desktop build, the Windows installer test, and local updater qualification when signing and Windows dependencies permit.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `apps/desktop/tests/desktop-auto-update-environment.spec.ts`, `apps/desktop/tests/github-installer-config.spec.ts` | ☑ |
| AC-2, AC-3 | `apps/desktop/tests/desktop-github-release.spec.ts` | ☑ |
| AC-4 | `apps/desktop/tests/update-coordinator.spec.ts`, `apps/desktop/tests/update-source.spec.ts` | ☑ |
| AC-5 | `apps/desktop/tests/github-provider.spec.ts`, `apps/desktop/tests/update-coordinator.spec.ts`, `apps/desktop/scripts/test-local-updater.mjs` | ☑ |

The Windows Electron qualification passed all 17 local updater scenarios, including the embedded mandatory-update window, download, retry, and deferred installation paths. The production NSIS installer test passed all 15 checks for both `en_US` and `zh_CN`. A signed installer and GitHub release were not created because this workspace has no Windows EV signing configuration; those steps require the signing environment and an authenticated GitHub CLI.
