export const DEMO_API_KEY = 'demo'

const WINDOW_MS = 60 * 1000

const PLANS: Record<string, { limit: number }> = {
  anonymous: { limit: 10 },
  [DEMO_API_KEY]: { limit: 60 }
}

const SWEEP_THRESHOLD = 10_000

const buckets = new Map<string, { count: number; resetAt: number }>()

function sweepExpired(now: number): void {
  if (buckets.size < SWEEP_THRESHOLD) return
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
  }
}

export interface RateLimitResult {
  ok: boolean
  status: 200 | 401 | 429
  headers: Record<string, string>
  body?: { error: string; message: string }
}

function clientIp(request: Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    request.headers.get('x-real-ip') ??
    'local'
  )
}

export function checkRateLimit(request: Request): RateLimitResult {
  const url = new URL(request.url)
  const apiKey =
    request.headers.get('x-api-key') ?? url.searchParams.get('apiKey')

  if (apiKey != null && apiKey !== '' && PLANS[apiKey] == null) {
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
  const { limit } = PLANS[plan]
  const bucketKey = `${plan}:${clientIp(request)}`
  const now = Date.now()
  sweepExpired(now)
  let bucket = buckets.get(bucketKey)
  if (bucket == null || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + WINDOW_MS }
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

export function withHeaders(
  response: Response,
  headers: Record<string, string>
): Response {
  for (const [name, value] of Object.entries(headers)) {
    response.headers.set(name, value)
  }
  return response
}

export function rejection(result: RateLimitResult): Response {
  return Response.json(result.body, {
    status: result.status,
    headers: result.headers
  })
}

export const EXPOSED_HEADERS =
  'RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, RateLimit-Policy, Retry-After'
