import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'
import { issueAuthoringDecision } from '@core/yoga/mcp/authoringContract'

import { mediaRequest, resolveEditMedia } from './mcpMediaClient'
import type { JourneyReadsConfig } from './mcpReads'

const config = {
  url: 'http://127.0.0.1:4005/mcp/media-sources',
  internalSecret: 'controlled-transport-secret-at-least-32'
}

const owner: JourneyReadsConfig & { media: typeof config } = {
  issuer: 'https://auth.example',
  audience: 'https://gateway.example/mcp/reads',
  environment: 'local',
  publicKey: { kty: 'RSA', n: 'synthetic', e: 'AQAB' },
  internalSecret: 'controlled-owner-secret-at-least-32',
  authorityUrl: 'https://auth.example',
  authoritySecret: 'controlled-authority-secret-at-least-32',
  adminOrigin: 'https://admin.example',
  authoringUrl: 'https://mcp.example/internal/authoring/decision',
  media: config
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
        owner,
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

  it.each([true, false])(
    'forwards verified library access only when MCP grants it (%s)',
    async (allowed) => {
      const source = { source: 'library' as const, id: 'image' }
      const fetch = vi
        .fn()
        .mockImplementation(async (url: string, init: RequestInit) => {
          if (typeof init.body !== 'string')
            throw new Error('Expected JSON body')
          const body = JSON.parse(init.body)
          if (url === owner.authoringUrl) {
            expect(body.features).toEqual(['mediaLibrary'])
            return allowed
              ? Response.json(
                  issueAuthoringDecision(
                    'credential',
                    body,
                    { expiresAt: Date.now() + 5000 } as Parameters<
                      typeof issueAuthoringDecision
                    >[2],
                    owner.internalSecret
                  )
                )
              : Response.json(
                  { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
                  { status: 403 }
                )
          }
          expect(body.mediaLibraryAllowed).toBe(allowed ? true : undefined)
          return Response.json({
            data: { sources: {}, requiresMediaLibrary: false }
          })
        })
      vi.stubGlobal('fetch', fetch)
      await expect(
        resolveEditMedia(
          owner,
          'credential',
          'permit',
          {
            tool: 'journey_edit',
            input: {
              journeyId: 'journey',
              expectedRevision: '1',
              idempotencyKey: 'cover',
              commands: [
                {
                  type: 'media_slot_set',
                  target: { slot: 'social' },
                  media: { kind: 'image', source }
                }
              ]
            }
          },
          mockDeep<PrismaClient>(),
          'connection',
          0,
          { website: false, languageId: 'english' }
        )
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(fetch).toHaveBeenCalledTimes(2)
    }
  )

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
