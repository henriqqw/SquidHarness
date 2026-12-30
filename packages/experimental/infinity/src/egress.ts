/**
 * Egress IP lookup and network-block comparison for Infinity rotations.
 * @module @squidharness/squid-experimental-infinity/egress
 */

import { request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect as tlsConnect } from 'node:tls'
import type { Socket } from 'node:net'
import { InfinityFailure } from './errors.ts'

const MAX_BODY_BYTES = 64 * 1024

/**
 * Test whether a string is a dotted IPv4 address.
 * @param value - candidate.
 * @returns true for a valid IPv4 literal.
 */
export function isIPv4(value: string): boolean {
  const parts = value.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false
    const number = Number(part)
    return number >= 0 && number <= 255
  })
}

/** Parse an IPv6 address into eight 16-bit groups. */
function parseIPv6(value: string): number[] | null {
  const zoneIndex = value.indexOf('%')
  const address = zoneIndex < 0 ? value : value.slice(0, zoneIndex)
  const halves = address.split('::')
  if (halves.length > 2) return null
  const parseGroups = (part: string): number[] | null => {
    if (part === '') return []
    const groups: number[] = []
    for (const group of part.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null
      groups.push(Number.parseInt(group, 16))
    }
    return groups
  }
  const left = parseGroups(halves[0] ?? '')
  const right = halves.length === 2 ? parseGroups(halves[1] ?? '') : []
  if (left === null || right === null) return null
  if (halves.length === 1 && left.length !== 8) return null
  if (left.length + right.length >= 8 && halves.length === 2) return null
  const missing = 8 - left.length - right.length
  return [...left, ...Array.from({ length: missing }, () => 0), ...right]
}

/** Whether two addresses share the configured network prefix. */
function sameNetwork(oldIp: string, newIp: string, prefixV4: number, prefixV6: number): boolean {
  if (isIPv4(oldIp) && isIPv4(newIp)) {
    const toInt = (ip: string): number => ip.split('.').reduce((acc, part) => ((acc << 8) | Number(part)) >>> 0, 0)
    const mask = prefixV4 === 0 ? 0 : (0xffffffff << (32 - prefixV4)) >>> 0
    return (toInt(oldIp) & mask) === (toInt(newIp) & mask)
  }
  const oldGroups = parseIPv6(oldIp)
  const newGroups = parseIPv6(newIp)
  if (oldGroups === null || newGroups === null) return false
  const toBig = (groups: number[]): bigint => groups.reduce((acc, group) => (acc << 16n) | BigInt(group), 0n)
  if (prefixV6 <= 0) return true
  if (prefixV6 >= 128) return toBig(oldGroups) === toBig(newGroups)
  const shift = BigInt(128 - prefixV6)
  return (toBig(oldGroups) >> shift) === (toBig(newGroups) >> shift)
}

/**
 * Whether a candidate egress IP is rejected because it equals the old IP or
 * remains inside the old network block.
 * @param oldIp - previous egress IP.
 * @param newIp - candidate egress IP.
 * @param prefixV4 - IPv4 network prefix length.
 * @param prefixV6 - IPv6 network prefix length.
 * @returns true when the candidate is not a new network identity.
 */
export function isSameEgressBlock(
  oldIp: string,
  newIp: string,
  prefixV4: number,
  prefixV6: number,
): boolean {
  if (oldIp === newIp) return true
  return sameNetwork(oldIp, newIp, prefixV4, prefixV6)
}

/**
 * Extract an IP address from JSON `{ip}`, Cloudflare trace text, or plain text.
 * @param text - response body.
 * @returns the IP address, or null.
 */
export function parseEgressIp(text: string): string | null {
  const trimmed = text.trim()
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (typeof parsed === 'object' && parsed !== null && 'ip' in parsed && typeof parsed.ip === 'string') {
      const candidate = parsed.ip.trim()
      if (isIPv4(candidate) || parseIPv6(candidate) !== null) return candidate
    }
  } catch (error) {
    // Plain-text and trace responses are expected; malformed JSON falls through.
    if (!(error instanceof SyntaxError)) throw error
  }
  for (const line of trimmed.split(/\r?\n/)) {
    const match = /^ip=(.+)$/.exec(line.trim())
    if (match !== null) {
      const candidate = (match[1] ?? '').trim()
      if (isIPv4(candidate) || parseIPv6(candidate) !== null) return candidate
    }
  }
  const token = trimmed.split(/\s+/)[0] ?? ''
  if (isIPv4(token) || parseIPv6(token) !== null) return token
  return null
}

/**
 * Fetch a text body, optionally through an HTTP proxy. Direct fetches use the
 * runtime's global `fetch`; proxied fetches use the proxy's CONNECT tunnel.
 * @param url - absolute URL.
 * @param options - proxy URL, deadline, and cancellation.
 * @returns the response text.
 */
export async function fetchText(
  url: string,
  options: { proxy: string | undefined; timeoutMs: number; signal?: AbortSignal },
): Promise<string> {
  const timeoutSignal = AbortSignal.timeout(Math.max(1, options.timeoutMs))
  const signal = options.signal === undefined ? timeoutSignal : AbortSignal.any([options.signal, timeoutSignal])
  if (options.proxy === undefined) {
    const response = await fetch(url, { signal, headers: { accept: 'application/json, text/plain' } })
    if (!response.ok) throw new InfinityFailure('EGRESS_HTTP', `Egress check returned HTTP ${String(response.status)}.`)
    return (await response.text()).slice(0, MAX_BODY_BYTES)
  }
  return fetchThroughProxy(url, options.proxy, signal)
}

/** Fetch one URL through an HTTP proxy, supporting plain HTTP and TLS CONNECT. */
async function fetchThroughProxy(url: string, proxyUrl: string, signal: AbortSignal): Promise<string> {
  const target = new URL(url)
  const proxy = new URL(proxyUrl)
  if (proxy.protocol !== 'http:') {
    throw new InfinityFailure('EGRESS_PROXY', `Unsupported proxy protocol '${proxy.protocol}'.`)
  }
  const proxyHost = proxy.hostname
  const proxyPort = proxy.port === '' ? 80 : Number(proxy.port)
  const targetPort = target.port === '' ? (target.protocol === 'https:' ? 443 : 80) : Number(target.port)
  signal.throwIfAborted()
  if (target.protocol === 'http:') {
    return requestBody({
      host: proxyHost,
      port: proxyPort,
      method: 'GET',
      path: target.href,
      headers: { host: target.host, accept: 'application/json, text/plain' },
    }, signal)
  }
  const socket = await openTunnel(proxyHost, proxyPort, target.hostname, targetPort, signal)
  const tls = tlsConnect({ socket, servername: target.hostname })
  await new Promise<void>((resolvePromise, reject) => {
    tls.once('secureConnect', () => { resolvePromise() })
    tls.once('error', reject)
    signal.addEventListener('abort', () => { reject(signal.reason) }, { once: true })
  })
  return requestBody({
    host: target.hostname,
    port: targetPort,
    method: 'GET',
    path: `${target.pathname}${target.search}`,
    headers: { host: target.host, accept: 'application/json, text/plain' },
    createConnection: () => tls,
  }, signal)
}

/** Open an HTTP CONNECT tunnel through the WARP proxy. */
function openTunnel(proxyHost: string, proxyPort: number, host: string, port: number, signal: AbortSignal): Promise<Socket> {
  return new Promise((resolvePromise, reject) => {
    const request = httpRequest({
      host: proxyHost,
      port: proxyPort,
      method: 'CONNECT',
      path: `${host}:${String(port)}`,
      headers: { host: `${host}:${String(port)}` },
    })
    request.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200) {
        socket.destroy()
        reject(new InfinityFailure('EGRESS_PROXY', `WARP proxy refused CONNECT with HTTP ${String(response.statusCode)}.`))
        return
      }
      if (head.length > 0) socket.unshift(head)
      resolvePromise(socket)
    })
    request.once('error', (error) => {
      reject(new InfinityFailure('EGRESS_PROXY', `WARP proxy is unreachable: ${error.message}`, { cause: error }))
    })
    signal.addEventListener('abort', () => {
      request.destroy()
      reject(signal.reason instanceof Error ? signal.reason : new InfinityFailure('EGRESS_TIMEOUT', 'Egress check timed out.'))
    }, { once: true })
    request.end()
  })
}

/** Issue one GET request and collect a bounded body. */
function requestBody(options: RequestOptions, signal: AbortSignal): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const request = httpsOrHttp(options, (response) => {
      if (response.statusCode === undefined || response.statusCode < 200 || response.statusCode >= 300) {
        response.resume()
        reject(new InfinityFailure('EGRESS_HTTP', `Egress check returned HTTP ${String(response.statusCode)}.`))
        return
      }
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => {
        if (body.length < MAX_BODY_BYTES) body += chunk.slice(0, MAX_BODY_BYTES - body.length)
      })
      response.on('end', () => { resolvePromise(body) })
      response.on('error', reject)
    })
    request.once('error', (error) => {
      reject(new InfinityFailure('EGRESS_UNREACHABLE', `Egress lookup failed: ${error.message}`, { cause: error }))
    })
    signal.addEventListener('abort', () => { request.destroy() }, { once: true })
    request.end()
  })
}

/** Choose the request implementation for a URL without relying on agent type details. */
function httpsOrHttp(
  options: RequestOptions,
  listener: (response: IncomingMessage) => void,
): ClientRequest {
  const isTls = (options as { createConnection?: unknown }).createConnection !== undefined
  return isTls ? httpsRequest(options, listener) : httpRequest(options, listener)
}
