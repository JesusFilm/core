import { mockDeep } from 'vitest-mock-extended'

import type { McpMediaAllocation, MuxVideo } from '@core/prisma/media/client'
import { mediaStartInput } from '@core/yoga/mcp/mediaJobContract'

import {
  mockLegacyUploads,
  mockMediaAllocations
} from '../../../../test/mediaAllocationMock'
import { prismaMock } from '../../../../test/prismaMock'
import { reserveMediaAllocation } from '../../../lib/mcpMediaAllocation'
import {
  type McpUploadContext,
  allocateMcpVideoUpload
} from '../../../lib/mcpMediaUpload'
import { builder } from '../../builder'

import {
  createVideoByDirectUpload,
  deleteVideo,
  getUpload,
  getVideo
} from './service'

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
  deleteVideo: vi.fn(),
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
const remove = resolve<
  [null, { id: string; userGenerated?: boolean }, Context],
  Promise<boolean>
>('deleteMuxVideo')

function deletionFixture(legacy: boolean) {
  const allocations = mockMediaAllocations(prismaMock)
  const legacyUploads = mockLegacyUploads(prismaMock)
  const allocation: McpMediaAllocation = {
    connectionId: 'connection',
    key: 'file',
    userId: 'owner',
    journeyId: 'journey',
    kind: 'video_upload',
    resourceId: 'video',
    payloadHash: 'hash',
    uploadProviderId: 'upload',
    uploadAssetId: 'asset',
    uploadTerminal: null,
    uploadObservedAt: null,
    uploadNextObservationAt: null
  }
  if (!legacy)
    allocations.set(
      JSON.stringify([allocation.connectionId, allocation.key]),
      allocation
    )
  const video: MuxVideo = {
    ...mockDeep<MuxVideo>(),
    id: allocation.resourceId,
    userId: allocation.userId,
    teamId: 'team',
    uploadId: allocation.uploadProviderId,
    assetId: allocation.uploadAssetId,
    readyToStream: false,
    mcpUpload: {
      connectionId: allocation.connectionId,
      journeyId: allocation.journeyId,
      payloadHash: allocation.payloadHash
    }
  }
  prismaMock.muxVideo.findUniqueOrThrow.mockResolvedValue(video)
  return { allocations, legacyUploads, allocation, video }
}

describe('isolated MCP video resolver decisions', () => {
  const mcpUpload = mockDeep<McpUploadContext>()
  const context: Context = {
    user: { id: 'owner' },
    currentRoles: [],
    mcpUpload
  }

  beforeEach(() => vi.clearAllMocks())

  it.each([false, true])(
    'retains confirmed deletion before removing a processing MCP video, legacy: %s',
    async (legacy) => {
      const f = deletionFixture(legacy)
      vi.mocked(deleteVideo).mockResolvedValue(true)
      prismaMock.muxVideo.delete.mockImplementation(() => {
        const retained = legacy
          ? [...f.legacyUploads.values()][0]
          : f.allocation
        expect(retained).toMatchObject({
          uploadProviderId: 'upload',
          uploadAssetId: 'asset',
          uploadTerminal: 'mux_asset:deleted',
          uploadObservedAt: expect.any(Date)
        })
        return Promise.resolve(f.video) as never
      })

      await expect(remove(null, { id: 'video' }, context)).resolves.toBe(true)
      expect(deleteVideo).toHaveBeenCalledWith('asset', true)
      expect(prismaMock.$queryRaw).toHaveBeenCalledWith(
        expect.arrayContaining([expect.stringContaining('FOR UPDATE')]),
        'owner'
      )
      expect(prismaMock.muxVideo.delete).toHaveBeenCalledOnce()
    }
  )

  it('admits a new upload after confirmed deletion frees one of two slots', async () => {
    const f = deletionFixture(false)
    f.allocations.set('other', {
      ...f.allocation,
      connectionId: 'other-connection',
      resourceId: 'other-video'
    })
    const input = mediaStartInput.parse({
      journeyId: 'journey',
      kind: 'video_upload',
      idempotencyKey: 'new-file',
      file: {
        name: 'new.mp4',
        mime: 'video/mp4',
        size: 100,
        sha256: 'a'.repeat(64)
      }
    })
    const reserve = () =>
      prismaMock.$transaction((tx) =>
        reserveMediaAllocation(
          tx,
          {
            userId: 'owner',
            connectionId: 'new-connection',
            journeyId: 'journey'
          },
          input
        )
      )
    await expect(reserve()).rejects.toThrow('LIMIT_EXCEEDED')
    vi.mocked(deleteVideo).mockResolvedValue(true)

    await remove(null, { id: 'video' }, context)

    await expect(reserve()).resolves.toMatchObject({ created: true })
    expect(f.allocations.size).toBe(3)
  })

  it.each([false, true])(
    'keeps a missing provider asset charged, legacy: %s',
    async (legacy) => {
      const f = deletionFixture(legacy)
      vi.mocked(deleteVideo).mockResolvedValue(false)

      await expect(remove(null, { id: 'video' }, context)).resolves.toBe(true)

      const retained = legacy ? [...f.legacyUploads.values()][0] : f.allocation
      expect(retained).toMatchObject({
        uploadProviderId: 'upload',
        uploadAssetId: 'asset',
        uploadTerminal: null
      })
      expect(prismaMock.muxVideo.delete).toHaveBeenCalledOnce()
    }
  )

  it('retains an upload with an unknown asset without claiming deletion', async () => {
    const f = deletionFixture(false)
    f.video.assetId = null
    f.allocation.uploadAssetId = null

    await expect(remove(null, { id: 'video' }, context)).resolves.toBe(true)

    expect(f.allocation.uploadTerminal).toBeNull()
    expect(deleteVideo).not.toHaveBeenCalled()
  })

  it('preserves the row and charged slot after an uncertain provider failure', async () => {
    const f = deletionFixture(false)
    vi.mocked(deleteVideo).mockRejectedValueOnce(new Error('provider timeout'))

    await expect(remove(null, { id: 'video' }, context)).rejects.toThrow(
      'provider timeout'
    )

    expect(f.allocation.uploadTerminal).toBeNull()
    expect(prismaMock.muxVideo.delete).not.toHaveBeenCalled()
  })

  it('retries confirmed deletion evidence in a fresh transaction after a write failure', async () => {
    const f = deletionFixture(false)
    const update = prismaMock.mcpMediaAllocation.update.getMockImplementation()!
    let failed = false
    prismaMock.mcpMediaAllocation.update.mockImplementation((args) => {
      if (args.data.uploadTerminal && !failed) {
        failed = true
        throw new Error('evidence write failed')
      }
      return update(args)
    })
    vi.mocked(deleteVideo).mockResolvedValue(true)

    await expect(remove(null, { id: 'video' }, context)).resolves.toBe(true)

    expect([...f.allocations.values()][0].uploadTerminal).toBe(
      'mux_asset:deleted'
    )
    expect(deleteVideo).toHaveBeenCalledOnce()
    expect(prismaMock.muxVideo.delete).toHaveBeenCalledOnce()
  })

  it('preserves the ordinary row when confirmed deletion evidence cannot be saved', async () => {
    const f = deletionFixture(false)
    const update = prismaMock.mcpMediaAllocation.update.getMockImplementation()!
    prismaMock.mcpMediaAllocation.update.mockImplementation((args) => {
      if (args.data.uploadTerminal) throw new Error('evidence write failed')
      return update(args)
    })
    vi.mocked(deleteVideo).mockResolvedValue(true)

    await expect(remove(null, { id: 'video' }, context)).rejects.toThrow(
      'evidence write failed'
    )

    expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
    expect(prismaMock.muxVideo.delete).not.toHaveBeenCalled()
  })

  it.each([
    { currentRoles: [], userGenerated: false, expectedUserGenerated: true },
    {
      currentRoles: ['publisher'],
      userGenerated: false,
      expectedUserGenerated: false
    },
    {
      currentRoles: ['publisher'],
      userGenerated: true,
      expectedUserGenerated: true
    }
  ])(
    'preserves ordinary deletion for roles $currentRoles and userGenerated $userGenerated',
    async ({ currentRoles, userGenerated, expectedUserGenerated }) => {
      const f = deletionFixture(false)
      f.video.mcpUpload = null
      vi.mocked(deleteVideo).mockResolvedValue(true)

      await expect(
        remove(
          null,
          { id: 'video', userGenerated },
          { ...context, currentRoles }
        )
      ).resolves.toBe(true)

      expect(deleteVideo).toHaveBeenCalledWith('asset', expectedUserGenerated)
      expect(prismaMock.muxVideo.findUniqueOrThrow).toHaveBeenCalledWith({
        where: currentRoles.includes('publisher')
          ? { id: 'video' }
          : { id: 'video', userId: 'owner' }
      })
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
      expect(f.allocation.uploadTerminal).toBeNull()
    }
  )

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
