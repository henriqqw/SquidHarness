# 0002 — Egress control service and chat-bar surface

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | llm |
| Owner | henriqqw |
| Created | 2026-12-17 |
| Related | [0001](0001-opencode-free-rotating-egress.md), [ah-egress-control](../../packages/llm/egress-control/README.md), [ui-egress-bar](../../packages/client/ui-egress-bar/README.md) |

## Problem

The rotating-egress route rotates proxies inside a single provider request, but users have no
host-wide way to see WARP state, repair or re-register WARP, clear local WARP state, replace or
remove a supplied WARP license key, or have a provider limit response rotate identity and retry
automatically. They also cannot see which egress identity or retry budget is active from the chat.

## Goals

- Provide a Host `egress` service and Remote namespace for WARP status, WARP repair, local-state
  clearing, managed credential references, shared proxy rotation, and automatic retry after limit
  failures.
- Show those statuses and actions in a compact, rounded composer-dock bar with status indicators,
  icon actions, toasts, and a managed-keys dialog.
- Keep identity rotation shared between the Host service and `ah-llm-pi-ai` so the displayed index
  matches the proxy the next attempt uses.
- Keep all UI copy in the typed `egressBar` locale namespace and register every contribution as a
  plugin effect.

## Non-goals

- Installing WARP or managing a Tor daemon; the service resolves and runs an existing `warp-cli`.
- Opening the SquidHarness settings panel from the bar; managed credentials are edited in the bar's
  own dialog.
- Adding arbitrary credential references beyond the configured license reference and `keyRefs`.
- Changing the Session log, SDK, persistence format, or the provider wire identity.

## User-visible behavior

- The conversation composer dock shows a compact pill with WARP state, active proxy identity and
  rotation count, and automatic-retry counter. Controls stay disabled while a load or action runs.
- Refresh rereads status and managed keys; a failed status read shows the unavailable copy while
  previously loaded data remains visible.
- Rotate identity advances the shared proxy index and re-registers WARP. Repair WARP reuses an
  existing registration or creates one, applies the configured license key when present, and
  connects. Clear local state disconnects WARP, deletes its registration, removes configured state
  paths, and resets rotation counters.
- Manage keys lists configured references with presence and source facts, stores a trimmed
  replacement value, or removes a reference. Failed writes keep the input draft visible.
- Success and failure outcomes surface as localized toasts. A retryable provider limit failure
  triggers identity rotation and one retry, bounded per session turn step and cancelled by an
  aborted request signal.

## Acceptance criteria

- **AC-1** — Given the Web client with the plugin mounted, when the composer dock renders, then the
  bar registers under `conversation.composer.dock` with id `egress`, order `2`, locale `egressBar`,
  shows WARP, identity, and auto-retry status, and disables controls while loading or busy.
- **AC-2** — Given the bar's snapshots, when it displays loading, failed, unavailable, connected,
  disconnected, unknown, proxy, direct, and disabled-retry states, then each shows its localized
  copy and indicator.
- **AC-3** — Given status and keys load or fail independently, when the first subscriber attaches or
  refresh runs, then both reads start once, a stale reload response is dropped, successful halves
  publish, and failed keys leave prior keys visible.
- **AC-4** — Given the Host service, when `rotate()` runs, then the proxy index advances, WARP
  re-registers through disconnect/delete/new/license/connect, and the returned status and detail
  reflect success or failure codes.
- **AC-5** — Given the Host service, when `repairWarp()` runs, then an existing registration is
  reused or a new one is created, the configured license credential is applied only when resolved,
  connect runs, and failures report `warp-unavailable` or `warp-failed` with detail.
- **AC-6** — Given the Host service, when `clearLocalState()` runs, then disconnect and registration
  deletion run when WARP exists, configured paths are removed per path, counters reset, and a
  removal failure reports `state-clear-failed` with the failing path detail.
- **AC-7** — Given the keys dialog, when managed keys are listed, saved, or removed, then values are
  trimmed and validated against managed references, source and writability are shown without secret
  values, and failed writes keep drafts while successful writes clear them.
- **AC-8** — Given an `agent/request-error` waterfall, when a retryable failure reaches the service,
  then it calls `next()` first, keeps a downstream decision unchanged, rotates identity, waits the
  configured delay unless aborted, returns one retry within the per-turn-step budget, and counts
  retries separately per session and turn step.
- **AC-9** — Given configured proxy URLs, when `currentProxy()` and `advance()` run, then the
  shared index wraps across multiple proxies, marks a rotation, and returns direct selection for an
  empty list.
- **AC-10** — Given the plugin fiber, when the bar plugin is disposed, then its slot entry and
  locale registration are removed, and every success or failure Remote outcome surfaces the
  matching toast or error text.
- **AC-11** — Given empty, partial, or full service configuration, when it resolves or loads
  through the schema, then documented defaults, validation bounds, key-reference deduplication, and
  per-platform executable/state-path defaults apply.

## Contracts

- Host service `ctx.egress` (`@squidharness/squid-egress-control`) with Remote namespace `egress`:
  `status`, `rotate`, `repairWarp`, `clearLocalState`, `keys`, `setKey`, `unsetKey`.
- Browser-safe types and `EgressRotationControl` (`currentProxy`, `advance`) consumed by
  `ah-llm-pi-ai`.
- Host `Config`: `warpBinary`, `warpStatePaths`, `licenseCredentialRef` (default
  `WARP_LICENSE_KEY`), `keyRefs`, `commandTimeoutMs` (1_000–120_000, default 20_000), `autoRetry`
  (default true), `maxAutoRetries` (0–20, default 3), `retryDelayMs` (0–60_000, default 1_000).
- Client plugin `@squidharness/squid-client-ui-egress-bar` contributes to
  `conversation.composer.dock` and declares the `egressBar` locale namespace.
- No Session log, SDK, or persistence format change.

## Design

- The Host service extends `TypertRemoteService`, resolves `warp-cli` once through the subprocess
  seam, runs commands with collected output and a bounded timeout, and shares proxy selection with
  `ah-llm-pi-ai` through the rotation seam. Automatic retry is a waterfall listener on
  `agent/request-error`.
- The client plugin registers through `ctx.slots.inject` and keeps its snapshot in a
  registrant-private observable source exposed through the inject `hooks` compartment. Components
  render props only, use existing `ui-primitives` (`Button`, `Modal`, `Tooltip`, `Toast`,
  `StateDot`), consume `--dsw-*` tokens, and route copy through the typed `egressBar` dictionaries.
- The base and web-app bundles mount the Host and client plugins respectively.

## Risks and mitigations

- **WARP CLI availability varies by machine.** Status reports `unavailable`, and proxy rotation
  remains usable without WARP.
- **Automatic retries can loop.** Retries are capped per session turn step and require a successful
  identity rotation before requesting a retry.
- **Credential values must not leak.** Key listing reads presence/source only; replacements travel
  only from the dialog input to the Host credential seam.

## Rollout

Mounted in the base and web-app bundles beside `llm-pi-ai`; no migration or feature flag. Existing
proxy-only routes continue to work with WARP unavailable.

## Implementation plan

1. Add Host service, Remote methods, rotation seam, WARP parsing/cleanup helpers, and tests.
2. Extend `ah-llm-pi-ai` to read the shared rotation seam.
3. Add the client bar plugin, locale dictionaries, keys dialog, and tests.
4. Register the packages in tsconfig aggregates and the base/web-app bundles; document and verify.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-egress-bar/tests/egressbar.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-egress-bar/tests/egressbar.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-egress-bar/tests/status-source.client.spec.ts` | ☑ |
| AC-4 | `packages/llm/egress-control/tests/service.spec.ts` | ☑ |
| AC-5 | `packages/llm/egress-control/tests/service.spec.ts` | ☑ |
| AC-6 | `packages/llm/egress-control/tests/clear-failure.spec.ts` | ☑ |
| AC-7 | `packages/client/ui-egress-bar/tests/egressbar.client.spec.tsx` | ☑ |
| AC-8 | `packages/llm/egress-control/tests/service.spec.ts` | ☑ |
| AC-9 | `packages/llm/egress-control/tests/service.spec.ts` | ☑ |
| AC-10 | `packages/client/ui-egress-bar/tests/customer-plugin.client.spec.tsx` | ☑ |
| AC-11 | `packages/llm/egress-control/tests/helpers.spec.ts` | ☑ |
