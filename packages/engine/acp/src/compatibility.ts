/**
 * Static compatibility registry for known ACP agent programs.
 *
 * @module @squidharness/squid-acp-engine
 */

export type CompatStatus = 'tested' | 'untested' | 'broken'

export interface AcpCompatEntry {
  readonly name: string
  readonly match: string | RegExp
  readonly status: CompatStatus
  readonly notes?: string
}

const COMPAT_LIST: readonly AcpCompatEntry[] = [
  {
    name: 'SQUID (self)',
    match: 'squidharness-acp',
    status: 'tested',
    notes: 'Another SQUID instance as an ACP child.',
  },
]

export function findCompatEntry(agentName: string): AcpCompatEntry | undefined {
  for (const entry of COMPAT_LIST) {
    if (typeof entry.match === 'string') {
      if (agentName === entry.match) return entry
    } else {
      if (entry.match.test(agentName)) return entry
    }
  }
  return undefined
}

export function checkCompatibility(agentName: string): { status: CompatStatus; entry?: AcpCompatEntry; message?: string } {
  const entry = findCompatEntry(agentName)
  if (entry === undefined) {
    return {
      status: 'untested',
      message: `ACP agent "${agentName}" is not in the compatibility list; proceeding with a warning`,
    }
  }
  if (entry.status === 'broken') {
    return {
      status: 'broken',
      entry,
      message: `ACP agent "${agentName}" is known to be incompatible${entry.notes !== undefined ? `: ${entry.notes}` : ''}`,
    }
  }
  return { status: entry.status, entry }
}
