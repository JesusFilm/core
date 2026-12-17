import { vi } from 'vitest'

import {
  type VideoVariant,
  mediaTransactionScope
} from '@core/prisma/media/client'

import { prismaMock } from '../../../../test/prismaMock'
import { bumpVideoAndAncestorsUpdatedAt } from '../../../lib/bumpVideoUpdatedAt'
import { enqueueVideoAlgoliaSync } from '../../../workers/videoAlgoliaSync'
import { deleteR2File } from '../../cloudflare/r2/asset'
import { deleteVideo } from '../../mux/video/service'
import {
  addLanguageToVideo,
  updateParentCollectionLanguages
} from '../../video/lib/updateAvailableLanguages'
import { requestVideoVariantReconciliation } from '../../videoVariantReconciliation/requestVideoVariantReconciliation'

import {
  createVideoVariant,
  deleteVideoVariant,
  saveUploadedVideoVariant,
  updateVideoVariant
} from './service'

vi.mock('../../../lib/bumpVideoUpdatedAt', () => ({
  bumpVideoAndAncestorsUpdatedAt: vi.fn()
}))

vi.mock('../../../lib/videoCacheReset', () => ({
  videoCacheReset: vi.fn(),
  videoVariantCacheReset: vi.fn()
}))

vi.mock('../../../lib/slack', () => ({
  notifyMediaSlackOfOperationFailure: vi.fn()
}))

vi.mock('../../../lib/languages/ensureLanguageHasVideos', () => ({
  ensureLanguageHasVideosTrue: vi.fn()
}))

vi.mock('../../../workers/videoAlgoliaSync', () => ({
  enqueueVideoAlgoliaSync: vi.fn()
}))

vi.mock('../../cloudflare/r2/asset', () => ({
  deleteR2File: vi.fn()
}))

vi.mock('../../mux/video/service', () => ({
  deleteVideo: vi.fn()
}))

vi.mock('../../video/lib/updateAvailableLanguages', () => ({
  addLanguageToVideo: vi.fn(),
  removeLanguageFromVideoIfUnused: vi.fn(),
  updateParentCollectionLanguages: vi.fn()
}))

vi.mock(
  '../../videoVariantReconciliation/requestVideoVariantReconciliation',
  () => ({ requestVideoVariantReconciliation: vi.fn() })
)

const mockedBump = vi.mocked(bumpVideoAndAncestorsUpdatedAt)
const mockedEnqueue = vi.mocked(enqueueVideoAlgoliaSync)

const variant = {
  id: 'variant',
  videoId: 'video',
  languageId: '529',
  edition: 'base',
  slug: 'video/english',
  published: false
} as unknown as VideoVariant

const upload = {
  identity: {
    id: 'variant',
    videoId: 'video',
    edition: 'base',
    languageId: '529',
    slug: 'video/english'
  },
  media: {
    hls: 'https://stream.mux.com/playback.m3u8',
    share: 'https://example.com/watch/video/english',
    duration: 10,
    lengthInMilliseconds: 10000,
    muxVideoId: 'mux',
    version: 1
  }
}

// The ids that were reindexed, in order.
function reindexedVideoIds(): string[] {
  return mockedEnqueue.mock.calls.map(([videoId]) => videoId)
}

describe('videoVariant service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedBump.mockResolvedValue(['video', 'parent'])
    prismaMock.video.findUnique.mockResolvedValue({
      label: 'episode',
      childIds: []
    } as any)
    prismaMock.videoVariant.create.mockResolvedValue(variant)
    prismaMock.videoVariant.update.mockResolvedValue(variant)
    prismaMock.videoVariant.delete.mockResolvedValue(variant)
  })

  describe('every write', () => {
    it.each([
      [
        'create',
        async () =>
          await createVideoVariant({
            ...upload.identity,
            downloadable: true
          })
      ],
      [
        'update',
        async () => {
          prismaMock.videoVariant.findUnique.mockResolvedValue(variant)
          await updateVideoVariant({ id: 'variant', duration: 20 })
        }
      ],
      [
        'delete',
        async () => {
          prismaMock.videoVariant.findUnique.mockResolvedValue(variant)
          await deleteVideoVariant('variant')
        }
      ],
      [
        'draft upload',
        async () =>
          await saveUploadedVideoVariant({ ...upload, published: false })
      ]
    ])(
      'bumps and reindexes the video and its ancestors on %s',
      async (_name, write) => {
        await write()

        expect(mockedBump).toHaveBeenCalledWith(['video'])
        expect(reindexedVideoIds()).toEqual(['video', 'parent'])
      }
    )
  })

  describe('updateVideoVariant', () => {
    it('follows up on both videos when a variant moves', async () => {
      prismaMock.videoVariant.findUnique.mockResolvedValue(variant)
      prismaMock.videoVariant.update.mockResolvedValue({
        ...variant,
        videoId: 'other'
      })
      mockedBump.mockResolvedValue(['other', 'video'])

      await updateVideoVariant({ id: 'variant', videoId: 'other' })

      expect(mockedBump).toHaveBeenCalledWith(['other', 'video'])
      expect(reindexedVideoIds()).toEqual(['other', 'video'])
    })
  })

  describe('deleteVideoVariant', () => {
    it.each(['R2', 'Mux'])(
      'stops a coordinated deletion when %s cleanup fails',
      async (provider) => {
        const failure = new Error('provider cleanup failed')
        prismaMock.videoVariant.findUnique.mockResolvedValue({
          ...variant,
          assetId: 'asset',
          muxVideoId: 'mux',
          muxVideo: { assetId: 'mux-asset' }
        } as VideoVariant)
        prismaMock.cloudflareR2.findUnique.mockResolvedValue({
          fileName: 'media.mp4'
        } as Awaited<ReturnType<typeof prismaMock.cloudflareR2.findUnique>>)
        const cleanup = provider === 'R2' ? deleteR2File : deleteVideo
        vi.mocked(cleanup).mockRejectedValueOnce(failure)

        await expect(
          mediaTransactionScope.run(prismaMock, () =>
            deleteVideoVariant('variant')
          )
        ).rejects.toThrow(failure)

        expect(cleanup).toHaveBeenCalledOnce()
        expect(requestVideoVariantReconciliation).not.toHaveBeenCalled()
        expect(prismaMock.videoVariant.delete).not.toHaveBeenCalled()
      }
    )
  })

  describe('saveUploadedVideoVariant', () => {
    it('rejects a playable variant on a childless series without writing', async () => {
      prismaMock.video.findUnique.mockResolvedValue({
        label: 'series',
        childIds: []
      } as any)

      await expect(
        saveUploadedVideoVariant({ ...upload, published: true })
      ).rejects.toThrow('cannot have a playable variant')

      expect(prismaMock.videoVariant.create).not.toHaveBeenCalled()
      expect(mockedBump).not.toHaveBeenCalled()
    })

    it('writes the row unpublished, then languages, follow-up, onSaved and reconciliation', async () => {
      const onSaved = vi.fn()

      await saveUploadedVideoVariant({ ...upload, published: true, onSaved })

      expect(prismaMock.videoVariant.create).toHaveBeenCalledWith({
        data: {
          ...upload.identity,
          ...upload.media,
          published: false,
          downloadable: true
        }
      })
      const order = [
        vi.mocked(addLanguageToVideo),
        vi.mocked(updateParentCollectionLanguages),
        mockedBump,
        onSaved,
        vi.mocked(requestVideoVariantReconciliation)
      ].map((mock) => mock.mock.invocationCallOrder[0])
      expect(order).toEqual([...order].sort((a, b) => a - b))
    })

    it('only replaces the media of an existing variant', async () => {
      await saveUploadedVideoVariant({
        ...upload,
        existingVariantId: 'variant',
        published: false
      })

      expect(prismaMock.videoVariant.update).toHaveBeenCalledWith({
        where: { id: 'variant' },
        data: { ...upload.media, published: false, downloadable: true }
      })
      expect(addLanguageToVideo).not.toHaveBeenCalled()
    })

    it('still follows up on the written row, then throws, when the language sync fails', async () => {
      vi.mocked(addLanguageToVideo).mockRejectedValueOnce(
        new Error('lock timeout')
      )
      const onSaved = vi.fn()

      await expect(
        saveUploadedVideoVariant({ ...upload, published: true, onSaved })
      ).rejects.toThrow('lock timeout')

      expect(mockedBump).toHaveBeenCalledWith(['video'])
      expect(onSaved).not.toHaveBeenCalled()
      expect(requestVideoVariantReconciliation).not.toHaveBeenCalled()
    })
  })
})
