import { gunzipSync } from 'node:zlib'

import type Redis from 'ioredis'
import type { Logger } from 'pino'

import {
  DEFAULT_RESPONSE_CACHE_TTL_MS,
  createRedisResponseCache,
  responseKey,
  typeKey
} from './redisResponseCache'

/**
 * Just enough of Redis for the cache: strings with PX, sorted sets, PEXPIRE
 * with NX/GT, all-or-nothing MULTI, and expiry against Date.now (which the
 * tests fake).
 */
class FakeRedis {
  strings = new Map<string, Buffer>()
  sortedSets = new Map<string, Map<string, number>>()
  expiresAt = new Map<string, number>()
  execError: Error | null = null

  private sweep(key: string): void {
    const expiry = this.expiresAt.get(key)
    if (expiry == null || expiry > Date.now()) return
    this.strings.delete(key)
    this.sortedSets.delete(key)
    this.expiresAt.delete(key)
  }

  private exists(key: string): boolean {
    this.sweep(key)
    return this.strings.has(key) || this.sortedSets.has(key)
  }

  getBuffer = vi.fn(async (key: string): Promise<Buffer | null> => {
    this.sweep(key)
    return this.strings.get(key) ?? null
  })

  rename = vi.fn(async (key: string, newKey: string): Promise<'OK'> => {
    if (!this.exists(key)) throw new Error('ERR no such key')
    for (const map of [this.strings, this.sortedSets, this.expiresAt]) {
      const value = map.get(key)
      map.delete(key)
      if (value != null) (map as Map<string, unknown>).set(newKey, value)
    }
    return 'OK'
  })

  zrange = vi.fn(async (key: string): Promise<string[]> => {
    this.sweep(key)
    const set = this.sortedSets.get(key)
    if (set == null) return []
    return [...set.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id)
  })

  del = vi.fn(async (...keys: string[]): Promise<number> => {
    let removed = 0
    for (const key of keys) {
      if (this.exists(key)) removed++
      this.strings.delete(key)
      this.sortedSets.delete(key)
      this.expiresAt.delete(key)
    }
    return removed
  })

  multi = vi.fn(() => {
    const commands: Array<() => void> = []
    const chain = {
      set: (key: string, value: Buffer, _px: 'PX', ttlMs: number) => {
        commands.push(() => {
          this.strings.set(key, value)
          this.expiresAt.set(key, Date.now() + ttlMs)
        })
        return chain
      },
      zadd: (key: string, score: number, member: string) => {
        commands.push(() => {
          this.sweep(key)
          const set = this.sortedSets.get(key) ?? new Map<string, number>()
          set.set(member, score)
          this.sortedSets.set(key, set)
        })
        return chain
      },
      zremrangebyscore: (key: string, _min: '-inf', max: number) => {
        commands.push(() => {
          const set = this.sortedSets.get(key)
          if (set == null) return
          for (const [member, score] of set) {
            if (score <= max) set.delete(member)
          }
        })
        return chain
      },
      pexpire: (key: string, ttlMs: number, mode: 'NX' | 'GT') => {
        commands.push(() => {
          if (!this.exists(key)) return
          const current = this.expiresAt.get(key)
          const next = Date.now() + ttlMs
          if (mode === 'NX' && current != null) return
          // GT treats a key without a TTL as infinite, so never sets one.
          if (mode === 'GT' && (current == null || next <= current)) return
          this.expiresAt.set(key, next)
        })
        return chain
      },
      exec: async () => {
        // A MULTI that fails to commit applies none of its commands.
        if (this.execError != null) throw this.execError
        commands.forEach((command) => command())
        return commands.map(() => [null, 'OK'])
      }
    }
    return chain
  })
}

function setup() {
  const redis = new FakeRedis()
  const logger = { warn: vi.fn() }
  const cache = createRedisResponseCache({
    redis: redis as unknown as Redis,
    logger: logger as unknown as Logger
  })
  return { redis, logger, cache }
}

const result = { data: { language: { id: '529' } } }

describe('createRedisResponseCache', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns a stored response', async () => {
    const { cache } = setup()

    await cache.set('op1', result, [{ typename: 'Language', id: '529' }], 1000)

    expect(await cache.get('op1')).toEqual(result)
  })

  it('stores the response gzipped', async () => {
    const { cache, redis } = setup()

    await cache.set('op1', result, [{ typename: 'Language', id: '529' }], 1000)

    const stored = redis.strings.get(responseKey('op1'))
    if (stored == null) throw new Error('response was not stored')
    expect(JSON.parse(gunzipSync(stored).toString('utf8'))).toEqual(result)
  })

  it('returns undefined for a value that is not gzip', async () => {
    const { cache, redis, logger } = setup()
    redis.strings.set(responseKey('op1'), Buffer.from(JSON.stringify(result)))

    expect(await cache.get('op1')).toBeUndefined()
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('returns undefined on a miss', async () => {
    const { cache } = setup()

    expect(await cache.get('missing')).toBeUndefined()
  })

  it('expires responses after their ttl', async () => {
    const { cache } = setup()

    await cache.set('op1', result, [{ typename: 'Language' }], 1000)
    vi.advanceTimersByTime(1001)

    expect(await cache.get('op1')).toBeUndefined()
  })

  it('gives every key it writes a ttl and the service prefix', async () => {
    const { cache, redis } = setup()

    await cache.set(
      'op1',
      result,
      [
        { typename: 'Language', id: '529' },
        { typename: 'LanguageName', id: '1' }
      ],
      1000
    )

    const keys = [...redis.strings.keys(), ...redis.sortedSets.keys()]
    expect(keys.sort()).toEqual(
      [responseKey('op1'), typeKey('Language'), typeKey('LanguageName')].sort()
    )
    for (const key of keys) {
      expect(key.startsWith('api-languages:response-cache:')).toBe(true)
      expect(redis.expiresAt.get(key)).toBe(Date.now() + 1000)
    }
  })

  it('keeps a type index alive as long as its longest-lived response', async () => {
    const { cache, redis } = setup()

    await cache.set('long', result, [{ typename: 'Language' }], 5000)
    await cache.set('short', result, [{ typename: 'Language' }], 1000)

    expect(redis.expiresAt.get(typeKey('Language'))).toBe(Date.now() + 5000)
  })

  it('trims expired response ids from the type index on write', async () => {
    const { cache, redis } = setup()

    await cache.set('old', result, [{ typename: 'Language' }], 1000)
    await cache.set('keep', result, [{ typename: 'Language' }], 10_000)
    vi.advanceTimersByTime(2000)
    await cache.set('new', result, [{ typename: 'Language' }], 1000)

    expect(await redis.zrange(typeKey('Language'))).toEqual(['new', 'keep'])
  })

  it('uses the default ttl when given Infinity', async () => {
    const { cache, redis } = setup()

    await cache.set('op1', result, [], Infinity)

    expect(redis.expiresAt.get(responseKey('op1'))).toBe(
      Date.now() + DEFAULT_RESPONSE_CACHE_TTL_MS
    )
  })

  it('stores nothing when the ttl is zero', async () => {
    const { cache, redis } = setup()

    await cache.set('op1', result, [{ typename: 'Language' }], 0)

    expect(redis.multi).not.toHaveBeenCalled()
  })

  it('stores neither the response nor its index when the write fails', async () => {
    const { cache, redis, logger } = setup()
    redis.execError = new Error('Command timed out')

    await cache.set('op1', result, [{ typename: 'Language' }], 1000)

    expect(redis.strings.size).toBe(0)
    expect(redis.sortedSets.size).toBe(0)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'set' }),
      'response cache redis operation failed'
    )
  })

  it('invalidates every response containing a type', async () => {
    const { cache } = setup()

    await cache.set('lang', result, [{ typename: 'Language', id: '1' }], 1000)
    await cache.set(
      'both',
      result,
      [
        { typename: 'Language', id: '2' },
        { typename: 'Country', id: 'US' }
      ],
      1000
    )
    await cache.set('country', result, [{ typename: 'Country' }], 1000)

    await cache.invalidate([{ typename: 'Language' }])

    expect(await cache.get('lang')).toBeUndefined()
    expect(await cache.get('both')).toBeUndefined()
    expect(await cache.get('country')).toEqual(result)
  })

  it('invalidates by type even when given an entity id', async () => {
    const { cache } = setup()

    await cache.set('op1', result, [{ typename: 'Language', id: '1' }], 1000)

    await cache.invalidate([{ typename: 'Language', id: '2' }])

    expect(await cache.get('op1')).toBeUndefined()
  })

  it('does nothing when no response contains the type', async () => {
    const { cache, redis } = setup()

    await cache.invalidate([{ typename: 'Language' }])

    expect(redis.zrange).not.toHaveBeenCalled()
    expect(redis.del).not.toHaveBeenCalled()
  })

  it('keeps a response cached during invalidation invalidatable', async () => {
    const { cache, redis } = setup()
    await cache.set('old', result, [{ typename: 'Language' }], 1000)
    // Another task caches a response after this invalidation has taken its
    // snapshot of the index, but before the index is deleted.
    const zrange = redis.zrange.getMockImplementation()
    if (zrange == null) throw new Error('zrange has no implementation')
    redis.zrange.mockImplementationOnce(async (key: string) => {
      const snapshot = await zrange(key)
      await cache.set('new', result, [{ typename: 'Language' }], 1000)
      return snapshot
    })

    await cache.invalidate([{ typename: 'Language' }])

    expect(await cache.get('old')).toBeUndefined()
    expect(await cache.get('new')).toEqual(result)
    await cache.invalidate([{ typename: 'Language' }])
    expect(await cache.get('new')).toBeUndefined()
    expect([...redis.sortedSets.keys()]).toEqual([])
  })

  describe('when redis fails', () => {
    it('treats a failed read as a miss and logs it', async () => {
      const { cache, redis, logger } = setup()
      redis.getBuffer.mockRejectedValue(new Error('Connection is closed.'))

      expect(await cache.get('op1')).toBeUndefined()
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'get' }),
        'response cache redis operation failed'
      )
    })

    it('does not throw from set or invalidate', async () => {
      const { cache, redis } = setup()
      redis.multi.mockImplementation(() => {
        throw new Error('Connection is closed.')
      })
      redis.rename.mockRejectedValue(new Error('Connection is closed.'))

      await expect(
        cache.set('op1', result, [{ typename: 'Language' }], 1000)
      ).resolves.toBeUndefined()
      await expect(
        cache.invalidate([{ typename: 'Language' }])
      ).resolves.toBeUndefined()
    })

    it('logs a failing operation at most once a minute', async () => {
      const { cache, redis, logger } = setup()
      redis.getBuffer.mockRejectedValue(new Error('Connection is closed.'))

      await cache.get('a')
      await cache.get('b')
      vi.advanceTimersByTime(60_001)
      await cache.get('c')

      expect(logger.warn).toHaveBeenCalledTimes(2)
    })
  })
})
