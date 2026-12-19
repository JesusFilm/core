import { vi } from 'vitest'

import { prismaMock } from '../../../test/prismaMock'

import { createOrUpdateVideoVariant } from './service'

vi.mock('@apollo/client', async () => ({
  ...(await vi.importActual('@apollo/client')),
  ApolloClient: class {
    query = vi
      .fn()
      .mockResolvedValue({ data: { language: { slug: 'english' } } })
    stop = vi.fn()
  }
}))

vi.mock(
  '../videoVariantReconciliation/requestVideoVariantReconciliation',
  () => ({
    requestVideoVariantReconciliation: vi.fn()
  })
)

describe('createOrUpdateVideoVariant', () => {
  beforeEach(() => {
    vi.stubEnv('GATEWAY_URL', 'http://gateway.test')
  })

  it('uses the slug held under the rename lock for a new variant', async () => {
    prismaMock.$transaction.mockImplementation(
      async (callback: any) => await callback(prismaMock)
    )
    prismaMock.video.findUnique
      .mockResolvedValueOnce({ slug: 'old-slug' } as any)
      // the playable-variant label check
      .mockResolvedValueOnce({ label: 'episode', childIds: [] } as any)
      // a concurrent rename committed before the lock was granted
      .mockResolvedValueOnce({ slug: 'new-slug' } as any)
    prismaMock.videoVariant.findFirst.mockResolvedValue(null)
    prismaMock.videoVariant.create.mockResolvedValue({ id: 'v' } as any)

    await createOrUpdateVideoVariant({
      videoId: 'videoId',
      edition: 'base',
      languageId: '529',
      version: 1,
      muxVideoId: 'mux',
      playbackId: 'playback',
      metadata: { durationMs: 1000, duration: 1, width: 1, height: 1 },
      published: false
    })

    expect(prismaMock.videoVariant.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        slug: 'new-slug/english',
        share: expect.stringContaining('new-slug/english')
      })
    })
  })

  it('builds share from the variant slug held under the rename lock on re-upload', async () => {
    prismaMock.$transaction.mockImplementation(
      async (callback: any) => await callback(prismaMock)
    )
    prismaMock.video.findUnique
      .mockResolvedValueOnce({ slug: 'old-slug' } as any)
      // the playable-variant label check
      .mockResolvedValueOnce({ label: 'episode', childIds: [] } as any)
    prismaMock.videoVariant.findFirst.mockResolvedValue({
      id: 'v',
      slug: 'old-slug/english'
    } as any)
    // a concurrent rename rewrote the variant before the lock was granted
    prismaMock.videoVariant.findUnique.mockResolvedValue({
      slug: 'new-slug/english'
    } as any)
    prismaMock.videoVariant.update.mockResolvedValue({ id: 'v' } as any)

    await createOrUpdateVideoVariant({
      videoId: 'videoId',
      edition: 'base',
      languageId: '529',
      version: 1,
      muxVideoId: 'mux',
      playbackId: 'playback',
      metadata: { durationMs: 1000, duration: 1, width: 1, height: 1 },
      published: false
    })

    expect(prismaMock.videoVariant.update).toHaveBeenCalledWith({
      where: { id: 'v' },
      data: expect.objectContaining({
        share: expect.stringMatching(/\/new-slug\/english$/)
      })
    })
  })
})
