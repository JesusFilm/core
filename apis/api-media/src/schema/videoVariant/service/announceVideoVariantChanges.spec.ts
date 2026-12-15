import { vi } from 'vitest'

import { bumpVideoAndAncestorsUpdatedAt } from '../../../lib/bumpVideoUpdatedAt'
import {
  videoCacheReset,
  videoVariantCacheReset
} from '../../../lib/videoCacheReset'
import { enqueueVideoAlgoliaSync } from '../../../workers/videoAlgoliaSync'

import { announceVideoVariantChanges } from './announceVideoVariantChanges'

vi.mock('../../../lib/bumpVideoUpdatedAt', () => ({
  bumpVideoAndAncestorsUpdatedAt: vi.fn()
}))

vi.mock('../../../lib/videoCacheReset', () => ({
  videoCacheReset: vi.fn(),
  videoVariantCacheReset: vi.fn()
}))

vi.mock('../../../workers/videoAlgoliaSync', () => ({
  enqueueVideoAlgoliaSync: vi.fn()
}))

const mockedBump = vi.mocked(bumpVideoAndAncestorsUpdatedAt)
const mockedEnqueue = vi.mocked(enqueueVideoAlgoliaSync)

function scope(
  dirtyVariantIds: string[] = [],
  deletedVariantIds: string[] = []
) {
  return {
    syncVideoRecord: true,
    syncAllVariants: false,
    syncPublishedFlag: false,
    dirtyVariantIds,
    deletedVariantIds
  }
}

describe('announceVideoVariantChanges', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedBump.mockResolvedValue(['video', 'parent', 'grandparent'])
  })

  it('bumps updatedAt, then reindexes and revalidates the video and every ancestor', async () => {
    await announceVideoVariantChanges([
      { videoId: 'video', variantId: 'variant' }
    ])

    expect(mockedBump).toHaveBeenCalledWith(['video'])
    expect(mockedEnqueue.mock.calls.map(([id, value]) => [id, value])).toEqual([
      ['video', scope(['variant'])],
      ['parent', scope()],
      ['grandparent', scope()]
    ])
    expect(videoVariantCacheReset).toHaveBeenCalledWith('variant')
    await vi.waitFor(() =>
      expect(vi.mocked(videoCacheReset).mock.calls).toEqual([
        ['video'],
        ['parent'],
        ['grandparent']
      ])
    )
  })

  it('resets the videos only after their variants are reset', async () => {
    let finishVariantReset: () => void = () => undefined
    vi.mocked(videoVariantCacheReset).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishVariantReset = resolve
      })
    )

    await announceVideoVariantChanges([
      { videoId: 'video', variantId: 'variant' }
    ])

    expect(videoVariantCacheReset).toHaveBeenCalledWith('variant')
    expect(videoCacheReset).not.toHaveBeenCalled()

    finishVariantReset()

    await vi.waitFor(() =>
      expect(videoCacheReset).toHaveBeenCalledWith('video')
    )
  })

  it('names a deleted variant so its search record is removed', async () => {
    mockedBump.mockResolvedValue(['video'])

    await announceVideoVariantChanges([
      { videoId: 'video', variantId: 'variant', deleted: true }
    ])

    expect(mockedEnqueue).toHaveBeenCalledWith(
      'video',
      scope([], ['variant']),
      expect.anything()
    )
  })

  it('groups several changes into one bump and one sync per video', async () => {
    mockedBump.mockResolvedValue(['a', 'b', 'parent'])

    await announceVideoVariantChanges([
      { videoId: 'a', variantId: 'a1' },
      { videoId: 'a', variantId: 'a2' },
      { videoId: 'b', variantId: 'b1' }
    ])

    expect(mockedBump).toHaveBeenCalledTimes(1)
    expect(mockedBump).toHaveBeenCalledWith(['a', 'b'])
    expect(mockedEnqueue).toHaveBeenCalledTimes(3)
    expect(mockedEnqueue).toHaveBeenCalledWith(
      'a',
      scope(['a1', 'a2']),
      expect.anything()
    )
  })

  it("carries a video's published change in the same sync as its variants", async () => {
    mockedBump.mockResolvedValue(['video', 'parent'])

    await announceVideoVariantChanges([
      { videoId: 'video', videoPublished: true },
      { videoId: 'video', variantId: 'variant' }
    ])

    expect(mockedEnqueue.mock.calls.map(([id, value]) => [id, value])).toEqual([
      ['video', { ...scope(['variant']), syncPublishedFlag: true }],
      ['parent', scope()]
    ])
  })

  it('still reindexes and revalidates the video when the bump fails', async () => {
    mockedBump.mockRejectedValue(new Error('database unavailable'))

    await expect(
      announceVideoVariantChanges([{ videoId: 'video', variantId: 'variant' }])
    ).resolves.toBeUndefined()

    expect(mockedEnqueue).toHaveBeenCalledWith(
      'video',
      scope(['variant']),
      expect.anything()
    )
    await vi.waitFor(() =>
      expect(videoCacheReset).toHaveBeenCalledWith('video')
    )
  })

  it('does not throw when a cache reset throws', async () => {
    vi.mocked(videoVariantCacheReset).mockImplementationOnce(() => {
      throw new Error('cache down')
    })

    await expect(
      announceVideoVariantChanges([{ videoId: 'video', variantId: 'variant' }])
    ).resolves.toBeUndefined()
  })

  it('still resets the videos when a variant reset rejects', async () => {
    vi.mocked(videoVariantCacheReset).mockRejectedValueOnce(
      new Error('cache down')
    )

    await announceVideoVariantChanges([
      { videoId: 'video', variantId: 'variant' }
    ])

    await vi.waitFor(() =>
      expect(videoCacheReset).toHaveBeenCalledWith('video')
    )
  })

  it('does nothing when nothing changed', async () => {
    await announceVideoVariantChanges([])

    expect(mockedBump).not.toHaveBeenCalled()
    expect(mockedEnqueue).not.toHaveBeenCalled()
  })
})
