/** Platform-neutral assembly of generated Host Remote contributions. */

import type { Context } from '@squidharness/cordis'
import productAnalyticsRemote from '@squidharness/squid-client-product-analytics/remote'
export type {} from '@squidharness/squid-client-product-analytics/remote'
import agentPresetsRemote from '@squidharness/squid-agent-preset-registry/remote'
import userQuestionsRemote from '@squidharness/squid-user-questions/remote'
import commandsRemote from '@squidharness/squid-commands/remote'
import accountRemote from '@squidharness/squid-api-account-controller/remote'
import settingsControllerRemote from '@squidharness/squid-api-settings-controller/remote'
import githubConnectorRemote from '@squidharness/squid-api-github-connector/remote'
import sourceControlRemote from '@squidharness/squid-api-source-control/remote'
import officeToPdfRemote from '@squidharness/squid-office-to-pdf/remote'
import goalsRemote from '@squidharness/squid-goal/remote'
import scheduleRemote from '@squidharness/squid-schedule/remote'
import skillCatalogRemote from '@squidharness/squid-skill-catalog/remote'
import usageRemote from '@squidharness/squid-session-usage/remote'
import llmLimitResumeRemote from '@squidharness/squid-llm-limit-resume/remote'
import providerHealthRemote from '@squidharness/squid-llm-health/remote'
import llmRemote from '@squidharness/squid-llm/remote'
import egressRemote from '@squidharness/squid-egress-control/remote'
import dynamicRemote from '@squidharness/squid-cordis-host-runner/remote'
import pluginManagerRemote from '@squidharness/squid-plugin-manager/remote'
import pluginRegistryProbeRemote from '@squidharness/squid-client-ui-plugin-manager/remote'
import pluginInventoryRemote from '@squidharness/squid-host-plugin-inventory/remote'
import messageFeedbackRemote from '@squidharness/squid-message-feedback/remote'
import permissionPresetsRemote from '@squidharness/squid-permission-presets/remote'
import sessionFeedbackRemote from '@squidharness/squid-command-feedback/remote'
import fileUploadsRemote from '@squidharness/squid-client-file-upload/remote'
import sessionReferencesRemote from '@squidharness/squid-session-reference/remote'
import subagentsRemote from '@squidharness/squid-subagent/remote'
import sessionRemote from '@squidharness/squid-api-session-controller/remote'
import jobRemote from '@squidharness/squid-api-job-controller/remote'
import workspaceRemote from '@squidharness/squid-api-workspace-controller/remote'
import terminalRemote from '@squidharness/squid-api-terminal-controller/remote'
import workspaceFilesRemote from '@squidharness/squid-api-workspace-files/remote'
import type { ClientRemote } from '@squidharness/squid-api-gateway/client'

export type { ClientRemote } from '@squidharness/squid-api-gateway/client'
export type {
  BundleInfo, BundleRowInfo, ChangeResult, IncompatiblePlugin, InspectOptions, InstallBundleOptions, InstallSpecKind, ManagementError,
  PackageResult,
  PluginChange, PluginEntryId, PluginInfo, PluginInspectProblem, PluginInstallCancellation, PluginInstallFailureKind,
  PluginInstallLogChunk, PluginInstallProgress, PluginInstallRequestId, PluginRegistries, PluginSpecInspection, ReadOnlyReason, Registry,
} from '@squidharness/squid-plugin-manager/types'
export type {} from '@squidharness/squid-plugin-manager/remote'
export type {} from '@squidharness/squid-client-ui-plugin-manager/remote'
export type { PluginInventorySnapshot } from '@squidharness/squid-host-plugin-inventory/types'
export type {} from '@squidharness/squid-agent-preset-registry/remote'
export type {} from '@squidharness/squid-user-questions/remote'
export type {} from '@squidharness/squid-commands/remote'
export type {} from '@squidharness/squid-api-settings-controller/remote'
export type {} from '@squidharness/squid-api-github-connector/remote'
export type {} from '@squidharness/squid-api-source-control/remote'
export type {} from '@squidharness/squid-api-account-controller/remote'
export type {} from '@squidharness/squid-goal/remote'
export type {} from '@squidharness/squid-schedule/remote'
export type {} from '@squidharness/squid-skill-catalog/remote'
export type * from '@squidharness/squid-skill-catalog/client'
export type {} from '@squidharness/squid-session-usage/remote'
export type {} from '@squidharness/squid-llm-limit-resume/remote'
export type {} from '@squidharness/squid-llm-health/remote'
export type {} from '@squidharness/squid-office-to-pdf/remote'
export type {} from '@squidharness/squid-llm/remote'
export type {} from '@squidharness/squid-egress-control/remote'
export type {} from '@squidharness/squid-host-plugin-inventory/remote'
export type {} from '@squidharness/squid-message-feedback/remote'
export type {} from '@squidharness/squid-permission-presets/remote'
export type {} from '@squidharness/squid-command-feedback/remote'
export type {} from '@squidharness/squid-client-file-upload/remote'
export type {} from '@squidharness/squid-session-reference/remote'
export type {} from '@squidharness/squid-subagent/remote'
export type * from '@squidharness/squid-subagent/client'
export type {} from '@squidharness/squid-api-session-controller/remote'
export type * from '@squidharness/squid-api-session-controller/types'
export type {} from '@squidharness/squid-api-job-controller/remote'
export type * from '@squidharness/squid-api-job-controller/types'
export type {} from '@squidharness/squid-api-workspace-controller/remote'
export type * from '@squidharness/squid-api-workspace-controller/types'
export type {} from '@squidharness/squid-api-workspace-files/remote'
export type * from '@squidharness/squid-api-workspace-files/types'
export type {} from '@squidharness/squid-api-terminal-controller/remote'
export type * from '@squidharness/squid-api-terminal-controller/types'
// The forwarded-event allowlist's selection seat: without it in the consumer's
// compilation face `TypertRemoteEvent` is `never` and every `$on` call fails.
export type { ApiRemoteForwardedEvent } from '../types.ts'
// The owner packages' client-safe `./types` exports supply the `Events`
// signatures `$on` hands to a listener, so a consumer reads the very
// declaration the Host emits rather than a flattened restatement of it.
export type {} from '@squidharness/squid-commands/types'
export type {} from '@squidharness/squid-cordis-host-runner/types'
export type {} from '@squidharness/squid-credentials/types'
export type {} from '@squidharness/squid-llm/types'
export type {} from '@squidharness/squid-agent-preset-registry/types'
export type {} from '@squidharness/squid-permission-presets/types'
export type {} from '@squidharness/squid-settings/types'
export type {} from '@squidharness/squid-user-approval/types'
export type {} from '@squidharness/squid-user-questions/types'
export type {} from '@squidharness/squid-api-session-controller/types'
export type {} from '@squidharness/squid-session-usage/client'
export type {} from '@squidharness/squid-api-github-connector/types'

/**
 * The carrier's Client-facing types, re-exported so a business package names one
 * assembly package instead of both this facade and the Connection plugin. Type-only:
 * the carrier's runtime values stay behind their own module edge.
 */
export type {
  ConnectionHandle, ConnectionSinks, ContentBlock,
  MessageId,
  RpcId, RpcRequest, RpcResponse, RpcResult, SessionId,
  StreamChunk,
} from '@squidharness/squid-client-connection/client'
export type {} from '@squidharness/squid-api-gateway/client'
export type {} from '@squidharness/squid-cordis-host-runner/remote'

// The payload vocabulary of the selected namespaces, re-exported so a Client
// contribution can name what it sends and receives without importing a Host
// package: this assembly is the one place both planes legitimately meet.
export type {
  ApprovalRequestId,
  CordisHalfState,
  CordisDynamicPackageId,
  CordisDynamicPluginId,
  CordisDynamicPluginRunId,
  CordisDynamicRunMode,
  CordisInspectMethodManifest,
  CordisInspectPlatform,
  CordisInspectProviderManifest,
  CordisInspectProviderView,
  CordisInspectQueryRequest,
  CordisInspectQueryResolution,
  CordisInspectQueryResolved,
  CordisInspectRequestId,
  CordisInspectResolveAck,
  CordisRunDiagnostic,
  CordisRunStatus,
  DynamicCordisClientSource,
  DynamicCordisHostHalfResult,
  DynamicCordisInventoryRow,
  DynamicCordisInvokeResult,
  DynamicCordisPackage,
  DynamicCordisRequestResolved,
  DynamicCordisResolveAck,
  DynamicCordisRetracted,
  DynamicCordisRunRequest,
  DynamicCordisRunResolution,
  DynamicCordisRunAttempt,
  DynamicCordisRunResponse,
  DynamicCordisStopResponse,
  DynamicCordisUndefineReceipt,
  RequestRunOutcome,
} from '@squidharness/squid-cordis-host-runner/types'
// Credential state vocabulary for the credentials namespace (values never ride it).
export type { CredentialInfo } from '@squidharness/squid-credentials/types'
// Redacted namespace vocabulary for the settings namespace (secrets never ride
// it). It travels with its seam, whose `./types` the Client face already reads.
export type {
  SettingsDescribeValue, SettingsNamespaceView, SettingsPathOpView, SettingsSecretView,
} from '@squidharness/squid-settings/types'
// Provider registry and discovery vocabulary for the llm namespace.
export type {
  LlmConfigurableProvider, LlmDiscoveredModel,
  LlmModelDiscoveryRequest, LlmProviderInfo,
} from '@squidharness/squid-llm/types'
// Reference-discovery result vocabulary for the fileReferences and
// sessionReferenceResolver namespaces.
export type { FileReferenceCandidate } from '@squidharness/squid-file-reference/types'
export type { SessionReferenceMentionCandidate } from '@squidharness/squid-session-reference/types'

// The Remote failure vocabulary, re-exported so business packages keep naming
// this assembly alone. Types only: a value export would make spec imports load
// this module's owner /remote artifacts; specs take RemoteError from
// squid-client-test-runtime instead.
export type {
  RemoteErrorCode, RemoteErrorDetailsMap, RemoteFailure, RemoteResult,
} from '@squidharness/squid-typert-protocol'
export type { RemoteHostFacts } from '@squidharness/squid-api-gateway/client'

declare module '@squidharness/cordis' {
  interface Context {
    /** Generated Remote namespaces selected by this Client assembly. */
    remote: ClientRemote
  }
}

/** Required service: the typed Client Remote contribution mount. */
export const inject = ['remote']

/**
 * Mount the Host capabilities explicitly selected for this Client assembly.
 * @param ctx - Client Cordis root carrying the typed API service.
 * @returns disposer after every selected Remote namespace is ready.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try {
    const optional = new Set([egressRemote])
    for (const contribution of [
      productAnalyticsRemote, agentPresetsRemote, commandsRemote, settingsControllerRemote, accountRemote,
      goalsRemote, llmRemote, egressRemote, dynamicRemote, scheduleRemote, skillCatalogRemote, llmLimitResumeRemote, providerHealthRemote,
      usageRemote, githubConnectorRemote, sourceControlRemote,
      pluginInventoryRemote, pluginManagerRemote, pluginRegistryProbeRemote, messageFeedbackRemote, sessionFeedbackRemote,
      fileUploadsRemote, sessionReferencesRemote,
      permissionPresetsRemote, subagentsRemote, sessionRemote, jobRemote, workspaceRemote, workspaceFilesRemote, terminalRemote,
      officeToPdfRemote, userQuestionsRemote,
    ]) {
      if (optional.has(contribution)) {
        try { disposers.push(await ctx.remote.$mount(contribution)) } catch { /* host may not provide this namespace */ }
      } else {
        disposers.push(await ctx.remote.$mount(contribution))
      }
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) await dispose()
    throw error
  }
  // Unwound in reverse mount order, so a namespace never outlives one mounted
  // after it.
  return async () => {
    for (const dispose of disposers.reverse()) await dispose()
  }
}
