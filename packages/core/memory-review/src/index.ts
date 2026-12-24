/**
 * Post-session conversation review: extracts candidate memory records
 * from assistant messages using heuristic patterns.
 *
 * Records are saved with state 'proposed' so the user must accept them
 * before they enter active memory.
 *
 * @module @squidharness/squid-memory-review
 */

import { Context, Service } from '@squidharness/cordis'
import Schema from '@squidharness/schemastery'
import type { AgentProfileId, AttentionRegistry } from '@squidharness/squid-agent'
import type { MemoryStore, MemorySaveInput } from '@squidharness/squid-memory'
import type { SessionId } from '@squidharness/squid-session'

export interface ReviewConfig {
  enabled: boolean
  maxCandidates: number
}

const Config: Schema<ReviewConfig> = Schema.object({
  enabled: Schema.boolean().default(false),
  maxCandidates: Schema.number().default(10),
})

declare module '@squidharness/cordis' {
  interface Context {
    conversationReview: ConversationReviewer
  }
}

const DECLARATIVE_PATTERNS = [
  /^(?:the user (?:prefers?|wants?|likes?|needs?|uses?|works? (?:with|on|at|in)))\b/i,
  /^(?:important|note|remember|decision|agreed|confirmed):\s/i,
  /^(?:always|never|prefer|avoid|use|don't use)\b/i,
  /\[remember\]/i,
]

const KEY_VALUE_PATTERN = /^(\w[\w\s]{1,30}):\s+(.{5,100})$/

export interface ExtractedCandidate {
  readonly text: string
  readonly pattern: string
}

export class ConversationReviewer extends Service {
  static Config = Config
  static inject = ['memory'] as const
  declare config: ReviewConfig

  constructor(ctx: Context, config: ReviewConfig) {
    super(ctx, 'conversationReview')
    this.config = config
  }

  extractFromText(text: string): readonly ExtractedCandidate[] {
    if (!this.config.enabled) return []

    const candidates: ExtractedCandidate[] = []
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean)

    for (const line of lines) {
      if (candidates.length >= this.config.maxCandidates) break

      for (const pattern of DECLARATIVE_PATTERNS) {
        if (pattern.test(line)) {
          const clean = line.replace(/\[remember\]/gi, '').trim()
          if (clean.length >= 10 && clean.length <= 500) {
            candidates.push({ text: clean, pattern: pattern.source })
          }
          break
        }
      }

      if (candidates.length < this.config.maxCandidates) {
        const kvMatch = KEY_VALUE_PATTERN.exec(line)
        if (kvMatch !== null && !candidates.some(c => c.text === line)) {
          candidates.push({ text: line, pattern: 'key-value' })
        }
      }
    }

    return candidates
  }

  saveProposed(
    candidates: readonly ExtractedCandidate[],
    agentId: AgentProfileId,
    sessionId: SessionId,
  ): number {
    const memory: MemoryStore = this.ctx.memory
    let saved = 0

    for (const candidate of candidates) {
      const input: MemorySaveInput = {
        scope: 'agent',
        scopeId: agentId,
        text: candidate.text,
        source: { kind: 'agent', sessionId },
        state: 'proposed',
      }
      memory.save(input)
      saved++
    }

    return saved
  }

  reviewAndPropose(
    text: string,
    agentId: AgentProfileId,
    sessionId: SessionId,
    attention?: AttentionRegistry,
  ): number {
    const candidates = this.extractFromText(text)
    if (candidates.length === 0) return 0

    const saved = this.saveProposed(candidates, agentId, sessionId)

    if (attention !== undefined && saved > 0) {
      attention.push({
        kind: 'result',
        agentProfileId: agentId,
        sessionId,
        summary: `${saved} memory candidate${saved === 1 ? '' : 's'} from session`,
      })
    }

    return saved
  }
}

export default ConversationReviewer
