---
description: "Chat-bar egress controls: WARP status, proxy-identity indicator, automatic-retry counter, identity rotation, WARP repair, local-state clearing, and managed credential keys; for Web GUI users and maintainers."
kind: "package-reference"
---

# @squidharness/squid-client-ui-egress-bar

English | [中文](README.zh.md)

## Summary

The Web GUI egress bar is a compact pill in the conversation composer dock. It shows WARP connection state, the active proxy identity and rotation count, and the automatic-retry counter, and it offers refresh, key management, identity rotation, WARP repair, and local-state clearing. Host behavior lives in `@squidharness/squid-egress-control`; this package owns only presentation, the registrant-private status source, and typed copy.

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

Mount this plugin with `ui-conversation`, `ah-api-remotes`, and the Host `ah-egress-control` service. The bar then appears in the composer dock for every session. Its status chips update from the Host Remote, and its icon actions are disabled while a load or mutation is running.

- **Refresh** rereads status and managed credential references.
- **Manage keys** opens a dialog that lists managed references, stores a trimmed replacement value, or removes a reference; actions stay disabled while a mutation is in flight and failed writes keep the draft visible.
- **Rotate identity** advances the proxy index and re-registers WARP.
- **Repair WARP** reuses or creates the registration, applies a configured license key, and connects the daemon.
- **Clear local state** disconnects WARP, removes its registration and configured local paths, and resets rotation counters.

Each action reports its outcome as a toast, and a rejected action shows its Host error code as localized copy.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin registers an entry in `conversation.composer.dock` through `ctx.slots.inject`, so it waits for the slot declaration and removes its contribution with the plugin fiber. Its dictionaries also register as effects under the `egressBar` namespace.

`createEgressSource` owns the registrant-private snapshot and reads `status()` and `keys()` in parallel when the framework first subscribes. It drops a stale response once a newer reload starts, publishes each succeeded half independently, and tracks the running action and fresh status around each Remote mutation. The inject face exposes this source through the `hooks.egress` compartment and exposes the Remote calls as plain callbacks; the component reads the snapshot through `useEgress` and contains no subscription code.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ah-egress-control](../../llm/egress-control/README.md) — the Host service, Remote namespace, WARP commands, and automatic-retry listener this bar calls.
- [ui-conversation](../ui-conversation/README.md) — declares the composer dock and owns the surrounding composer.
- [OpenCode Free rotating-egress spec](../../../specs/llm/0001-opencode-free-rotating-egress.md) — the egress rotation route this surface controls.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the Host actions the bar invokes: identity rotation and automatic retry can change which network identity carries a provider request and can re-run a limited attempt. The bar itself adds no model-visible messages or tools.

#### KV Cache effect

None from the bar. A retried Host attempt resends the same assembled request, so the reusable prefix is unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define the current bar surface. They are current package constraints, not a Host-service comparison or a task backlog.

- **Managed keys are configured references** — the dialog shows `WARP_LICENSE_KEY` and any `keyRefs` configured on the Host service; it does not add arbitrary new credential references.
- **The bar never opens the settings panel** — key management happens in this package's own dialog because the client has no programmatic settings-panel open API.
- **WARP commands require the Host executable** — when `warp-cli` is unavailable the bar reports that state and proxy rotation remains the only available identity path.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
