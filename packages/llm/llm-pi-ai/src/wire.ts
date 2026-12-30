/**
 * OpenCode client wire identity for the free inference gateway.
 *
 * The free gateway validates requests as if they came from the official
 * OpenCode client: a public bearer token, the OpenCode user agent, a fresh
 * descending session id on every request, a 40-hex project id, and the client
 * marker. A fresh session id prevents the gateway from treating consecutive
 * requests as one cached session with stale quota.
 *
 * @module ah-llm-pi-ai/wire
 */
import { createHash, randomBytes } from 'node:crypto'

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
let lastMs = 0
let counter = 0

/** Build one descending OpenCode session id for the current request. */
export function opencodeSessionId(nowMs: number = Date.now()): string {
  if (nowMs > lastMs) {
    lastMs = nowMs
    counter = 0
  }
  counter = (counter + 1) & 0xfff
  const value = (BigInt(lastMs) * 0x1000n + BigInt(counter)) & 0xffffffffffffn
  const inverted = (~value) & 0xffffffffffffn
  const tail = Array.from(randomBytes(14), byte => BASE62[byte % BASE62.length]).join('')
  return `ses_${inverted.toString(16).padStart(12, '0')}${tail}`
}

/** Stable OpenCode project id for a directory. */
export function opencodeProjectId(directory: string = process.cwd()): string {
  return createHash('sha1').update(`directory:${directory}`).digest('hex')
}

/** Header names the gateway identifies as an OpenCode request. */
export const OPENCODE_SESSION_HEADERS = [
  'x-opencode-session-id',
  'x-opencode-session',
  'x-session-affinity',
  'x-session-id',
] as const

/**
 * Apply the official OpenCode wire identity to one request's headers.
 * @param headers - mutable request headers.
 * @param version - official OpenCode client version in the user agent.
 * @param projectId - precomputed project id, or a fresh hash of the cwd.
 */
export function applyOpencodeWireHeaders(
  headers: Headers,
  version: string,
  projectId: string = opencodeProjectId(),
): void {
  const session = opencodeSessionId()
  headers.set('Authorization', 'Bearer public')
  headers.set('User-Agent', `opencode/local/${version}/cli`)
  for (const name of OPENCODE_SESSION_HEADERS) headers.set(name, session)
  headers.set('x-opencode-project', projectId)
  headers.set('x-opencode-client', 'cli')
}
