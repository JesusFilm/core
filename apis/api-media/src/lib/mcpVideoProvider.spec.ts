import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/media/client'

import { createVideoByDirectUpload } from '../schema/mux/video/service'

import { muxUploadProvider } from './mcpVideoProvider'

vi.mock('../schema/mux/video/service', () => ({
  createVideoByDirectUpload: vi.fn()
}))

describe('video provider authentication and input', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reuses Admin Mux options and records one direct upload without forwarding bytes', async () => {
    const db = mockDeep<PrismaClient>()
    vi.mocked(createVideoByDirectUpload).mockResolvedValue({
      id: 'provider-upload',
      uploadUrl: 'https://uploads.mux.com/capability'
    })
    const provider = muxUploadProvider(
      {
        MUX_UGC_ACCESS_TOKEN_ID: 'server-token',
        MUX_UGC_SECRET_KEY: 'server-secret'
      },
      db
    )
    const result = await provider.allocate('stable-media-id')
    expect(createVideoByDirectUpload).toHaveBeenCalledWith(
      true,
      undefined,
      false,
      undefined,
      'stable-media-id'
    )
    expect(db.muxVideo.update).toHaveBeenCalledWith({
      where: { id: 'stable-media-id' },
      data: { uploadId: 'provider-upload' }
    })
    expect(result).toMatchObject({
      provider: 'mux',
      method: 'PUT',
      encoding: 'application/octet-stream'
    })
    expect(JSON.stringify(result)).not.toContain('server-secret')
  })

  it('rejects a lookalike upload domain', async () => {
    const db = mockDeep<PrismaClient>()
    vi.mocked(createVideoByDirectUpload).mockResolvedValueOnce({
      id: 'provider-upload',
      uploadUrl: 'https://uploads.mux.com.invalid/capability'
    })
    const provider = muxUploadProvider(
      { MUX_UGC_ACCESS_TOKEN_ID: 'token', MUX_UGC_SECRET_KEY: 'secret' },
      db
    )
    await expect(provider.allocate('stable-media-id')).rejects.toThrow(
      'DEPENDENCY_UNAVAILABLE'
    )
  })

  it('distinguishes provider allocation, processing and ready and does not claim client cancellation revokes Mux', async () => {
    const db = mockDeep<PrismaClient>()
    db.muxVideo.findUniqueOrThrow.mockResolvedValue({
      uploadId: 'provider-upload'
    } as never)
    const provider = muxUploadProvider(
      {
        MUX_UGC_ACCESS_TOKEN_ID: 'server-token',
        MUX_UGC_SECRET_KEY: 'server-secret'
      },
      db
    )
    let status = 'waiting'
    let assetStatus = 'preparing'
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.method).toBe('GET')
      return url.includes('/uploads/')
        ? Response.json({
            data: {
              id: 'provider-upload',
              status,
              url: 'https://uploads.mux.com/capability',
              asset_id: status === 'asset_created' ? 'asset' : undefined,
              new_asset_settings: { passthrough: 'stable' }
            }
          })
        : Response.json({
            data: {
              id: 'asset',
              passthrough: 'stable',
              status: assetStatus,
              duration: 10.9,
              playback_ids: [{ id: 'playback', policy: 'public' }],
              tracks: [{ type: 'video' }]
            }
          })
    })
    vi.stubGlobal('fetch', fetch)
    expect(await provider.status('stable', true)).toEqual({
      state: 'allocated'
    })
    expect(await provider.status('stable', false)).toMatchObject({
      state: 'allocated',
      upload: { provider: 'mux', url: 'https://uploads.mux.com/capability' }
    })
    await expect(provider.status('different-job', false)).rejects.toThrow(
      'VALIDATION_FAILED'
    )
    status = 'asset_created'
    expect(await provider.status('stable', false)).toEqual({
      state: 'processing'
    })
    assetStatus = 'ready'
    expect(await provider.status('stable', false)).toEqual({
      state: 'ready',
      assetId: 'asset',
      playbackId: 'playback',
      duration: 10
    })
    status = 'timed_out'
    expect(await provider.status('stable', false)).toEqual({
      state: 'cancelled'
    })
  })
})
