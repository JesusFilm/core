import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'
import { issueAuthoringDecision } from '@core/yoga/mcp/authoringContract'
import { mediaSourceKey } from '@core/yoga/mcp/mediaContract'
import type { ReadRequest } from '@core/yoga/mcp/readContract'

import {
  inspectHistoryMedia,
  mediaRequest,
  resolveEditMedia
} from './mcpMediaClient'
import type { JourneyReadsConfig } from './mcpReads'
import { emptyBlock, requiredString } from './mcpStructureState'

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

  it('returns a protected conflict for a verified cancellation key collision', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        Response.json({ error: 'IDEMPOTENCY_KEY_REUSED' }, { status: 403 })
      )
    vi.stubGlobal('fetch', fetcher)
    await expect(
      mediaRequest(config, 'credential', {
        request: {
          tool: 'journey_media_cancel',
          input: {
            journeyId: 'journey',
            jobId: '11111111-1111-4111-8111-111111111111',
            idempotencyKey: 'conflict'
          }
        }
      })
    ).resolves.toEqual({
      contractVersion: '1',
      kind: 'read_failure',
      code: 'IDEMPOTENCY_KEY_REUSED'
    })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it.each(
    (['duplicate', 'redo'] as const).flatMap((operation) =>
      [false, true].map((reversed) => ({ operation, reversed }))
    )
  )(
    'resolves only the copied Step images beside unrelated video Cards for $operation, reversed: $reversed',
    async ({ operation, reversed }) => {
      const db = mockDeep<PrismaClient>()
      const images = ['upload', 'unsplash'].map((id) => ({
        ...emptyBlock('journey', 'ImageBlock', id),
        parentBlockId: 'card',
        src: `https://images.unsplash.com/${id}`
      }))
      const rows = [
        { ...emptyBlock('journey', 'StepBlock', 'step') },
        {
          ...emptyBlock('journey', 'CardBlock', 'card'),
          parentBlockId: 'step'
        },
        {
          ...emptyBlock('journey', 'TypographyBlock', 'text'),
          parentBlockId: 'card'
        },
        ...images,
        ...['internal', 'mux', 'youTube'].flatMap((source) => [
          emptyBlock('journey', 'StepBlock', `${source}_step`),
          {
            ...emptyBlock('journey', 'CardBlock', `${source}_card`),
            parentBlockId: `${source}_step`
          },
          {
            ...emptyBlock('journey', 'VideoBlock', `${source}_video`),
            parentBlockId: `${source}_card`,
            source,
            videoId: 'video'
          }
        ])
      ]
      db.block.findMany.mockResolvedValue(rows as never)
      db.mcpEditHistory.findFirst.mockResolvedValue({
        changes: [
          {
            type: 'structure_restore',
            owners: [],
            actions: [],
            journey: [],
            siblings: [],
            blocks: images.map((row) => ({
              id: row.id,
              typename: row.typename,
              parentBlockId: row.parentBlockId,
              created: true,
              fields: ['deletedAt'],
              before: { ...row, deletedAt: '2026-12-28T00:00:00.000Z' },
              after: row
            }))
          }
        ]
      } as never)
      const expectedSources = images.map(({ id }) => ({
        source:
          operation === 'duplicate'
            ? ('existingImage' as const)
            : ('history' as const),
        blockId: requiredString(id)
      }))
      const expectedEntries = expectedSources.map((source, index) => [
        mediaSourceKey(source),
        {
          kind: 'image',
          src: images[index].src,
          width: 800,
          height: 600,
          blurhash: 'trusted'
        }
      ])
      const fetch = vi.fn<typeof globalThis.fetch>(async (url, options) => {
        if (typeof options?.body !== 'string')
          throw new Error('Expected serialized media input')
        const body = JSON.parse(options.body)
        if (url === owner.authoringUrl)
          return Response.json(
            issueAuthoringDecision(
              'credential',
              body,
              { expiresAt: Date.now() + 5000 } as Parameters<
                typeof issueAuthoringDecision
              >[2],
              owner.internalSecret
            )
          )
        expect(body.sources).toEqual(expectedSources)
        expect(body.mediaLibraryAllowed).toBe(true)
        return Response.json({
          data: {
            sources: Object.fromEntries(
              reversed ? [...expectedEntries].reverse() : expectedEntries
            ),
            requiresMediaLibrary: false
          }
        })
      })
      vi.stubGlobal('fetch', fetch)
      const request: ReadRequest =
        operation === 'duplicate'
          ? {
              tool: 'journey_edit',
              input: {
                journeyId: 'journey',
                expectedRevision: '8',
                idempotencyKey: 'copy',
                commands: [
                  {
                    type: 'block_duplicate',
                    source: { id: 'text' },
                    key: 'text_copy',
                    placement: { position: 'end' }
                  },
                  {
                    type: 'step_duplicate',
                    source: { id: 'step' },
                    key: 'step_copy',
                    placement: { position: 'end' }
                  }
                ]
              }
            }
          : {
              tool: 'journey_redo',
              input: {
                journeyId: 'journey',
                expectedRevision: '8',
                idempotencyKey: 'redo',
                entryId: 'entry'
              }
            }
      const resolved = await resolveEditMedia(
        owner,
        'credential',
        'permit',
        request,
        db,
        'connection',
        0,
        { website: false, languageId: '529' }
      )
      expect(Object.fromEntries(resolved.sources)).toEqual(
        Object.fromEntries(expectedEntries)
      )
      expect(resolved.requiresMediaLibrary).toBe(false)
      expect(fetch).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['undo', 'redo'] as const)(
    'inspects only sources restored by %s, excluding cleared, deleted and unrelated blocks',
    async (direction) => {
      const image = {
        ...emptyBlock('journey', 'ImageBlock', 'image'),
        src: 'https://imagedelivery.net/account/asset/public'
      }
      const video = {
        ...emptyBlock('journey', 'VideoBlock', 'video'),
        source: 'mux',
        videoId: 'video'
      }
      const rows = [
        { row: image, fields: ['src'] },
        { row: video, fields: ['videoId'] },
        { row: { ...image, id: 'cleared', src: null }, fields: ['src'] },
        {
          row: { ...image, id: 'deleted', deletedAt: '2026-12-01T00:00:00Z' },
          fields: ['deletedAt']
        },
        { row: { ...image, id: 'unrelated' }, fields: ['alt'] }
      ]
      const entry = {
        id: 'entry',
        changes: [
          {
            type: 'structure_restore',
            owners: [],
            actions: [],
            journey: [],
            siblings: [],
            blocks: rows.map(({ row, fields }) => ({
              id: row.id,
              typename: row.typename,
              parentBlockId: row.parentBlockId,
              created: false,
              fields,
              before:
                direction === 'undo'
                  ? row
                  : { ...row, src: null, videoId: null },
              after:
                direction === 'redo'
                  ? row
                  : { ...row, src: null, videoId: null }
            }))
          }
        ]
      }
      const fetch = vi
        .fn()
        .mockResolvedValue(
          Response.json({ data: { requiresMediaLibrary: true } })
        )
      vi.stubGlobal('fetch', fetch)
      expect(
        await inspectHistoryMedia(
          owner,
          'credential',
          'permit',
          {
            tool: 'journey_history',
            input: { journeyId: 'journey' }
          },
          entry,
          direction
        )
      ).toEqual({ requiresMediaLibrary: true })
      expect(fetch).toHaveBeenCalledOnce()
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
        sources: [
          { source: 'history', blockId: 'image' },
          { source: 'mux', videoId: 'video' }
        ],
        history: { entryId: 'entry', direction }
      })
      fetch.mockClear()
      entry.changes[0].blocks = entry.changes[0].blocks.slice(2)
      expect(
        await inspectHistoryMedia(
          { ...owner, media: undefined },
          'credential',
          'permit',
          {
            tool: 'journey_history',
            input: { journeyId: 'journey' }
          },
          entry,
          direction
        )
      ).toEqual({ requiresMediaLibrary: false })
      expect(fetch).not.toHaveBeenCalled()
    }
  )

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
      vi.fn().mockRejectedValue(new Error('IDEMPOTENCY_KEY_REUSED')),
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
