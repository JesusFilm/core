import { resetArclightMediaCache } from './arclightCacheReset'

const redis = vi.hoisted(() => ({
  keys: new Set<string>(),
  snapshot: [] as string[],
  disconnect: vi.fn()
}))

vi.mock('ioredis', () => ({
  Redis: class {
    on = vi.fn()
    disconnect = redis.disconnect

    async scan(cursor: string, _match: string, pattern: string) {
      const prefix = pattern.replace(/\*$/, '')
      if (cursor === '0') redis.snapshot = [...redis.keys]
      const keys = redis.snapshot.filter((key) => key.startsWith(prefix))
      const start = Number(cursor)
      const next = start + 2 < keys.length ? String(start + 2) : '0'
      return [next, keys.slice(start, start + 2)]
    }

    async unlink(...keys: string[]) {
      return keys.filter((key) => redis.keys.delete(key)).length
    }
  }
}))

describe('resetArclightMediaCache', () => {
  beforeEach(() => {
    redis.keys.clear()
    redis.disconnect.mockClear()
  })

  it('removes every cached response that can carry a download size', async () => {
    const stale = [
      'media-component-language:1_jf6101-0-0:529::ios:key',
      'media-component-languages:1_jf6101-0-0:ios:key:session',
      'media-component:1_jf6101-0-0:::ios:key:en',
      'media-component-links:1_jf6101-0-0:en',
      'media-components:1:10:',
      'media-components:1:10::stale',
      'agents:video:{"id":"1_jf6101-0-0"}'
    ]
    const unrelated = [
      'agents:rl:anon:203.0.113.7:29000000',
      'media-languages:1:10:',
      'taxonomies:en',
      'bcp47:en',
      'api-media:workers:leader',
      'bull:api-media-process-video-downloads:1'
    ]
    for (const key of [...stale, ...unrelated]) redis.keys.add(key)

    await expect(resetArclightMediaCache()).resolves.toBe(stale.length)

    expect([...redis.keys]).toEqual(unrelated)
    expect(redis.disconnect).toHaveBeenCalled()
  })
})
