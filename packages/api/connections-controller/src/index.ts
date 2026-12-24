/**
 * Remote owner for the Connections settings page. Exposes engine program
 * probes and MCP server listing over the BFF.
 *
 * @module @squidharness/squid-api-connections-controller
 */

import type { Context } from '@squidharness/cordis'
import { Remote, TypertRemoteService } from '@squidharness/squid-typert-protocol'
import type { EngineProbeResult, EngineCapabilities } from '@squidharness/squid-agent'
import type { EngineId } from '@squidharness/squid-agent/engine'
import { DEFAULT_ENGINE_ID } from '@squidharness/squid-agent/engine'

export interface EngineCard {
  readonly id: string
  readonly capabilities: EngineCapabilities
  readonly isBuiltin: boolean
}

export class ConnectionsController extends TypertRemoteService {
  constructor(ctx: Context) {
    super(ctx, 'connectionsController', { namespace: 'connections' })
  }

  @Remote
  listEngines(): EngineCard[] {
    const registry = this.ctx.get('agents' as never) as
      | { engines: { list(): EngineId[]; get(id: EngineId): { capabilities: EngineCapabilities } | undefined } }
      | undefined
    if (registry === undefined) return []

    return registry.engines.list().map((id) => {
      const engine = registry.engines.get(id)
      return {
        id: id as string,
        capabilities: engine?.capabilities ?? {
          steer: false, images: false, fork: false,
          compaction: false, usage: false, models: false, streaming: false,
        },
        isBuiltin: (id as string) === (DEFAULT_ENGINE_ID as string),
      }
    })
  }

  @Remote
  async probeEngine({ id }: { id: string }): Promise<EngineProbeResult> {
    const registry = this.ctx.get('agents' as never) as
      | { engines: { probe(id: EngineId): Promise<EngineProbeResult> } }
      | undefined
    if (registry === undefined) return { status: 'error', message: 'agent registry not available' }

    return registry.engines.probe(id as EngineId)
  }
}
