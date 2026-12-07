import { BlockList, isIPv6 } from 'node:net'

import { Redis } from 'ioredis'

import { logger } from '../../logger'
import { connection } from '../cache'

const WINDOW_MS = 60 * 1000
const WINDOW_SECONDS = WINDOW_MS / 1000
const REDIS_TIMEOUT_MS = 250
const KEY_PREFIX = 'agents:rl:'
const ANONYMOUS_LABEL = 'anonymous'
const DEFAULT_ANON_LIMIT = 10
const DEFAULT_TRUSTED_PROXY_HOPS = 1

export interface ApiKeyPlan {
  label: string
  limit: number
}

export interface RateLimitConfig {
  apiKeys: Map<string, ApiKeyPlan>
  anonymousLimit: number
  trustedProxyHops: number
}

function parsePositiveInteger(value: string | undefined): number | undefined {
  if (value == null || !/^\d+$/.test(value.trim())) return undefined
  const parsed = Number(value.trim())
  return parsed > 0 ? parsed : undefined
}

export function parseApiKeys(raw: string | undefined): Map<string, ApiKeyPlan> {
  const apiKeys = new Map<string, ApiKeyPlan>()
  const labels = new Set<string>()
  const entries = (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  entries.forEach((entry, index) => {
    const parts = entry.split(':').map((part) => part.trim())
    const [label, key, limitText] = parts
    const limit = parsePositiveInteger(limitText)
    if (
      parts.length !== 3 ||
      label === '' ||
      label === ANONYMOUS_LABEL ||
      key === '' ||
      limit == null
    ) {
      logger.warn(
        { entry: index + 1 },
        'Ignoring malformed AGENTS_API_KEYS entry, expected label:key:limitPerMinute'
      )
      return
    }
    // Redis buckets are keyed by label, so a repeated label would share one
    // counter across keys with different limits.
    if (labels.has(label) || apiKeys.has(key)) {
      logger.warn(
        { entry: index + 1 },
        'Ignoring duplicate AGENTS_API_KEYS label or key'
      )
      return
    }
    labels.add(label)
    apiKeys.set(key, { label, limit })
  })
  return apiKeys
}

export function parseRateLimitConfig(
  env: Record<string, string | undefined>
): RateLimitConfig {
  // Fail closed: a missing Doppler entry must not ship a guessable key.
  if (env.AGENTS_API_KEYS == null && env.NODE_ENV === 'production') {
    logger.warn('AGENTS_API_KEYS is unset, no tester keys are accepted')
  }
  return {
    apiKeys: parseApiKeys(env.AGENTS_API_KEYS),
    anonymousLimit:
      parsePositiveInteger(env.AGENTS_ANON_LIMIT) ?? DEFAULT_ANON_LIMIT,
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
  const anonymous = `Without a key ${config.anonymousLimit}/min per IP.`
  const keyLimits = [...config.apiKeys.values()].map(({ limit }) => limit)
  if (keyLimits.length === 0) return anonymous
  return `${anonymous} Testers may send an x-api-key header for up to ${Math.max(...keyLimits)}/min per IP.`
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

function invalidApiKey(message: string): RateLimitResult {
  return {
    ok: false,
    status: 401,
    keyLabel: ANONYMOUS_LABEL,
    headers: {},
    body: { error: 'invalid_api_key', message }
  }
}

async function countHit(key: string, keyLabel: string): Promise<number> {
  try {
    return await incrementWindow(key)
  } catch (error) {
    logger.warn(
      { error, keyLabel },
      'Agents rate limit unavailable, allowing request'
    )
    return 0
  }
}

function secondsUntil(resetAt: number): number {
  return Math.max(0, Math.ceil((resetAt - Date.now()) / 1000))
}

function rateLimited(
  limit: number,
  keyLabel: string,
  headers: Record<string, string>,
  resetSeconds: number
): RateLimitResult {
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

export async function checkRateLimit(
  request: Request,
  config: RateLimitConfig = getRateLimitConfig()
): Promise<RateLimitResult> {
  if (new URL(request.url).searchParams.has('apiKey')) {
    return invalidApiKey(
      'API keys are not accepted in the query string. Send the key in the x-api-key header instead.'
    )
  }

  const ip = clientIp(request, config.trustedProxyHops)
  const windowIndex = Math.floor(Date.now() / WINDOW_MS)
  const resetAt = (windowIndex + 1) * WINDOW_MS
  const bucketKey = (keyLabel: string): string =>
    `${KEY_PREFIX}${keyLabel}:${ip}:${windowIndex}`

  const apiKey = request.headers.get('x-api-key')
  const plan =
    apiKey == null || apiKey === '' ? undefined : config.apiKeys.get(apiKey)
  if (apiKey != null && apiKey !== '' && plan == null) {
    // Unknown keys spend the anonymous allowance, so tester keys cannot be
    // guessed faster than an anonymous caller may query.
    const count = await countHit(bucketKey(ANONYMOUS_LABEL), ANONYMOUS_LABEL)
    if (count > config.anonymousLimit) {
      return rateLimited(
        config.anonymousLimit,
        ANONYMOUS_LABEL,
        {},
        secondsUntil(resetAt)
      )
    }
    return invalidApiKey(
      'Unknown API key. Send a valid x-api-key header or no key at all.'
    )
  }

  const keyLabel = plan?.label ?? ANONYMOUS_LABEL
  const limit = plan?.limit ?? config.anonymousLimit
  const count = await countHit(bucketKey(keyLabel), keyLabel)

  const remaining = Math.max(0, limit - count)
  // Measured after the Redis wait, so a slow reply does not overstate it.
  const resetSeconds = secondsUntil(resetAt)
  const headers: Record<string, string> = {
    'RateLimit-Limit': String(limit),
    'RateLimit-Remaining': String(remaining),
    'RateLimit-Reset': String(resetSeconds),
    'RateLimit-Policy': `${limit};w=60`
  }

  if (count > limit) return rateLimited(limit, keyLabel, headers, resetSeconds)

  return { ok: true, status: 200, keyLabel, headers }
}

export const EXPOSED_HEADERS =
  'RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, RateLimit-Policy, Retry-After'
