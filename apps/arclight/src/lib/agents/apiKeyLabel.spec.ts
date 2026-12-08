import { logger } from '../../logger'

import { getApiKeyLabel } from './apiKeyLabel'

vi.mock('../../logger', () => ({ logger: { warn: vi.fn() } }))

const fetchMock = vi.fn()

function found(record: { desc: string | null } | null): Response {
  return Response.json({ data: { arclightApiKeyByKey: record } })
}

describe('getApiKeyLabel', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('looks the key up again once the cache entry expires', async () => {
    fetchMock
      .mockResolvedValueOnce(found({ desc: 'Before' }))
      .mockResolvedValueOnce(found(null))
    expect(await getApiKeyLabel('k-ttl')).toBe('Before')
    expect(await getApiKeyLabel('k-ttl')).toBe('Before')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(5 * 60 * 1000)
    expect(await getApiKeyLabel('k-ttl')).toBe('anonymous')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failed lookup or log the key', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('gateway down'))
      .mockResolvedValueOnce(found({ desc: 'Recovered' }))
    expect(await getApiKeyLabel('k-secret')).toBe('anonymous')
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      'k-secret'
    )
    expect(await getApiKeyLabel('k-secret')).toBe('Recovered')
  })
})
