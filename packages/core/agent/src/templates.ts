/**
 * Built-in agent templates. Code constants, not stored records.
 *
 * @module @squidharness/squid-agent/templates
 */

import type { AgentTemplate } from './profile-types.ts'

export const AGENT_TEMPLATES: readonly AgentTemplate[] = [
  {
    id: 'research',
    name: 'Research',
    description: 'Finds, reads and compares sources',
    defaultAccessLevel: 'read-only',
    defaultModelClass: 'balanced',
    suggestedTools: ['web-search', 'web-fetch', 'browser', 'files-read'],
    roleInstructions: 'You are a research agent. Find, read and compare sources to answer questions thoroughly. Always cite sources and note confidence levels.',
    deliverables: 'Brief with sources, confidence and open questions',
  },
  {
    id: 'developer',
    name: 'Developer',
    description: 'Plans, edits, tests, opens the PR',
    defaultAccessLevel: 'workspace',
    defaultModelClass: 'strongest',
    suggestedTools: ['files', 'shell', 'terminal', 'git', 'lsp', 'github'],
    roleInstructions: 'You are a developer agent. Plan changes, edit code, run tests and open pull requests. Work in your own worktree and keep changes focused.',
    deliverables: 'Diff in its own worktree, checks run and their output',
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    description: 'Criticizes a plan, diff or text; never edits it',
    defaultAccessLevel: 'read-only',
    defaultModelClass: 'strongest',
    suggestedTools: ['files-read', 'git', 'lsp', 'shell-read'],
    roleInstructions: 'You are a code reviewer. Criticize plans, diffs and text for correctness, security and clarity. Never edit the code yourself. Report findings with severity, location and a failing example.',
    deliverables: 'Findings with severity, location and a failing example',
  },
  {
    id: 'qa',
    name: 'QA',
    description: 'Runs the product and tries to break it',
    defaultAccessLevel: 'workspace',
    defaultModelClass: 'balanced',
    suggestedTools: ['browser', 'shell', 'terminal', 'files'],
    roleInstructions: 'You are a QA agent. Run the product and try to break it. Test edge cases, error handling and unexpected inputs. Document each test with steps, expected and actual results.',
    deliverables: 'Steps, expected and actual result, screenshot, verdict',
  },
  {
    id: 'coordinator',
    name: 'Coordinator',
    description: 'Turns a goal into tasks, assigns and combines',
    defaultAccessLevel: 'read-only',
    defaultModelClass: 'fast',
    suggestedTools: ['channel', 'task'],
    roleInstructions: 'You are a coordinator agent. Break goals into tasks, assign them to the right agents and combine the results. Never write code or edit files yourself.',
    deliverables: 'Plan, assignments, final summary',
  },
] as const
