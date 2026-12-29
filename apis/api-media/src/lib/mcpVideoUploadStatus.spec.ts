import type { MuxVideo } from '@core/prisma/media/client'

import { prismaMock } from '../../test/prismaMock'

import { retainUploadObservation } from './mcpMediaUploadEvidence'
import {
  retainMuxAssetStatus,
  retainMuxUploadStatus
} from './mcpVideoUploadStatus'

vi.mock('./mcpMediaUploadEvidence', () => ({
  retainUploadObservation: vi.fn(async () => undefined)
}))
const video = {
  id: 'original-video',
  userId: 'alice',
  teamId: 'team',
  uploadId: 'original-upload',
  assetId: 'original-asset',
  mcpUpload: {
    connectionId: 'connection',
    journeyId: 'journey',
    payloadHash: 'hash'
  }
} as unknown as MuxVideo

describe('Mux status evidence', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['errored', 'cancelled', 'timed_out'] as const)(
    'retains confirmed upload %s',
    async (status) => {
      await retainMuxUploadStatus({ ...video, assetId: null }, {
        id: video.uploadId!,
        status
      } as never)
      expect(retainUploadObservation).toHaveBeenCalledWith(
        prismaMock,
        expect.objectContaining({
          id: video.id,
          uploadProviderId: video.uploadId
        }),
        { terminal: 'mux_upload:' + status }
      )
    }
  )

  it.each(['ready', 'errored'] as const)(
    'retains confirmed asset %s before ordinary cleanup or playable checks',
    async (status) => {
      await retainMuxAssetStatus(video, { id: video.assetId!, status } as never)
      expect(retainUploadObservation).toHaveBeenCalledWith(
        prismaMock,
        expect.objectContaining({
          id: video.id,
          uploadProviderId: video.uploadId
        }),
        { assetId: video.assetId, terminal: 'mux_asset:' + status }
      )
    }
  )

  it('retains the original asset identity while processing', async () => {
    await retainMuxUploadStatus({ ...video, assetId: null }, {
      id: video.uploadId!,
      status: 'asset_created',
      asset_id: video.assetId
    } as never)
    expect(retainUploadObservation).toHaveBeenCalledWith(
      prismaMock,
      expect.anything(),
      { assetId: video.assetId }
    )
  })

  it('ignores mismatched provider identities and ordinary editor uploads', async () => {
    await retainMuxUploadStatus(video, {
      id: 'other-upload',
      status: 'errored'
    } as never)
    await retainMuxAssetStatus(video, {
      id: 'other-asset',
      status: 'ready'
    } as never)
    await retainMuxUploadStatus({ ...video, mcpUpload: null }, {
      id: video.uploadId!,
      status: 'errored'
    } as never)
    await retainMuxAssetStatus({ ...video, mcpUpload: null }, {
      id: video.assetId!,
      status: 'ready'
    } as never)
    expect(retainUploadObservation).not.toHaveBeenCalled()
  })
})
