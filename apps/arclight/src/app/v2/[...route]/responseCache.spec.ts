// @vitest-environment node
import { mockDeep } from 'vitest-mock-extended'

import { GET } from './route'

const { store, apolloQuery, findManyVideos, findUniqueVideo } = vi.hoisted(
  () => ({
    store: new Map<string, Buffer | string>(),
    apolloQuery: vi.fn(),
    findManyVideos: vi.fn(),
    findUniqueVideo: vi.fn()
  })
)

vi.mock('ioredis', () => ({
  Redis: class {
    on = vi.fn()
    async getBuffer(key: string): Promise<Buffer | null> {
      const value = store.get(key)
      if (value == null) return null
      return Buffer.isBuffer(value) ? value : Buffer.from(value)
    }
    async set(key: string, value: Buffer | string): Promise<'OK'> {
      store.set(key, value)
      return 'OK'
    }
  }
}))

vi.mock('../../../lib/apolloClient', () => ({
  getApolloClient: () => ({ query: apolloQuery })
}))

vi.mock('@core/prisma/media/client', async () => ({
  ...(await vi.importActual('@core/prisma/media/client')),
  prisma: {
    $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
      await run({ video: { findMany: findManyVideos, count: async () => 30 } }),
    video: { findUnique: findUniqueVideo }
  }
}))

vi.mock('@core/prisma/languages/client', async () => ({
  ...(await vi.importActual('@core/prisma/languages/client')),
  prisma: mockDeep({
    language: {
      findFirst: async () => ({ id: '529', bcp47: 'en' }),
      findMany: async () => [{ id: '529', bcp47: 'en', name: [] }]
    }
  })
}))

vi.mock('algoliasearch', () => ({
  algoliasearch: () => ({
    searchSingleIndex: async ({ indexName }: { indexName: string }) => ({
      hits: {
        videos: [],
        languages: [{ objectID: '529', names: [] }],
        countries: [{ objectID: 'US', countryId: 'US', names: [] }]
      }[indexName]
    })
  })
}))

const DISTRO_KEY = '607f41540b2ca6.32427244'

const variant = {
  id: '1_529-jf-0-0',
  languageId: '529',
  lengthInMilliseconds: 1000,
  hls: 'https://example.com/v.m3u8',
  dash: null,
  share: null,
  edition: 'base',
  downloadable: true,
  downloads: [],
  language: { id: '529', bcp47: 'en' }
}

const video = {
  id: '1_jf-0-0',
  label: 'featureFilm',
  primaryLanguageId: '529',
  images: [],
  title: [{ value: 'JESUS', languageId: '529', language: { bcp47: 'en' } }],
  fallbackTitle: [{ value: 'JESUS' }],
  description: [],
  fallbackDescription: [],
  snippet: [],
  fallbackSnippet: [],
  studyQuestions: [],
  fallbackStudyQuestions: [],
  bibleCitations: [],
  bibleCitation: [],
  childrenCount: 1,
  availableLanguages: ['529'],
  subtitles: [],
  variant,
  variants: [variant]
}

const videoWithRelations = {
  ...video,
  children: [{ ...video, id: 'child' }],
  parents: [{ ...video, id: 'parent' }]
}

const country = {
  id: 'US',
  name: [{ value: 'United States' }],
  fallbackName: [{ value: 'United States' }],
  continent: { name: [], fallbackName: [] },
  countryLanguages: []
}

const language = {
  id: '529',
  bcp47: 'en',
  iso3: 'eng',
  name: [{ value: 'English', primary: true }],
  fallbackName: [{ value: 'English' }],
  nameNative: [{ value: 'English', primary: true }],
  countryLanguages: [],
  audioPreview: null,
  labeledVideoCounts: { seriesCount: 0, featureFilmCount: 0, shortFilmCount: 0 }
}

const upstream = {
  video: videoWithRelations,
  videos: [videoWithRelations],
  country,
  countries: Array.from({ length: 30 }, () => country),
  language,
  languages: [language],
  languagesCount: 30,
  taxonomies: [
    {
      category: 'types',
      term: 'film',
      name: [{ label: 'Film', language: { bcp47: 'en' } }]
    }
  ],
  arclightApiKeyByKey: { defaultPlatform: 'ios' }
}

async function get(path: string): Promise<{ status: number; body: unknown }> {
  const response = await GET(new Request(`http://localhost/v2/${path}`))
  return { status: response.status, body: await response.json() }
}

interface Link {
  href: string
  templated?: boolean
}

function findLinks(value: unknown): Link[] {
  if (value == null || typeof value !== 'object') return []
  const nested = Object.values(value).flatMap(findLinks)
  return 'href' in value ? [value as Link, ...nested] : nested
}

function hrefs(body: unknown): string[] {
  return findLinks(body)
    .filter(({ templated }) => templated !== true)
    .map(({ href }) => href)
}

const list = (length: number, last: string): string =>
  [...Array.from({ length: length - 1 }, (_, i) => `x${i}`), last].join(',')

describe('v2 response cache', () => {
  beforeEach(() => {
    store.clear()
    apolloQuery.mockReset().mockResolvedValue({ data: upstream })
    findManyVideos.mockReset().mockResolvedValue([videoWithRelations])
    findUniqueVideo.mockReset().mockResolvedValue(videoWithRelations)
    vi.stubEnv('API_KEY', 'server-key')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_APP_ID', 'appId')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_SEARCH_API_KEY', 'algolia')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_INDEX_VIDEOS', 'videos')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_INDEX_LANGUAGES', 'languages')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_INDEX_COUNTRIES', 'countries')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe.each([
    'media-components?page=2&limit=10',
    'media-components/1_jf-0-0?platform=ios',
    'media-components/1_jf-0-0/languages?platform=ios',
    'media-components/1_jf-0-0/languages/529?expand=contains',
    'media-component-links?ids=1_jf-0-0',
    'media-component-links/1_jf-0-0?rel=contains',
    'media-countries?page=2',
    'media-countries/US?expand=mediaLanguages',
    'media-country-links?ids=US',
    'media-languages?page=2',
    'media-languages/529?metadataLanguageTags=en',
    'metadata-language-tags?platform=ios',
    'metadata-language-tags/en?platform=ios',
    'taxonomies?metadataLanguageTags=en',
    'taxonomies/types?metadataLanguageTags=en',
    'resources?term=a&bulk=false'
  ])('GET /v2/%s', (path) => {
    it.each(['apiKey', 'apikey'])(
      'leaves %s out of every link, for the first caller and later ones',
      async (param) => {
        for (const caller of ['first', 'second']) {
          const { status, body } = await get(`${path}&${param}=${caller}-key`)

          expect(status).toBe(200)
          expect(hrefs(body)).not.toHaveLength(0)
          for (const href of hrefs(body)) {
            expect(href).not.toMatch(/api_?key|-key/i)
            expect(href).toMatch(/^http:\/\/api\.arclight\.org\/v2\//)
          }
        }
      }
    )
  })

  it.each([
    'media-components/1_jf-0-0',
    'media-components/1_jf-0-0/languages',
    'media-components/1_jf-0-0/languages/529?expand=contains'
  ])(
    'links from %s keep the platform that the apiKey selected',
    async (path) => {
      apolloQuery.mockResolvedValue({
        data: { ...upstream, arclightApiKeyByKey: { defaultPlatform: 'web' } }
      })

      const { body } = await get(
        `${path}${path.includes('?') ? '&' : '?'}apiKey=web-default`
      )
      const platformLinks = hrefs(body).filter((href) =>
        href.includes('/media-components/')
      )

      expect(platformLinks).not.toHaveLength(0)
      for (const href of platformLinks) {
        expect(new URL(href).searchParams.get('platform')).toBe('web')
      }
    }
  )

  it.each([
    [
      'media-components/1_jf-0-0/languages?platform=ios&languageIds=529&stray=1',
      'http://api.arclight.org/v2/media-components/1_jf-0-0/languages?platform=ios&languageIds=529'
    ],
    [
      'media-components/1_jf-0-0/languages/529?platform=ios&expand=contains&stray=1',
      'http://api.arclight.org/v2/media-components/1_jf-0-0/languages/529?platform=ios&expand=contains'
    ]
  ])(
    'builds the self link of %s from the cache key, not the request URL',
    async (path, selfHref) => {
      const { body } = await get(path)

      expect(body).toMatchObject({ _links: { self: { href: selfHref } } })
    }
  )

  it.each([
    'media-components/1_jf-0-0?platform=ios',
    'media-components/1_jf-0-0?platform=ios&filter=descriptorsonly',
    'media-components/1_jf-0-0/languages?platform=ios',
    'media-components/1_jf-0-0/languages/529?platform=ios&expand=contains',
    'media-component-links/1_jf-0-0?rel=contains'
  ])(
    'keeps the distro key in media component links from %s, and no other key',
    async (path) => {
      const keysInLinks = async (
        apiKey: string
      ): Promise<{
        component: (string | null)[]
        other: (string | null)[]
      }> => {
        const { body } = await get(`${path}&apiKey=${apiKey}`)
        const keys = (links: string[]): (string | null)[] => [
          ...new Set(
            links.map((href) => new URL(href).searchParams.get('apiKey'))
          )
        ]
        const isComponent = (href: string): boolean =>
          href.includes('/v2/media-components/')
        return {
          component: keys(hrefs(body).filter(isComponent)),
          other: keys(hrefs(body).filter((href) => !isComponent(href)))
        }
      }

      expect(await keysInLinks('other-key')).toEqual({
        component: [null],
        other: [null]
      })
      expect(await keysInLinks(DISTRO_KEY)).toEqual({
        component: [DISTRO_KEY],
        other: [null]
      })
    }
  )

  it.each([
    'media-components?ids=1_jf-0-0&page=2&limit=10',
    'media-component-links?ids=1_jf-0-0',
    'media-countries?ids=US&page=2',
    'media-countries/US?expand=mediaLanguages',
    'media-languages?ids=529&page=2',
    'media-languages/529?metadataLanguageTags=en'
  ])(
    'leaves params outside the cache key out of links from %s',
    async (path) => {
      const first = await get(`${path}&stray=1&sessionId=first`)
      const second = await get(path)

      expect(hrefs(second.body)).not.toHaveLength(0)
      expect(hrefs(second.body).join()).not.toMatch(/stray|sessionId/)
      expect(hrefs(first.body)).toEqual(hrefs(second.body))
    }
  )

  it.each([
    'media-components',
    'media-components?metadataLanguageTags=',
    'media-components?ids=a,b&subTypes=film&languageIds=529&expand=languageIds&page=2&limit=10',
    'media-components/1_jf-0-0/languages',
    'media-components/1_jf-0-0/languages?languageIds=529,496&platform=web',
    'media-components/1_jf-0-0/languages/529',
    'media-components/1_jf-0-0/languages/529?expand=contains&platform=web',
    'media-component-links',
    'media-component-links?ids=',
    'media-component-links?ids=a,b&metadataLanguageTags=en',
    'media-countries',
    'media-countries?ids=US&expand=mediaLanguages&metadataLanguageTags=en',
    'media-countries/US?expand=mediaLanguages&metadataLanguageTags=en',
    'media-languages',
    'media-languages?ids=529&bcp47=en&iso3=eng&term=e&metadataLanguageTags=en',
    'media-languages/529?metadataLanguageTags=en'
  ])(
    'reaches the same cache entry through the self link of %s',
    async (path) => {
      const { body } = await get(path)
      const entries = [...store.keys()]
      const { self } = (body as { _links: { self: Link } })._links

      await get(self.href.replace('http://api.arclight.org/v2/', ''))

      expect(entries).not.toHaveLength(0)
      expect([...store.keys()]).toEqual(entries)
    }
  )

  it('returns each caller their own apiSessionId from one media-components entry', async () => {
    const first = await get('media-components?ids=1_jf-0-0&apiSessionId=first')
    const second = await get(
      'media-components?ids=1_jf-0-0&apiSessionId=second'
    )

    expect(first.body).toMatchObject({ apiSessionId: 'first' })
    expect(second.body).toMatchObject({ apiSessionId: 'second' })
    expect(findManyVideos).toHaveBeenCalledTimes(1)
  })

  it.each([
    'media-components/1_jf-0-0/languages',
    'media-components/1_jf-0-0/languages/529'
  ])('escapes the apiSessionId in the embed players from %s', async (path) => {
    const { body } = await get(
      `${path}?platform=web&apiSessionId=${encodeURIComponent('a" b="c')}`
    )
    const text = JSON.stringify(body)

    expect(text.match(/&apiSessionId=a%22%20b%3D%22c&player/g)).toHaveLength(2)
  })

  it('keeps the other query params in pagination links', async () => {
    const { body } = await get(
      'media-components?ids=a,b&page=2&limit=10&apiKey=first-key'
    )

    expect(body).toMatchObject({
      _links: {
        self: {
          href: 'http://api.arclight.org/v2/media-components?ids=a%2Cb&metadataLanguageTags=en&page=2&limit=10'
        },
        next: {
          href: 'http://api.arclight.org/v2/media-components?ids=a%2Cb&metadataLanguageTags=en&page=3&limit=10'
        }
      }
    })
  })

  it.each([
    ['media-components?ids=529', 'media-components?languageIds=529'],
    ['media-components?subTypes=529', 'media-components?ids=529'],
    ['media-components?expand=a&ids=b', 'media-components?ids=a,b'],
    [
      `media-components?ids=${list(21, 'a')}`,
      `media-components?ids=${list(21, 'b')}`
    ],
    [
      `media-components?languageIds=${list(21, 'a')}`,
      `media-components?languageIds=${list(21, 'b')}`
    ],
    [
      'media-component-links?ids=en',
      'media-component-links?metadataLanguageTags=en'
    ],
    [
      `media-component-links?ids=${list(21, 'a')}`,
      `media-component-links?ids=${list(21, 'b')}`
    ],
    [
      `media-components/1/languages?languageIds=${list(21, 'a')}`,
      `media-components/1/languages?languageIds=${list(21, 'b')}`
    ],
    ['media-languages?ids=en', 'media-languages?bcp47=en'],
    ['media-languages?bcp47=eng', 'media-languages?iso3=eng'],
    [
      `media-languages?ids=${list(21, 'a')}`,
      `media-languages?ids=${list(21, 'b')}`
    ],
    ['media-countries?ids=a,b', 'media-countries?ids=a&expand=b'],
    [
      'media-components/1/languages?platform=ios&apiKey=other-key',
      `media-components/1/languages?platform=ios&apiKey=${DISTRO_KEY}`
    ],
    [
      'media-components/1?platform=ios&apiKey=other-key',
      `media-components/1?platform=ios&apiKey=${DISTRO_KEY}`
    ],
    [
      'media-components/1/languages/529?apiSessionId=a',
      'media-components/1/languages/529?apiSessionId=b'
    ],
    [
      'media-components/1/languages/529?platform=ios&apiKey=other-key',
      `media-components/1/languages/529?platform=ios&apiKey=${DISTRO_KEY}`
    ]
  ])('does not share an entry between %s and %s', async (first, second) => {
    const upstreamCalls = (): number =>
      apolloQuery.mock.calls.length +
      findManyVideos.mock.calls.length +
      findUniqueVideo.mock.calls.length

    await get(first)
    const afterFirst = upstreamCalls()
    await get(second)

    expect(afterFirst).toBeGreaterThan(0)
    expect(upstreamCalls()).toBe(afterFirst * 2)
  })

  it.each([
    ['media-components/1_jf-0-0', 'media-component:1_jf-0-0:'],
    [
      'media-components/1_jf-0-0/languages',
      'media-component-languages:1_jf-0-0:'
    ],
    [
      'media-components/1_jf-0-0/languages/529',
      'media-component-language:1_jf-0-0:'
    ]
  ])(
    'keeps the media component id readable in the key for %s',
    async (path, prefix) => {
      await get(path)

      expect([...store.keys()]).toEqual([
        expect.stringContaining(`arclight:v2:${prefix}`)
      ])
    }
  )

  it('serves a repeated request from the cache', async () => {
    await get('media-components?ids=529')
    await get('media-components?ids=529')

    expect(findManyVideos).toHaveBeenCalledTimes(1)
  })
})
