/**
 * Shared Claude Code protocol: process management, failure types,
 * permission modes and multi-turn input channel.
 *
 * Both the one-shot subagent and the full engine import from here.
 *
 * @module @squidharness/squid-claude-code-protocol
 */

export {
  ManagedClaudeCodeProcess,
  sdkEnvironmentOverlay,
  claudeSpawnSpec,
} from './process.ts'

export {
  InputChannel,
} from './channel.ts'

export {
  CLAUDE_CODE_PERMISSION_MODES,
  DEFAULT_CLAUDE_CODE_PERMISSION_MODE,
  DEFAULT_DISPOSE_GRACE_MS,
  ClaudeCodeFailure,
  failureDiagnostic,
  sdkFailureCategory,
  claudeCodeStartupFailure,
  type ClaudeCodePermissionMode,
  type ClaudeCodeFailureStage,
  type ClaudeCodeFailureCategory,
  type ClaudeCodeFailureFacts,
  type SDKUserMessage,
} from './types.ts'
