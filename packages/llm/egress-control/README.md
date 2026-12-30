---
description: "Host egress control: WARP status and registration repair, managed credential references, shared proxy-identity rotation, and automatic retry after provider limit failures for users and maintainers."
kind: "package-reference"
---

# @squidharness/squid-egress-control

English | [中文](README.zh.md)

## Summary

`@squidharness/squid-egress-control` owns the host side of egress rotation for the OpenCode Free route. It reports and repairs the Cloudflare WARP registration through the `warp-cli` executable, manages user-supplied credential references without exposing their values, rotates the proxy identity that `ah-llm-pi-ai` routes use, and retries one limit response after rotating identity. Its chat-bar surface is `@squidharness/squid-client-ui-egress-bar`; LLM routes read its `EgressRotationControl` seam before each request.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin in a profile that also provides `subprocess` and `credentials`. The base bundle mounts it beside `llm-pi-ai`. It exposes `ctx.egress` and a generated `egress` Remote namespace that the chat bar calls.

### When to choose it

Choose this package when a profile uses a rotating-egress route and needs WARP status, registration repair, local-state clearing, user-supplied key management, and automatic retry after provider limit failures. Choose the plain `ah-llm-pi-ai` route without this package when one static proxy configuration is enough and no UI controls are wanted.

### Configuration

```yaml
- name: '@squidharness/squid-egress-control'
  config:
    warpBinary: warp-cli
    warpStatePaths: []
    licenseCredentialRef: WARP_LICENSE_KEY
    keyRefs: []
    commandTimeoutMs: 20000
    autoRetry: true
    maxAutoRetries: 3
    retryDelayMs: 1000
```

| Field | Default | Meaning |
|---|---|---|
| `warpBinary` | bare `warp-cli` plus platform candidates | Explicit `warp-cli` path or command, resolved through the subprocess seam; when set, PATH and platform candidates are not tried |
| `warpStatePaths` | platform local-state paths | Directories removed by `clearLocalState`; non-empty values replace the platform default |
| `licenseCredentialRef` | `WARP_LICENSE_KEY` | Credential reference holding the WARP license key |
| `keyRefs` | `[]` | Additional credential references listed and editable from the keys dialog |
| `commandTimeoutMs` | `20000` | Timeout for one `warp-cli` invocation |
| `autoRetry` | `true` | Whether limit failures rotate identity and request one retry |
| `maxAutoRetries` | `3` | Automatic retries allowed for one Turn step |
| `retryDelayMs` | `1000` | Delay before an automatic retry, giving the new registration time to settle |

The generated [configuration catalog](../../../docs/config-catalog.md#squidharnesssquid-egress-control) lists every field and its source declaration.

### Remote methods

- `status()` reports the WARP daemon state, proxy identity index and rotation count, and automatic-retry counters.
- `rotate()` advances the proxy identity, re-registers WARP when its executable resolves, and returns the fresh status.
- `repairWarp()` disconnects, reuses an existing WARP registration or creates one, applies the license key when a credential resolves, and connects the daemon.
- `clearLocalState()` disconnects WARP, deletes its registration, removes the configured state paths, and resets local rotation and retry counters.
- `keys()` lists managed credential references with presence, source, and writability facts only.
- `setKey(ref, value)` stores a trimmed non-empty value for a managed reference.
- `unsetKey(ref)` removes a managed reference from the writable credential source.

Each action returns an outcome with a stable failure code (`no-identity`, `warp-unavailable`, `warp-failed`, `unknown-key`, `invalid-key`, `credentials-failed`, `state-clear-failed`) and the fresh status.

### Automatic retry

The service listens to `agent/request-error` as a waterfall listener. It delegates `next()` first and keeps a downstream decision unchanged. For a `RATE_LIMIT` or `QUOTA` failure, or HTTP 402/403/429, and while the step has remaining retry budget, it rotates identity, waits `retryDelayMs`, and returns `{ kind: 'retry' }`. Non-retryable failures, a failed rotation, an aborted signal, and an exhausted per-step budget return nothing so the ordinary failure path continues. Retry counts are keyed by Session and turn step and reset on `clearLocalState`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The service extends `TypertRemoteService` under the `egress` service key, so its decorated methods form the generated Remote namespace. It resolves the executable once and caches the canonical path; every command runs through `ctx.subprocess.spawn` with collected output bounded to 64 KiB and a bounded timeout.

Identity rotation is shared: `currentProxy(proxies)` returns the proxy the next request should use, and `advance(proxies)` increments the shared index and rotation count. `ah-llm-pi-ai` calls both through the browser-safe `EgressRotationControl` interface before and after a limit response, so the index the chat bar displays matches the proxy the next attempt uses.

WARP state paths default per platform through `src/platform.ts`; removal is collected per path so one failure does not stop the rest, and the action reports `state-clear-failed` with the failed paths. Credential listing reads only `credentials.describe`, never values; writes go through `credentials.set` and `credentials.unset`, which enforce the source rules of the credential seam.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [OpenCode Free rotating-egress spec](../../../specs/llm/0001-opencode-free-rotating-egress.md) — the route, proxy rotation, and WARP behavior this service supports.
- [llm-pi-ai](../../llm/llm-pi-ai/README.md) — the adapter that reads the rotation seam and sends the OpenCode wire identity.
- [base bundle](../../bundle/base/README.md) — where the service is mounted beside the OpenCode Free route.
- [egress bar](../../client/ui-egress-bar/README.md) — the chat-bar surface that calls these Remote methods.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through network-identity rotation and retries of limited provider attempts, without adding, removing, or rewriting model-visible messages or Session log records.

#### KV Cache effect

None on model-visible content. A retried attempt sends the same assembled request, so the reusable prefix is unchanged; only the network identity differs.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define where egress control stops. They are current package constraints, not a task backlog.

- **WARP management is Windows, macOS, and Linux `warp-cli` only** — the service resolves and runs the Cloudflare client; a missing executable reports `unavailable` instead of installing one.
- **Tor is not managed** — a deployment using Tor points an HTTP(S) proxy entry at its local proxy in `ah-llm-pi-ai` instead.
- **Automatic retry is bounded per Turn step** — `maxAutoRetries` limits retries for one `turn:step` pair; a new turn resets the per-session map, and `clearLocalState` resets it explicitly.
- **A license key is optional** — `repairWarp` and rotation apply the license only when the credential reference resolves; WARP free registration controls the address itself.
- **Local-state clearing follows configured paths** — an empty configured list falls back to the platform directories; a path that cannot be removed fails the action with the failing path listed in `detail`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
