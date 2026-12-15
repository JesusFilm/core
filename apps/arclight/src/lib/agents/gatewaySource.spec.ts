import { getWithStaleCache } from '../cache'

import { gatewaySource } from './gatewaySource'
import { SourceError } from './source'

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }))

vi.mock('../../logger', () => ({
  logger: { child: () => ({ warn, info: vi.fn(), error: vi.fn() }) }
}))

const { cacheStore } = vi.hoisted(() => ({
  cacheStore: new Map<string, unknown>()
}))

vi.mock('../cache', () => ({
  generateCacheKey: (parts: Array<string | number>) => parts.join(':'),
  getWithStaleCache: vi.fn(
    async (key: string, fetchFn: () => Promise<unknown>) => {
      const cached = cacheStore.get(key)
      if (cached) return cached
      try {
        const fresh = await fetchFn()
        cacheStore.set(key, fresh)
        return fresh
      } catch {
        return await fetchFn()
      }
    }
  )
}))

const fetchMock = vi.fn<typeof fetch>()

describe('gatewaySource', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    cacheStore.clear()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    warn.mockReset()
  })

  it('warns when one gateway request takes longer than 1000 ms', async () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(1500)
    fetchMock.mockResolvedValue(
      Response.json({ data: { video: { children: [] } } })
    )
    await gatewaySource.getChildIds('slow')
    expect(warn).toHaveBeenCalledWith(
      { query: 'children', durationMs: 1500 },
      'Slow gateway request'
    )
  })

  it('does not warn when a gateway request is fast', async () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(1000)
    fetchMock.mockResolvedValue(
      Response.json({ data: { video: { children: [] } } })
    )
    await gatewaySource.getChildIds('fast')
    expect(warn).not.toHaveBeenCalled()
  })

  it('treats a non-ok response as a SourceError', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html>Bad gateway</html>', { status: 502 })
    )
    await expect(gatewaySource.getChildIds('status-error')).rejects.toThrow(
      SourceError
    )
  })

  it('treats a network failure as a SourceError', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))
    await expect(gatewaySource.getChildIds('network-error')).rejects.toThrow(
      SourceError
    )
  })

  it('treats an unparseable body as a SourceError', async () => {
    fetchMock.mockResolvedValue(new Response('not json', { status: 200 }))
    await expect(gatewaySource.getChildIds('parse-error')).rejects.toThrow(
      SourceError
    )
  })

  it('trims titles and nulls blank ones in the listing', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({
        data: {
          videos: [
            {
              id: '1_jf-0-0',
              label: 'featureFilm',
              title: [{ value: 'यीशु ' }],
              description: [{ value: 'x' }],
              images: [],
              variants: []
            },
            {
              id: 'blank',
              label: 'segment',
              title: [{ value: '  ' }],
              description: [{ value: ' &#13;&nbsp; ' }],
              images: [],
              variants: []
            }
          ]
        }
      })
    )
    const [film, blank] = await gatewaySource.listInLanguage(
      ['1_jf-0-0', 'blank'],
      '6464'
    )
    expect(film.title).toBe('यीशु')
    expect(film.hasDescription).toBe(true)
    expect(blank.title).toBeNull()
    expect(blank.hasDescription).toBe(false)
  })

  it('decodes entities in media text and drops blank entries', async () => {
    const english = { id: '529' }
    const hindi = { id: '6464' }
    fetchMock.mockImplementation(async () =>
      Response.json({
        data: {
          video: {
            id: 'media',
            label: 'segment',
            title: [{ value: ' Magdalena ', language: english }],
            description: [
              { value: 'A&#13;&#13;B', language: english },
              { value: ' &#13;&nbsp; ', language: hindi }
            ],
            snippet: [],
            studyQuestions: [],
            bibleCitations: [],
            images: [],
            variants: []
          }
        }
      })
    )
    const media = await gatewaySource.getMedia('media')
    expect(media?.title).toEqual([{ value: 'Magdalena', languageId: '529' }])
    expect(media?.description).toEqual([
      { value: 'A\n\nB', languageId: '529' }
    ])
  })

  it('serves a second identical read from the agents cache', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ data: { video: { children: [{ id: 'child' }] } } })
    )
    expect(await gatewaySource.getChildIds('parent')).toEqual(['child'])
    expect(await gatewaySource.getChildIds('parent')).toEqual(['child'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(getWithStaleCache).toHaveBeenCalledWith(
      'agents:children:{"id":"parent"}',
      expect.any(Function)
    )
  })

  it('caches a video that is not found', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ errors: [{ message: 'video not found' }] })
    )
    expect(await gatewaySource.getMedia('missing')).toBeNull()
    expect(await gatewaySource.getMedia('missing')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not cache an upstream error', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ errors: [{ message: 'boom' }] })
    )
    await expect(gatewaySource.getChildIds('broken')).rejects.toThrow(
      SourceError
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(cacheStore.size).toBe(0)
    fetchMock.mockImplementation(async () =>
      Response.json({ data: { video: { children: [{ id: 'child' }] } } })
    )
    expect(await gatewaySource.getChildIds('broken')).toEqual(['child'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('treats not found from a list query as a SourceError', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ errors: [{ message: 'language not found' }] })
    )
    await expect(
      gatewaySource.listInLanguage(['missing'], '529')
    ).rejects.toThrow(SourceError)
  })
})
