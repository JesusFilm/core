import { vi } from 'vitest'

import type { VideoVariant } from '@core/prisma/media/client'

import { prismaMock } from '../../../../test/prismaMock'
import { bumpVideoAndAncestorsUpdatedAt } from '../../../lib/bumpVideoUpdatedAt'
import { ensureLanguageHasVideosTrue } from '../../../lib/languages/ensureLanguageHasVideos'
import { enqueueVideoAlgoliaSync } from '../../../workers/videoAlgoliaSync'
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
    prismaMock.videoVariant.findUniqueOrThrow.mockResolvedValue(variant)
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

    it('checks an existing variant against the video it is on now', async () => {
      prismaMock.videoVariant.findUniqueOrThrow.mockResolvedValue({
        ...variant,
        videoId: 'series'
      })
      prismaMock.video.findUnique.mockImplementation(((args: {
        where: { id: string }
      }) =>
        Promise.resolve({
          label: args.where.id === 'series' ? 'series' : 'episode',
          childIds: []
        })) as any)

      await expect(
        saveUploadedVideoVariant({
          ...upload,
          existingVariantId: 'variant',
          published: true
        })
      ).rejects.toThrow('cannot have a playable variant')

      expect(prismaMock.videoVariant.update).not.toHaveBeenCalled()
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

    it('marks the language as having videos on a published upload, even when it already had variants', async () => {
      prismaMock.videoVariant.findFirst.mockResolvedValue(variant)

      await saveUploadedVideoVariant({
        ...upload,
        existingVariantId: 'variant',
        published: true
      })

      expect(ensureLanguageHasVideosTrue).toHaveBeenCalledWith('529')
    })

    it('uses the saved variant language throughout when it differs from the upload', async () => {
      prismaMock.videoVariant.update.mockResolvedValue({
        ...variant,
        languageId: '496'
      })

      await saveUploadedVideoVariant({
        ...upload,
        existingVariantId: 'variant',
        published: true
      })

      expect(ensureLanguageHasVideosTrue).toHaveBeenCalledWith('496')
      expect(ensureLanguageHasVideosTrue).not.toHaveBeenCalledWith('529')
      expect(addLanguageToVideo).toHaveBeenCalledWith(
        upload.identity.videoId,
        '496'
      )
      expect(requestVideoVariantReconciliation).toHaveBeenCalledWith(
        expect.objectContaining({ languageId: '496' })
      )
    })

    it('follows up on the saved variant video and edition when it was moved', async () => {
      prismaMock.videoVariant.update.mockResolvedValue({
        ...variant,
        videoId: 'other',
        languageId: '496',
        edition: 'directors-cut'
      })

      await saveUploadedVideoVariant({
        ...upload,
        existingVariantId: 'variant',
        published: true
      })

      expect(addLanguageToVideo).toHaveBeenCalledWith('other', '496')
      expect(updateParentCollectionLanguages).toHaveBeenCalledWith('other')
      expect(mockedBump).toHaveBeenCalledWith(['other'])
      expect(ensureLanguageHasVideosTrue).toHaveBeenCalledWith('496')
      expect(requestVideoVariantReconciliation).toHaveBeenCalledWith(
        expect.objectContaining({
          videoVariantId: 'variant',
          videoId: 'other',
          languageId: '496',
          edition: 'directors-cut'
        })
      )
    })

    it('does not mark the language for a draft upload', async () => {
      await saveUploadedVideoVariant({ ...upload, published: false })

      expect(ensureLanguageHasVideosTrue).not.toHaveBeenCalled()
    })

    it('still saves the upload when marking the language fails', async () => {
      vi.mocked(ensureLanguageHasVideosTrue).mockRejectedValueOnce(
        new Error('languages db down')
      )
      const onSaved = vi.fn()

      await saveUploadedVideoVariant({ ...upload, published: true, onSaved })

      expect(onSaved).toHaveBeenCalled()
      expect(requestVideoVariantReconciliation).toHaveBeenCalled()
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
