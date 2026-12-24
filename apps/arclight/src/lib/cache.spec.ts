// @vitest-environment node
import { gunzipSync } from 'node:zlib'

import {
  generateCacheKey,
  getWithStaleCache,
  getWithStrictCache
} from './cache'

const { store, ttls } = vi.hoisted(() => ({
  store: new Map<string, Buffer | string>(),
  ttls: new Map<string, number>()
}))

vi.mock('ioredis', () => ({
  Redis: class {
    on = vi.fn()
    async getBuffer(key: string): Promise<Buffer | null> {
      const value = store.get(key)
      if (value == null) return null
      return Buffer.isBuffer(value) ? value : Buffer.from(value)
    }
    async set(
      key: string,
      value: Buffer | string,
      _mode: string,
      ttl: number,
      condition?: string
    ): Promise<'OK' | null> {
      if (condition === 'NX' && store.has(key)) return null
      store.set(key, value)
      ttls.set(key, ttl)
      return 'OK'
    }
    async unlink(key: string): Promise<number> {
      return store.delete(key) ? 1 : 0
    }
  }
}))

vi.mock('../logger', () => ({
  logger: {
    child: () => ({ debug: vi.fn(), error: vi.fn() })
  }
}))

function storedEntry(key: string): { freshUntil: number; data: unknown } {
  const value = store.get(key)
  if (!Buffer.isBuffer(value)) throw new Error(`${key} is not a buffer`)
  return JSON.parse(gunzipSync(value).toString('utf8'))
}

describe('getWithStaleCache', () => {
  beforeEach(() => {
    store.clear()
    ttls.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-15T00:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stores one gzipped copy that lives for 72 hours', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ids: ['529', '496'] })

    await expect(getWithStaleCache('k', fetchFn)).resolves.toEqual({
      ids: ['529', '496']
    })

    expect([...store.keys()]).toEqual(['k'])
    expect(ttls.get('k')).toBe(3600 * 72)
    expect(storedEntry('k')).toEqual({
      freshUntil: Date.now() + 3600 * 4 * 1000,
      data: { ids: ['529', '496'] }
    })
  })

  it('serves a fresh entry without fetching', async () => {
    await getWithStaleCache('k', async () => 'first')
    const fetchFn = vi.fn().mockResolvedValue('second')

    await expect(getWithStaleCache('k', fetchFn)).resolves.toBe('first')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('serves a stale entry and refreshes it in the background', async () => {
    await getWithStaleCache('k', async () => 'first')
    vi.setSystemTime(Date.now() + 3600 * 4 * 1000)
    const fetchFn = vi.fn().mockResolvedValue('second')

    await expect(getWithStaleCache('k', fetchFn)).resolves.toBe('first')
    await vi.waitFor(() => expect(storedEntry('k').data).toBe('second'))
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('serves an older release’s :stale copy and refreshes in the background', async () => {
    store.set('k', JSON.stringify('old'))
    store.set('k:stale', JSON.stringify('old'))
    const fetchFn = vi.fn().mockResolvedValue('new')

    await expect(getWithStaleCache('k', fetchFn)).resolves.toBe('old')
    await vi.waitFor(() => expect(storedEntry('k').data).toBe('new'))
    // Left for tasks still on the older release; it expires on its own.
    expect(store.get('k:stale')).toBe(JSON.stringify('old'))
  })

  it('still serves an older :stale copy when the refresh fails', async () => {
    store.set('k:stale', JSON.stringify('old'))
    const fetchFn = vi.fn().mockRejectedValue(new Error('upstream down'))

    await expect(getWithStaleCache('k', fetchFn)).resolves.toBe('old')
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  })

  it('fetches when only an older plain JSON primary is left', async () => {
    store.set('k', JSON.stringify('old'))
    const fetchFn = vi.fn().mockResolvedValue('new')

    await expect(getWithStaleCache('k', fetchFn)).resolves.toBe('new')
    expect(storedEntry('k').data).toBe('new')
  })

  it('fetches and caches when bypass is set', async () => {
    await getWithStaleCache('k', async () => 'first')
    const fetchFn = vi.fn().mockResolvedValue('second')

    await expect(
      getWithStaleCache('k', fetchFn, { bypass: true })
    ).resolves.toBe('second')
    expect(storedEntry('k').data).toBe('second')
  })
})

describe('getWithStrictCache', () => {
  beforeEach(() => {
    store.clear()
    ttls.clear()
  })

  it('stores one gzipped copy with the given ttl and serves it', async () => {
    await getWithStrictCache('s', async () => ({ url: 'a' }), 60)
    const fetchFn = vi.fn().mockResolvedValue({ url: 'b' })

    await expect(getWithStrictCache('s', fetchFn, 60)).resolves.toEqual({
      url: 'a'
    })
    expect(fetchFn).not.toHaveBeenCalled()
    expect(ttls.get('s')).toBe(60)
  })
})

describe('generateCacheKey', () => {
  it('is stable for the same parts', () => {
    expect(generateCacheKey('videos', { page: 1, ids: ['1'] })).toBe(
      generateCacheKey('videos', { page: 1, ids: ['1'] })
    )
  })

  it('carries the version, so entries under older keys are ignored', () => {
    expect(generateCacheKey('videos', { ids: ['1'] })).toMatch(
      /^arclight:v2:videos:[0-9a-f]{64}$/
    )
  })

  it('tells apart the same value under different names', () => {
    expect(generateCacheKey('videos', { ids: ['529'] })).not.toBe(
      generateCacheKey('videos', { languageIds: ['529'] })
    )
  })

  it('tells apart values that contain separators', () => {
    expect(generateCacheKey('videos', { ids: ['a', 'b'] })).not.toBe(
      generateCacheKey('videos', { ids: ['a,b'] })
    )
  })

  it('tells apart long lists that differ only at the end', () => {
    const ids = Array.from({ length: 500 }, (_, i) => `${i}`)

    expect(generateCacheKey('videos', { ids: [...ids, 'a'] })).not.toBe(
      generateCacheKey('videos', { ids: [...ids, 'b'] })
    )
  })
})
