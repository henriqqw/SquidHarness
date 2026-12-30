/**
 * Typed failures for Squid Infinity: stable codes with actionable English
 * messages that are safe for state views, history, HTTP responses, and the UI.
 * @module @squidharness/squid-experimental-infinity/errors
 */

import type { InfinityError } from './types.ts'

/** Runtime failure carrying a stable machine code. */
export class InfinityFailure extends Error {
  /**
   * @param code - stable machine code.
   * @param message - actionable English summary, safe to display.
   * @param options - optional underlying cause.
   */
  constructor(readonly code: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'InfinityFailure'
  }

  /** @returns the serializable failure record. */
  toRecord(): InfinityError {
    return { code: this.code, message: this.message }
  }
}

/**
 * Convert an unknown thrown value to a stable failure record without leaking
 * stack traces or secret-shaped details.
 * @param error - caught value.
 * @param fallbackCode - code used when the value is not an {@link InfinityFailure}.
 * @returns a serializable failure.
 */
export function toInfinityError(error: unknown, fallbackCode = 'INFINITY_FAILED'): InfinityError {
  if (error instanceof InfinityFailure) return error.toRecord()
  if (error instanceof Error) {
    const name = error.name
    const message = error.message.trim()
    return { code: fallbackCode, message: message === '' ? name : `${name}: ${message}` }
  }
  return { code: fallbackCode, message: String(error) }
}

/**
 * Throw an {@link InfinityFailure}.
 * @param code - stable machine code.
 * @param message - actionable English summary.
 * @returns never.
 */
export function fail(code: string, message: string): never {
  throw new InfinityFailure(code, message)
}
