# 0010 — C1: WSL environment

| Field | Value |
| --- | --- |
| Status | done |
| Parent | [0001 program plan](0001-permanent-agents-program.md) |
| Depends on | A2 (agent profiles) |
| Size | L |

## Goal

An agent whose profile selects a WSL distribution runs its filesystem, subprocess and sandbox providers inside that distribution, using `wsl.exe` as the transport instead of SSH.

## Design

The SSH group (`packages/ssh/`) pairs an `SshConnection` owner with three providers: `SshFileSystem`, `SshSubprocessRuntime` and `SshSandboxProvider`. Each delegates to a remote POSIX helper over the connection.

WSL follows the same structure but is simpler: there is no network hop, no helper binary, no handshake. `wsl.exe -d <distro> -e <cmd>` runs a command directly. Path translation between Windows (`\\wsl$\<distro>\...` or `\\wsl.localhost\<distro>\...`) and Linux (`/...`) is handled by the provider.

### Packages

| Package | Role |
| --- | --- |
| `@squidharness/squid-wsl` | WSL connection owner: discovers distributions, validates availability, holds the distro name and default workspace |
| `@squidharness/squid-fs-wsl` | FileSystem provider: delegates to `wsl.exe` for stat, read, write, list, edit through POSIX commands |
| `@squidharness/squid-subprocess-wsl` | SubprocessRuntime provider: spawns processes inside the distribution via `wsl.exe -d <distro> -e` |
| `@squidharness/squid-sandbox-wsl` | SandboxProvider: wraps argv with the distribution's sandbox (if landlock is available) or passes through |

### WslConnection service

```ts
declare module '@squidharness/cordis' {
  interface Context { wsl: WslConnection }
}

interface Config {
  distro: string
  workspace: string   // absolute Linux path
}

class WslConnection extends Service {
  readonly distro: string
  readonly workspace: string
  readonly ready: Promise<WslDistroInfo>

  async exec(argv: string[], opts?): Promise<{ stdout: string; stderr: string; exitCode: number }>
  async spawn(argv: string[], opts?): ChildProcessWithoutNullStreams
  windowsPath(linuxPath: string): string
  linuxPath(windowsPath: string): string
}
```

`ready` resolves after `wsl.exe -d <distro> -- echo ok` succeeds, providing the distribution name and default user. If WSL is not installed or the distribution does not exist, `ready` rejects with a descriptive error.

### Path translation

- Linux to Windows: `\\wsl.localhost\<distro><linuxPath>`
- Windows to Linux: strip the UNC prefix and distro name

The `wslpath` command inside the distribution handles edge cases; the provider calls `wsl.exe -d <distro> -e wslpath -u <windowsPath>` for the Windows-to-Linux direction and `-w` for the reverse.

### FileSystem provider

Implements `FileSystem` by running POSIX commands through `WslConnection.exec`:
- `resolve`: `realpath` or `readlink -f`
- `stat`: `stat --format` with structured output
- `readText`: `cat`
- `listDir`: `ls -1a` with `stat` for type info
- `writeText`: pipes through `wsl.exe -d <distro> -e tee`
- `editText`: read-modify-write through the same path

The sandbox mode comes from `ctx.sandboxPolicy.defaultMode`.

### SubprocessRuntime provider

Spawns `wsl.exe -d <distro> -e <argv>` for ordinary processes. Terminal processes use `wsl.exe -d <distro>` with a PTY allocated by node-pty on the Windows side.

Environment variables from the spec's `env` are passed via `WSLENV` or by prefixing the command with `env KEY=VALUE`.

### SandboxProvider

If the distribution's kernel supports landlock (5.13+), confine with a landlock policy. Otherwise return a pass-through with `enforcement: 'partial'` and a message explaining that kernel-level confinement is not available.

### Bundle registration

The WSL packages register in `cordis.patch.yml` as an optional environment group, loaded only when the agent profile selects a WSL distribution. The connection settings page (spec 0009) will show discovered WSL distributions.

## Scope

- WslConnection with exec, spawn and path translation.
- WslSubprocessRuntime with ordinary and terminal spawn.
- WslFileSystem with resolve, stat, read, write, list, edit.
- WslSandboxProvider with landlock detection.
- Bundle registration.

## Out of scope

- Automatic WSL installation or distribution provisioning.
- GUI forwarding or X11.
- Docker-in-WSL integration.
