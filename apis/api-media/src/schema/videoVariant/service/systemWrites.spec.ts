import { vi } from 'vitest'

import { prismaMock } from '../../../../test/prismaMock'

import { announceVideoVariantChanges } from './announceVideoVariantChanges'
import {
  createPlaceholderVariantWith,
  publishVideoVariantIfRequested,
  publishVideoVariantOrRevert,
  removePlaceholderVariant,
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
const change = [{ videoId: 'video', variantId: 'variant', deleted: undefined }]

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
      { videoId: 'video', languageId: '529', languageSlug: 'english' },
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
      { videoId: 'video', variantId: '529_video', deleted: undefined }
    ])
  })

  it('derives from a removed placeholder, then announces it as deleted', async () => {
    const derive = vi.fn()

    await removePlaceholderVariant('video', 'variant', derive)

    expect(derive).toHaveBeenCalledWith(true)
    expect(derive.mock.invocationCallOrder[0]).toBeLessThan(
      mockedAnnounce.mock.invocationCallOrder[0]
    )
    expect(mockedAnnounce).toHaveBeenCalledWith([
      { videoId: 'video', variantId: 'variant', deleted: true }
    ])
  })

  it('announces nothing when there was no placeholder to remove', async () => {
    const derive = vi.fn()

    await removePlaceholderVariant('video', null, derive)

    expect(prismaMock.videoVariant.delete).not.toHaveBeenCalled()
    expect(derive).toHaveBeenCalledWith(true)
    expect(mockedAnnounce).not.toHaveBeenCalled()
  })

  it('announces a publish once it has been indexed', async () => {
    const index = vi.fn()

    await publishVideoVariantOrRevert(variant, index)

    expect(index.mock.invocationCallOrder[0]).toBeLessThan(
      mockedAnnounce.mock.invocationCallOrder[0]
    )
    expect(mockedAnnounce).toHaveBeenCalledWith(change)
  })

  it('reverts and announces nothing when indexing fails', async () => {
    await expect(
      publishVideoVariantOrRevert(variant, async () => {
        throw new Error('algolia down')
      })
    ).rejects.toThrow('algolia down')

    expect(prismaMock.videoVariant.update).toHaveBeenLastCalledWith({
      where: { id: 'variant' },
      data: { published: false }
    })
    expect(mockedAnnounce).not.toHaveBeenCalled()
  })

  it('announces a publish that could not be reverted', async () => {
    prismaMock.videoVariant.update
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('database down'))

    await expect(
      publishVideoVariantOrRevert(variant, async () => {
        throw new Error('algolia down')
      })
    ).rejects.toThrow('algolia down')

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

  it('derives from and announces an unpublish only when no republish won', async () => {
    const derive = vi.fn()
    prismaMock.$executeRaw.mockResolvedValueOnce(0)
    await unpublishVideoVariantIfRequested(variant, derive)
    expect(derive).not.toHaveBeenCalled()
    expect(mockedAnnounce).not.toHaveBeenCalled()

    prismaMock.$executeRaw.mockResolvedValueOnce(1)
    await unpublishVideoVariantIfRequested(variant, derive)
    expect(derive.mock.invocationCallOrder[0]).toBeLessThan(
      mockedAnnounce.mock.invocationCallOrder[0]
    )
    expect(mockedAnnounce).toHaveBeenCalledWith(change)
  })

  it('still announces a committed unpublish when deriving from it fails', async () => {
    prismaMock.$executeRaw.mockResolvedValueOnce(1)

    await expect(
      unpublishVideoVariantIfRequested(variant, async () => {
        throw new Error('lock timeout')
      })
    ).rejects.toThrow('lock timeout')

    expect(mockedAnnounce).toHaveBeenCalledWith(change)
  })
})
