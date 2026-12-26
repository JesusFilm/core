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
