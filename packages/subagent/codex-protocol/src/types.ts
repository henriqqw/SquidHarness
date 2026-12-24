/**
 * Shared Codex app-server protocol types used by both the one-shot subagent
 * and the full Codex engine.
 *
 * @module @squidharness/squid-codex-protocol/types
 */

type JsonObject = Record<string, unknown>

export type { JsonObject }

export type CodexPermissionMode =
  | 'never'
  | 'approve-for-me'
  | 'dangerously-bypass-approvals-and-sandbox'

export const CODEX_PERMISSION_MODES = [
  'never',
  'approve-for-me',
  'dangerously-bypass-approvals-and-sandbox',
] as const satisfies readonly CodexPermissionMode[]

export const DEFAULT_CODEX_PERMISSION_MODE: CodexPermissionMode = 'never'

export interface CodexWireFailureFacts {
  readonly stage: 'turn-start' | 'turn'
  readonly category:
    | 'limit'
    | 'access-policy'
    | 'service'
    | 'transport'
    | 'product-error'
    | 'invalid-result'
    | 'unknown'
  readonly httpStatus?: number | undefined
}

export type ApprovalRequestKind =
  | 'command-approval'
  | 'file-approval'
  | 'permission-grant'
  | 'user-input'
  | 'mcp-elicitation'

export interface ApprovalRequest {
  readonly kind: ApprovalRequestKind
  readonly params: JsonObject
}

export type ApprovalDecisionFn = (
  request: ApprovalRequest,
) => Promise<JsonObject>

export interface CodexTurnResult {
  readonly status: 'completed' | 'failed' | 'interrupted'
  readonly texts: readonly string[]
  readonly toolCalls: readonly CodexToolCallEvent[]
  readonly diagnostic?: string
  readonly failure?: CodexWireFailureFacts
}

export interface CodexToolCallEvent {
  readonly type: 'commandExecution' | 'fileChange'
  readonly name?: string | undefined
  readonly status?: string | undefined
  readonly data: JsonObject
}
