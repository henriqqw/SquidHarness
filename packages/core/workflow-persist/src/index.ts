/**
 * Persistent workflow engine: sequential step execution with file-based
 * checkpoints. Workflows resume automatically after process restart.
 *
 * @module @squidharness/squid-workflow-persist
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Context, Service } from '@squidharness/cordis'
import { brandString } from '@squidharness/squid-brand'
import type { Branded } from '@squidharness/squid-brand'
import type { AgentProfileId } from '@squidharness/squid-agent'

export type WorkflowId = Branded<'WorkflowId'>
function newWorkflowId(): WorkflowId { return brandString<WorkflowId>(randomUUID()) }

export type WorkflowStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed'

export interface WorkflowStep {
  readonly name: string
  readonly handler: string
  readonly config?: Record<string, unknown> | undefined
}

export interface WorkflowDefinition {
  readonly id: WorkflowId
  readonly name: string
  readonly steps: readonly WorkflowStep[]
  readonly agentId?: AgentProfileId | undefined
}

export interface WorkflowState {
  readonly workflowId: WorkflowId
  status: WorkflowStatus
  currentStep: number
  stepResults: Record<string, unknown>
  readonly startedAt: number
  updatedAt: number
  error?: string | undefined
}

export interface StepContext {
  readonly workflowId: WorkflowId
  readonly stepIndex: number
  readonly previousResults: Record<string, unknown>
}

export type StepHandler = (step: WorkflowStep, context: StepContext) => Promise<Record<string, unknown>>

declare module '@squidharness/cordis' {
  interface Context {
    workflowEngine: WorkflowEngine
  }
}

export class WorkflowEngine extends Service {
  private readonly definitions = new Map<WorkflowId, WorkflowDefinition>()
  private readonly states = new Map<WorkflowId, WorkflowState>()
  private readonly handlers = new Map<string, StepHandler>()
  private dataDir: string | undefined

  constructor(ctx: Context) {
    super(ctx, 'workflowEngine')
  }

  setDataDir(dir: string): void {
    this.dataDir = join(dir, 'workflows')
    mkdirSync(this.dataDir, { recursive: true })
  }

  define(fields: Omit<WorkflowDefinition, 'id'>): WorkflowDefinition {
    const def: WorkflowDefinition = { ...fields, id: newWorkflowId() }
    this.definitions.set(def.id, def)
    return def
  }

  start(workflowId: WorkflowId): WorkflowState | undefined {
    const def = this.definitions.get(workflowId)
    if (def === undefined) return undefined

    const now = Date.now()
    const state: WorkflowState = {
      workflowId,
      status: 'running',
      currentStep: 0,
      stepResults: {},
      startedAt: now,
      updatedAt: now,
    }
    this.states.set(workflowId, state)
    this.persist(state)
    this.runNext(workflowId)
    return state
  }

  pause(workflowId: WorkflowId): void {
    const state = this.states.get(workflowId)
    if (state === undefined || state.status !== 'running') return
    state.status = 'paused'
    state.updatedAt = Date.now()
    this.persist(state)
  }

  resume(workflowId: WorkflowId): void {
    const state = this.states.get(workflowId)
    if (state === undefined || state.status !== 'paused') return
    state.status = 'running'
    state.updatedAt = Date.now()
    this.persist(state)
    this.runNext(workflowId)
  }

  cancel(workflowId: WorkflowId): void {
    const state = this.states.get(workflowId)
    if (state === undefined) return
    state.status = 'failed'
    state.error = 'Cancelled by user'
    state.updatedAt = Date.now()
    this.persist(state)
  }

  getState(workflowId: WorkflowId): WorkflowState | undefined {
    return this.states.get(workflowId)
  }

  listActive(): readonly WorkflowState[] {
    return [...this.states.values()].filter(s => s.status === 'running' || s.status === 'paused')
  }

  registerHandler(name: string, handler: StepHandler): void {
    this.handlers.set(name, handler)
  }

  restoreAll(): void {
    if (this.dataDir === undefined || !existsSync(this.dataDir)) return
    const files = readdirSync(this.dataDir).filter(f => f.endsWith('.json'))
    for (const file of files) {
      try {
        const raw = readFileSync(join(this.dataDir, file), 'utf-8')
        const state = JSON.parse(raw) as WorkflowState
        this.states.set(state.workflowId, state)
        if (state.status === 'running') {
          this.runNext(state.workflowId)
        }
      } catch {
        // skip corrupted state files
      }
    }
  }

  private async runNext(workflowId: WorkflowId): Promise<void> {
    const state = this.states.get(workflowId)
    if (state === undefined || state.status !== 'running') return

    const def = this.definitions.get(workflowId)
    if (def === undefined) return

    if (state.currentStep >= def.steps.length) {
      state.status = 'completed'
      state.updatedAt = Date.now()
      this.persist(state)
      return
    }

    const step = def.steps[state.currentStep]
    if (step === undefined) return
    const handler = this.handlers.get(step.handler)
    if (handler === undefined) {
      state.status = 'failed'
      state.error = `No handler registered for '${step.handler}'`
      state.updatedAt = Date.now()
      this.persist(state)
      return
    }

    const ctx: StepContext = {
      workflowId,
      stepIndex: state.currentStep,
      previousResults: { ...state.stepResults },
    }

    try {
      const result = await handler(step, ctx)
      state.stepResults[step.name] = result
      state.currentStep++
      state.updatedAt = Date.now()
      this.persist(state)
      this.runNext(workflowId)
    } catch (err: unknown) {
      state.status = 'failed'
      state.error = err instanceof Error ? err.message : String(err)
      state.updatedAt = Date.now()
      this.persist(state)
    }
  }

  private persist(state: WorkflowState): void {
    if (this.dataDir === undefined) return
    const filePath = join(this.dataDir, `${state.workflowId}.json`)
    writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf-8')
  }
}

export default WorkflowEngine
