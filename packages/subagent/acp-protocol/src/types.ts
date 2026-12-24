/**
 * Shared ACP wire types for engine and subagent adapters.
 *
 * @module @squidharness/squid-acp-protocol
 */

import type {
  ContentBlock as AcpContentBlock,
  StopReason,
} from '@agentclientprotocol/sdk'
import type { SubprocessOutcome } from '@squidharness/squid-subprocess'

export type PermissionPolicy = 'allow' | 'reject'

export type AcpFailureStage = 'initialize' | 'new-session' | 'prompt' | 'process' | 'teardown'

export type AcpFailureCategory =
  | 'protocol'
  | 'configuration'
  | 'transport'
  | 'process-start'
  | 'process-exit'
  | 'remote-limit'
  | 'unknown'

export interface AcpFailureFacts {
  readonly stage: AcpFailureStage
  readonly category: AcpFailureCategory
  readonly stopReason?: StopReason | 'unknown'
  readonly outcome?: SubprocessOutcome | undefined
}

export class AcpFailure extends Error {
  constructor(readonly facts: AcpFailureFacts, cause: unknown) {
    super(`acp-protocol: ${failureDiagnostic(facts)}`, { cause })
    this.name = 'AcpFailure'
  }
}

export function failureDiagnostic(facts: AcpFailureFacts): string {
  const fields = [
    'provider: ACP',
    `stage: ${facts.stage}`,
    `category: ${facts.category}`,
  ]
  if (facts.stopReason !== undefined) fields.push(`stop reason: ${facts.stopReason}`)
  if (facts.outcome?.exitCode !== null && facts.outcome?.exitCode !== undefined) {
    fields.push(`exit code: ${facts.outcome.exitCode}`)
  }
  if (facts.outcome?.signal !== null && facts.outcome?.signal !== undefined) {
    fields.push(`signal: ${facts.outcome.signal}`)
  }
  return `ACP failure (${fields.join('; ')})`
}

const ACP_TOOL_KINDS: ReadonlySet<string> = new Set([
  'read', 'edit', 'delete', 'move', 'search',
  'execute', 'think', 'fetch', 'switch_mode', 'other',
])

export type AcpToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other' | 'unknown'

export function permissionRequestKind(kind: string | null | undefined): AcpToolKind {
  const candidate = kind ?? 'unknown'
  return ACP_TOOL_KINDS.has(candidate) ? candidate as AcpToolKind : 'unknown'
}

export type AcpSubagentStopReason = 'completed' | 'max-tokens' | 'refusal' | 'aborted' | 'error'

export function acpStopReason(reason: StopReason): AcpSubagentStopReason {
  switch (reason) {
    case 'end_turn': return 'completed'
    case 'max_tokens': return 'max-tokens'
    case 'refusal': return 'refusal'
    case 'cancelled': return 'aborted'
    case 'max_turn_requests': return 'error'
    default: return 'error'
  }
}

export function acpContentText(content: AcpContentBlock): string {
  return content.type === 'text' ? content.text : ''
}

export const DEFAULT_DISPOSE_EOF_GRACE_MS = 6_000
export const DEFAULT_DISPOSE_GRACE_MS = 3_000
