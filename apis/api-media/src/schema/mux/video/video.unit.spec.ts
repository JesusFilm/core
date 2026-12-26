import { mockDeep } from 'vitest-mock-extended'

import type { MuxVideo } from '@core/prisma/media/client'

import { prismaMock } from '../../../../test/prismaMock'
import {
  type McpUploadContext,
  allocateMcpVideoUpload
} from '../../../lib/mcpMediaUpload'
import { builder } from '../../builder'

import { createVideoByDirectUpload, getUpload, getVideo } from './service'

import './video'

vi.mock('../../builder', async () => {
  const { fieldBuilderMock } = await vi.importActual<
    typeof import('@core/yoga/fieldBuilder.mock')
  >('@core/yoga/fieldBuilder.mock')
  return { builder: fieldBuilderMock() }
})
vi.mock('./enums', () => ({ MaxResolutionTier: 'MaxResolutionTier' }))
vi.mock('./inputs/generateSubtitlesInput', () => ({
  GenerateSubtitlesInput: 'GenerateSubtitlesInput'
}))
vi.mock('../../videoSource/videoSource', () => ({
  VideoSource: 'VideoSource',
  VideoSourceShape: { mux: 'mux' }
}))
vi.mock('../../videoVariantUpload/service', () => ({}))
vi.mock('../../video/lib/videoLabelRules/videoLabelRules', () => ({}))
vi.mock('../../../lib/journeysAccess/journeysAccess', () => ({}))
vi.mock('../../../lib/slack', () => ({}))
vi.mock('../../../lib/mcpMediaUpload', () => ({
  allocateMcpVideoUpload: vi.fn()
}))
vi.mock('./service', () => ({
  createVideoByDirectUpload: vi.fn(),
  getUpload: vi.fn(),
  getVideo: vi.fn(),
  getMaxResolutionValue: () => '720p'
}))

const { resolve } = builder as unknown as ReturnType<
  typeof import('@core/yoga/fieldBuilder.mock').fieldBuilderMock
>
type Context = {
  user: { id: string }
  currentRoles: string[]
  mcpUpload: McpUploadContext
}
const read = resolve<
  [object, null, { id: string; userGenerated?: boolean }, Context],
  Promise<MuxVideo>
>('getMyMuxVideo')
const allocate = resolve<
  [object, null, { name: string }, Context],
  Promise<unknown>
>('createMuxVideoUploadByFile')

describe('isolated MCP video resolver decisions', () => {
  const mcpUpload = mockDeep<McpUploadContext>()
  const context: Context = {
    user: { id: 'owner' },
    currentRoles: [],
    mcpUpload
  }

  beforeEach(() => vi.clearAllMocks())

  it('routes allocation with a provider callback bound to the accepted upload id', async () => {
    vi.mocked(allocateMcpVideoUpload).mockImplementation(
      async (_context, _query, create) => {
        await create('accepted-id')
        return { id: 'video' } as never
      }
    )
    await expect(
      allocate({}, null, { name: 'Video' }, context)
    ).resolves.toEqual({ id: 'video' })
    expect(createVideoByDirectUpload).toHaveBeenCalledWith(
      true,
      '720p',
      false,
      undefined,
      'accepted-id'
    )
    expect(prismaMock.muxVideo.create).not.toHaveBeenCalled()
  })

  it.each(['errored', 'cancelled', 'timed_out'] as const)(
    'rejects a terminal upload status %s',
    async (status) => {
      prismaMock.muxVideo.findFirstOrThrow.mockResolvedValue({
        assetId: null,
        uploadId: 'upload'
      } as never)
      vi.mocked(getUpload).mockResolvedValue({ status } as never)
      await expect(
        read({}, null, { id: 'video', userGenerated: false }, context)
      ).rejects.toMatchObject({ extensions: { code: 'MEDIA_UPLOAD_FAILED' } })
      expect(getUpload).toHaveBeenCalledWith('upload', true)
      expect(prismaMock.muxVideo.update).not.toHaveBeenCalled()
    }
  )

  it('keeps a waiting upload pending without looking up or writing an asset', async () => {
    const video = mockDeep<MuxVideo>({
      id: 'video',
      uploadId: 'upload',
      assetId: null,
      readyToStream: false,
      playbackId: null
    })
    prismaMock.muxVideo.findFirstOrThrow.mockResolvedValue(video)
    vi.mocked(getUpload).mockResolvedValue({ status: 'waiting' } as never)

    await expect(
      read({}, null, { id: 'video' }, context)
    ).resolves.toMatchObject({
      id: 'video',
      assetId: null,
      readyToStream: false,
      playbackId: null
    })
    expect(getUpload).toHaveBeenCalledWith('upload', true)
    expect(getVideo).not.toHaveBeenCalled()
    expect(prismaMock.muxVideo.update).not.toHaveBeenCalled()
    expect(mcpUpload.check).toHaveBeenCalledTimes(2)
  })

  it('saves a newly created asset before looking up and persisting playable readiness', async () => {
    const video = mockDeep<MuxVideo>({
      id: 'video',
      uploadId: 'upload',
      assetId: null,
      readyToStream: false,
      playbackId: null,
      downloadable: false,
      duration: 0
    })
    const videoWithAsset = { ...video, assetId: 'new-asset' }
    const playableVideo = {
      ...videoWithAsset,
      readyToStream: true,
      playbackId: 'playback',
      duration: 4
    }
    prismaMock.muxVideo.findFirstOrThrow.mockResolvedValue(video)
    vi.mocked(getUpload).mockResolvedValue({
      status: 'asset_created',
      asset_id: 'new-asset'
    } as never)
    prismaMock.muxVideo.update
      .mockResolvedValueOnce(videoWithAsset)
      .mockResolvedValueOnce(playableVideo)
    vi.mocked(getVideo).mockResolvedValue({
      status: 'ready',
      duration: 3.2,
      playback_ids: [{ id: 'playback' }]
    } as never)

    await expect(read({}, null, { id: 'video' }, context)).resolves.toEqual(
      playableVideo
    )
    expect(getUpload).toHaveBeenCalledWith('upload', true)
    expect(prismaMock.muxVideo.update).toHaveBeenCalledTimes(2)
    expect(prismaMock.muxVideo.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'video' },
      data: { assetId: 'new-asset' }
    })
    expect(getVideo).toHaveBeenCalledWith('new-asset', true)
    expect(prismaMock.muxVideo.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'video' },
      data: { readyToStream: true, playbackId: 'playback', duration: 4 }
    })
    expect(prismaMock.muxVideo.update.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(getVideo).mock.invocationCallOrder[0]
    )
    expect(vi.mocked(getVideo).mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.muxVideo.update.mock.invocationCallOrder[1]
    )
    expect(mcpUpload.check).toHaveBeenCalledTimes(2)
  })

  it.each([
    { status: 'errored' },
    { status: 'ready', duration: 2, playback_ids: [{ id: 'playback' }] },
    { status: 'ready', duration: 4, playback_ids: [] }
  ])('rejects failed or unplayable assets', async (asset) => {
    prismaMock.muxVideo.findFirstOrThrow.mockResolvedValue({
      assetId: 'asset',
      readyToStream: false
    } as never)
    vi.mocked(getVideo).mockResolvedValue(asset as never)
    await expect(
      read({}, null, { id: 'video' }, context)
    ).rejects.toMatchObject({ extensions: { code: 'MEDIA_UPLOAD_FAILED' } })
    expect(prismaMock.muxVideo.update).not.toHaveBeenCalled()
  })

  it('persists a playable asset and rechecks authorization before returning it', async () => {
    const video = { id: 'video', assetId: 'asset', readyToStream: false }
    prismaMock.muxVideo.findFirstOrThrow.mockResolvedValue(video as never)
    vi.mocked(getVideo).mockResolvedValue({
      status: 'ready',
      duration: 3.2,
      playback_ids: [{ id: 'playback' }]
    } as never)
    prismaMock.muxVideo.update.mockResolvedValue({
      ...video,
      readyToStream: true
    } as never)
    await expect(
      read({}, null, { id: 'video' }, context)
    ).resolves.toMatchObject({ readyToStream: true })
    expect(prismaMock.muxVideo.findFirstOrThrow).toHaveBeenCalledWith({
      where: { id: 'video', userId: 'owner' }
    })
    expect(prismaMock.muxVideo.update).toHaveBeenCalledWith({
      where: { id: 'video' },
      data: { readyToStream: true, playbackId: 'playback', duration: 4 }
    })
    expect(mcpUpload.check).toHaveBeenCalledOnce()
  })
})
