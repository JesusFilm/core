import { DEMO_API_KEY, checkRateLimit } from './rateLimit'

function request(ip: string, apiKey?: string): Request {
  const headers: Record<string, string> = { 'x-forwarded-for': ip }
  if (apiKey != null) headers['x-api-key'] = apiKey
  return new Request('https://example.com/agents/v1/search', { headers })
}

describe('checkRateLimit', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects an unknown api key', () => {
    const result = checkRateLimit(request('10.0.0.1', 'nope'))
    expect(result.status).toBe(401)
    expect(result.body?.error).toBe('invalid_api_key')
  })

  it('rejects a key that only matches an inherited property', () => {
    expect(checkRateLimit(request('10.0.0.8', 'constructor')).status).toBe(401)
  })

  it('limits anonymous callers to 10 a minute per IP', () => {
    for (let i = 0; i < 10; i++) {
      expect(checkRateLimit(request('10.0.0.2')).ok).toBe(true)
    }
    const limited = checkRateLimit(request('10.0.0.2'))
    expect(limited.status).toBe(429)
    expect(limited.headers['Retry-After']).toBe('60')
    expect(checkRateLimit(request('10.0.0.3')).ok).toBe(true)
  })

  it('buckets demo key callers per IP', () => {
    for (let i = 0; i < 60; i++) {
      checkRateLimit(request('10.0.0.4', DEMO_API_KEY))
    }
    expect(checkRateLimit(request('10.0.0.4', DEMO_API_KEY)).status).toBe(429)
    expect(checkRateLimit(request('10.0.0.5', DEMO_API_KEY)).ok).toBe(true)
  })

  it('keys on the right-most forwarded address, which the proxy appends', () => {
    for (let i = 0; i < 10; i++) {
      checkRateLimit(request(`198.51.100.${i}, 10.0.0.7`))
    }
    expect(checkRateLimit(request('203.0.113.1, 10.0.0.7')).status).toBe(429)
  })

  it('keys on the client Cloudflare saw when the proxy peer is a Cloudflare edge', () => {
    for (let i = 0; i < 10; i++) {
      checkRateLimit(request('203.0.113.20, 162.158.1.1'))
    }
    expect(checkRateLimit(request('203.0.113.20, 162.158.1.1')).status).toBe(
      429
    )
    expect(checkRateLimit(request('203.0.113.21, 162.158.1.1')).ok).toBe(true)
    expect(checkRateLimit(request('203.0.113.22, 2606:4700::1')).ok).toBe(true)
  })

  it('ignores a spoofed client entry when the peer is not a Cloudflare edge', () => {
    for (let i = 0; i < 10; i++) {
      checkRateLimit(request(`203.0.113.${100 + i}, 198.51.100.50`))
    }
    expect(checkRateLimit(request('203.0.113.200, 198.51.100.50')).status).toBe(
      429
    )
  })

  it('neither spends nor refuses when not charging, but still checks the key', () => {
    for (let i = 0; i < 10; i++) checkRateLimit(request('10.0.0.9'))
    const free = checkRateLimit(request('10.0.0.9'), { charge: false })
    expect(free.ok).toBe(true)
    expect(free.headers['RateLimit-Remaining']).toBe('0')
    expect(checkRateLimit(request('10.0.0.9')).status).toBe(429)
    expect(
      checkRateLimit(request('10.0.0.10', 'nope'), { charge: false }).status
    ).toBe(401)
  })

  it('resets after the window', () => {
    for (let i = 0; i < 11; i++) checkRateLimit(request('10.0.0.6'))
    vi.advanceTimersByTime(60_000)
    expect(checkRateLimit(request('10.0.0.6')).ok).toBe(true)
  })
})
