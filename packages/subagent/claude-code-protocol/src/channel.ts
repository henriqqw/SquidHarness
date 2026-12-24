/**
 * Async-iterable input channel for multi-turn Claude Code sessions.
 * The SDK's `query()` consumes from this iterable, sending each message
 * as a new user turn to the Claude Code subprocess.
 *
 * @module @squidharness/squid-claude-code-protocol/channel
 */

import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'

interface Waiter {
  resolve(value: IteratorResult<SDKUserMessage>): void
}

/**
 * Unbounded async queue that feeds user messages to the SDK's
 * `AsyncIterable<SDKUserMessage>` prompt parameter.
 *
 * Push messages with `push()`, close with `close()`. The SDK pulls
 * them one at a time through the async iterator protocol.
 */
export class InputChannel implements AsyncIterable<SDKUserMessage> {
  private readonly queue: SDKUserMessage[] = []
  private waiter: Waiter | undefined
  private closed = false

  push(message: SDKUserMessage): void {
    if (this.closed) {
      throw new Error('claude-code-protocol: input channel is closed')
    }
    if (this.waiter !== undefined) {
      const w = this.waiter
      this.waiter = undefined
      w.resolve({ value: message, done: false })
    } else {
      this.queue.push(message)
    }
  }

  close(): void {
    this.closed = true
    if (this.waiter !== undefined) {
      const w = this.waiter
      this.waiter = undefined
      w.resolve({ value: undefined as unknown as SDKUserMessage, done: true })
    }
  }

  get isClosed(): boolean {
    return this.closed
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: (): Promise<IteratorResult<SDKUserMessage>> => {
        const queued = this.queue.shift()
        if (queued !== undefined) {
          return Promise.resolve({ value: queued, done: false })
        }
        if (this.closed) {
          return Promise.resolve({ value: undefined as unknown as SDKUserMessage, done: true })
        }
        return new Promise<IteratorResult<SDKUserMessage>>((resolve) => {
          this.waiter = { resolve }
        })
      },
    }
  }
}
