import { OfferedLanguage } from './offered'
import { AgentsError, createAgentsService } from './service'
import {
  AgentsSource,
  LanguageRef,
  ListingRecord,
  MediaRecord,
  SourceError
} from './source'

const SPANISH: LanguageRef = { id: '21028', code: 'es', name: 'Spanish' }
const ENGLISH: LanguageRef = { id: '529', code: 'en', name: 'English' }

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
    })
  })

  describe('getVideo', () => {
    it('never falls back to another language', async () => {
      const error = await rejection(service().getVideo('a', 'fr'))
      expect(error.toJSON()).toMatchObject({
        error: 'not_offered',
        videoId: 'a',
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

    it('rejects an invalid cursor', async () => {
      const error = await rejection(
        service().listChildren('root', { language: 'es', cursor: '-1' })
      )
      expect(error.code).toBe('bad_request')
    })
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
