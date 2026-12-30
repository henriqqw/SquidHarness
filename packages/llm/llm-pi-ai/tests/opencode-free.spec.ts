import { createServer, request as httpRequest } from 'node:http'
import type { IncomingMessage, Server } from 'node:http'
import { connect as netConnect } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@squidharness/cordis'
import LlmRuntime from '@squidharness/squid-llm'
import * as LlmPiAi from '@squidharness/squid-llm-pi-ai'
import { resolveProfiles } from '../src/config.ts'
import { createProfileFetch } from '../src/egress.ts'
import { opencodeSessionId } from '../src/wire.ts'
import { assemble } from './assemble.ts'
import { closeMockServers, mockServer, textEvents } from './mock-server.ts'

const proxies: Server[] = []

afterEach(async () => {
  await closeMockServers()
  await Promise.all(proxies.splice(0).map(server => new Promise<void>((resolve) => {
    server.close(() => { resolve() })
    server.closeAllConnections()
  })))
})

interface ProxyHandle {
  url: string
  readonly connections: number
  readonly requests: number
}

/** Minimal HTTP forward proxy: absolute-form requests and CONNECT tunnels both count. */
async function httpProxy(): Promise<ProxyHandle> {
  let connections = 0
  let requests = 0
  const server = createServer((request, response) => {
    requests += 1
    const target = new URL(request.url ?? '')
    const upstream = httpRequest({
      hostname: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: request.method,
      headers: { ...request.headers, host: target.host },
    }, (reply: IncomingMessage) => {
      response.writeHead(reply.statusCode ?? 502, reply.headers)
      reply.pipe(response)
    })
    request.pipe(upstream)
  })
  server.on('connect', (request, client, head) => {
    requests += 1
    const [host, port] = (request.url ?? '').split(':')
    const upstream = netConnect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length > 0) upstream.write(head)
      upstream.pipe(client)
      client.pipe(upstream)
    })
    upstream.on('error', () => { client.destroy() })
    client.on('error', () => { upstream.destroy() })
  })
  server.on('connection', () => { connections += 1 })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('proxy address unavailable')
  proxies.push(server)
  return {
    url: `http://127.0.0.1:${address.port}`,
    get connections() { return connections },
    get requests() { return requests },
  }
}

async function harness(
  baseURL: string,
  egress: { proxies?: string[]; rotateOnLimit?: boolean; maxAttempts?: number } = {},
  requestIdentity = true,
) {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LlmPiAi, {
    providers: {
      'opencode-free': {
        displayName: 'OpenCode Free',
        api: 'openai-completions',
        baseURL,
        ...requestIdentity ? { requestIdentity: 'opencode' as const } : {},
        headers: { Authorization: 'Bearer public' },
        egress,
        models: [{ id: 'm', contextWindow: 100000, maxTokens: 4096 }],
      },
    },
  })
  return ctx
}

const limitBody = JSON.stringify({
  type: 'error',
  error: { type: 'FreeUsageLimitError', message: 'Free usage limit reached.' },
})

describe('OpenCode Free wire identity', () => {
  it('AC-2 sends the official headers with a fresh session identity per request', async () => {
    const server = await mockServer([{ events: textEvents }, { events: textEvents }])
    const ctx = await harness(server.url)
    await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })
    await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })

    const first = server.headers[0]!
    expect(first.authorization).toBe('Bearer public')
    expect(first['user-agent']).toBe('opencode/local/2.3.0/cli')
    expect(first['x-opencode-client']).toBe('cli')
    expect(first['x-opencode-project']).toMatch(/^[0-9a-f]{40}$/)
    const session = first['x-opencode-session-id']
    expect(session).toMatch(/^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/)
    expect(first['x-opencode-session']).toBe(session)
    expect(first['x-session-affinity']).toBe(session)
    expect(first['x-session-id']).toBe(session)
    expect(server.headers[1]!['x-opencode-session-id']).not.toBe(session)
  })

  it('increments the session counter when two requests share a millisecond', () => {
    const first = opencodeSessionId(1_700_000_000_000)
    const second = opencodeSessionId(1_700_000_000_000)
    expect(first).not.toBe(second)
    expect(second).toMatch(/^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/)
  })

  it('leaves headers unwrapped when requestIdentity is absent', async () => {
    const proxy = await httpProxy()
    const server = await mockServer([{ status: 429, body: limitBody }, { events: textEvents }])
    const ctx = await harness(server.url, { proxies: [proxy.url], maxAttempts: 2 }, false)
    const result = await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })
    expect(result.finish).toEqual({ kind: 'stop' })
    expect(server.headers[0]?.['x-opencode-session-id']).toBeUndefined()
  })

  it('sends a bodyless direct request without failing', async () => {
    const server = await mockServer([{ body: 'ok' }])
    const profile = resolveProfiles({
      'opencode-free': {
        api: 'openai-completions', baseURL: server.url, requestIdentity: 'opencode', models: [{ id: 'm' }],
      },
    }).get('opencode-free')!
    const response = await createProfileFetch(profile)(`${server.url}/health`, { method: 'GET' })
    expect(response.status).toBe(200)
    await response.text()
  })

  it('AC-3 streams reasoning, text, tool calls, usage, and finish', async () => {
    const server = await mockServer([{ events: [
      '{"choices":[{"delta":{"role":"assistant"},"index":0,"finish_reason":null}]}',
      '{"choices":[{"delta":{"reasoning_content":"thinking"},"index":0,"finish_reason":null}]}',
      '{"choices":[{"delta":{"content":"hello"},"index":0,"finish_reason":null}]}',
      '{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read","arguments":"{\\"path\\":\\"x\\"}"}}]},"index":0,"finish_reason":null}]}',
      '{"choices":[{"delta":{},"index":0,"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
      '[DONE]',
    ] }])
    const ctx = await harness(server.url)
    const result = await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })
    expect(result.message.content).toEqual([
      { type: 'reasoning', text: 'thinking' },
      { type: 'text', text: 'hello' },
      { type: 'tool-call', id: 'call_1', name: 'read', arguments: '{"path":"x"}' },
    ])
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 })
    expect(result.finish).toEqual({ kind: 'tool-calls' })
  })
})

describe('OpenCode Free rotating egress', () => {
  it('AC-4 retries a free-limit response through the next proxy', async () => {
    const proxy1 = await httpProxy()
    const proxy2 = await httpProxy()
    const server = await mockServer([
      { status: 429, body: limitBody },
      { events: textEvents },
    ])
    const ctx = await harness(server.url, { proxies: [proxy1.url, proxy2.url], maxAttempts: 2 })
    const result = await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })
    expect(result.finish).toEqual({ kind: 'stop' })
    expect(proxy1.requests).toBe(1)
    expect(proxy2.requests).toBe(1)
    expect(server.requests).toHaveLength(2)
  })

  it('AC-5 retries a single rotating gateway over a fresh connection', async () => {
    const proxy = await httpProxy()
    const server = await mockServer([
      { status: 429, body: limitBody },
      { events: textEvents },
    ])
    const ctx = await harness(server.url, { proxies: [proxy.url], maxAttempts: 2 })
    const result = await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })
    expect(result.finish).toEqual({ kind: 'stop' })
    expect(proxy.requests).toBe(2)
    expect(proxy.connections).toBeGreaterThanOrEqual(2)
  })

  it('retries a 402 quota hint but not a 403 without one', async () => {
    const proxy = await httpProxy()
    const server = await mockServer([
      { status: 402, body: '{"error":{"message":"quota exceeded"}}' },
      { events: textEvents },
      { status: 403, body: '{"error":{"message":"forbidden"}}' },
      { events: textEvents },
    ])
    const ctx = await harness(server.url, { proxies: [proxy.url], maxAttempts: 2 })
    const first = await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })
    expect(first.finish).toEqual({ kind: 'stop' })
    const second = await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })
    expect(second.finish).toMatchObject({ kind: 'error', failure: { code: 'AUTH' } })
  })

  it('AC-7 surfaces the limit after maxAttempts without trying again', async () => {
    const proxy = await httpProxy()
    const server = await mockServer([
      { status: 429, body: limitBody },
      { status: 429, body: limitBody },
      { events: textEvents },
    ])
    const ctx = await harness(server.url, { proxies: [proxy.url], maxAttempts: 2 })
    const result = await assemble(ctx, { provider: 'opencode-free', model: 'm', messages: [] })
    expect(result.finish).toMatchObject({ kind: 'error', failure: { code: 'QUOTA' } })
    expect(proxy.requests).toBe(2)
    expect(server.requests).toHaveLength(2)
  })
})
