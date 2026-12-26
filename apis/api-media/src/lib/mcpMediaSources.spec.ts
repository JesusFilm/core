import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient as JourneysDatabase } from '@core/prisma/journeys/client'
import type { PrismaClient as LanguagesDatabase } from '@core/prisma/languages/client'
import type { PrismaClient as MediaDatabase } from '@core/prisma/media/client'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import {
  fingerprint,
  internalSignature,
  postJson,
  readRequest,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import type { MediaProviders } from './mcpMediaProviders'
import {
  type MediaSourcesConfig,
  createMediaSourceHandler
} from './mcpMediaSources'

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn(),
  verifyReadCredential: vi.fn()
}))
function fixture() {
  const media = mockDeep<MediaDatabase>()
  const journeys = mockDeep<JourneysDatabase>()
  const languages = mockDeep<LanguagesDatabase>()
  languages.language.findMany.mockResolvedValue([])
  const providers = mockDeep<MediaProviders>()
  const request = readRequest.parse({
    tool: 'journey_media_search',
    input: { journeyId: 'journey', source: 'library', limit: 20 }
  })
  const claims = {
    ...dynamicPolicy,
    subject: 'alice',
    connectionId: 'connection',
    consentHistoryGeneration: 0,
    journeyIds: ['journey'],
    mode: 'edit',
    scope: 'journeys:edit',
    requestHash: fingerprint(request)
  }
  vi.mocked(verifyReadCredential).mockReturnValue(claims as never)
  vi.mocked(postJson).mockResolvedValue({ generation: 4 })
  journeys.journeyProfile.findUnique.mockResolvedValue({
    acceptedTermsAt: new Date()
  } as never)
  journeys.journey.findFirst.mockResolvedValue({
    teamId: 'team',
    status: 'published',
    revision: { revision: 1n },
    team: { userTeams: [] }
  } as never)
  const config: MediaSourcesConfig = {
    issuer: 'https://auth.example',
    audience: 'https://gateway.example/mcp/reads',
    environment: 'local',
    publicKey: { kty: 'RSA', n: 'synthetic', e: 'AQAB' },
    internalSecret: 'synthetic-internal-at-least-32-characters',
    authorityUrl: 'https://auth.example',
    authoritySecret: 'synthetic-authority-at-least-32-characters',
    imageAccount: 'account'
  }
  const handler = createMediaSourceHandler(
    config,
    media,
    journeys,
    languages,
    providers
  )
  const post = (payload: Record<string, unknown>) => {
    const body = JSON.stringify({
      credential: 'protected-context',
      permitId: '11111111-1111-4111-8111-111111111111',
      ...payload
    })
    return handler(
      new Request('https://media.example/mcp/media-sources', {
        method: 'POST',
        body,
        headers: {
          'x-mcp-signature': internalSignature(
            'protected-context',
            body,
            config.internalSecret
          )
        }
      })
    )
  }
  const invoke = (source: Record<string, unknown>, allowLibrary = false) =>
    post({
      request,
      sources: [source],
      ...(allowLibrary ? { mediaLibraryAllowed: true } : {})
    })
  const search = (source: Record<string, unknown>, allowLibrary = false) => {
    const input = { journeyId: 'journey', ...source }
    const request = readRequest.parse({ tool: 'journey_media_search', input })
    claims.requestHash = fingerprint(request)
    return post({
      request,
      search: request.input,
      ...(allowLibrary ? { mediaLibraryAllowed: true } : {})
    })
  }
  providers.image.mockResolvedValue({
    kind: 'image',
    src: 'https://imagedelivery.net/account/asset/public',
    width: 800,
    height: 600,
    blurhash: 'trusted'
  })
  return {
    media,
    journeys,
    languages,
    providers,
    claims,
    invoke,
    search,
    post
  }
}

describe('media source owner', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['undo', 'redo'] as const)(
    'classifies the restored image for %s using current Media provenance without provider effects',
    async (direction) => {
      const f = fixture()
      const request = readRequest.parse({
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      })
      f.claims.requestHash = fingerprint(request)
      const image = {
        typename: 'ImageBlock',
        deletedAt: null,
        src: 'https://imagedelivery.net/account/asset/public',
        width: 800,
        height: 600,
        blurhash: 'trusted'
      }
      f.journeys.mcpEditHistory.findFirst.mockResolvedValue({
        changes: [
          {
            type: 'structure_restore',
            blocks: [
              {
                id: 'image',
                before: direction === 'undo' ? image : { ...image, src: null },
                after: direction === 'redo' ? image : { ...image, src: null }
              }
            ]
          }
        ]
      } as never)
      for (const provenance of [
        'library',
        'upload',
        'generated',
        'other-connection',
        'other-journey'
      ] as const) {
        f.media.cloudflareImage.findFirst.mockResolvedValue({
          id: 'asset',
          mcpUpload:
            provenance === 'library' || provenance === 'generated'
              ? null
              : {
                  connectionId:
                    provenance === 'other-connection' ? 'other' : 'connection',
                  journeyId:
                    provenance === 'other-journey' ? 'other' : 'journey'
                }
        } as never)
        f.media.mcpMediaJob.findFirst.mockResolvedValue(
          provenance === 'generated' ? ({ id: 'generation' } as never) : null
        )
        const response = await f.post({
          request,
          sources: [{ source: 'history', blockId: 'image' }],
          history: {
            entryId: '22222222-2222-4222-8222-222222222222',
            direction
          }
        })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
          data: {
            requiresMediaLibrary: !['upload', 'generated'].includes(provenance)
          }
        })
        expect(f.providers.image).not.toHaveBeenCalled()
        const restore = readRequest.parse({
          tool: direction === 'undo' ? 'journey_undo' : 'journey_redo',
          input: {
            journeyId: 'journey',
            entryId: '22222222-2222-4222-8222-222222222222',
            expectedRevision: '1',
            idempotencyKey: '11111111-1111-4111-8111-111111111111'
          }
        })
        for (const allowLibrary of [false, true]) {
          f.claims.requestHash = fingerprint(restore)
          const restored = await f.post({
            request: restore,
            sources: [{ source: 'history', blockId: 'image' }],
            ...(allowLibrary ? { mediaLibraryAllowed: true } : {})
          })
          expect(restored.status).toBe(
            allowLibrary || ['upload', 'generated'].includes(provenance)
              ? 200
              : 403
          )
        }
        f.providers.image.mockClear()
        f.claims.requestHash = fingerprint(request)
      }
      expect(f.journeys.mcpEditHistory.findFirst).toHaveBeenCalledWith({
        where: {
          id: '22222222-2222-4222-8222-222222222222',
          journeyId: 'journey',
          namespaceId: 'connection',
          historyGeneration: 0
        }
      })
      expect(f.providers.image).not.toHaveBeenCalled()
      f.media.cloudflareImage.findFirst.mockResolvedValue(null)
      expect(
        (
          await f.post({
            request,
            sources: [{ source: 'history', blockId: 'image' }],
            history: {
              entryId: '22222222-2222-4222-8222-222222222222',
              direction
            }
          })
        ).status
      ).toBe(403)
    }
  )

  it.each([false, true])(
    'classifies private video provenance without provider calls, current upload: %s',
    async (uploaded) => {
      const f = fixture()
      const request = readRequest.parse({
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      })
      f.claims.requestHash = fingerprint(request)
      f.media.muxVideo.findFirst.mockResolvedValue({
        id: 'video',
        playbackId: 'playback',
        duration: 10,
        name: 'Video',
        subtitles: [],
        mcpUpload: uploaded
          ? { connectionId: 'connection', journeyId: 'journey' }
          : null
      } as never)
      const response = await f.post({
        request,
        sources: [{ source: 'mux', videoId: 'video' }],
        history: {
          entryId: '22222222-2222-4222-8222-222222222222',
          direction: 'redo'
        }
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        data: { requiresMediaLibrary: !uploaded }
      })
      expect(f.providers.catalog).not.toHaveBeenCalled()
      expect(f.providers.image).not.toHaveBeenCalled()
    }
  )

  it('ends an Unsplash search with no results', async () => {
    const f = fixture()
    f.providers.searchUnsplash.mockResolvedValue({ items: [], totalPages: 0 })
    const response = await f.search({
      source: 'unsplash',
      query: 'no matches',
      limit: 2
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: { items: [], nextCursor: null }
    })
  })

  it.each([
    { name: 'empty final', count: 0, totalPages: 2, hasMore: false },
    { name: 'empty intermediate', count: 0, totalPages: 3, hasMore: false },
    { name: 'short final', count: 1, totalPages: 2, hasMore: false },
    { name: 'full final', count: 2, totalPages: 2, hasMore: false },
    { name: 'intermediate', count: 2, totalPages: 3, hasMore: true }
  ])(
    'preserves Unsplash filters and cursor behavior on an $name page',
    async ({ count, totalPages, hasMore }) => {
      const f = fixture()
      const items = [
        {
          id: 'first',
          preview: 'https://images.unsplash.com/first',
          alt: null
        },
        {
          id: 'second',
          preview: 'https://images.unsplash.com/second',
          alt: null
        }
      ]
      f.providers.searchUnsplash
        .mockResolvedValueOnce({ items, totalPages })
        .mockResolvedValueOnce({ items: items.slice(0, count), totalPages })
      const filters = { source: 'unsplash', query: '  ocean  ', limit: 2 }
      const firstResponse = await f.search(filters)
      expect(firstResponse.status).toBe(200)
      const first = await firstResponse.json()
      expect(first.data.items).toEqual(items)
      expect(first.data.nextCursor).toEqual(expect.any(String))

      const response = await f.search({
        ...filters,
        cursor: first.data.nextCursor
      })
      expect(response.status).toBe(200)
      const result = await response.json()
      expect(result.data).toMatchObject({
        items: items.slice(0, count),
        nextCursor: hasMore ? expect.any(String) : null
      })
      expect(f.providers.searchUnsplash).toHaveBeenNthCalledWith(
        1,
        'ocean',
        1,
        2
      )
      expect(f.providers.searchUnsplash).toHaveBeenNthCalledWith(
        2,
        'ocean',
        2,
        2
      )

      if (!hasMore) return
      f.providers.searchUnsplash.mockResolvedValueOnce({
        items: [items[0]],
        totalPages
      })
      const finalResponse = await f.search({
        ...filters,
        cursor: result.data.nextCursor
      })
      expect(finalResponse.status).toBe(200)
      expect(await finalResponse.json()).toMatchObject({
        data: { items: [items[0]], nextCursor: null }
      })
      expect(f.providers.searchUnsplash).toHaveBeenNthCalledWith(
        3,
        'ocean',
        3,
        2
      )
    }
  )

  it.each([{ query: 'forest' }, { limit: 3 }])(
    'rejects changed Unsplash filters when following a cursor: %j',
    async (changedFilter) => {
      const f = fixture()
      f.providers.searchUnsplash.mockResolvedValue({
        items: [
          {
            id: 'photo',
            preview: 'https://images.unsplash.com/photo',
            alt: null
          }
        ],
        totalPages: 2
      })
      const filters = { source: 'unsplash', query: 'ocean', limit: 2 }
      const first = await (await f.search(filters)).json()
      const response = await f.search({
        ...filters,
        ...changedFilter,
        cursor: first.data.nextCursor
      })
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: 'REVISION_CONFLICT' })
      expect(f.providers.searchUnsplash).toHaveBeenCalledOnce()
    }
  )

  it.each(['library', 'history', 'mux'])(
    'requires library authorization for %s search in the signed request',
    async (source) => {
      const f = fixture()
      f.media.cloudflareImage.findMany.mockResolvedValue([])
      f.journeys.block.findMany.mockResolvedValue([])
      f.media.muxVideo.findMany.mockResolvedValue([])
      expect((await f.search({ source })).status).toBe(403)
      expect(f.media.cloudflareImage.findMany).not.toHaveBeenCalled()
      expect(f.journeys.block.findMany).not.toHaveBeenCalled()
      expect(f.media.muxVideo.findMany).not.toHaveBeenCalled()
      const response = await f.search({ source }, true)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ data: { items: [] } })
    }
  )

  it.each(['library', 'history'])(
    'denies ordinary %s selection without library authorization',
    async (source) => {
      const f = fixture()
      const response = await f.invoke(
        source === 'library'
          ? { source, id: 'asset' }
          : { source, blockId: 'image' }
      )
      expect(response.status).toBe(403)
      expect(f.media.cloudflareImage.findFirst).not.toHaveBeenCalled()
      expect(f.journeys.block.findFirst).not.toHaveBeenCalled()
      expect(f.providers.image).not.toHaveBeenCalled()
    }
  )

  it('resolves a completed generation without library authorization', async () => {
    const f = fixture()
    const jobId = 'mcp-11111111-1111-4111-8111-111111111111'
    f.media.cloudflareImage.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'generated-image' } as never)
    f.media.mcpMediaJob.findFirst.mockResolvedValue({
      providerId: 'generated-image'
    } as never)
    const response = await f.invoke({ source: 'upload', jobId })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: {
        requiresMediaLibrary: false,
        sources: { [`upload:${jobId}`]: { kind: 'image' } }
      }
    })
    expect(f.media.mcpMediaJob.findFirst).toHaveBeenCalledWith({
      where: {
        id: jobId,
        userId: 'alice',
        connectionId: 'connection',
        journeyId: 'journey',
        kind: 'image_generation',
        state: 'ready',
        active: false
      }
    })
  })

  it('resolves an Unsplash image without library authorization', async () => {
    const f = fixture()
    f.providers.unsplash.mockResolvedValue({
      kind: 'image',
      src: 'https://images.unsplash.com/selected',
      width: 800,
      height: 600,
      blurhash: 'trusted'
    })
    const response = await f.invoke({ source: 'unsplash', id: 'selected' })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: {
        requiresMediaLibrary: false,
        sources: { 'unsplash:selected': { kind: 'image' } }
      }
    })
  })

  it('finds a playable YouTube video without library authorization', async () => {
    const f = fixture()
    f.providers.youtube.mockResolvedValue({
      title: 'Controlled video',
      description: 'Controlled description',
      image: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg',
      duration: 10,
      subtitleBcp47: [],
      subtitleStatus: 'ready'
    })
    const response = await f.search({
      source: 'youTube',
      videoId: 'abcdefghijk'
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: {
        items: [{ source: 'youTube', videoId: 'abcdefghijk', duration: 10 }],
        nextCursor: null
      }
    })
  })

  it('resolves a Watch URL by exact variant, in Watch candidate order', async () => {
    const f = fixture()
    f.media.videoVariant.findMany.mockResolvedValue([
      { slug: 'clip/english' },
      { slug: 'series/clip' }
    ] as never)
    f.media.videoVariant.findFirst.mockResolvedValue({
      videoId: 'exact',
      languageId: '496'
    } as never)
    const response = await f.search({
      source: 'internal',
      watchUrl: 'https://www.jesusfilm.org/watch/series.html/clip.html'
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: {
        items: [{ source: 'internal', videoId: 'exact', languageId: '496' }],
        nextCursor: null
      }
    })
    expect(f.media.videoVariant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { slug: { in: ['series/clip', 'clip/english'] } }
      })
    )
    expect(f.media.videoVariant.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          published: true,
          slug: 'series/clip',
          video: { is: expect.objectContaining({ published: true }) }
        })
      })
    )
    expect(f.media.video.findMany).not.toHaveBeenCalled()
    expect(f.providers.youtube).not.toHaveBeenCalled()
  })

  it('returns no substitutes when the Watch variant is missing from the catalog', async () => {
    const f = fixture()
    f.media.videoVariant.findMany.mockResolvedValue([])
    const response = await f.search({
      source: 'internal',
      watchUrl:
        'https://www.jesusfilm.org/watch/jesus.html/spanish-latin-american.html'
    })
    expect(await response.json()).toMatchObject({
      data: { items: [], nextCursor: null }
    })
    expect(f.media.video.findMany).not.toHaveBeenCalled()
    expect(f.media.muxVideo.findMany).not.toHaveBeenCalled()
  })

  it('does not choose the alternate slug when the exact variant is unavailable', async () => {
    const f = fixture()
    f.media.videoVariant.findMany.mockResolvedValue([
      { slug: 'series/clip' },
      { slug: 'clip/english' }
    ] as never)
    f.media.videoVariant.findFirst.mockResolvedValue(null)
    const response = await f.search({
      source: 'internal',
      watchUrl: 'https://www.jesusfilm.org/watch/series.html/clip.html'
    })
    expect(await response.json()).toMatchObject({ data: { items: [] } })
    expect(f.media.videoVariant.findFirst).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: expect.objectContaining({ slug: 'series/clip' })
      })
    )
  })

  it('looks up a Journey language without requiring a video variant', async () => {
    const f = fixture()
    f.languages.language.findMany.mockResolvedValue([
      { id: '496', bcp47: 'es', iso3: 'spa', name: [{ value: 'Spanish' }] }
    ] as never)
    const response = await f.search({ source: 'languages', query: 'Spanish' })
    expect(await response.json()).toMatchObject({
      data: {
        items: [{ languageId: '496', bcp47: 'es', name: 'Spanish' }],
        nextCursor: null
      }
    })
    expect(f.media.videoVariant.findMany).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'resolves a confirmed ordinary file image even after a late failure report, reported=%s',
    async (reported) => {
      const f = fixture()
      const id = '11111111-1111-4111-8111-111111111111'
      f.media.cloudflareImage.findFirst.mockResolvedValue({
        id,
        teamId: 'team',
        uploaded: true,
        mcpUpload: {
          connectionId: 'connection',
          journeyId: 'journey',
          ...(reported
            ? {
                failure: {
                  source: 'client_reported',
                  reason: 'UNSUPPORTED_IMAGE',
                  httpStatus: 415
                }
              }
            : {})
        }
      } as never)
      const response = await f.invoke({ source: 'upload', jobId: id })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        data: { requiresMediaLibrary: false }
      })
      expect(f.media.cloudflareImage.findFirst).toHaveBeenCalledWith({
        where: { id, userId: 'alice', uploaded: true }
      })
      expect(f.media.mcpMediaJob.findFirst).not.toHaveBeenCalled()
    }
  )

  it('cannot attach a reported rejected image while the ordinary record remains unuploaded', async () => {
    const f = fixture()
    const image = {
      id: 'mcp-11111111-1111-4111-8111-111111111111',
      uploaded: false,
      mcpUpload: {
        connectionId: 'connection',
        journeyId: 'journey',
        failure: {
          source: 'client_reported',
          reason: 'UNSUPPORTED_IMAGE',
          httpStatus: 415
        }
      }
    }
    f.media.cloudflareImage.findFirst.mockImplementation(
      (args) =>
        Promise.resolve(
          args?.where?.uploaded === image.uploaded ? image : null
        ) as never
    )
    f.media.mcpMediaJob.findFirst.mockResolvedValue(null)
    const response = await f.invoke({ source: 'upload', jobId: image.id })
    expect(response.status).toBe(403)
    expect(f.providers.image).not.toHaveBeenCalled()
  })

  it.each(['unfinished', 'wrong-connection', 'wrong-journey'] as const)(
    'rejects attachment of an %s ordinary image',
    async (denial) => {
      const f = fixture()
      f.media.mcpMediaJob.findFirst.mockResolvedValue(null)
      f.media.cloudflareImage.findFirst.mockResolvedValue(
        denial === 'unfinished'
          ? null
          : ({
              id: 'asset',
              mcpUpload: {
                connectionId:
                  denial === 'wrong-connection' ? 'other' : 'connection',
                journeyId: denial === 'wrong-journey' ? 'other' : 'journey'
              }
            } as never)
      )
      expect(
        (
          await f.invoke({
            source: 'upload',
            jobId: '11111111-1111-4111-8111-111111111111'
          })
        ).status
      ).toBe(403)
      expect(f.providers.image).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    'resolves a ready video from the current connection without depending on library access (%s)',
    async (allowLibrary) => {
      const f = fixture()
      f.media.muxVideo.findFirst.mockResolvedValue({
        id: 'video',
        readyToStream: true,
        playbackId: 'playback',
        duration: 10,
        name: 'Uploaded',
        subtitles: [],
        mcpUpload: { connectionId: 'connection', journeyId: 'journey' }
      } as never)
      f.providers.catalog.mockResolvedValue(undefined)
      f.media.mcpMediaJob.findFirst.mockResolvedValue(null)
      const response = await f.invoke(
        { source: 'mux', videoId: 'video' },
        allowLibrary
      )
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        data: { requiresMediaLibrary: false }
      })
      expect(f.media.mcpMediaJob.findFirst).not.toHaveBeenCalled()
      expect(f.media.muxVideo.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            readyToStream: true,
            userId: 'alice',
            duration: { gte: 3 }
          })
        })
      )
    }
  )

  it.each(['ordinary', 'other-connection', 'other-journey'])(
    'requires library authorization to attach an %s Mux video',
    async (binding) => {
      const f = fixture()
      f.media.muxVideo.findFirst.mockResolvedValue({
        id: 'video',
        readyToStream: true,
        playbackId: 'playback',
        duration: 10,
        name: 'Uploaded',
        subtitles: [],
        mcpUpload:
          binding === 'ordinary'
            ? null
            : {
                connectionId:
                  binding === 'other-connection' ? 'other' : 'connection',
                journeyId: binding === 'other-journey' ? 'other' : 'journey'
              }
      } as never)
      expect((await f.invoke({ source: 'mux', videoId: 'video' })).status).toBe(
        403
      )
      expect(f.providers.catalog).not.toHaveBeenCalled()
      const response = await f.invoke({ source: 'mux', videoId: 'video' }, true)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        data: { requiresMediaLibrary: true }
      })
    }
  )

  it('requires owner readiness and current dynamic eligibility before releasing an image source', async () => {
    const f = fixture()
    f.media.cloudflareImage.findFirst.mockResolvedValue({
      id: 'asset'
    } as never)
    const response = await f.invoke({ source: 'library', id: 'asset' }, true)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: { requiresMediaLibrary: true }
    })
    expect(f.media.cloudflareImage.findFirst).toHaveBeenCalledWith({
      where: { id: 'asset', uploaded: true, userId: 'alice' }
    })
    expect(f.journeys.journey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          aiEditingEnabled: true,
          deletedAt: null,
          archivedAt: null,
          trashedAt: null
        })
      })
    )
    expect(postJson).toHaveBeenCalledTimes(2)
  })

  it.each(['view', 'disabled', 'source-unready', 'authority-withdrawn'])(
    'denies %s without revealing source output',
    async (kind) => {
      const f = fixture()
      f.media.cloudflareImage.findFirst.mockResolvedValue({
        id: 'asset'
      } as never)
      if (kind === 'view') f.claims.mode = 'view'
      if (kind === 'disabled')
        f.journeys.journey.findFirst.mockResolvedValue(null)
      if (kind === 'source-unready')
        f.media.cloudflareImage.findFirst.mockResolvedValue(null)
      if (kind === 'authority-withdrawn')
        vi.mocked(postJson)
          .mockResolvedValueOnce({ generation: 4 })
          .mockRejectedValueOnce(new Error('ACCESS_DENIED_OR_NOT_FOUND'))
      const response = await f.invoke({ source: 'library', id: 'asset' }, true)
      expect(response.status).toBe(403)
      expect(await response.json()).not.toHaveProperty('data')
    }
  )

  it.each(['view', 'unready', 'foreign'])(
    'denies private video source with %s state',
    async (kind) => {
      const f = fixture()
      if (kind === 'view') f.claims.mode = 'view'
      f.media.muxVideo.findFirst.mockResolvedValue(null)
      expect(
        (await f.invoke({ source: 'mux', videoId: 'private-video' }, true))
          .status
      ).toBe(403)
      if (kind === 'view')
        expect(f.media.muxVideo.findFirst).not.toHaveBeenCalled()
      else
        expect(f.media.muxVideo.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              id: 'private-video',
              userId: 'alice',
              readyToStream: true
            })
          })
        )
    }
  )

  it('denies another connection or unfinished upload even if its public URL still exists', async () => {
    const f = fixture()
    f.media.mcpMediaJob.findFirst.mockResolvedValue(null)
    expect(
      (
        await f.invoke({
          source: 'upload',
          jobId: '11111111-1111-4111-8111-111111111111'
        })
      ).status
    ).toBe(403)
    expect(f.media.mcpMediaJob.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        connectionId: 'connection',
        userId: 'alice',
        journeyId: 'journey',
        state: 'ready',
        active: false
      })
    })
    expect(f.providers.image).not.toHaveBeenCalled()
  })
})
