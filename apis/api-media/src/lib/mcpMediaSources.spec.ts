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
    imageAccount: 'account',
    flags: async () => ({ mediaLibrary: true, websiteMode: false })
  }
  const handler = createMediaSourceHandler(
    config,
    media,
    journeys,
    languages,
    providers
  )
  const invoke = (source: Record<string, unknown>) => {
    const body = JSON.stringify({
      credential: 'protected-context',
      permitId: '11111111-1111-4111-8111-111111111111',
      request,
      sources: [source]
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
  providers.image.mockResolvedValue({
    kind: 'image',
    src: 'https://imagedelivery.net/account/asset/public',
    width: 800,
    height: 600,
    blurhash: 'trusted'
  })
  return { media, journeys, providers, claims, invoke, config }
}

describe('media source owner', () => {
  beforeEach(() => vi.clearAllMocks())

  it('resolves a confirmed ordinary file image under its originating connection without a generation job', async () => {
    const f = fixture()
    const id = '11111111-1111-4111-8111-111111111111'
    f.config.flags = async () => ({ mediaLibrary: false, websiteMode: false })
    f.media.cloudflareImage.findFirst.mockResolvedValue({
      id,
      teamId: 'team',
      uploaded: true,
      mcpUpload: { connectionId: 'connection', journeyId: 'journey' }
    } as never)
    expect((await f.invoke({ source: 'upload', jobId: id })).status).toBe(200)
    expect(f.media.cloudflareImage.findFirst).toHaveBeenCalledWith({
      where: { id, userId: 'alice', uploaded: true }
    })
    expect(f.media.mcpMediaJob.findFirst).not.toHaveBeenCalled()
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

  it('resolves a ready file video without the retired video-job ledger', async () => {
    const f = fixture()
    f.config.flags = async () => ({ mediaLibrary: false, websiteMode: false })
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
    expect((await f.invoke({ source: 'mux', videoId: 'video' })).status).toBe(
      200
    )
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
  })

  it('requires owner readiness and current dynamic eligibility before releasing an image source', async () => {
    const f = fixture()
    f.media.cloudflareImage.findFirst.mockResolvedValue({
      id: 'asset'
    } as never)
    const response = await f.invoke({ source: 'library', id: 'asset' })
    expect(response.status).toBe(200)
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
      const response = await f.invoke({ source: 'library', id: 'asset' })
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
        (await f.invoke({ source: 'mux', videoId: 'private-video' })).status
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
