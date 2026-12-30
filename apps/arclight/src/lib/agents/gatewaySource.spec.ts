import { getWithStaleCache } from '../cache'

import { gatewaySource } from './gatewaySource'
import { AgentsError, createAgentsService } from './service'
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

  describe('mixed-case catalog codes', () => {
    const CATALOG = [
      { id: '21046', bcp47: 'es-ES', name: 'Spanish, Castilian' },
      { id: '21064', bcp47: 'pt-PT', name: 'Portuguese, Portugal' },
      { id: '139082', bcp47: 'bn-BD', name: 'Bengali, Bangladesh' },
      { id: '23221', bcp47: 'zh-Hant-TW', name: 'Chinese, Traditional' },
      { id: '17760', bcp47: 'ms-pse-x-Serawai', name: 'Malay, Serawai' },
      { id: '9', bcp47: 'TEC', name: 'Terik' }
    ]

    beforeEach(() => {
      fetchMock.mockImplementation(async (_url, init) => {
        const body = typeof init?.body === 'string' ? init.body : '{}'
        const { variables } = JSON.parse(body) as {
          variables: { code: string }
        }
        const languages = CATALOG.filter((l) => l.bcp47 === variables.code).map(
          (l) => ({
            id: l.id,
            bcp47: l.bcp47,
            name: [{ value: l.name, primary: true }]
          })
        )
        return Response.json({ data: { languages } })
      })
    })

    it('keeps a language the gateway returns in mixed case', async () => {
      await expect(gatewaySource.findLanguages('es-ES')).resolves.toEqual([
        { id: '21046', code: 'es-es', name: 'Spanish, Castilian' }
      ])
    })

    it.each(CATALOG.map((l) => l.bcp47))(
      'refuses %s as not_in_v1, not unknown_language',
      async (code) => {
        const agents = createAgentsService(gatewaySource, async () => [
          { bcp47: 'en', name: 'English', nativeName: 'English' }
        ])
        const error = await agents.search({ language: code }).catch((e) => e)
        expect(error).toBeInstanceOf(AgentsError)
        expect((error as AgentsError).toJSON()).toMatchObject({
          error: 'not_offered',
          reason: 'not_in_v1',
          language: code.toLowerCase()
        })
      }
    )
  })
})
