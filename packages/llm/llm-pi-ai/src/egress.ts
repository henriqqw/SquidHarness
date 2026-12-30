/**
 * Per-profile outbound routing for pi-ai provider requests.
 *
 * A profile without OpenCode wire identity or proxies keeps the library's
 * ordinary fetch. A profile with either gets this wrapper: it rewrites the
 * OpenCode wire identity per attempt, sends through the configured HTTP(S)
 * proxy, and retries a free-limit response through the next proxy (or a fresh
 * connection to a single rotating gateway).
 *
 * @module ah-llm-pi-ai/egress
 */
import type { FetchFunction } from '@earendil-works/pi-ai'
import { fetch as undiciFetch, ProxyAgent } from 'undici'
import type { EgressRotationControl } from '@squidharness/squid-egress-control/client'
import type { ResolvedPiAiProviderProfile } from './config.ts'
import { applyOpencodeWireHeaders, opencodeProjectId } from './wire.ts'

const LIMIT_STATUSES = new Set([402, 403, 429])
const LIMIT_HINT = /FreeUsageLimitError|free\s+usage\s+limit|quota|rate[_\s-]?limit|too\s+many\s+requests|daily\s+limit/i

async function isLimitResponse(response: Response): Promise<boolean> {
  if (!LIMIT_STATUSES.has(response.status)) return false
  if (response.status === 429) return true
  return LIMIT_HINT.test(await response.clone().text())
}

/**
 * Build the fetch used by one resolved profile. Stateful: the proxy index
 * advances across requests after a limit response so later calls do not repeat
 * an exhausted exit, while a single gateway gets a fresh connection per retry.
 * When a Host rotation control is supplied, the selected proxy and rotation
 * count are shared with the Host egress service.
 * @param profile - resolved profile carrying wire identity and egress settings.
 * @param rotation - optional Host rotation control shared with the egress bar.
 * @returns the fetch function to hand pi-ai.
 */
export function createProfileFetch(
  profile: ResolvedPiAiProviderProfile,
  rotation?: EgressRotationControl,
): FetchFunction {
  const { proxies } = profile.egress
  const attempts = proxies.length > 0 && profile.egress.rotateOnLimit ? profile.egress.maxAttempts : 1
  const projectId = opencodeProjectId()
  let currentProxy = 0

  const requestHeaders = (request: Request): Headers => {
    const headers = new Headers(request.headers)
    if (profile.requestIdentity === 'opencode') {
      applyOpencodeWireHeaders(headers, profile.opencodeVersion, projectId)
    }
    return headers
  }

  const run: FetchFunction = async (input, init) => {
    const request = new Request(input, init)
    const body = request.body === null ? undefined : await request.arrayBuffer()
    const payload = body === undefined ? null : new Uint8Array(body)
    if (proxies.length === 0) {
      return globalThis.fetch(request.url, {
        method: request.method,
        headers: requestHeaders(request),
        body: payload,
        signal: request.signal,
        redirect: request.redirect,
      })
    }
    for (let attempt = 0; ; attempt += 1) {
      const selected = rotation === undefined ? undefined : rotation.currentProxy(proxies)
      const proxy = selected ?? String(proxies[currentProxy % proxies.length])
      // proxy-exempt: this profile's configured egress proxy is the route being rotated; it replaces the ambient dispatcher.
      const agent = new ProxyAgent({ uri: proxy })
      const response = await undiciFetch(request.url, {
        method: request.method,
        headers: Object.fromEntries(requestHeaders(request).entries()),
        body: payload,
        signal: request.signal,
        redirect: request.redirect,
        // proxy-exempt: the explicit per-attempt proxy agent above is this route's configured egress.
        dispatcher: agent,
      }) as Response
      if (!(await isLimitResponse(response)) || attempt + 1 >= attempts) {
        void agent.close()
        return response
      }
      await response.body?.cancel()
      await agent.close()
      if (rotation !== undefined) rotation.advance(proxies)
      else if (proxies.length > 1) currentProxy = (currentProxy + 1) % proxies.length
    }
  }
  return run
}
