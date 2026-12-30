/**
 * Parsing and classification helpers for WARP command output and LLM failures.
 *
 * @module ah-egress-control/parse
 */
import type { LlmFailure } from '@squidharness/squid-llm'
import type { WarpConnectionState } from './types.ts'

const AUTO_RETRY_CODES = new Set(['RATE_LIMIT', 'QUOTA'])
const AUTO_RETRY_STATUSES = new Set([402, 403, 429])

/** Parsed fields of `warp-cli -j status`. */
export interface ParsedWarpStatus {
  /** Raw daemon status string. */
  readonly status: string
  /** Daemon reason accompanying the status, when present. */
  readonly reason?: string
}

/**
 * Parse the JSON status document printed by `warp-cli -j status`.
 * @param stdout - captured standard output.
 * @returns the status fields, or undefined when the output is not a status document.
 */
export function parseWarpStatus(stdout: string): ParsedWarpStatus | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch (error) {
    // Non-JSON output means the command failed or printed human text; callers report it as unknown.
    void error
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || !('status' in parsed) || typeof parsed.status !== 'string') {
    return undefined
  }
  if (!('reason' in parsed) || typeof parsed.reason !== 'string') {
    return { status: parsed.status }
  }
  return { status: parsed.status, reason: parsed.reason }
}

/**
 * Map a raw daemon status string to the client-facing state.
 * @param status - raw status string from the daemon.
 * @returns the mapped connection state.
 */
export function warpStateOf(status: string): WarpConnectionState {
  if (status === 'Connected') return 'connected'
  if (status === 'Disconnected') return 'disconnected'
  return 'unknown'
}

/**
 * Whether an LLM failure is a provider limit that identity rotation can bypass.
 * @param failure - provider-neutral failure reported by the agent loop.
 * @returns true for rate-limit/quota failures and HTTP 402/403/429 responses.
 */
export function isRetryableFailure(failure: LlmFailure): boolean {
  return AUTO_RETRY_CODES.has(failure.code)
    || (failure.status !== undefined && AUTO_RETRY_STATUSES.has(failure.status))
}

/**
 * Read a message from an unknown thrown value.
 * @param error - thrown value.
 * @returns an Error message or the stringified value.
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
