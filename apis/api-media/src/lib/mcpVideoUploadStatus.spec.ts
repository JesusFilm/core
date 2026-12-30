import type { Asset, Upload } from '@mux/mux-node/resources/video'

import type { MuxVideo } from '@core/prisma/media/client'

import { prismaMock } from '../../test/prismaMock'

import { getUpload, getVideo } from '../schema/mux/video/service'

import { uploadObserver } from './mcpMediaUploadLifecycle'
import {
  type UploadObservation,
  retainUploadObservation
} from './mcpMediaUploadEvidence'
import {
  retainMuxAssetStatus,
  retainMuxUploadStatus
} from './mcpVideoUploadStatus'

vi.mock('../schema/mux/video/service', () => ({
  getUpload: vi.fn(),
  getVideo: vi.fn()
}))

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

const uploadCases: Array<{
  name: string
  status: string
  id?: string
  assetId?: string
  foreground?: UploadObservation
  worker: UploadObservation
  followsAsset?: boolean
}> = [
  {
    name: 'errored',
    status: 'errored',
    foreground: { terminal: 'mux_upload:errored' },
    worker: { terminal: 'mux_upload:errored' }
  },
  {
    name: 'cancelled',
    status: 'cancelled',
    foreground: { terminal: 'mux_upload:cancelled' },
    worker: { terminal: 'mux_upload:cancelled' }
  },
  {
    name: 'timed_out',
    status: 'timed_out',
    foreground: { terminal: 'mux_upload:timed_out' },
    worker: { terminal: 'mux_upload:timed_out' }
  },
  {
    name: 'asset_created',
    status: 'asset_created',
    assetId: 'original-asset',
    foreground: { assetId: 'original-asset' },
    worker: { assetId: 'original-asset' },
    followsAsset: true
  },
  {
    name: 'asset_created without an asset',
    status: 'asset_created',
    foreground: {},
    worker: {}
  },
  { name: 'waiting', status: 'waiting', foreground: {}, worker: {} },
  {
    name: 'unknown status with an asset',
    status: 'future_status',
    assetId: 'original-asset',
    foreground: { assetId: 'original-asset' },
    worker: {}
  },
  {
    name: 'terminal status with an asset',
    status: 'errored',
    assetId: 'original-asset',
    foreground: { assetId: 'original-asset', terminal: 'mux_upload:errored' },
    worker: { terminal: 'mux_upload:errored' }
  },
  {
    name: 'wrong upload identity',
    status: 'errored',
    id: 'other-upload',
    foreground: undefined,
    worker: {}
  }
]

const assetCases: Array<{
  name: string
  status: string
  id?: string
  foreground?: UploadObservation
  worker: UploadObservation
}> = [
  {
    name: 'ready',
    status: 'ready',
    foreground: { assetId: 'original-asset', terminal: 'mux_asset:ready' },
    worker: { assetId: 'original-asset', terminal: 'mux_asset:ready' }
  },
  {
    name: 'errored',
    status: 'errored',
    foreground: { assetId: 'original-asset', terminal: 'mux_asset:errored' },
    worker: { assetId: 'original-asset', terminal: 'mux_asset:errored' }
  },
  {
    name: 'preparing',
    status: 'preparing',
    foreground: { assetId: 'original-asset' },
    worker: { assetId: 'original-asset' }
  },
  {
    name: 'unknown status',
    status: 'future_status',
    foreground: { assetId: 'original-asset' },
    worker: { assetId: 'original-asset' }
  },
  {
    name: 'wrong asset identity',
    status: 'ready',
    id: 'other-asset',
    foreground: undefined,
    worker: { assetId: 'original-asset' }
  }
]

function expectedSource(assetId: string | null) {
  return {
    id: 'original-video',
    kind: 'video_upload',
    userId: 'alice',
    teamId: 'team',
    mcpUpload: {
      connectionId: 'connection',
      journeyId: 'journey',
      payloadHash: 'hash'
    },
    uploadProviderId: 'original-upload',
    uploadAssetId: assetId
  }
}

describe('foreground and worker Mux status rules', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(uploadCases)(
    'preserves upload evidence for $name',
    async (testCase) => {
      const upload = {
        id: testCase.id ?? 'original-upload',
        status: testCase.status,
        ...(testCase.assetId ? { asset_id: testCase.assetId } : {})
      } as Upload
      vi.mocked(getUpload).mockResolvedValue(upload)
      vi.mocked(getVideo).mockResolvedValue({
        id: 'original-asset',
        status: 'preparing'
      } as Asset)

      await retainMuxUploadStatus({ ...video, assetId: null }, upload)
      if (testCase.foreground)
        expect(retainUploadObservation).toHaveBeenCalledExactlyOnceWith(
          prismaMock,
          expectedSource(null),
          testCase.foreground
        )
      else expect(retainUploadObservation).not.toHaveBeenCalled()

      await expect(
        uploadObserver({})({
          kind: 'video_upload',
          resourceId: video.id,
          uploadProviderId: video.uploadId,
          uploadAssetId: null
        })
      ).resolves.toEqual(testCase.worker)
      expect(getUpload).toHaveBeenCalledExactlyOnceWith(
        'original-upload',
        true,
        true
      )
      if (testCase.followsAsset)
        expect(getVideo).toHaveBeenCalledExactlyOnceWith(
          'original-asset',
          true,
          true
        )
      else expect(getVideo).not.toHaveBeenCalled()
    }
  )

  it.each(assetCases)(
    'preserves asset evidence for $name',
    async (testCase) => {
      const asset = {
        id: testCase.id ?? 'original-asset',
        status: testCase.status
      } as Asset
      vi.mocked(getVideo).mockResolvedValue(asset)

      await retainMuxAssetStatus(video, asset)
      if (testCase.foreground)
        expect(retainUploadObservation).toHaveBeenCalledExactlyOnceWith(
          prismaMock,
          expectedSource('original-asset'),
          testCase.foreground
        )
      else expect(retainUploadObservation).not.toHaveBeenCalled()

      await expect(
        uploadObserver({})({
          kind: 'video_upload',
          resourceId: video.id,
          uploadProviderId: video.uploadId,
          uploadAssetId: video.assetId
        })
      ).resolves.toEqual(testCase.worker)
      expect(getVideo).toHaveBeenCalledExactlyOnceWith(
        'original-asset',
        true,
        true
      )
      expect(getUpload).not.toHaveBeenCalled()
    }
  )
})
