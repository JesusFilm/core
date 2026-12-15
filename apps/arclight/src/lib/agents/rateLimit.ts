import { BlockList, isIPv6 } from 'node:net'

import { Redis } from 'ioredis'

import { logger } from '../../logger'
import { connection } from '../cache'

import { LLMS_TXT_PATH } from './llmsTxt'

export const DEMO_API_KEY = 'demo'
export const ANONYMOUS_LIMIT = 10
export const DEMO_LIMIT = 60

const WINDOW_MS = 60 * 1000
const WINDOW_SECONDS = WINDOW_MS / 1000
const REDIS_TIMEOUT_MS = 250
const KEY_PREFIX = 'agents:rl:'

const PLANS = new Map<string, { limit: number }>([
  ['anonymous', { limit: ANONYMOUS_LIMIT }],
  [DEMO_API_KEY, { limit: DEMO_LIMIT }]
])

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

function clientIp(request: Request): string {
  // The ALB appends its peer address; earlier entries are client-supplied.
  // When that peer is a Cloudflare edge, the entry before it is the client
  // Cloudflare saw, so key on that instead of sharing one bucket per edge.
  const forwarded = request.headers
    .get('x-forwarded-for')
    ?.split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (forwarded == null || forwarded.length === 0) {
    return request.headers.get('x-real-ip') ?? 'local'
  }
  const peer = forwarded[forwarded.length - 1]
  if (forwarded.length > 1 && isCloudflareEdge(peer)) {
    return forwarded[forwarded.length - 2]
  }
  return peer
}

function apiKeyOf(request: Request): string | null {
  const apiKey =
    request.headers.get('x-api-key') ??
    new URL(request.url).searchParams.get('apiKey')
  return apiKey === '' ? null : apiKey
}

export function checkApiKey(request: Request): RateLimitResult | undefined {
  const apiKey = apiKeyOf(request)
  if (apiKey == null || PLANS.has(apiKey)) return undefined
  return {
    ok: false,
    status: 401,
    headers: {},
    body: {
      error: 'invalid_api_key',
      message: `Unknown API key. Send "x-api-key: ${DEMO_API_KEY}" for ${DEMO_LIMIT} requests per minute, or no key at all for ${ANONYMOUS_LIMIT}. Docs: ${LLMS_TXT_PATH}`
    }
  }
}

function rateLimitedMessage(
  plan: string,
  limit: number,
  resetSeconds: number
): string {
  const retry = `Retry in ${resetSeconds}s.`
  if (plan === 'anonymous') {
    return `Limit is ${limit} requests per minute per IP without a key. Send the header "x-api-key: ${DEMO_API_KEY}" for ${DEMO_LIMIT} per minute. ${retry} Docs: ${LLMS_TXT_PATH}`
  }
  return `Limit is ${limit} requests per minute per IP for this key. ${retry} Docs: ${LLMS_TXT_PATH}`
}

export async function checkRateLimit(
  request: Request
): Promise<RateLimitResult> {
  const rejected = checkApiKey(request)
  if (rejected != null) return rejected

  const plan = apiKeyOf(request) ?? 'anonymous'
  const limit = PLANS.get(plan)?.limit ?? 0
  const windowIndex = Math.floor(Date.now() / WINDOW_MS)
  const resetAt = (windowIndex + 1) * WINDOW_MS
  const key = `${KEY_PREFIX}${plan}:${clientIp(request)}:${windowIndex}`
  let count: number
  try {
    count = await incrementWindow(key)
  } catch (error) {
    logger.warn({ error }, 'Agents rate limit unavailable, allowing request')
    count = 0
  }

  const remaining = Math.max(0, limit - count)
  // Measured after the Redis wait, so a slow reply does not overstate it.
  const resetSeconds = Math.max(0, Math.ceil((resetAt - Date.now()) / 1000))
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
      headers: { ...headers, 'Retry-After': String(resetSeconds) },
      body: {
        error: 'rate_limited',
        message: rateLimitedMessage(plan, limit, resetSeconds)
      }
    }
  }

  return { ok: true, status: 200, headers }
}

export const EXPOSED_HEADERS =
  'RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, RateLimit-Policy, Retry-After'
