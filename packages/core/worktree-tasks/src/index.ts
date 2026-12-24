/**
 * Git worktree isolation per task with merge steps and build recipes.
 *
 * Each task gets its own git worktree and branch. Build recipes define
 * validation steps (lint, test, typecheck) that run before merge.
 *
 * @module @squidharness/squid-worktree-tasks
 */

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { Context, Service } from '@squidharness/cordis'
import { brandString } from '@squidharness/squid-brand'
import type { Branded } from '@squidharness/squid-brand'
import type { TaskItemId } from '@squidharness/squid-channels'

const execFileAsync = promisify(execFile)

export type BuildRecipeId = Branded<'BuildRecipeId'>
function newBuildRecipeId(): BuildRecipeId { return brandString<BuildRecipeId>(randomUUID()) }

export interface WorktreeHandle {
  readonly taskId: TaskItemId
  readonly branch: string
  readonly path: string
  readonly baseBranch: string
  readonly createdAt: number
}

export interface MergeResult {
  readonly success: boolean
  readonly branch: string
  readonly targetBranch: string
  readonly conflictFiles?: readonly string[] | undefined
  readonly message?: string | undefined
}

export interface BuildStep {
  readonly name: string
  readonly command: string
  readonly cwd?: string | undefined
  readonly timeout?: number | undefined
}

export interface BuildRecipe {
  readonly id: BuildRecipeId
  readonly name: string
  readonly steps: readonly BuildStep[]
}

export interface BuildStepResult {
  readonly name: string
  readonly exitCode: number
  readonly duration: number
}

export interface BuildRunResult {
  readonly recipeId: BuildRecipeId
  readonly success: boolean
  readonly steps: readonly BuildStepResult[]
}

declare module '@squidharness/cordis' {
  interface Context {
    worktreeManager: WorktreeManager
    buildRecipes: BuildRecipeRegistry
  }
}

export class WorktreeManager extends Service {
  private readonly handles = new Map<TaskItemId, WorktreeHandle>()
  private repoRoot: string | undefined

  constructor(ctx: Context) {
    super(ctx, 'worktreeManager')
  }

  private async ensureRepoRoot(): Promise<string> {
    if (this.repoRoot !== undefined) return this.repoRoot
    const { stdout } = await execFileAsync('git', ['rev-parse', '--show-toplevel'])
    this.repoRoot = stdout.trim()
    return this.repoRoot
  }

  async create(taskId: TaskItemId, baseBranch?: string): Promise<WorktreeHandle> {
    const existing = this.handles.get(taskId)
    if (existing !== undefined) return existing

    const root = await this.ensureRepoRoot()
    const base = baseBranch ?? 'main'
    const branch = `task/${taskId.slice(0, 8)}`
    const worktreePath = `${root}/.worktrees/${taskId.slice(0, 8)}`

    await execFileAsync('git', ['worktree', 'add', '-b', branch, worktreePath, base])

    const handle: WorktreeHandle = {
      taskId,
      branch,
      path: worktreePath,
      baseBranch: base,
      createdAt: Date.now(),
    }
    this.handles.set(taskId, handle)
    return handle
  }

  get(taskId: TaskItemId): WorktreeHandle | undefined {
    return this.handles.get(taskId)
  }

  list(): readonly WorktreeHandle[] {
    return [...this.handles.values()]
  }

  async remove(taskId: TaskItemId): Promise<void> {
    const handle = this.handles.get(taskId)
    if (handle === undefined) return
    await execFileAsync('git', ['worktree', 'remove', handle.path, '--force'])
    this.handles.delete(taskId)
  }

  async merge(taskId: TaskItemId, targetBranch?: string): Promise<MergeResult> {
    const handle = this.handles.get(taskId)
    if (handle === undefined) {
      return { success: false, branch: '', targetBranch: targetBranch ?? 'main', message: 'Worktree not found' }
    }

    const target = targetBranch ?? handle.baseBranch
    try {
      await execFileAsync('git', ['merge', handle.branch, '--no-ff', '-m', `Merge task ${taskId.slice(0, 8)}`], {
        cwd: undefined,
      })
      return { success: true, branch: handle.branch, targetBranch: target }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      return { success: false, branch: handle.branch, targetBranch: target, message }
    }
  }
}

export class BuildRecipeRegistry extends Service {
  private readonly store = new Map<BuildRecipeId, BuildRecipe>()

  constructor(ctx: Context) {
    super(ctx, 'buildRecipes')
  }

  register(fields: Omit<BuildRecipe, 'id'>): BuildRecipe {
    const recipe: BuildRecipe = { ...fields, id: newBuildRecipeId() }
    this.store.set(recipe.id, recipe)
    return recipe
  }

  get(id: BuildRecipeId): BuildRecipe | undefined {
    return this.store.get(id)
  }

  list(): readonly BuildRecipe[] {
    return [...this.store.values()]
  }

  async run(recipeId: BuildRecipeId, worktreePath: string): Promise<BuildRunResult> {
    const recipe = this.store.get(recipeId)
    if (recipe === undefined) {
      return { recipeId, success: false, steps: [] }
    }

    const stepResults: BuildStepResult[] = []
    let allPassed = true

    for (const step of recipe.steps) {
      const start = Date.now()
      try {
        const [cmd = '', ...args] = step.command.split(/\s+/)
        await execFileAsync(cmd, args, {
          cwd: step.cwd ?? worktreePath,
          timeout: step.timeout ?? 120_000,
        })
        stepResults.push({ name: step.name, exitCode: 0, duration: Date.now() - start })
      } catch (err: unknown) {
        const exitCode = (err as { code?: number }).code ?? 1
        stepResults.push({ name: step.name, exitCode, duration: Date.now() - start })
        allPassed = false
        break
      }
    }

    return { recipeId, success: allPassed, steps: stepResults }
  }
}

export default WorktreeManager
