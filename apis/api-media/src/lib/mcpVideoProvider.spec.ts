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

  it.each([
    'https://uploads.mux.com/capability',
    'https://region.uploads.mux.com/capability',
    'https://storage.googleapis.com/capability'
  ])(
    'reuses Admin Mux options for %s without forwarding bytes',
    async (uploadUrl) => {
      const db = mockDeep<PrismaClient>()
      vi.mocked(createVideoByDirectUpload).mockResolvedValue({
        id: 'provider-upload',
        uploadUrl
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
        url: uploadUrl,
        method: 'PUT',
        encoding: 'application/octet-stream'
      })
      expect(JSON.stringify(result)).not.toContain('server-secret')
    }
  )

  it.each([
    'https://uploads.mux.com.invalid/capability',
    'https://evilmux.com/capability',
    'https://storage.googleapis.com.invalid/capability',
    'https://mux.com/capability',
    'http://uploads.mux.com/capability',
    'https://user:password@uploads.mux.com/capability',
    'https://uploads.mux.com:8443/capability',
    'https://uploads.mux.com/capability#fragment'
  ])(
    'rejects an unsafe upload URL on allocation and recovery: %s',
    async (uploadUrl) => {
      const db = mockDeep<PrismaClient>()
      vi.mocked(createVideoByDirectUpload).mockResolvedValueOnce({
        id: 'provider-upload',
        uploadUrl
      })
      const provider = muxUploadProvider(
        { MUX_UGC_ACCESS_TOKEN_ID: 'token', MUX_UGC_SECRET_KEY: 'secret' },
        db
      )
      await expect(provider.allocate('stable-media-id')).rejects.toThrow(
        'DEPENDENCY_UNAVAILABLE'
      )
      db.muxVideo.findUniqueOrThrow.mockResolvedValue({
        uploadId: 'provider-upload'
      } as never)
      vi.stubGlobal('fetch', async () =>
        Response.json({
          data: {
            id: 'provider-upload',
            status: 'waiting',
            url: uploadUrl,
            new_asset_settings: { passthrough: 'stable-media-id' }
          }
        })
      )
      await expect(provider.status('stable-media-id', false)).rejects.toThrow(
        'DEPENDENCY_UNAVAILABLE'
      )
    }
  )

  it.each(['wrong-allocation', 'wrong-job'])(
    'does not recover a capability for %s',
    async (mismatch) => {
      const db = mockDeep<PrismaClient>()
      db.muxVideo.findUniqueOrThrow.mockResolvedValue({
        uploadId: 'provider-upload'
      } as never)
      const provider = muxUploadProvider(
        { MUX_UGC_ACCESS_TOKEN_ID: 'token', MUX_UGC_SECRET_KEY: 'secret' },
        db
      )
      const fetch = vi.fn(async () =>
        Response.json({
          data: {
            id:
              mismatch === 'wrong-allocation'
                ? 'foreign-upload'
                : 'provider-upload',
            status: 'waiting',
            url: 'https://uploads.mux.com/capability',
            new_asset_settings: {
              passthrough: mismatch === 'wrong-job' ? 'foreign-job' : 'stable'
            }
          }
        })
      )
      vi.stubGlobal('fetch', fetch)
      await expect(provider.status('stable', false)).rejects.toThrow(
        'VALIDATION_FAILED'
      )
      expect(fetch).toHaveBeenCalledWith(
        'https://api.mux.com/video/v1/uploads/provider-upload',
        expect.objectContaining({ method: 'GET', redirect: 'error' })
      )
    }
  )

  it('recovers a lost allocation response by matching passthrough without a second allocation', async () => {
    const db = mockDeep<PrismaClient>()
    db.muxVideo.findUniqueOrThrow.mockResolvedValue({ uploadId: null } as never)
    const provider = muxUploadProvider(
      { MUX_UGC_ACCESS_TOKEN_ID: 'token', MUX_UGC_SECRET_KEY: 'secret' },
      db
    )
    const fetch = vi.fn(async () =>
      Response.json({
        data: [
          {
            id: 'unrelated-upload',
            status: 'waiting',
            url: 'https://uploads.mux.com/foreign',
            new_asset_settings: { passthrough: 'foreign' }
          },
          {
            id: 'original-upload',
            status: 'waiting',
            url: 'https://uploads.mux.com/original',
            new_asset_settings: { passthrough: 'stable' }
          }
        ]
      })
    )
    vi.stubGlobal('fetch', fetch)
    expect(await provider.status('stable', false)).toEqual({
      state: 'allocated',
      upload: {
        provider: 'mux',
        url: 'https://uploads.mux.com/original',
        method: 'PUT',
        encoding: 'application/octet-stream'
      }
    })
    expect(db.muxVideo.update).toHaveBeenCalledWith({
      where: { id: 'stable' },
      data: { uploadId: 'original-upload' }
    })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'https://api.mux.com/video/v1/uploads?limit=100&page=1',
      expect.objectContaining({ method: 'GET', redirect: 'error' })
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
