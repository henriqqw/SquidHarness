# 0017 — F2: Workflows that continue after a restart

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | F1 (event queue) |
| Size | M |

## Goal

Persist workflow state to disk so running workflows resume automatically after a process restart. Each workflow is a sequence of named steps with checkpoint persistence.

## Design

### Workflow definition

```ts
type WorkflowId = Branded<'WorkflowId'>
type WorkflowStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed'

interface WorkflowStep {
  readonly name: string
  readonly handler: string   // registered handler name
  readonly config?: Record<string, unknown>
}

interface WorkflowDefinition {
  readonly id: WorkflowId
  readonly name: string
  readonly steps: readonly WorkflowStep[]
  readonly agentId?: AgentProfileId
}

interface WorkflowState {
  readonly workflowId: WorkflowId
  readonly status: WorkflowStatus
  readonly currentStep: number
  readonly stepResults: Record<string, unknown>
  readonly startedAt: number
  readonly updatedAt: number
  readonly error?: string
}
```

### WorkflowEngine service

```ts
class WorkflowEngine extends Service {
  define(definition: Omit<WorkflowDefinition, 'id'>): WorkflowDefinition
  start(workflowId: WorkflowId): WorkflowState
  pause(workflowId: WorkflowId): void
  resume(workflowId: WorkflowId): void
  cancel(workflowId: WorkflowId): void
  getState(workflowId: WorkflowId): WorkflowState | undefined
  listActive(): readonly WorkflowState[]
  registerHandler(name: string, handler: StepHandler): void
  restoreAll(): void  // called on startup, resumes pending workflows
}

type StepHandler = (step: WorkflowStep, context: StepContext) => Promise<Record<string, unknown>>

interface StepContext {
  readonly workflowId: WorkflowId
  readonly stepIndex: number
  readonly previousResults: Record<string, unknown>
}
```

### File-based persistence

Workflow state is serialized to JSON files under `<data>/workflows/<workflowId>.json`. On startup, `restoreAll()` reads all state files and resumes workflows that were `running` or `paused`.

## Scope

- WorkflowEngine with step sequencing and handler dispatch.
- File-based state persistence with restore on startup.
- Step handler registry.

## Out of scope

- Parallel step execution (sequential only for now).
- Visual workflow editor.
