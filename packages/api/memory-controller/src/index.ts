/** BFF controller for the agent memory store. */

import type { Context } from '@squidharness/cordis'
import { TypertRemoteService, Remote } from '@squidharness/squid-typert-protocol'
import type {
  MemoryRecord,
  MemoryRecordId,
  MemoryScope,
  MemoryState,
  MemoryUpdatePatch,
} from '@squidharness/squid-memory'

interface ListParams {
  scope?: MemoryScope
  scopeId?: string
  pinned?: boolean
  state?: MemoryState
  limit?: number
}

interface SearchParams {
  query: string
  scope?: MemoryScope
  scopeId?: string
  limit?: number
}

interface UpdateParams {
  id: MemoryRecordId
  patch: MemoryUpdatePatch
}

interface AcceptParams {
  id: MemoryRecordId
}

export class MemoryController extends TypertRemoteService {
  static inject = ['memory'] as const

  constructor(ctx: Context) {
    super(ctx, 'memoryController', { namespace: 'memory' })
  }

  @Remote
  list(params: ListParams): readonly MemoryRecord[] {
    return this.ctx.memory.list(params)
  }

  @Remote
  search(params: SearchParams): readonly MemoryRecord[] {
    return this.ctx.memory.search(params.query, {
      scope: params.scope,
      scopeId: params.scopeId,
      limit: params.limit,
    })
  }

  @Remote
  update(params: UpdateParams): MemoryRecord | undefined {
    return this.ctx.memory.update(params.id, params.patch)
  }

  @Remote
  accept(params: AcceptParams): MemoryRecord | undefined {
    return this.ctx.memory.update(params.id, { state: 'active' })
  }

  @Remote
  forget(params: AcceptParams): void {
    this.ctx.memory.forget(params.id)
  }
}

export default MemoryController
