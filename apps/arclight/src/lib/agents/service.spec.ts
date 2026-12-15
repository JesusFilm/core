import { OfferedLanguage } from './offered'
import { AgentsError, TERMS, createAgentsService } from './service'
import {
  AgentsSource,
  LanguageRef,
  ListingRecord,
  MediaRecord,
  SourceError
} from './source'

const SPANISH: LanguageRef = { id: '21028', code: 'es', name: 'Spanish' }
const ENGLISH: LanguageRef = { id: '529', code: 'en', name: 'English' }
const FRENCH: LanguageRef = { id: '496', code: 'fr', name: 'French' }

const OFFERED: OfferedLanguage[] = [
  { bcp47: 'en', name: 'English', nativeName: 'English' },
  { bcp47: 'es', name: 'Spanish', nativeName: 'Español' },
  { bcp47: 'fr', name: 'French', nativeName: 'Français' }
]

function listing(
  id: string,
  title: string | null,
  label = 'segment'
): ListingRecord {
  return {
    id,
    label,
    title,
    hasDescription: title != null,
    imageUrl: null,
    variant: title == null ? null : { id: `${id}-v`, durationMs: 61_400 }
  }
}

const LISTINGS: Record<string, Record<string, ListingRecord>> = {
  [SPANISH.id]: {
    root: listing('root', 'Película JESÚS', 'featureFilm'),
    a: listing('a', 'El nacimiento de Jesús'),
    b: listing('b', null),
    c: listing('c', 'Jesús sana')
  },
  [ENGLISH.id]: {
    root: listing('root', 'JESUS', 'featureFilm'),
    a: listing('a', 'Birth of Jesus'),
    b: listing('b', 'Jesus Teaches'),
    c: listing('c', 'Jesus Heals')
  }
}

function media(overrides: Partial<MediaRecord> = {}): MediaRecord {
  return {
    id: 'a',
    label: 'segment',
    title: [
      { value: 'El nacimiento de Jesús', languageId: SPANISH.id },
      { value: 'Birth of Jesus', languageId: ENGLISH.id }
    ],
    description: [
      { value: 'Descripción', languageId: SPANISH.id },
      { value: 'Description', languageId: ENGLISH.id }
    ],
    snippet: [{ value: 'Snippet', languageId: ENGLISH.id }],
    studyQuestions: [],
    bibleCitations: [
      {
        osisId: 'Luke',
        bookNames: [{ value: 'Lucas', languageId: SPANISH.id }],
        chapterStart: 1,
        verseStart: 1,
        chapterEnd: 2,
        verseEnd: 20
      },
      {
        osisId: 'Luke',
        bookNames: [{ value: 'Lucas', languageId: SPANISH.id }],
        chapterStart: 3,
        verseStart: 1,
        chapterEnd: 3,
        verseEnd: 5
      },
      {
        osisId: 'Matt',
        bookNames: [],
        chapterStart: 4,
        verseStart: null,
        chapterEnd: null,
        verseEnd: null
      }
    ],
    imageUrl: null,
    variantLanguages: [SPANISH, ENGLISH],
    ...overrides
  }
}

function fakeSource(overrides: Partial<AgentsSource> = {}): AgentsSource {
  return {
    getMedia: async (id) =>
      id === 'root'
        ? media({ id: 'root', label: 'featureFilm' })
        : id === 'a'
          ? media()
          : null,
    getVariant: async (mediaId) => ({
      id: `${mediaId}-v`,
      hls: 'https://example.com/a.m3u8',
      shareUrl: null,
      durationMs: 61_400,
      downloadable: true,
      downloads: []
    }),
    getChildIds: async (id) => (id === 'root' ? ['a', 'b', 'c'] : []),
    findLanguages: async (code) =>
      [SPANISH, ENGLISH].filter((l) => l.code === code),
    listInLanguage: async (ids, languageId) =>
      ids.flatMap((id) => {
        const record = LISTINGS[languageId]?.[id]
        return record == null ? [] : [record]
      }),
    ...overrides
  }
}

function service(source: AgentsSource = fakeSource()) {
  return createAgentsService(source, async () => OFFERED, [
    { id: 'root', collection: 'JESUS' }
  ])
}

function numberedSource(count: number): AgentsSource {
  const childIds = Array.from({ length: count }, (_, i) => `k${i + 1}`)
  return fakeSource({
    getChildIds: async (id) => (id === 'root' ? childIds : []),
    listInLanguage: async (ids, languageId) =>
      languageId === ENGLISH.id
        ? ids.map((id) => listing(id, `Clip ${id}`))
        : []
  })
}

async function rejection(promise: Promise<unknown>): Promise<AgentsError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  if (!(error instanceof AgentsError)) throw new Error('expected AgentsError')
  return error
}

describe('createAgentsService', () => {
  describe('catalog', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('reloads curated children once the cache expires', async () => {
      vi.useFakeTimers()
      let childIds = ['a']
      const agents = service(fakeSource({ getChildIds: async () => childIds }))
      const ids = async (): Promise<string[]> =>
        (await agents.search({ language: 'en' })).results.map((r) => r.id)
      expect(await ids()).toEqual(['root', 'a'])
      childIds = ['a', 'c']
      expect(await ids()).toEqual(['root', 'a'])
      vi.advanceTimersByTime(10 * 60 * 1000)
      expect(await ids()).toEqual(['root', 'a', 'c'])
    })
  })

  describe('search', () => {
    it('matches every word without regard to accents', async () => {
      const result = await service().search({ language: 'es', query: 'jesus' })
      expect(result.results.map((r) => r.id)).toEqual(['root', 'a', 'c'])
      expect(result.results[1]).toMatchObject({
        parent: { id: 'root', title: 'Película JESÚS' },
        durationSeconds: 61
      })
    })

    it('leaves out items with no title in the language', async () => {
      const result = await service().search({ language: 'es', query: '' })
      expect(result.results.map((r) => r.id)).not.toContain('b')
    })

    it('rejects a language outside the offered set', async () => {
      const error = await rejection(service().search({ language: 'zh' }))
      expect(error.status).toBe(404)
      expect(error.toJSON()).toMatchObject({
        error: 'not_offered',
        languages: ['en', 'es', 'fr']
      })
    })

    it('explains that a catalog language is not in v1 yet', async () => {
      const source = fakeSource({
        findLanguages: async (code) =>
          code === 'sw' ? [{ id: '1', code: 'sw', name: 'Swahili' }] : []
      })
      const error = await rejection(service(source).search({ language: 'sw' }))
      expect(error.toJSON()).toEqual({
        error: 'not_offered',
        message:
          'Swahili ("sw") is in the Jesus Film catalog but is not offered in Arclight for AI v1 yet. Retry with one of languages.',
        language: 'sw',
        reason: 'not_in_v1',
        languages: ['en', 'es', 'fr']
      })
    })

    it('says when a code is not in the catalog at all', async () => {
      const error = await rejection(service().search({ language: 'sw-ke' }))
      expect(error.toJSON()).toMatchObject({
        reason: 'unknown_language',
        message: expect.stringContaining('"sw-ke" is not a language code')
      })
    })

    it('finds a mixed-case catalog code after lowercasing the request', async () => {
      const source = fakeSource({
        findLanguages: async (code) =>
          code === 'zh-Hans'
            ? [{ id: '2', code: 'zh-Hans', name: 'Chinese, Simplified' }]
            : []
      })
      const error = await rejection(
        service(source).search({ language: 'zh-Hans' })
      )
      expect(error.toJSON()).toMatchObject({
        reason: 'not_in_v1',
        language: 'zh-hans',
        message: expect.stringContaining('Chinese, Simplified ("zh-hans")')
      })
    })

    it('still answers not_offered when the catalog lookup fails', async () => {
      const source = fakeSource({
        findLanguages: async () => {
          throw new SourceError('down')
        }
      })
      const error = await rejection(service(source).search({ language: 'sw' }))
      expect(error.status).toBe(404)
      expect(error.toJSON()).toMatchObject({
        message:
          '"sw" is not offered in Arclight for AI v1. Retry with one of languages.',
        languages: ['en', 'es', 'fr']
      })
      expect(error.toJSON()).not.toHaveProperty('reason')
    })

    it('explains an empty result and counts what the language offers', async () => {
      const result = await service().search({ language: 'es', query: 'zzz' })
      expect(result.total).toBe(0)
      expect(result.hint).toBe(
        'No Spanish title contains every word of "zzz". Search matches titles in Spanish only, not descriptions or other languages. Try fewer or different words, or omit q to list all 3 titles offered in "es".'
      )
    })

    it('explains a collection with nothing offered in the language', async () => {
      const agents = createAgentsService(fakeSource(), async () => OFFERED, [
        { id: 'root', collection: 'JESUS' },
        { id: 'luke', collection: 'LUMO' }
      ])
      const result = await agents.search({ language: 'es', collection: 'LUMO' })
      expect(result.total).toBe(0)
      expect(result.hint).toBe(
        'Nothing in LUMO is offered in Spanish ("es"). Try another language from GET /agents/v1/languages or drop collection.'
      )
    })

    it('gives no hint when something matches', async () => {
      const result = await service().search({ language: 'es', query: 'jesus' })
      expect(result.hint).toBeUndefined()
    })

    it('marks collections as not playable and carries the terms', async () => {
      const source = fakeSource({
        listInLanguage: async (ids) =>
          ids.map((id) =>
            id === 'root'
              ? listing('root', 'Gospels', 'collection')
              : listing(id, `Clip ${id}`)
          )
      })
      const result = await service(source).search({ language: 'en' })
      expect(result.results.map((r) => [r.id, r.playable])).toEqual([
        ['root', false],
        ['a', true],
        ['b', true],
        ['c', true]
      ])
      expect(result.terms).toEqual(TERMS)
    })

    it('pages results by cursor', async () => {
      const first = await service().search({ language: 'en', limit: 3 })
      expect(first.total).toBe(4)
      expect(first.results.map((r) => r.id)).toEqual(['root', 'a', 'b'])
      expect(first.nextCursor).toBe('3')

      const second = await service().search({
        language: 'en',
        limit: 3,
        cursor: first.nextCursor ?? undefined
      })
      expect(second.results.map((r) => r.id)).toEqual(['c'])
      expect(second.nextCursor).toBeNull()
    })

    it('rejects an unknown collection', async () => {
      const error = await rejection(
        service().search({ language: 'en', collection: 'Nope' })
      )
      expect(error.code).toBe('bad_request')
      expect(error.status).toBe(400)
    })

    it('requires every word of the query to match the title', async () => {
      const ids = async (query: string): Promise<string[]> =>
        (await service().search({ language: 'en', query })).results.map(
          (r) => r.id
        )
      expect(await ids('jesus heals')).toEqual(['c'])
      expect(await ids('birth jesus')).toEqual(['a'])
      expect(await ids('jesus nowhere')).toEqual([])
    })

    it('filters by collection', async () => {
      const source = fakeSource({
        listInLanguage: async (ids, languageId) =>
          ids.flatMap((id) => {
            if (id === 'luke') return [listing('luke', 'Luke', 'collection')]
            const record = LISTINGS[languageId]?.[id]
            return record == null ? [] : [record]
          })
      })
      const agents = createAgentsService(source, async () => OFFERED, [
        { id: 'root', collection: 'JESUS' },
        { id: 'luke', collection: 'LUMO' }
      ])
      const lumo = await agents.search({ language: 'en', collection: 'lumo' })
      expect(lumo.results.map((r) => [r.id, r.collection])).toEqual([
        ['luke', 'LUMO']
      ])
      const jesus = await agents.search({ language: 'en', collection: 'JESUS' })
      expect(jesus.results.map((r) => r.id)).toEqual(['root', 'a', 'b', 'c'])
    })
  })

  describe('getVideo', () => {
    it('never falls back to another language', async () => {
      const error = await rejection(service().getVideo('a', 'fr'))
      expect(error.toJSON()).toMatchObject({
        error: 'not_offered',
        videoId: 'a',
        reason: 'video_not_in_language',
        languages: ['en', 'es']
      })
    })

    it('rejects a video outside the catalog', async () => {
      const error = await rejection(service().getVideo('other', 'en'))
      expect(error.code).toBe('video_not_found')
    })

    it('formats bible references and lists untranslated fields', async () => {
      const video = await service().getVideo('a', 'es')
      expect(video.bibleCitations.map((c) => c.reference)).toEqual([
        'Lucas 1:1-2:20',
        'Lucas 3:1-5',
        'Matt 4'
      ])
      expect(video.untranslated).toEqual([
        'snippet',
        'studyQuestions',
        'bibleCitations'
      ])
      expect(video.title).toBe('El nacimiento de Jesús')
      expect(video.media?.embed.url).toContain('refId=a-v')
    })

    it('points only collections at their children when media is null', async () => {
      const noStream = fakeSource({ getVariant: async () => null })
      const video = await service(noStream).getVideo('a', 'es')
      expect(video.media).toBeNull()
      expect(video.hint).toBeUndefined()

      const collection = await service(
        fakeSource({
          getMedia: async (id) =>
            id === 'root' ? media({ id: 'root', label: 'collection' }) : null
        })
      ).getVideo('root', 'es')
      expect(collection.media).toBeNull()
      expect(collection.hint).toContain('/agents/v1/videos/root/children')
    })

    it('defaults to English when the language is omitted', async () => {
      const video = await service().getVideo('a')
      expect(video.language.bcp47).toBe('en')
      expect(video.title).toBe('Birth of Jesus')
      expect(video.description).toBe('Description')
    })

    it("lists the video's languages when the language is not offered", async () => {
      const error = await rejection(service().getVideo('a', 'zh'))
      expect(error.status).toBe(404)
      expect(error.toJSON()).toMatchObject({
        error: 'not_offered',
        videoId: 'a',
        language: 'zh',
        languages: ['en', 'es']
      })
    })

    it('rejects an offered language with a variant but no translated title', async () => {
      const source = fakeSource({
        getMedia: async (id) =>
          id === 'a'
            ? media({
                variantLanguages: [SPANISH, ENGLISH, FRENCH],
                description: [
                  { value: 'Descripción', languageId: SPANISH.id },
                  { value: 'Description', languageId: ENGLISH.id },
                  { value: 'Description FR', languageId: FRENCH.id }
                ]
              })
            : null
      })
      const error = await rejection(service(source).getVideo('a', 'fr'))
      expect(error.status).toBe(404)
      expect(error.toJSON()).toMatchObject({
        error: 'not_offered',
        languages: ['en', 'es']
      })
    })

    it('shows no text or media from another language', async () => {
      const getVariant = vi.fn(fakeSource().getVariant)
      const source = fakeSource({
        getVariant,
        listInLanguage: async (ids, languageId) =>
          ids.flatMap((id) => {
            const record =
              languageId === SPANISH.id && id === 'root'
                ? undefined
                : LISTINGS[languageId]?.[id]
            return record == null ? [] : [record]
          })
      })
      const video = await service(source).getVideo('a', 'es')
      expect(video.parent).toEqual({ id: 'root', title: null })
      expect(video.snippet).toBeNull()
      expect(getVariant).toHaveBeenCalledWith('a', SPANISH.id)
      expect(getVariant).not.toHaveBeenCalledWith('a', ENGLISH.id)
      const text = JSON.stringify(video)
      for (const english of [
        'Birth of Jesus',
        'Jesus Teaches',
        'Jesus Heals',
        '"Description"',
        '"Snippet"'
      ]) {
        expect(text).not.toContain(english)
      }

      const root = await service().getVideo('root', 'es')
      expect(root.children.map((c) => [c.id, c.title])).toEqual([
        ['a', 'El nacimiento de Jesús'],
        ['c', 'Jesús sana']
      ])
      expect(root.omittedChildren).toBe(1)
      expect(JSON.stringify(root)).not.toContain('Jesus Teaches')
    })

    it('rejects an id outside the curated set even when the source has it', async () => {
      const source = fakeSource({
        getMedia: async (id) => media({ id })
      })
      const error = await rejection(service(source).getVideo('elsewhere'))
      expect(error.status).toBe(404)
      expect(error.toJSON()).toMatchObject({
        error: 'video_not_found',
        videoId: 'elsewhere'
      })
      const children = await rejection(
        service(source).listChildren('elsewhere', {})
      )
      expect(children.code).toBe('video_not_found')
    })

    it('returns a collection with null media and its children', async () => {
      const video = await service(
        fakeSource({
          getMedia: async (id) =>
            id === 'root' ? media({ id: 'root', label: 'collection' }) : null
        })
      ).getVideo('root', 'es')
      expect(video.type).toBe('collection')
      expect(video.media).toBeNull()
      expect(video.children.map((c) => c.id)).toEqual(['a', 'c'])
      expect(video.childrenCount).toBe(2)
    })

    it('inlines the first 20 children with a cursor to the rest', async () => {
      const video = await service(numberedSource(25)).getVideo('root', 'en')
      expect(video.childrenCount).toBe(25)
      expect(video.children).toHaveLength(20)
      expect(video.children[19].id).toBe('k20')
      expect(video.childrenNextCursor).toBe('20')
    })

    it('leaves untranslated optional fields null or empty and names them', async () => {
      const video = await service().getVideo('a', 'es')
      expect(video.snippet).toBeNull()
      expect(video.studyQuestions).toEqual([])
      expect(video.untranslated).toEqual(
        expect.arrayContaining(['snippet', 'studyQuestions'])
      )

      const english = await service().getVideo('a', 'en')
      expect(english.snippet).toBe('Snippet')
      expect(english.untranslated).not.toContain('snippet')
    })

    it('carries the terms block on every video', async () => {
      const agents = service()
      for (const [id, language] of [
        ['a', 'en'],
        ['a', 'es'],
        ['root', 'en']
      ]) {
        expect((await agents.getVideo(id, language)).terms).toEqual(TERMS)
      }
    })

    it('maps source failures to upstream_error', async () => {
      const error = await rejection(
        service(
          fakeSource({
            getMedia: async () => {
              throw new SourceError('Gateway returned 500 for media')
            }
          })
        ).getVideo('a', 'en')
      )
      expect(error.status).toBe(502)
      expect(error.code).toBe('upstream_error')
    })
  })

  describe('listChildren', () => {
    it('omits children not offered in the language and pages by cursor', async () => {
      const first = await service().listChildren('root', {
        language: 'es',
        limit: 1
      })
      expect(first).toMatchObject({
        childrenCount: 2,
        omittedChildren: 1,
        nextCursor: '1'
      })
      expect(first.children.map((c) => [c.id, c.order])).toEqual([['a', 1]])

      const second = await service().listChildren('root', {
        language: 'es',
        limit: 1,
        cursor: first.nextCursor ?? undefined
      })
      expect(second.children.map((c) => [c.id, c.order])).toEqual([['c', 3]])
      expect(second.nextCursor).toBeNull()
    })

    it('pages to the end', async () => {
      const agents = service(numberedSource(45))
      const ids: string[] = []
      let cursor: string | undefined
      do {
        const page = await agents.listChildren('root', {
          language: 'en',
          cursor
        })
        ids.push(...page.children.map((c) => c.id))
        cursor = page.nextCursor ?? undefined
      } while (cursor != null)
      expect(ids).toEqual(Array.from({ length: 45 }, (_, i) => `k${i + 1}`))
    })

    it('caps limit at 50', async () => {
      const page = await service(numberedSource(60)).listChildren('root', {
        language: 'en',
        limit: 500
      })
      expect(page.children).toHaveLength(50)
      expect(page.nextCursor).toBe('50')
    })

    it.each(['-1', 'abc', '1.5', '1e1', '0x14', ' 2', '+3'])(
      'rejects the invalid cursor %j',
      async (cursor) => {
        const error = await rejection(
          service().listChildren('root', { language: 'es', cursor })
        )
        expect(error.code).toBe('bad_request')
        expect(error.status).toBe(400)
      }
    )
  })

  it('maps source failures to upstream_error', async () => {
    const failing = fakeSource({
      getChildIds: async () => {
        throw new SourceError('Gateway returned 503 for children')
      }
    })
    const error = await rejection(service(failing).search({ language: 'en' }))
    expect(error.status).toBe(502)
    expect(error.code).toBe('upstream_error')
  })
})
