import { createHash } from 'node:crypto'
import { BlockList, isIPv6 } from 'node:net'

import { Redis } from 'ioredis'

import { logger } from '../../logger'
import { connection } from '../cache'

import {
  ANONYMOUS_LABEL,
  getApiKeyLabel,
  getCachedApiKeyLabel
} from './apiKeyLabel'

const WINDOW_MS = 60 * 1000
const WINDOW_SECONDS = WINDOW_MS / 1000
const REDIS_TIMEOUT_MS = 250
const KEY_PREFIX = 'agents:rl:'
const DEFAULT_ANON_LIMIT = 10
const DEFAULT_KEYED_LIMIT = 60
const DEFAULT_TRUSTED_PROXY_HOPS = 1

export interface RateLimitConfig {
  anonymousLimit: number
  keyedLimit: number
  trustedProxyHops: number
}

function parsePositiveInteger(value: string | undefined): number | undefined {
  if (value == null || !/^\d+$/.test(value.trim())) return undefined
  const parsed = Number(value.trim())
  return parsed > 0 ? parsed : undefined
}

export function parseRateLimitConfig(
  env: Record<string, string | undefined>
): RateLimitConfig {
  return {
    anonymousLimit:
      parsePositiveInteger(env.AGENTS_ANON_LIMIT) ?? DEFAULT_ANON_LIMIT,
    keyedLimit:
      parsePositiveInteger(env.AGENTS_KEYED_LIMIT) ?? DEFAULT_KEYED_LIMIT,
    trustedProxyHops:
      parsePositiveInteger(env.AGENTS_TRUSTED_PROXY_HOPS) ??
      DEFAULT_TRUSTED_PROXY_HOPS
  }
}

let cachedConfig: RateLimitConfig | undefined

export function getRateLimitConfig(): RateLimitConfig {
  cachedConfig ??= parseRateLimitConfig(process.env)
  return cachedConfig
}

export function describeRateLimits(
  config: RateLimitConfig = getRateLimitConfig()
): string {
  return `${config.anonymousLimit}/min per IP. An x-api-key header raises this to ${config.keyedLimit}/min per key.`
}

let client: { redis: Redis; firstConnect: Promise<void> } | undefined

function getRedis(): { redis: Redis; firstConnect: Promise<void> } {
  if (client == null || client.redis.status === 'end') {
    // Without the offline queue, commands fail at once while Redis is down
    // instead of each request waiting out the timeout.
    const redis = new Redis({ ...connection, enableOfflineQueue: false })
    redis.on('error', () => undefined)
    // A new client starts out connecting, so requests wait for its first
    // connect (bounded by the timeout) rather than failing open.
    const firstConnect = new Promise<void>((resolve, reject) => {
      redis.once('ready', resolve)
      redis.once('error', reject)
    })
    firstConnect.catch(() => undefined)
    client = { redis, firstConnect }
  }
  return client
}

async function withTimeout<T>(
  promise: Promise<T>,
  onTimeout: () => void
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout()
      reject(new Error('Redis rate limit timeout'))
    }, REDIS_TIMEOUT_MS)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

async function incrementWindow(key: string): Promise<number> {
  const { redis, firstConnect } = getRedis()
  // A stalled Redis keeps every unanswered transaction queued on the client
  // until the socket closes, so drop the client once it misses the window.
  // That flushes the queue, and the next request creates a fresh client.
  return await withTimeout(countInWindow(redis, firstConnect, key), () =>
    redis.disconnect()
  )
}

async function countInWindow(
  redis: Redis,
  firstConnect: Promise<void>,
  key: string
): Promise<number> {
  // One MULTI so the TTL lands with the count; a lost EXPIRE would leave
  // the key in the shared cache Redis forever.
  if (redis.status !== 'ready') await firstConnect
  const results = await redis
    .multi()
    .incr(key)
    .expire(key, WINDOW_SECONDS)
    .exec()
  if (results == null) throw new Error('Redis rate limit transaction aborted')
  for (const [error] of results) {
    if (error != null) throw error
  }
  const [, count] = results[0]
  if (typeof count !== 'number') {
    throw new Error('Redis rate limit returned a non-numeric count')
  }
  return count
}

export interface RateLimitResult {
  ok: boolean
  status: 200 | 401 | 429
  keyLabel: string
  headers: Record<string, string>
  body?: { error: string; message: string }
}

// https://www.cloudflare.com/ips/
const CLOUDFLARE_RANGES: Array<[string, number, 'ipv4' | 'ipv6']> = [
  ['173.245.48.0', 20, 'ipv4'],
  ['103.21.244.0', 22, 'ipv4'],
  ['103.22.200.0', 22, 'ipv4'],
  ['103.31.4.0', 22, 'ipv4'],
  ['141.101.64.0', 18, 'ipv4'],
  ['108.162.192.0', 18, 'ipv4'],
  ['190.93.240.0', 20, 'ipv4'],
  ['188.114.96.0', 20, 'ipv4'],
  ['197.234.240.0', 22, 'ipv4'],
  ['198.41.128.0', 17, 'ipv4'],
  ['162.158.0.0', 15, 'ipv4'],
  ['104.16.0.0', 13, 'ipv4'],
  ['104.24.0.0', 14, 'ipv4'],
  ['172.64.0.0', 13, 'ipv4'],
  ['131.0.72.0', 22, 'ipv4'],
  ['2400:cb00::', 32, 'ipv6'],
  ['2606:4700::', 32, 'ipv6'],
  ['2803:f800::', 32, 'ipv6'],
  ['2405:b500::', 32, 'ipv6'],
  ['2405:8100::', 32, 'ipv6'],
  ['2a06:98c0::', 29, 'ipv6'],
  ['2c0f:f248::', 32, 'ipv6']
]

const cloudflareEdges = new BlockList()
for (const [network, prefix, type] of CLOUDFLARE_RANGES) {
  cloudflareEdges.addSubnet(network, prefix, type)
}

function isCloudflareEdge(ip: string): boolean {
  try {
    return cloudflareEdges.check(ip, isIPv6(ip) ? 'ipv6' : 'ipv4')
  } catch {
    return false
  }
}

function clientIp(request: Request, trustedProxyHops: number): string {
  // The ALB appends its peer address; earlier entries are client-supplied.
  // When that peer is a Cloudflare edge, the entry before it is the client
  // Cloudflare saw, so key on that instead of sharing one bucket per edge.
  const forwarded = request.headers
    .get('x-forwarded-for')
    ?.split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (forwarded == null || forwarded.length === 0) return 'unknown'
  const index = Math.max(0, forwarded.length - trustedProxyHops)
  const peer = forwarded[index]
  if (index > 0 && isCloudflareEdge(peer)) return forwarded[index - 1]
  return peer
}

export function checkApiKey(request: Request): RateLimitResult | undefined {
  if (!new URL(request.url).searchParams.has('apiKey')) return undefined
  return {
    ok: false,
    status: 401,
    keyLabel: ANONYMOUS_LABEL,
    headers: {},
    body: {
      error: 'invalid_api_key',
      message:
        'API keys are not accepted in the query string. Send the key in the x-api-key header instead.'
    }
  }
}

async function countHit(key: string): Promise<number> {
  try {
    return await incrementWindow(key)
  } catch (error) {
    logger.warn({ error }, 'Agents rate limit unavailable, allowing request')
    return 0
  }
}

function secondsUntil(resetAt: number): number {
  return Math.max(0, Math.ceil((resetAt - Date.now()) / 1000))
}

export async function checkRateLimit(
  request: Request,
  config: RateLimitConfig = getRateLimitConfig()
): Promise<RateLimitResult> {
  const rejected = checkApiKey(request)
  if (rejected != null) return rejected

  const apiKey = request.headers.get('x-api-key')
  const windowIndex = Math.floor(Date.now() / WINDOW_MS)
  const resetAt = (windowIndex + 1) * WINDOW_MS
  const ipKey = `${KEY_PREFIX}${ANONYMOUS_LABEL}:${clientIp(request, config.trustedProxyHops)}:${windowIndex}`

  const cachedLabel = apiKey ? getCachedApiKeyLabel(apiKey) : ANONYMOUS_LABEL
  let keyLabel = cachedLabel ?? ANONYMOUS_LABEL
  let ipCount: number | undefined
  if (apiKey && cachedLabel == null) {
    // An uncached key counts against its IP before the gateway lookup, so a
    // caller over the per-IP limit cannot send fresh keys to the gateway.
    ipCount = await countHit(ipKey)
    keyLabel =
      ipCount > config.anonymousLimit
        ? ANONYMOUS_LABEL
        : await getApiKeyLabel(apiKey)
  }
  const keyed = apiKey != null && keyLabel !== ANONYMOUS_LABEL
  const limit = keyed ? config.keyedLimit : config.anonymousLimit

  const count = keyed
    ? await countHit(
        `${KEY_PREFIX}key:${createHash('sha256').update(apiKey).digest('hex').slice(0, 16)}:${windowIndex}`
      )
    : (ipCount ?? (await countHit(ipKey)))

  const remaining = Math.max(0, limit - count)
  const resetSeconds = secondsUntil(resetAt)
  const headers: Record<string, string> = {
    'RateLimit-Limit': String(limit),
    'RateLimit-Remaining': String(remaining),
    'RateLimit-Reset': String(resetSeconds),
    'RateLimit-Policy': `${limit};w=60`
  }

  if (count > limit) {
    return {
      ok: false,
      status: 429,
      keyLabel,
      headers: { ...headers, 'Retry-After': String(resetSeconds) },
      body: {
        error: 'rate_limited',
        message: `Limit is ${limit} requests per minute. Retry in ${resetSeconds}s.`
      }
    }
  }

  return { ok: true, status: 200, keyLabel, headers }
}

export const EXPOSED_HEADERS =
  'RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, RateLimit-Policy, Retry-After'
