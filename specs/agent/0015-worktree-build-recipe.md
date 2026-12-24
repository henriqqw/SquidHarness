# 0015 — E2: Worktree per task, merge step and Build recipe

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | E1 (channels and task board) |
| Size | M |

## Goal

Each task gets its own git worktree and branch so agents work in isolation. A merge step brings finished work back. Build recipes define how to validate before merge.

## Design

### WorktreeManager service

```ts
interface WorktreeHandle {
  readonly taskId: TaskItemId
  readonly branch: string
  readonly path: string
  readonly baseBranch: string
  readonly createdAt: number
}

class WorktreeManager extends Service {
  create(taskId: TaskItemId, baseBranch?: string): Promise<WorktreeHandle>
  get(taskId: TaskItemId): WorktreeHandle | undefined
  list(): readonly WorktreeHandle[]
  remove(taskId: TaskItemId): Promise<void>
  merge(taskId: TaskItemId, targetBranch?: string): Promise<MergeResult>
}
```

The manager uses `git worktree add` to create isolated checkouts. Branch naming: `task/<taskId>-<short-title>`.

### MergeResult

```ts
interface MergeResult {
  readonly success: boolean
  readonly branch: string
  readonly targetBranch: string
  readonly conflictFiles?: readonly string[]
  readonly message?: string
}
```

### BuildRecipe

A recipe defines validation steps before merge. The system runs them in the task's worktree.

```ts
interface BuildStep {
  readonly name: string
  readonly command: string
  readonly cwd?: string
  readonly timeout?: number
}

interface BuildRecipe {
  readonly id: BuildRecipeId
  readonly name: string
  readonly steps: readonly BuildStep[]
}

class BuildRecipeRegistry extends Service {
  register(recipe: Omit<BuildRecipe, 'id'>): BuildRecipe
  get(id: BuildRecipeId): BuildRecipe | undefined
  list(): readonly BuildRecipe[]
  run(recipeId: BuildRecipeId, worktreePath: string): Promise<BuildRunResult>
}

interface BuildRunResult {
  readonly recipeId: BuildRecipeId
  readonly success: boolean
  readonly steps: readonly BuildStepResult[]
}

interface BuildStepResult {
  readonly name: string
  readonly exitCode: number
  readonly duration: number
}
```

## Scope

- WorktreeManager service with create, merge and cleanup.
- BuildRecipeRegistry with step execution.
- MergeResult reporting.

## Out of scope

- PR creation from worktree branches (manual or through existing source-control API).
- CI integration (F3).
