/**
 * Shared Codex app-server protocol: wire adapter, types, and process helpers.
 * Used by both the one-shot subagent and the full Codex engine.
 *
 * @module @squidharness/squid-codex-protocol
 */

export { CodexWire } from './wire.ts'
export type { CodexWireOptions } from './wire.ts'
export type {
  ApprovalDecisionFn,
  ApprovalRequest,
  ApprovalRequestKind,
  CodexPermissionMode,
  CodexToolCallEvent,
  CodexTurnResult,
  CodexWireFailureFacts,
  JsonObject,
} from './types.ts'
export {
  CODEX_PERMISSION_MODES,
  DEFAULT_CODEX_PERMISSION_MODE,
} from './types.ts'
