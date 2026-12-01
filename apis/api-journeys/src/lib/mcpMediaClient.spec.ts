import { mediaRequest } from './mcpMediaClient'

const config = {
  url: 'http://127.0.0.1:4005/mcp/media-sources',
  internalSecret: 'controlled-transport-secret-at-least-32'
}

describe('owning Media transport failures', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reports refused and malformed dependencies as unavailable without raw provider output', async () => {
    for (const fetcher of [
      vi.fn().mockRejectedValue(new Error('ECONNREFUSED private sentinel')),
      vi
        .fn()
        .mockResolvedValue(new Response('private sentinel', { status: 502 }))
    ]) {
      vi.stubGlobal('fetch', fetcher)
      await expect(mediaRequest(config, 'credential', {})).rejects.toThrow(
        /^DEPENDENCY_UNAVAILABLE$/
      )
      expect(fetcher).toHaveBeenCalledTimes(1)
    }
  })

  it('preserves non-enumerating denials and does not retry an uncertain operation', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' }, { status: 403 })
      )
    vi.stubGlobal('fetch', fetcher)
    await expect(
      mediaRequest(config, 'credential', {
        request: { tool: 'journey_media_start' }
      })
    ).rejects.toThrow(/^ACCESS_DENIED_OR_NOT_FOUND$/)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
  })
})
