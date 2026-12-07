import { gatewaySource } from './gatewaySource'
import { SourceError } from './source'

const fetchMock = vi.fn<typeof fetch>()

describe('gatewaySource', () => {
  beforeEach(() => {
    fetchMock.mockReset()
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

  it('returns null for a video that is not found, without caching it', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ errors: [{ message: 'video not found' }] })
    )
    expect(await gatewaySource.getMedia('missing')).toBeNull()
    expect(await gatewaySource.getMedia('missing')).toBeNull()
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
