/**
 * Bounded subprocess helpers for Squid Infinity: command-template tokenizing,
 * credential-scrubbed environments, executable discovery, and a spawn wrapper
 * that reports timeout, abort, exit code, and spawn error independently.
 * @module @squidharness/squid-experimental-infinity/process
 */

import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, extname, isAbsolute, join, resolve, sep } from 'node:path'

/** Maximum bytes retained from one child's stdout or stderr. */
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024

/** Independent facts about one finished or failed command run. */
export interface CommandResult {
  /** Exit code, or null when the process did not exit normally. */
  readonly code: number | null
  /** Terminating signal, when one was delivered. */
  readonly signal: string | null
  /** Retained stdout. */
  readonly stdout: string
  /** Retained stderr. */
  readonly stderr: string
  /** Whether Infinity's own timeout fired. */
  readonly timedOut: boolean
  /** Whether the caller's AbortSignal stopped the run. */
  readonly aborted: boolean
  /** Spawn error message when the process could not be started. */
  readonly error?: string
  /** Stable spawn error code such as `ENOENT`. */
  readonly errorCode?: string
}

/** Options for {@link runCommand}. */
export interface RunCommandOptions {
  /** Wall-clock deadline in milliseconds. */
  readonly timeoutMs: number
  /** Cancellation; aborts kill the child. */
  readonly signal?: AbortSignal
  /** Working directory; defaults to the caller's. */
  readonly cwd?: string
  /** Extra environment entries merged over the scrubbed parent environment. */
  readonly env?: Readonly<Record<string, string>> | undefined
  /** Optional stdin content; stdin is closed after writing. */
  readonly input?: string
}

/** Whether a command result counts as a clean exit. */
export function isCommandSuccess(result: CommandResult): boolean {
  return result.code === 0 && !result.timedOut && result.error === undefined
}

/** Environment variable names that may carry credentials and never reach a child implicitly. */
const SECRET_NAME = /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL)/i

/**
 * Copy the current environment without credential-shaped variables.
 * @param extra - explicit entries added after scrubbing.
 * @returns a plain environment object safe for external commands.
 */
export function scrubbedEnvironment(extra?: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !SECRET_NAME.test(key)) env[key] = value
  }
  if (extra !== undefined) Object.assign(env, extra)
  return env
}

/**
 * Split a command template into argv tokens, honoring single quotes, double
 * quotes, and backslash escapes outside single quotes.
 * @param template - configured command template.
 * @returns the token list; empty when the template is blank.
 */
export function tokenizeCommand(template: string): string[] {
  const tokens: string[] = []
  let current = ''
  let hasToken = false
  let quote: '"' | "'" | null = null
  for (let index = 0; index < template.length; index += 1) {
    const char = template[index] ?? ''
    if (quote === "'") {
      if (char === "'") quote = null
      else current += char
      continue
    }
    if (quote === '"') {
      if (char === '"') {
        quote = null
      } else if (char === '\\' && index + 1 < template.length) {
        const next = template[index + 1] ?? ''
        if (next === '"' || next === '\\') {
          current += next
          index += 1
        } else {
          current += char
        }
      } else {
        current += char
      }
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      hasToken = true
      continue
    }
    if (char === '\\' && index + 1 < template.length) {
      current += template[index + 1] ?? ''
      hasToken = true
      index += 1
      continue
    }
    if (/\s/.test(char)) {
      if (hasToken) {
        tokens.push(current)
        current = ''
        hasToken = false
      }
      continue
    }
    current += char
    hasToken = true
  }
  if (hasToken) tokens.push(current)
  return tokens
}

/** Whether a token names a file path rather than a PATH command. */
function looksLikePath(token: string): boolean {
  return isAbsolute(token) || token.includes('/') || token.includes('\\') || token.startsWith('~')
}

/** Expand a leading home marker without importing the home-paths package. */
function expandHome(token: string): string {
  if (token === '~') return homedir()
  if (token.startsWith('~/') || token.startsWith('~\\')) return join(homedir(), token.slice(2))
  return token
}

/** Windows executable suffixes checked for a bare command name. */
function windowsExtensions(): string[] {
  const raw = process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD'
  return raw.split(';').map(part => part.trim().toLowerCase()).filter(Boolean)
}

/** Test whether a candidate names an existing file. */
function isFile(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isFile()
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * Resolve a configured executable name or path.
 * @param configured - explicit path/name; empty means search by name.
 * @param name - command name searched on PATH when `configured` is empty.
 * @param knownPaths - absolute install locations checked after PATH.
 * @returns the resolved file path, or null when nothing exists.
 */
export function resolveExecutable(
  configured: string,
  name: string,
  knownPaths: readonly string[] = [],
): string | null {
  if (configured.trim() !== '') {
    const expanded = expandHome(configured.trim())
    if (looksLikePath(expanded)) {
      const absolute = isAbsolute(expanded) ? expanded : resolve(expanded)
      return isFile(absolute) ? absolute : null
    }
    return findOnPath(expanded) ?? findKnown(knownPaths)
  }
  return findOnPath(name) ?? findKnown(knownPaths)
}

/** Search PATH for a bare name, honoring the platform extension set. */
function findOnPath(name: string): string | null {
  const pathValue = process.env.PATH ?? process.env.Path ?? ''
  const directories = pathValue.split(delimiter).map(part => part.trim()).filter(Boolean)
  const suffixes = process.platform === 'win32' && extname(name) === '' ? ['', ...windowsExtensions()] : ['']
  for (const directory of directories) {
    for (const suffix of suffixes) {
      const candidate = join(directory, name + suffix)
      if (isFile(candidate)) return candidate
    }
  }
  return null
}

/** Check absolute install locations for an existing file. */
function findKnown(knownPaths: readonly string[]): string | null {
  for (const candidate of knownPaths) {
    if (isFile(candidate)) return candidate
  }
  return null
}

/** Script extensions executed through the current Node binary. */
const SCRIPT_EXTENSION = /\.(?:mjs|cjs|js)$/i

/**
 * Run one command without a shell, bounded by timeout and cancellation.
 * Script files (`.js`, `.mjs`, `.cjs`) are launched through the current Node
 * executable so wrapper fixtures behave like installed CLIs.
 * @param command - executable and arguments.
 * @param options - deadline, cancellation, cwd, and environment additions.
 * @returns independent exit, timeout, abort, and spawn-error facts.
 */
export function runCommand(command: readonly string[], options: RunCommandOptions): Promise<CommandResult> {
  const [first, ...rest] = command
  if (first === undefined || first.trim() === '') {
    return Promise.resolve({
      code: null, signal: null, stdout: '', stderr: '', timedOut: false, aborted: false,
      error: 'command is empty',
    })
  }
  if (options.signal?.aborted === true) {
    return Promise.resolve({
      code: null, signal: null, stdout: '', stderr: '', timedOut: false, aborted: true,
      error: 'command aborted',
      errorCode: 'ABORT_ERR',
    })
  }
  const launch = SCRIPT_EXTENSION.test(first)
    ? [process.execPath, first, ...rest]
    : [first, ...rest]
  const executable = launch[0] ?? first
  const args = launch.slice(1)
  return new Promise((resolvePromise) => {
    let settled = false
    let timedOut = false
    let aborted = false
    let stdout = ''
    let stderr = ''
    let spawnError: NodeJS.ErrnoException | undefined
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: scrubbedEnvironment(options.env),
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const finish = (code: number | null, signal: string | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      const base: CommandResult = {
        code,
        signal,
        stdout,
        stderr,
        timedOut,
        aborted,
        ...spawnError === undefined ? {} : { error: spawnError.message },
        ...spawnError?.code === undefined ? {} : { errorCode: spawnError.code },
      }
      resolvePromise(base)
    }
    const terminate = (): void => {
      try {
        child.kill()
      } catch (error: unknown) {
        // The child may already have exited; its close event still settles the run.
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
    const onAbort = (): void => {
      aborted = true
      terminate()
    }
    const timer = setTimeout(() => {
      timedOut = true
      terminate()
    }, Math.max(1, options.timeoutMs))
    if (typeof timer.unref === 'function') timer.unref()
    options.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.slice(0, MAX_OUTPUT_BYTES - stdout.length)
    })
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < MAX_OUTPUT_BYTES) stderr += chunk.slice(0, MAX_OUTPUT_BYTES - stderr.length)
    })
    child.on('error', (error: NodeJS.ErrnoException) => {
      spawnError = error
      finish(null, null)
    })
    child.on('close', (code, signal) => {
      finish(code, signal)
    })
    child.stdin.on('error', () => {
      // The child may close stdin before reading; the close event reports the outcome.
    })
    if (options.input !== undefined) child.stdin.end(options.input)
    else child.stdin.end()
  })
}

/**
 * Discover a CLI from an explicit configuration value or a set of known paths.
 * @param configured - configured path or command name.
 * @param name - bare command name searched on PATH.
 * @param knownPaths - absolute install locations checked after PATH.
 * @returns discovered path, or null.
 */
export function discoverCli(configured: string, name: string, knownPaths: readonly string[]): string | null {
  return resolveExecutable(configured, name, knownPaths)
}

/**
 * Execute a tokenized command template, substituting `{server}` occurrences.
 * @param template - tokenized template.
 * @param server - random server id, when the template contains a placeholder.
 * @param options - command execution options.
 * @returns the command result; empty templates fail without spawning.
 */
export function runTemplate(
  template: readonly string[],
  server: string | undefined,
  options: RunCommandOptions,
): Promise<CommandResult> {
  if (template.length === 0) {
    return Promise.resolve({
      code: null, signal: null, stdout: '', stderr: '', timedOut: false, aborted: false,
      error: 'command is empty',
    })
  }
  const command = template.map(token => token.replaceAll('{server}', server ?? ''))
  return runCommand(command, options)
}

/**
 * Whether a tokenized command template contains a server placeholder.
 * @param template - tokenized template.
 * @returns true when any token includes `{server}`.
 */
export function templateUsesServer(template: readonly string[]): boolean {
  return template.some(token => token.includes('{server}'))
}

/** Whether a command was stopped by cancellation. */
export function isAborted(result: CommandResult): boolean {
  return result.aborted
}

/**
 * Pick a random element from a non-empty list.
 * @param values - candidate values.
 * @param exclude - value to avoid when another exists.
 * @returns an element, or undefined when the list is empty.
 */
export function pickRandom<T>(values: readonly T[], exclude?: T): T | undefined {
  const candidates = exclude === undefined || values.length <= 1
    ? values
    : values.filter(value => value !== exclude)
  if (candidates.length === 0) return undefined
  const index = Math.floor(Math.random() * candidates.length)
  return candidates[index]
}

/** Basename of a path without Windows extension, used in diagnostic summaries. */
export function commandLabel(command: readonly string[]): string {
  const first = command[0] ?? ''
  return basename(first, extname(first)).replace(sep, '/')
}

/**
 * Run a command via PowerShell Start-Process with temp files for stdout/stderr.
 * OpenCode CLI's `run` hangs when its stdio is piped on Windows; this avoids
 * that by giving the child a real console and reading temp files after exit.
 * @param command - executable and arguments.
 * @param options - deadline, cancellation, and environment additions.
 * @returns the command result.
 */
export async function runCommandViaConsole(command: readonly string[], options: RunCommandOptions): Promise<CommandResult> {
  if (process.platform !== 'win32') return runCommand(command, options)
  const [exe, ...args] = command
  if (exe === undefined || exe.trim() === '') {
    return { code: null, signal: null, stdout: '', stderr: '', timedOut: false, aborted: false, error: 'command is empty' }
  }
  if (options.signal?.aborted === true) {
    return { code: null, signal: null, stdout: '', stderr: '', timedOut: false, aborted: true, error: 'command aborted', errorCode: 'ABORT_ERR' }
  }
  const id = randomUUID().slice(0, 8)
  const outFile = join(tmpdir(), `squid-infinity-probe-${id}.out`)
  const errFile = join(tmpdir(), `squid-infinity-probe-${id}.err`)
  const escapedExe = exe.replaceAll("'", "''")
  const escapedArgs = args.map(arg => `'${arg.replaceAll("'", "''")}'`).join(', ')
  const argList = args.length > 0 ? ` -ArgumentList ${escapedArgs}` : ''
  const envSetup = options.env !== undefined
    ? Object.entries(options.env).map(([k, v]) => `$env:${k} = '${v.replaceAll("'", "''")}'`).join('; ') + '; '
    : ''
  const psScript = `${envSetup}$p = Start-Process -FilePath '${escapedExe}'${argList} -Wait -NoNewWindow -PassThru -RedirectStandardOutput '${outFile}' -RedirectStandardError '${errFile}'; exit $p.ExitCode`
  const innerOpts: RunCommandOptions = { timeoutMs: options.timeoutMs }
  if (options.signal !== undefined) (innerOpts as { signal: AbortSignal }).signal = options.signal
  if (options.cwd !== undefined) (innerOpts as { cwd: string }).cwd = options.cwd
  const result = await runCommand(
    ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', psScript],
    innerOpts,
  )
  let stdout = ''
  let stderr = ''
  try {
    stdout = await readFile(outFile, 'utf8')
  } catch { /* file may not exist on timeout */ }
  try {
    stderr = await readFile(errFile, 'utf8')
  } catch { /* file may not exist on timeout */ }
  await rm(outFile, { force: true }).catch(() => undefined)
  await rm(errFile, { force: true }).catch(() => undefined)
  return {
    code: result.code,
    signal: result.signal,
    stdout: stdout.slice(0, MAX_OUTPUT_BYTES),
    stderr: stderr.slice(0, MAX_OUTPUT_BYTES),
    timedOut: result.timedOut,
    aborted: result.aborted,
    ...result.error !== undefined ? { error: result.error } as const : {},
    ...result.errorCode !== undefined ? { errorCode: result.errorCode } as const : {},
  }
}
