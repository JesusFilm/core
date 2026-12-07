import { EventEmitter } from 'node:events'

import { logger } from '../../logger'

import {
  checkRateLimit,
  describeRateLimits,
  parseApiKeys,
  parseRateLimitConfig
} from './rateLimit'

type ExecResult = Array<[Error | null, unknown]>

interface MockRedis extends EventEmitter {
  status: string
}

const { store, redisOptions, redisClients, initialStatus, incr, expire, exec } =
  vi.hoisted(() => {
    const store = new Map<string, number>()
    return {
      store,
      redisOptions: [] as unknown[],
      redisClients: [] as MockRedis[],
      initialStatus: { value: 'ready' },
      incr: vi.fn((key: string) => {
        const count = (store.get(key) ?? 0) + 1
        store.set(key, count)
        return count
      }),
      expire: vi.fn((_key: string, _seconds: number): number => 1),
      exec: vi.fn(
        async (results: ExecResult): Promise<ExecResult | null> => results
      )
    }
  })

vi.mock('ioredis', async () => {
  const { EventEmitter } =
    await vi.importActual<typeof import('node:events')>('node:events')
  return {
    Redis: class extends EventEmitter {
      status = initialStatus.value
      constructor(options: unknown) {
        super()
        redisOptions.push(options)
        redisClients.push(this)
      }

      disconnect() {
        this.status = 'end'
      }

      multi() {
        const queued: Array<() => unknown> = []
        const chain = {
          incr(key: string) {
            queued.push(() => incr(key))
            return chain
          },
          expire(key: string, seconds: number) {
            queued.push(() => expire(key, seconds))
            return chain
          },
          exec: async () => {
            // ioredis rejects at once when not ready and the offline queue is off
            if (this.status !== 'ready') {
              throw new Error("Stream isn't writeable")
            }
            return await exec(
              queued.map((run): [Error | null, unknown] => {
                try {
                  return [null, run()]
                } catch (error) {
                  return [error as Error, null]
                }
              })
            )
          }
        }
        return chain
      }
    }
  }
})

vi.mock('../../logger', () => {
  const mockLogger = {
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => mockLogger
  }
  return { logger: mockLogger }
})

function request(ip: string, apiKey?: string): Request {
  const headers: Record<string, string> = { 'x-forwarded-for': ip }
  if (apiKey != null) headers['x-api-key'] = apiKey
  return new Request('https://example.com/agents/v1/search', { headers })
}

async function hit(ip: string, apiKey?: string) {
  return await checkRateLimit(
    request(ip, apiKey),
    parseRateLimitConfig({ AGENTS_API_KEYS: 'demo:demo:60' })
  )
}

describe('parseRateLimitConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('defaults to no keys, 10 anonymous and one proxy hop when unset', () => {
    expect(parseRateLimitConfig({})).toEqual({
      apiKeys: new Map(),
      anonymousLimit: 10,
      trustedProxyHops: 1
    })
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('warns when the keys env var is unset in production', () => {
    expect(parseRateLimitConfig({ NODE_ENV: 'production' }).apiKeys.size).toBe(
      0
    )
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('reads keys, the anonymous limit and proxy hops from the env', () => {
    expect(
      parseRateLimitConfig({
        AGENTS_API_KEYS: 'alice:k-alice:120, bob:k-bob:30',
        AGENTS_ANON_LIMIT: '5',
        AGENTS_TRUSTED_PROXY_HOPS: '2'
      })
    ).toEqual({
      apiKeys: new Map([
        ['k-alice', { label: 'alice', limit: 120 }],
        ['k-bob', { label: 'bob', limit: 30 }]
      ]),
      anonymousLimit: 5,
      trustedProxyHops: 2
    })
  })

  it('ignores malformed entries with a warning that omits the key', () => {
    const apiKeys = parseApiKeys(
      'good:k-good:60,nolimit:k-secret,bad:k-secret:abc,:k-secret:10,anonymous:k-secret:10'
    )
    expect(apiKeys).toEqual(new Map([['k-good', { label: 'good', limit: 60 }]]))
    expect(logger.warn).toHaveBeenCalledTimes(4)
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      'k-secret'
    )
  })

  it('keeps the first entry for a repeated label or key and warns without the key', () => {
    const apiKeys = parseApiKeys(
      'alice:k-alice:30,alice:k-secret:120,bob:k-alice:60'
    )
    expect(apiKeys).toEqual(
      new Map([['k-alice', { label: 'alice', limit: 30 }]])
    )
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      'k-secret'
    )
  })

  it('has no keys when the env var is set but empty', () => {
    expect(parseApiKeys('').size).toBe(0)
  })

  it('builds the OpenAPI description from the config', () => {
    expect(
      describeRateLimits(
        parseRateLimitConfig({
          AGENTS_API_KEYS: 'alice:k-alice:120',
          AGENTS_ANON_LIMIT: '5'
        })
      )
    ).toBe(
      'Without a key 5/min per IP. Testers may send an x-api-key header for up to 120/min per IP.'
    )
    expect(
      describeRateLimits(parseRateLimitConfig({ AGENTS_API_KEYS: '' }))
    ).toBe('Without a key 10/min per IP.')
  })
})

describe('checkRateLimit', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    store.clear()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    initialStatus.value = 'ready'
  })

  it('rejects an unknown api key', async () => {
    const result = await hit('10.0.0.1', 'nope')
    expect(result.status).toBe(401)
    expect(result.body?.error).toBe('invalid_api_key')
  })

  it('counts unknown keys against the anonymous bucket so keys cannot be guessed unthrottled', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await hit('10.0.0.18', `guess-${i}`)).status).toBe(401)
    }
    expect(incr).toHaveBeenLastCalledWith(
      expect.stringMatching(/^agents:rl:anonymous:10\.0\.0\.18:/)
    )
    const limited = await hit('10.0.0.18', 'guess-10')
    expect(limited.status).toBe(429)
    expect(limited.body?.error).toBe('rate_limited')
    expect(limited.headers['Retry-After']).toBe('60')
    expect((await hit('10.0.0.18')).status).toBe(429)
    expect((await hit('10.0.0.18', 'demo')).ok).toBe(true)
  })

  it('rejects a key sent in the query string and points to the header', async () => {
    const result = await checkRateLimit(
      new Request('https://example.com/agents/v1/search?apiKey=demo', {
        headers: { 'x-forwarded-for': '10.0.0.13' }
      }),
      parseRateLimitConfig({})
    )
    expect(result.status).toBe(401)
    expect(result.body?.error).toBe('invalid_api_key')
    expect(result.body?.message).toContain('x-api-key header')
    expect(incr).not.toHaveBeenCalled()
  })

  it('buckets and labels key callers by label, never the raw key', async () => {
    const config = parseRateLimitConfig({
      AGENTS_API_KEYS: 'alice:k-alice-secret:2'
    })
    const result = await checkRateLimit(
      request('10.0.0.14', 'k-alice-secret'),
      config
    )
    expect(result.ok).toBe(true)
    expect(result.keyLabel).toBe('alice')
    expect(result.headers['RateLimit-Limit']).toBe('2')
    expect(incr).toHaveBeenCalledWith(
      expect.stringMatching(/^agents:rl:alice:10\.0\.0\.14:/)
    )
    expect(incr.mock.calls[0][0]).not.toContain('k-alice-secret')
    expect((await hit('10.0.0.14')).keyLabel).toBe('anonymous')
  })

  it('keys on the entry two hops from the right when two proxies are trusted', async () => {
    const config = parseRateLimitConfig({ AGENTS_TRUSTED_PROXY_HOPS: '2' })
    const hitTwoHops = async (forwardedFor: string) =>
      await checkRateLimit(request(forwardedFor), config)
    for (let i = 0; i < 10; i++) {
      await hitTwoHops(`198.51.100.${i}, 203.0.113.30, 10.0.0.15`)
    }
    expect(incr).toHaveBeenLastCalledWith(
      expect.stringMatching(/^agents:rl:anonymous:203\.0\.113\.30:/)
    )
    expect(
      (await hitTwoHops('198.51.100.99, 203.0.113.30, 10.0.0.16')).status
    ).toBe(429)
    expect((await hitTwoHops('203.0.113.31, 10.0.0.15')).ok).toBe(true)
  })

  it('shares one unknown bucket when there is no x-forwarded-for header', async () => {
    const result = await checkRateLimit(
      new Request('https://example.com/agents/v1/search', {
        headers: { 'x-real-ip': '10.0.0.17' }
      }),
      parseRateLimitConfig({})
    )
    expect(result.ok).toBe(true)
    expect(incr).toHaveBeenCalledWith(
      expect.stringMatching(/^agents:rl:anonymous:unknown:/)
    )
  })

  it('rejects a key that only matches an inherited property', async () => {
    expect((await hit('10.0.0.8', 'constructor')).status).toBe(401)
  })

  it('counts in Redis and sets the window expiry with every hit', async () => {
    const result = await hit('10.0.0.2')
    expect(result.ok).toBe(true)
    expect(result.headers).toEqual({
      'RateLimit-Limit': '10',
      'RateLimit-Remaining': '9',
      'RateLimit-Reset': '60',
      'RateLimit-Policy': '10;w=60'
    })
    expect(incr).toHaveBeenCalledWith(
      expect.stringMatching(/^agents:rl:anonymous:10\.0\.0\.2:/)
    )
    expect(expire).toHaveBeenCalledTimes(1)
    expect(expire).toHaveBeenCalledWith(incr.mock.calls[0][0], 60)

    await hit('10.0.0.2')
    expect(expire).toHaveBeenCalledTimes(2)
    expect(expire).toHaveBeenLastCalledWith(incr.mock.calls[0][0], 60)
  })

  it('sets the expiry again after a failed EXPIRE', async () => {
    expire.mockImplementationOnce(() => {
      throw new Error('EXPIRE failed')
    })
    expect((await hit('10.0.0.11')).ok).toBe(true)
    expect(logger.warn).toHaveBeenCalledTimes(1)

    const result = await hit('10.0.0.11')
    expect(result.headers['RateLimit-Remaining']).toBe('8')
    expect(expire).toHaveBeenCalledTimes(2)
    expect(expire).toHaveBeenLastCalledWith(incr.mock.calls[1][0], 60)
  })

  it('allows the request and warns once when the transaction is aborted', async () => {
    exec.mockResolvedValueOnce(null)
    expect((await hit('10.0.0.12')).ok).toBe(true)
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('allows the request that reaches the limit', async () => {
    for (let i = 0; i < 9; i++) await hit('10.0.0.2')
    const atLimit = await hit('10.0.0.2')
    expect(atLimit.ok).toBe(true)
    expect(atLimit.headers['RateLimit-Remaining']).toBe('0')
  })

  it('rejects requests over the limit with Retry-After', async () => {
    for (let i = 0; i < 10; i++) await hit('10.0.0.2')
    vi.advanceTimersByTime(15_000)
    const limited = await hit('10.0.0.2')
    expect(limited.ok).toBe(false)
    expect(limited.status).toBe(429)
    expect(limited.body?.error).toBe('rate_limited')
    expect(limited.headers['Retry-After']).toBe('45')
    expect(limited.headers['RateLimit-Reset']).toBe('45')
    expect((await hit('10.0.0.3')).ok).toBe(true)
  })

  it('buckets demo key callers per IP', async () => {
    for (let i = 0; i < 60; i++) await hit('10.0.0.4', 'demo')
    expect((await hit('10.0.0.4', 'demo')).status).toBe(429)
    expect((await hit('10.0.0.5', 'demo')).ok).toBe(true)
  })

  it('keys on the right-most forwarded address, which the proxy appends', async () => {
    for (let i = 0; i < 10; i++) await hit(`198.51.100.${i}, 10.0.0.7`)
    expect((await hit('203.0.113.1, 10.0.0.7')).status).toBe(429)
  })

  it('keys on the client Cloudflare saw when the proxy peer is a Cloudflare edge', async () => {
    for (let i = 0; i < 10; i++) await hit('203.0.113.20, 162.158.1.1')
    expect((await hit('203.0.113.20, 162.158.1.1')).status).toBe(429)
    expect((await hit('203.0.113.21, 162.158.1.1')).ok).toBe(true)
    expect((await hit('203.0.113.22, 2606:4700::1')).ok).toBe(true)
  })

  it('ignores a spoofed client entry when the peer is not a Cloudflare edge', async () => {
    for (let i = 0; i < 10; i++) {
      await hit(`203.0.113.${100 + i}, 198.51.100.50`)
    }
    expect((await hit('203.0.113.200, 198.51.100.50')).status).toBe(429)
  })

  it('starts a new count in the next window', async () => {
    for (let i = 0; i < 11; i++) await hit('10.0.0.6')
    vi.advanceTimersByTime(60_000)
    const result = await hit('10.0.0.6')
    expect(result.ok).toBe(true)
    expect(result.headers['RateLimit-Remaining']).toBe('9')
  })

  it('fails commands fast instead of queueing them while Redis is offline', async () => {
    await hit('10.0.0.30')
    expect(redisOptions.at(-1)).toMatchObject({ enableOfflineQueue: false })
  })

  it('counts requests that arrive while a new client is connecting', async () => {
    await hit('10.0.0.40')
    redisClients.at(-1)!.status = 'end'
    initialStatus.value = 'connecting'

    const pending = hit('10.0.0.40')
    await vi.advanceTimersByTimeAsync(10)
    const connecting = redisClients.at(-1)!
    expect(connecting.status).toBe('connecting')
    connecting.status = 'ready'
    connecting.emit('ready')

    const result = await pending
    expect(result.headers['RateLimit-Remaining']).toBe('8')
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('fails open at once when a new client cannot connect', async () => {
    await hit('10.0.0.41')
    redisClients.at(-1)!.status = 'end'
    initialStatus.value = 'connecting'

    const pending = hit('10.0.0.41')
    const connecting = redisClients.at(-1)!
    connecting.status = 'reconnecting'
    connecting.emit('error', new Error('connection refused'))

    const result = await pending
    expect(result.ok).toBe(true)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(incr).toHaveBeenCalledTimes(1)
    connecting.status = 'ready'
  })

  it('allows the request and warns once when Redis fails', async () => {
    exec.mockRejectedValueOnce(new Error('connection refused'))
    const result = await hit('10.0.0.9')
    expect(result.ok).toBe(true)
    expect(result.status).toBe(200)
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('allows the request and warns once when Redis takes over 250ms', async () => {
    exec.mockReturnValueOnce(new Promise<ExecResult>(() => undefined))
    const pending = hit('10.0.0.10')
    await vi.advanceTimersByTimeAsync(250)
    const result = await pending
    expect(result.ok).toBe(true)
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('drops the stalled client after a timeout so its queue is released', async () => {
    exec.mockReturnValueOnce(new Promise<ExecResult>(() => undefined))
    const pending = hit('10.0.0.50')
    const stalled = redisClients.at(-1)!
    await vi.advanceTimersByTimeAsync(250)
    await pending
    expect(stalled.status).toBe('end')

    const result = await hit('10.0.0.50')
    expect(redisClients.at(-1)).not.toBe(stalled)
    expect(result.ok).toBe(true)
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('measures the countdown after the Redis reply', async () => {
    for (let i = 0; i < 10; i++) await hit('10.0.0.51')
    vi.setSystemTime(new Date('2026-01-01T00:00:14.990Z'))
    exec.mockImplementationOnce(async (results: ExecResult) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return results
    })
    const pending = hit('10.0.0.51')
    await vi.advanceTimersByTimeAsync(20)
    const limited = await pending
    expect(limited.status).toBe(429)
    expect(limited.headers['Retry-After']).toBe('45')
    expect(limited.headers['RateLimit-Reset']).toBe('45')
  })
})
