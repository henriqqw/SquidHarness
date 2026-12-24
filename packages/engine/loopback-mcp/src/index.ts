/**
 * Loopback MCP server that runs inside the SQUID process and exposes selected
 * `ctx.tools` entries to external engine processes over a stdio pair.
 *
 * The external process (Codex, Claude Code, ACP) connects to it as an MCP
 * server. Every `tools/call` routes through `ctx.tools.execute()`, so guards,
 * approvals and session logging apply unchanged.
 *
 * @module @squidharness/squid-loopback-mcp
 */

import type { Readable, Writable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import type { ToolCallId, ToolSchema, ContentBlock } from '@squidharness/squid-llm'
import type { ToolRuntime, ToolExecutionResult } from '@squidharness/squid-tools'
import { JsonRpcLineTransport } from '@squidharness/squid-sdk-protocol'

type JsonObject = Record<string, unknown>

function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`loopback-mcp: invalid ${label}`)
  }
  return value
}

function object(value: unknown, label: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`loopback-mcp: invalid ${label}`)
  }
  return value as JsonObject
}

function contentToMcp(content: readonly ContentBlock[]): unknown[] {
  return content.map((block) => {
    if (block.type === 'text') return { type: 'text', text: block.text }
    return { type: 'text', text: JSON.stringify(block) }
  })
}

export interface LoopbackMcpOptions {
  readonly tools: ToolRuntime
  readonly allowedTools: ReadonlySet<string>
  readonly scope?: unknown
  readonly makeCallId?: () => ToolCallId
}

/**
 * A loopback MCP server that proxies selected host tools over a JSON-RPC
 * stdio pair. Each `tools/call` goes through the full tool pipeline (guards,
 * approvals, waterfall, logging).
 */
export class LoopbackMcpServer {
  private readonly transport: JsonRpcLineTransport
  private readonly options: LoopbackMcpOptions
  private readonly abortController = new AbortController()
  private closed = false

  constructor(
    input: Readable,
    output: Writable,
    options: LoopbackMcpOptions,
  ) {
    this.options = options
    this.transport = new JsonRpcLineTransport(input, output)
    this.transport.onRequest((method, params) => this.handleRequest(method, params))
    this.transport.onNotification(() => {})
  }

  start(): void { this.transport.start() }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.abortController.abort()
    this.transport.close()
  }

  private async handleRequest(method: string, params: JsonObject): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: '2024-11-05',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'squid-loopback', version: '0.1.0' },
        }

      case 'tools/list':
        return { tools: this.listTools() }

      case 'tools/call':
        return this.callTool(params)

      default:
        throw new Error(`loopback-mcp: unsupported method ${JSON.stringify(method)}`)
    }
  }

  private listTools(): unknown[] {
    const schemas = this.options.tools.schemas(this.options.scope as never)
    return schemas
      .filter(s => this.options.allowedTools.has(s.name))
      .map((schema: ToolSchema) => ({
        name: schema.name,
        description: schema.description,
        inputSchema: {
          type: 'object' as const,
          ...schema.parameters,
        },
      }))
  }

  private async callTool(params: JsonObject): Promise<unknown> {
    const name = string(params.name, 'tools/call name')
    if (!this.options.allowedTools.has(name)) {
      return { content: [{ type: 'text', text: `tool ${name} is not available` }], isError: true }
    }

    const args = params.arguments !== undefined ? object(params.arguments, 'tools/call arguments') : {}
    const callId = this.options.makeCallId?.() ?? (randomUUID() as ToolCallId)

    let result: ToolExecutionResult
    try {
      result = await this.options.tools.execute({
        callId,
        name,
        arguments: args,
        signal: this.abortController.signal,
      })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      return { content: [{ type: 'text', text: message }], isError: true }
    }

    return {
      content: contentToMcp(result.content),
      isError: result.isError,
    }
  }
}
