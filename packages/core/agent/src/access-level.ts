/**
 * Maps the four agent access levels to sandbox mode and approval policy.
 *
 * @module @squidharness/squid-agent/access-level
 */

import type { AccessLevel } from './engine.ts'

/** The resolved sandbox and approval settings for an access level. */
export interface ResolvedAccessLevel {
  readonly sandboxMode: string
  readonly approvalPolicy: string
}

export function resolveAccessLevel(level: AccessLevel): ResolvedAccessLevel {
  switch (level) {
    case 'read-only': return { sandboxMode: 'deny-writes', approvalPolicy: 'ask' }
    case 'workspace': return { sandboxMode: 'workspace', approvalPolicy: 'ask' }
    case 'autonomous': return { sandboxMode: 'workspace', approvalPolicy: 'auto-review' }
    case 'full': return { sandboxMode: 'off', approvalPolicy: 'auto' }
  }
}
