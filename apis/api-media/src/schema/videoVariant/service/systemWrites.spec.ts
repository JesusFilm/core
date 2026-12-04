import { vi } from 'vitest'

import { prismaMock } from '../../../../test/prismaMock'

import { announceVideoVariantChanges } from './announceVideoVariantChanges'
import {
  createPlaceholderVariantWith,
  publishVideoVariantIfRequested,
  removePlaceholderVariant,
  setVideoVariantPublished,
  unpublishVideoVariantIfRequested
} from './systemWrites'

vi.mock('./announceVideoVariantChanges', () => ({
  announceVideoVariantChanges: vi.fn()
}))

vi.mock('../../video/lib/updateAvailableLanguages', () => ({
  withAvailableLanguagesRecompute: vi.fn(async (_videoId, write) => {
    await write(prismaMock)
    return { changed: true }
  })
}))

const mockedAnnounce = vi.mocked(announceVideoVariantChanges)
const variant = { id: 'variant', videoId: 'video' }
const change = [{ videoId: 'video', variantId: 'variant' }]

describe('videoVariant system writes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.$transaction.mockImplementation(
      async (run: any) => await run(prismaMock)
    )
  })

  it('announces a placeholder once it and its record have committed', async () => {
    const alsoWrite = vi.fn()

    await createPlaceholderVariantWith(
      { videoId: 'video', languageId: '529', slug: 'video/english' },
      false,
      alsoWrite
    )

    expect(prismaMock.videoVariant.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: '529_video',
        hls: '',
        published: false,
        downloadable: false
      })
    })
    expect(alsoWrite).toHaveBeenCalledWith(prismaMock, '529_video')
    expect(mockedAnnounce).toHaveBeenCalledWith([
      { videoId: 'video', variantId: '529_video' }
    ])
  })

  it('announces a removed placeholder as deleted', async () => {
    await removePlaceholderVariant('video', 'variant')

    expect(mockedAnnounce).toHaveBeenCalledWith([
      { videoId: 'video', variantId: 'variant', deleted: true }
    ])
  })

  it('announces nothing when there was no placeholder to remove', async () => {
    await removePlaceholderVariant('video', null)

    expect(prismaMock.videoVariant.delete).not.toHaveBeenCalled()
    expect(mockedAnnounce).not.toHaveBeenCalled()
  })

  it('announces a publication change', async () => {
    await setVideoVariantPublished(variant, true)

    expect(mockedAnnounce).toHaveBeenCalledWith(change)
  })

  it('announces a requested publish only when it changed a row', async () => {
    prismaMock.$executeRaw.mockResolvedValueOnce(0)
    await publishVideoVariantIfRequested(variant)
    expect(mockedAnnounce).not.toHaveBeenCalled()

    prismaMock.$executeRaw.mockResolvedValueOnce(1)
    await publishVideoVariantIfRequested(variant)
    expect(mockedAnnounce).toHaveBeenCalledWith(change)
  })

  it('reports and announces an unpublish only when no republish won', async () => {
    prismaMock.$executeRaw.mockResolvedValueOnce(0)
    await expect(unpublishVideoVariantIfRequested(variant)).resolves.toBe(false)
    expect(mockedAnnounce).not.toHaveBeenCalled()

    prismaMock.$executeRaw.mockResolvedValueOnce(1)
    await expect(unpublishVideoVariantIfRequested(variant)).resolves.toBe(true)
    expect(mockedAnnounce).toHaveBeenCalledWith(change)
  })
})
