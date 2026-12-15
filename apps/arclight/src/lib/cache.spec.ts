// @vitest-environment node
import { gunzipSync } from 'node:zlib'

import {
  getWithStaleCache,
  getWithStrictCache,
  invalidateMediaComponentCache
} from './cache'

const { store, ttls } = vi.hoisted(() => ({
  store: new Map<string, Buffer | string>(),
  ttls: new Map<string, number>()
}))

vi.mock('ioredis', () => ({
  Redis: class {
    on = vi.fn()
    async get(key: string): Promise<string | null> {
      const value = store.get(key)
      if (value == null) return null
      return value.toString()
    }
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
    async eval(
      _script: string,
      _numKeys: number,
      key: string,
      generationKey: string,
      generation: string,
      payload: Buffer,
      ttl: number
    ): Promise<number> {
      if ((store.get(generationKey)?.toString() ?? '') !== generation) return 0
      store.set(key, payload)
      ttls.set(key, ttl)
      return 1
    }
    async incr(key: string): Promise<number> {
      const value = Number(store.get(key)?.toString() ?? '0') + 1
      store.set(key, String(value))
      return value
    }
    async expire(): Promise<number> {
      return 1
    }
    scanStream({ match }: { match: string }): string[][] {
      const prefix = match.replace(/\*$/, '')
      return [[...store.keys()].filter((key) => key.startsWith(prefix))]
    }
    async del(...keys: string[]): Promise<number> {
      return keys.filter((key) => store.delete(key)).length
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

const mediaComponentKey = 'media-component:1_jf-0-0:::web:key:en'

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

describe('media component write fence', () => {
  beforeEach(() => {
    store.clear()
    ttls.clear()
  })

  it('caches the fetched media component response', async () => {
    await getWithStaleCache(mediaComponentKey, async () => ({ hls: 'new' }))

    expect(storedEntry(mediaComponentKey).data).toEqual({ hls: 'new' })
    expect(ttls.get(mediaComponentKey)).toBe(3600 * 72)
  })

  it('does not cache a response fetched before the media component was invalidated', async () => {
    const response = await getWithStaleCache(mediaComponentKey, async () => {
      await invalidateMediaComponentCache('1_jf-0-0')
      return { hls: 'old' }
    })

    expect(response).toEqual({ hls: 'old' })
    expect(store.has(mediaComponentKey)).toBe(false)
  })

  it('does not cache a bypass response fetched before the media component was invalidated', async () => {
    await getWithStaleCache(
      mediaComponentKey,
      async () => {
        await invalidateMediaComponentCache('1_jf-0-0')
        return { hls: 'old' }
      },
      { bypass: true }
    )

    expect(store.has(mediaComponentKey)).toBe(false)
  })

  it('caches a response fetched after the media component was invalidated', async () => {
    await invalidateMediaComponentCache('1_jf-0-0')

    await getWithStaleCache(mediaComponentKey, async () => ({ hls: 'new' }))

    expect(storedEntry(mediaComponentKey).data).toEqual({ hls: 'new' })
  })

  it('caches responses that are not tied to a media component', async () => {
    await getWithStaleCache('taxonomies:en', async () => ({ id: 'en' }))

    expect(storedEntry('taxonomies:en').data).toEqual({ id: 'en' })
  })
})
