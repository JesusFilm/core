export const DEMO_API_KEY = 'demo'

const WINDOW_MS = 60 * 1000

const PLANS = new Map<string, { limit: number }>([
  ['anonymous', { limit: 10 }],
  [DEMO_API_KEY, { limit: 60 }]
])

const MAX_BUCKETS = 10_000

// Counted in process memory, so each ECS task enforces its own limit and the
// effective limit across the service scales with the task count.
// Buckets are kept in resetAt order (a reset bucket is re-inserted at the end),
// so expired ones are always at the front of the map.
const buckets = new Map<string, { count: number; resetAt: number }>()

function sweepExpired(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt > now && buckets.size < MAX_BUCKETS) return
    buckets.delete(key)
  }
}

export interface RateLimitResult {
  ok: boolean
  status: 200 | 401 | 429
  headers: Record<string, string>
  body?: { error: string; message: string }
}

function clientIp(request: Request): string {
  // The ALB appends the real peer address; earlier entries are client-supplied.
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')
  return (
    forwarded?.[forwarded.length - 1]?.trim() ??
    request.headers.get('x-real-ip') ??
    'local'
  )
}

export function checkRateLimit(request: Request): RateLimitResult {
  const url = new URL(request.url)
  const apiKey =
    request.headers.get('x-api-key') ?? url.searchParams.get('apiKey')

  if (apiKey != null && apiKey !== '' && !PLANS.has(apiKey)) {
    return {
      ok: false,
      status: 401,
      headers: {},
      body: {
        error: 'invalid_api_key',
        message: `Unknown API key. Send "x-api-key: ${DEMO_API_KEY}" or no key at all.`
      }
    }
  }

  const plan = apiKey != null && apiKey !== '' ? apiKey : 'anonymous'
  const limit = PLANS.get(plan)?.limit ?? 0
  const bucketKey = `${plan}:${clientIp(request)}`
  const now = Date.now()
  sweepExpired(now)
  let bucket = buckets.get(bucketKey)
  if (bucket == null || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + WINDOW_MS }
    buckets.delete(bucketKey)
    buckets.set(bucketKey, bucket)
  }
  bucket.count += 1

  const remaining = Math.max(0, limit - bucket.count)
  const resetSeconds = Math.ceil((bucket.resetAt - now) / 1000)
  const headers: Record<string, string> = {
    'RateLimit-Limit': String(limit),
    'RateLimit-Remaining': String(remaining),
    'RateLimit-Reset': String(resetSeconds),
    'RateLimit-Policy': `${limit};w=60`
  }

  if (bucket.count > limit) {
    return {
      ok: false,
      status: 429,
      headers: { ...headers, 'Retry-After': String(resetSeconds) },
      body: {
        error: 'rate_limited',
        message: `Limit is ${limit} requests per minute. Retry in ${resetSeconds}s.`
      }
    }
  }

  return { ok: true, status: 200, headers }
}

export const EXPOSED_HEADERS =
  'RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, RateLimit-Policy, Retry-After'
