import { getWithStaleCache } from '../cache'

import { gatewaySource } from './gatewaySource'
import { SourceError } from './source'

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
})
