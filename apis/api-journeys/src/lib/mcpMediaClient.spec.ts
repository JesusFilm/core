import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import { mediaRequest, resolveEditMedia } from './mcpMediaClient'

const config = {
  url: 'http://127.0.0.1:4005/mcp/media-sources',
  internalSecret: 'controlled-transport-secret-at-least-32'
}

describe('owning Media transport failures', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('duplicates content without a provider dependency when no media source is involved', async () => {
    const db = mockDeep<PrismaClient>()
    db.block.findMany.mockResolvedValue([
      { id: 'text', typename: 'TypographyBlock', parentBlockId: 'card' }
    ] as never)
    const fetch = vi.fn().mockRejectedValue(new Error('Media unavailable'))
    vi.stubGlobal('fetch', fetch)
    expect(
      await resolveEditMedia(
        config,
        'credential',
        'permit',
        {
          tool: 'journey_edit',
          input: {
            journeyId: 'journey',
            expectedRevision: '1',
            idempotencyKey: 'copy',
            commands: [
              {
                type: 'block_duplicate',
                source: { id: 'text' },
                key: 'copy',
                placement: { position: 'end' }
              }
            ]
          }
        },
        db,
        'connection',
        0,
        { website: false, languageId: 'english' }
      )
    ).toMatchObject({ sources: new Map() })
    expect(fetch).not.toHaveBeenCalled()
  })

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
