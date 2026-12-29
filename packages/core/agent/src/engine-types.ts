/**
 * Engine capability types shared with type-only consumers and the Remote
 * boundary. Branded value-types (`EngineId`, `AgentProfileId`, etc.) live
 * in `engine.ts` because they have companion constructor functions.
 *
 * @module @squidharness/squid-agent/engine-types
 */

export interface EngineCapabilities {
  readonly steer: boolean
  readonly images: boolean
  readonly fork: boolean
  readonly compaction: boolean
  readonly usage: boolean
  readonly models: boolean
  readonly streaming: boolean
}
