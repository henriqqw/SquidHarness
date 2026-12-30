/**
 * Authenticated HTTP routes for Squid Infinity. Every route is guarded by the
 * composition's connection trust fence, validates its input at the wire, and
 * reports live state without caching.
 * @module @squidharness/squid-experimental-infinity/routes
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@squidharness/cordis'
import type {} from '@squidharness/squid-host-webserver'
import type { InfinityController } from './controller.ts'
import { InfinityFailure, toInfinityError } from './errors.ts'
import type { SelectedLane } from './types.ts'

/** Route paths served by the plugin. */
export const INFINITY_PATHS = {
  state: '/squid-infinity/state',
  set: '/squid-infinity/set',
  test: '/squid-infinity/test',
  rotate: '/squid-infinity/rotate',
  history: '/squid-infinity/history',
} as const

/** Trust surface consumed here; the browser-side connection package owns the full type. */
interface InfinityConnection {
  requestRejection(request: { readonly headers: IncomingMessage['headers'] }): 401 | 403 | undefined
}

function connectionOf(ctx: Context): InfinityConnection {
  return Reflect.get(ctx, 'connection') as InfinityConnection
}

const MAX_BODY_BYTES = 64 * 1024

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function sendMethodNotAllowed(res: ServerResponse, allow: string): void {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.setHeader('cache-control', 'no-store')
  res.end()
}

async function readBoundedBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

interface ParsedSetBody {
  enabled?: boolean
  lane?: SelectedLane
}

function parseSetBody(text: string): ParsedSetBody | null {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const record = body as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (key !== 'enabled' && key !== 'lane') return null
  }
  const parsed: ParsedSetBody = {}
  if ('enabled' in record) {
    if (typeof record.enabled !== 'boolean') return null
    parsed.enabled = record.enabled
  }
  if ('lane' in record) {
    if (record.lane !== 'none' && record.lane !== 'warp' && record.lane !== 'proton') return null
    parsed.lane = record.lane
  }
  if (parsed.enabled === undefined && parsed.lane === undefined) return null
  return parsed
}

function statusOfFailure(error: InfinityFailure): number {
  switch (error.code) {
    case 'INVALID_REQUEST':
      return 400
    case 'INFINITY_BUSY':
    case 'MASTER_DISABLED':
      return 409
    case 'LANE_UNAVAILABLE':
    case 'INFINITY_DISPOSED':
      return 503
    default:
      return 500
  }
}

function sendFailure(res: ServerResponse, error: unknown): void {
  if (error instanceof InfinityFailure) {
    sendJson(res, statusOfFailure(error), error.toRecord())
    return
  }
  const failure = toInfinityError(error, 'INFINITY_FAILED')
  sendJson(res, 500, failure)
}

function requireJson(req: IncomingMessage, res: ServerResponse): boolean {
  const essence = String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
  if (essence !== 'application/json') {
    sendJson(res, 415, { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'content-type must be application/json' })
    return false
  }
  return true
}

/**
 * Register every Squid Infinity route on the composition's web server.
 * @param ctx - plugin context providing `webServer` and `connection`.
 * @param controller - the shared Infinity controller.
 */
export function registerInfinityRoutes(ctx: Context, controller: InfinityController): void {
  const rejected = (req: IncomingMessage, res: ServerResponse): boolean => {
    const rejection = connectionOf(ctx).requestRejection(req)
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: INFINITY_PATHS.state,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'GET') {
        sendMethodNotAllowed(res, 'GET')
        return
      }
      try {
        sendJson(res, 200, { state: await controller.getState() })
      } catch (error) {
        sendFailure(res, error)
      }
    },
  }), `squid-infinity: GET ${INFINITY_PATHS.state}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: INFINITY_PATHS.set,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      if (!requireJson(req, res)) return
      let text: string | null
      try {
        text = await readBoundedBody(req)
      } catch {
        sendJson(res, 400, { code: 'BAD_REQUEST', message: 'request body unreadable' })
        return
      }
      if (text === null) {
        sendJson(res, 413, { code: 'PAYLOAD_TOO_LARGE', message: 'request body is too large' })
        return
      }
      const body = parseSetBody(text)
      if (body === null) {
        sendJson(res, 400, {
          code: 'BAD_REQUEST',
          message: 'request body must be JSON with boolean "enabled" and/or "lane" ("none" | "warp" | "proton")',
        })
        return
      }
      try {
        sendJson(res, 200, { state: await controller.set(body) })
      } catch (error) {
        sendFailure(res, error)
      }
    },
  }), `squid-infinity: POST ${INFINITY_PATHS.set}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: INFINITY_PATHS.test,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      try {
        sendJson(res, 200, await controller.test())
      } catch (error) {
        sendFailure(res, error)
      }
    },
  }), `squid-infinity: POST ${INFINITY_PATHS.test}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: INFINITY_PATHS.rotate,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      try {
        sendJson(res, 200, await controller.rotateNow())
      } catch (error) {
        sendFailure(res, error)
      }
    },
  }), `squid-infinity: POST ${INFINITY_PATHS.rotate}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: INFINITY_PATHS.history,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method === 'GET') {
        try {
          sendJson(res, 200, { entries: await controller.history() })
        } catch (error) {
          sendFailure(res, error)
        }
        return
      }
      if (req.method === 'DELETE') {
        try {
          await controller.clearHistory()
          sendJson(res, 200, { entries: [] })
        } catch (error) {
          sendFailure(res, error)
        }
        return
      }
      sendMethodNotAllowed(res, 'GET, DELETE')
    },
  }), `squid-infinity: GET/DELETE ${INFINITY_PATHS.history}`)
}
