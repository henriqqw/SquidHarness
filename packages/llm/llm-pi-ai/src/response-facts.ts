/**
 * Per-request observation of provider HTTP responses for the failure facts
 * pi-ai's flattened error text cannot carry: HTTP status, requested retry
 * delay, and provider request id.
 *
 * @module squid-llm-pi-ai/response-facts
 */

import { parseProviderHeaders } from '@squidharness/squid-llm'
import type { LlmFailure } from '@squidharness/squid-llm'

/**
 * pi-ai 1.0.2 chat APIs that hand `options.fetch` to their HTTP client.
 * `google-generative-ai` and `google-vertex` reject a custom fetch,
 * `bedrock-converse-stream` never calls it, and Codex's WebSocket transport
 * bypasses it, so those requests stay unobserved. Tied to the pinned pi-ai version.
 */
export const OBSERVED_FETCH_APIS: ReadonlySet<string> = new Set([
  'openai-completions',
  'openai-responses',
  'azure-openai-responses',
  'openai-codex-responses',
  'anthropic-messages',
  'mistral-conversations',
  'pi-messages',
])

/** Facts one request's responses reported; every field is absent until observed. */
export type ObservedResponseFacts = Pick<LlmFailure, 'status' | 'providerRetryAfterMs' | 'requestId'>

/** One request's observing fetch and the facts it has recorded so far. */
export interface ResponseObserver {
  /** Fetch passed to pi-ai for exactly one request. */
  readonly fetch: typeof globalThis.fetch
  /** The request id of the latest response, and the status and delay of the latest response with status 400 or above. */
  readonly facts: () => ObservedResponseFacts
}

/**
 * Create a fetch that forwards to `baseFetch` (the `globalThis.fetch` current
 * at call time by default), so a global dispatcher such as the proxy that
 * `squid-http-proxy` installs keeps routing the request. It passes no
 * dispatcher, returns the `Response` unchanged, and never reads or clones its
 * body.
 * @param baseFetch - transport fetch to observe; defaults to `globalThis.fetch`.
 * @returns the fetch and a reader of the facts it recorded.
 */
export function observeResponses(baseFetch: typeof globalThis.fetch = globalThis.fetch): ResponseObserver {
  let failure: Pick<LlmFailure, 'status' | 'providerRetryAfterMs'> = {}
  let requestId: LlmFailure['requestId']
  return {
    fetch: async (input, init) => {
      const response = await baseFetch(input, init)
      const parsed = parseProviderHeaders(response.headers, { now: Date.now() })
      requestId = parsed.requestId
      if (response.status >= 400) {
        failure = {
          status: response.status,
          ...parsed.providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs: parsed.providerRetryAfterMs },
        }
      }
      return response
    },
    facts: () => ({ ...failure, ...requestId === undefined ? {} : { requestId } }),
  }
}
