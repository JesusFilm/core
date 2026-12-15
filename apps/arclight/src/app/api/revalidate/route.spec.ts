import { POST } from './route'

const { store, scanPatterns } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  scanPatterns: [] as string[]
}))

vi.mock('ioredis', async () => {
  const { EventEmitter } =
    await vi.importActual<typeof import('node:events')>('node:events')

  function globToRegExp(pattern: string): RegExp {
    const source = pattern.replace(
      /\\(.)|([.+^${}()|[\]])|(\*)|(\?)/g,
      (_match, escaped: string, special: string, star: string) => {
        if (escaped != null)
          return escaped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        if (special != null) return `\\${special}`
        if (star != null) return '.*'
        return '.'
      }
    )
    return new RegExp(`^${source}$`)
  }

  return {
    Redis: class extends EventEmitter {
      scanStream({ match }: { match: string }) {
        scanPatterns.push(match)
        const matcher = globToRegExp(match)
        return [[...store.keys()].filter((key) => matcher.test(key))]
      }

      async del(...keys: string[]) {
        return keys.filter((key) => store.delete(key)).length
      }

      async incr(key: string) {
        const value = Number(store.get(key) ?? '0') + 1
        store.set(key, String(value))
        return value
      }

      async expire() {
        return 1
      }
    }
  }
})

function revalidateRequest(
  body: unknown,
  authorization: string | null = 'Bearer test-secret'
): Request {
  return new Request('https://api.arclight.org/api/revalidate', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authorization == null ? {} : { authorization })
    },
    body: JSON.stringify(body)
  })
}

describe('POST /api/revalidate', () => {
  const originalSecret = process.env.REVALIDATE_SECRET

  beforeEach(() => {
    process.env.REVALIDATE_SECRET = 'test-secret'
    scanPatterns.length = 0
    store.clear()
    for (const key of [
      'media-component:1_jf-0-0:::web:key:en',
      'media-component:1_jf-0-0:::web:key:en:stale',
      'media-component-language:1_jf-0-0:529:::web:key',
      'media-component-language:1_jf-0-0:529:::web:key:stale',
      'media-component-languages:1_jf-0-0:web:key::529',
      'media-component:1_jf-0-0-other:::web:key:en',
      'media-component-language:2_other:529:::web:key',
      'media-components:1:10:::1_jf-0-0',
      'taxonomies:en'
    ])
      store.set(key, '{}')
  })

  afterEach(() => {
    process.env.REVALIDATE_SECRET = originalSecret
  })

  it('evicts the fresh and stale responses of the media component and its languages', async () => {
    const response = await POST(
      revalidateRequest({ mediaComponentId: '1_jf-0-0' })
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      mediaComponentId: '1_jf-0-0',
      deletedCount: 5
    })
    expect([...store.keys()].sort()).toEqual([
      'cache-generation:media-component:1_jf-0-0',
      'media-component-language:2_other:529:::web:key',
      'media-component:1_jf-0-0-other:::web:key:en',
      'media-components:1:10:::1_jf-0-0',
      'taxonomies:en'
    ])
  })

  it('walks the keyspace once for every media component key prefix', async () => {
    await POST(revalidateRequest({ mediaComponentId: '1_jf-0-0' }))

    expect(scanPatterns).toEqual(['media-component*'])
  })

  it('matches glob characters in the media component id literally', async () => {
    await POST(revalidateRequest({ mediaComponentId: '1_*' }))

    expect(store.size).toBe(10)
  })

  it('rejects a request with the wrong secret', async () => {
    const response = await POST(
      revalidateRequest({ mediaComponentId: '1_jf-0-0' }, 'Bearer wrong')
    )

    expect(response.status).toBe(401)
    expect(store.size).toBe(9)
  })

  it('rejects every request when no secret is configured', async () => {
    process.env.REVALIDATE_SECRET = ''

    const response = await POST(
      revalidateRequest({ mediaComponentId: '1_jf-0-0' }, 'Bearer ')
    )

    expect(response.status).toBe(401)
    expect(store.size).toBe(9)
  })

  it('rejects a request without a media component id', async () => {
    const response = await POST(revalidateRequest({}))

    expect(response.status).toBe(400)
    expect(store.size).toBe(9)
  })
})
