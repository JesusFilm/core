import { getWithStaleCache, invalidateMediaComponentCache } from './cache'

const { store } = vi.hoisted(() => ({
  store: new Map<string, string>()
}))

vi.mock('ioredis', async () => {
  const { EventEmitter } =
    await vi.importActual<typeof import('node:events')>('node:events')

  return {
    Redis: class extends EventEmitter {
      async get(key: string) {
        return store.get(key) ?? null
      }

      async set(key: string, value: string) {
        store.set(key, value)
        return 'OK'
      }

      async eval(
        _script: string,
        _numKeys: number,
        freshKey: string,
        staleKey: string,
        generationKey: string,
        generation: string,
        payload: string
      ) {
        if ((store.get(generationKey) ?? '') !== generation) return 0
        store.set(freshKey, payload)
        store.set(staleKey, payload)
        return 1
      }

      async incr(key: string) {
        const value = Number(store.get(key) ?? '0') + 1
        store.set(key, String(value))
        return value
      }

      async expire() {
        return 1
      }

      scanStream({ match }: { match: string }) {
        const prefix = match.replace(/\*$/, '')
        return [[...store.keys()].filter((key) => key.startsWith(prefix))]
      }

      async del(...keys: string[]) {
        return keys.filter((key) => store.delete(key)).length
      }
    }
  }
})

const mediaComponentKey = 'media-component:1_jf-0-0:::web:key:en'

describe('getWithStaleCache', () => {
  beforeEach(() => {
    store.clear()
  })

  it('caches the fetched media component response', async () => {
    await getWithStaleCache(mediaComponentKey, async () => ({ hls: 'new' }))

    expect(store.get(mediaComponentKey)).toBe('{"hls":"new"}')
    expect(store.get(`${mediaComponentKey}:stale`)).toBe('{"hls":"new"}')
  })

  it('does not cache a response fetched before the media component was invalidated', async () => {
    const response = await getWithStaleCache(mediaComponentKey, async () => {
      await invalidateMediaComponentCache('1_jf-0-0')
      return { hls: 'old' }
    })

    expect(response).toEqual({ hls: 'old' })
    expect(store.has(mediaComponentKey)).toBe(false)
    expect(store.has(`${mediaComponentKey}:stale`)).toBe(false)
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

    expect(store.get(mediaComponentKey)).toBe('{"hls":"new"}')
  })

  it('caches responses that are not tied to a media component', async () => {
    await getWithStaleCache('taxonomies:en', async () => ({ id: 'en' }))

    expect(store.get('taxonomies:en')).toBe('{"id":"en"}')
    expect(store.get('taxonomies:en:stale')).toBe('{"id":"en"}')
  })
})
