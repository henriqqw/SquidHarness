# 0001 — OpenCode Free as the default model with rotating egress

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | llm |
| Owner | henriqqw |
| Created | 2026-12-16 |
| Related | [ah-llm-pi-ai](../../packages/llm/llm-pi-ai/README.md), [base bundle](../../packages/bundle/base/cordis.patch.yml) |

## Problem

The harness defaults to DeepSeek's paid API and requires `DEEPSEEK_API_KEY`. OpenCode's free tier
serves OpenAI-compatible chat completions at `https://opencode.ai/inference/openai/v1` for zero-cost
models, but its gateway rejects requests that do not look like the OpenCode client and returns a
misleading HTTP 429 `FreeUsageLimitError` when the free window for an exit address or model is spent.
Kore works around this by running a local gateway that rewrites wire headers, rotates the egress
address (Cloudflare WARP, Tor, or a custom proxy), clears its local cooldown, and keeps the chat
alive. The harness needs the same capability natively, with a default OpenCode Free model and an
optional rotating residential HTTP proxy list for deployments without WARP.

## Goals

- Ship a keyless `opencode-free` provider route whose default model is
  `deepseek-v4.1-flash-free`, selected by the base profile.
- Speak the official OpenCode client wire identity: `Authorization: Bearer public`, a fresh
  `opencode/local/<version>/cli` user agent, a fresh `ses_…` session identity on every request, a
  40-hex project id, and `x-opencode-client: cli`.
- On a free-limit response, rotate the configured outbound proxy (or open a fresh connection through
  a single rotating gateway) and retry the same request transparently, bounded by configuration.
- Support HTTP/HTTPS proxy URLs, including credential-bearing rotating gateways such as DataImpulse.
- Keep the provider editable through the existing `llm-pi-ai` Models settings namespace.

## Non-goals

- Owning a WARP or Tor daemon. A deployment using WARP's local proxy or Tor can point `proxies` at
  its HTTP proxy URL once exposed; SOCKS proxy URLs and WARP registration are not managed here.
- Implement OpenCode Go, paid OpenCode models, or the Responses/Anthropic/Google OpenCode protocols.
- Replace the `llm-retry` executor for non-limit failures or mutate a request's model id behind the
  session log.

## User-visible behavior

- A fresh profile selects `opencode-free` / `deepseek-v4.1-flash-free` with no API key.
- The Models page lists **OpenCode Free** with its free chat-completions models under the existing
  `llm-pi-ai` namespace.
- With `egress.proxies` configured, a request that receives a free-limit response is retried through
  the next proxy (or a fresh connection to a single rotating gateway) without opening a new chat,
  until a configured attempt bound is exhausted. The final failure is surfaced as the existing
  provider-neutral `RATE_LIMIT`/`QUOTA` failure.
- Without proxies, the provider still works from the direct address and reports the limit failure
  normally.

## Acceptance criteria

- **AC-1** — Given the base bundle, when the profile resolves its default model, then it is
  `opencode-free` / `deepseek-v4.1-flash-free`, and the `opencode-free` provider is registered with
  its free model catalog.
- **AC-2** — Given an OpenCode Free request, when it reaches the provider endpoint, then it carries
  `Authorization: Bearer public`, the `opencode/local/<version>/cli` user agent, four matching
  `ses_` session headers, a 40-hex `x-opencode-project`, `x-opencode-client: cli`, and the harness
  attribution headers; a second request carries a different session id.
- **AC-3** — Given a streamed OpenCode Free response containing reasoning, text, tool calls, and
  usage, when it is consumed through `ctx.llm.stream`, then the harness receives the matching
  reasoning, text, tool-call, usage, and finish chunks.
- **AC-4** — Given a configured proxy list and a provider endpoint that returns HTTP 429
  `FreeUsageLimitError` through the first proxy and a stream through the second, when one stream is
  requested, then the adapter retries through the next proxy and returns the successful stream without
  exposing the first failure.
- **AC-5** — Given a single rotating proxy URL, when a limit response triggers a retry, then the
  retry uses a fresh proxy connection rather than reusing the 429 connection.
- **AC-6** — Given invalid egress configuration (non-HTTP(S) proxy URL or non-positive attempt
  bound), when the profile resolves, then configuration fails loud and names the field.
- **AC-7** — Given a limit response after all configured attempts are spent, when the stream
  settles, then it ends with the provider-neutral `QUOTA` failure and the request was attempted at
  most `maxAttempts` times.

## Contracts

- `PiAiProviderProfile` gains:
  - `requestIdentity?: 'opencode'` — adds the fresh OpenCode wire identity to each request.
  - `egress?: { proxies?: string[]; rotateOnLimit?: boolean; maxAttempts?: number }` — validated
    outbound routing; defaults are `proxies: []`, `rotateOnLimit: true`, `maxAttempts: 3`, and
    limit retries only occur when at least one proxy is configured.
- `ResolvedPiAiProviderProfile` includes the resolved `requestIdentity` and `egress`.
- No Session log, `SessionEventMap`, SDK, or persistence-format change: the selected provider/model
  is the logged route, and proxy rotation keeps that route unchanged.
- The base bundle `llm-pi-ai` config declares the `opencode-free` profile and its free models;
  `agent-default-model` and `llm-vision-bridge` select it.

## Design

- Reuse the pi-ai adapter's request conversion, streaming, reasoning, tool-call, and image handling.
- Add `src/egress.ts` to `ah-llm-pi-ai`: a per-request `FetchFunction` wrapper. When a profile needs
  it, the adapter passes the wrapper to `Models.streamSimple({ fetch })`.
- The wrapper constructs the request once, captures its body, and then, per attempt, applies fresh
  OpenCode wire headers, selects the proxy dispatcher, and sends through `undici.fetch` with a
  `ProxyAgent`. A 429 (or 402/403) response body containing a free-limit/quota hint consumes the
  response, rotates the proxy index (or opens a fresh connection for the same single gateway), and
  retries. A successful response keeps its dispatcher open until the response body closes.
- `src/wire.ts` owns the descending `ses_` identifier (`ses_` + complemented 48-bit timestamp/counter
  hex + 14 base62 chars), the `sha1("directory:<cwd>")` project id, and wire header assembly.
- No local gateway or background daemon is needed; rotation lives in the provider request path.

## Risks and mitigations

- **Shared residential exit IPs may already be spent.** Rotation is bounded and deterministic; the
  final provider failure remains visible, and users can combine multiple proxy URLs or a country
  session suffix.
- **Proxy credentials in config files.** Document that `egress.proxies` may contain secrets and
  should live in the local profile or settings layer, never in a committed example.
- **Undici fetch/proxy version compatibility.** Use `fetch` and `ProxyAgent` from the same `undici`
  dependency, and close each per-attempt agent after the response body completes.

## Rollout

Base profile change only; no migration. Existing saved model selections continue to override the
default. Users can disable or reconfigure the route through `llm-pi-ai` settings.

## Implementation plan

1. Add the spec and tests for wire identity, egress retry, validation, and base CLI default.
2. Extend `ah-llm-pi-ai` config schema, resolved profile, and fetch injection.
3. Update `packages/bundle/base/cordis.patch.yml` with the OpenCode Free profile and defaults.
4. Update package READMEs and run focused tests, typecheck, and a live DataImpulse probe.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/bundle/base/tests/base.spec.ts` | ☑ |
| AC-2 | `packages/llm/llm-pi-ai/tests/opencode-free.spec.ts` | ☑ |
| AC-3 | `packages/llm/llm-pi-ai/tests/opencode-free.spec.ts` | ☑ |
| AC-4 | `packages/llm/llm-pi-ai/tests/opencode-free.spec.ts` | ☑ |
| AC-5 | `packages/llm/llm-pi-ai/tests/opencode-free.spec.ts` | ☑ |
| AC-6 | `packages/llm/llm-pi-ai/tests/config.spec.ts` | ☑ |
| AC-7 | `packages/llm/llm-pi-ai/tests/opencode-free.spec.ts` | ☑ |
