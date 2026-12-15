import fetch from 'node-fetch'
import { type MockedFunction, vi } from 'vitest'

import { prisma } from '@core/prisma/media/client'

import { cache } from '../cache'

import { videoCacheReset, videoVariantCacheReset } from './videoCacheReset'

// Mock dependencies
vi.mock('node-fetch')
vi.mock('../cache', () => ({
  cache: {
    invalidate: vi.fn()
  }
}))
vi.mock('@core/prisma/media/client', () => ({
  prisma: {
    video: {
      findUnique: vi.fn()
    },
    videoVariant: {
      findUnique: vi.fn()
    }
  }
}))

describe('videoCacheReset', () => {
  const mockFetch = fetch as MockedFunction<typeof fetch>
  const originalEnv = process.env

  beforeEach(() => {
    vi.clearAllMocks()
    process.env = { ...originalEnv }
    process.env.WATCH_URL = 'https://watch.example.com'
    process.env.WATCH_REVALIDATE_SECRET = 'test-secret'
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('should call fetch and invalidate cache for valid video id', async () => {
    const videoId = 'test-video-id'
    const slug = 'test-video-slug'

    // Since we're only using select: { slug: true } in the function,
    // we can use a type assertion to simplify
    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({ slug } as any)

    await videoCacheReset(videoId)

    expect(prisma.video.findUnique).toHaveBeenCalledWith({
      where: { id: videoId },
      select: { slug: true }
    })

    expect(mockFetch).toHaveBeenCalledWith(
      'https://watch.example.com/api/revalidate?secret=test-secret',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `/watch/${encodeURIComponent(slug)}.html/english.html`
        }),
        signal: expect.any(AbortSignal)
      }
    )

    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'Video', id: videoId }
    ])
  })

  it('should not call fetch but still invalidate cache if video not found', async () => {
    const videoId = 'non-existent-video-id'

    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce(null)

    await videoCacheReset(videoId)

    expect(prisma.video.findUnique).toHaveBeenCalledWith({
      where: { id: videoId },
      select: { slug: true }
    })

    expect(mockFetch).not.toHaveBeenCalled()
    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'Video', id: videoId }
    ])
  })

  it('should not call fetch if env vars are not set', async () => {
    const videoId = 'test-video-id'
    const slug = 'test-video-slug'

    process.env.WATCH_URL = undefined
    process.env.WATCH_REVALIDATE_SECRET = undefined

    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({ slug } as any)

    await videoCacheReset(videoId)

    expect(prisma.video.findUnique).toHaveBeenCalledWith({
      where: { id: videoId },
      select: { slug: true }
    })

    expect(mockFetch).not.toHaveBeenCalled()
    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'Video', id: videoId }
    ])
  })

  it('should continue if fetch fails', async () => {
    const videoId = 'test-video-id'
    const slug = 'test-video-slug'

    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({ slug } as any)

    mockFetch.mockRejectedValueOnce(new Error('Network error'))

    await videoCacheReset(videoId)

    expect(mockFetch).toHaveBeenCalled()
    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'Video', id: videoId }
    ])
  })

  it('should handle invalidate failure gracefully', async () => {
    const videoId = 'test-video-id'
    const slug = 'test-video-slug'

    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({ slug } as any)

    vi.mocked(cache.invalidate).mockRejectedValueOnce(new Error('Cache error'))

    await expect(videoCacheReset(videoId)).resolves.not.toThrow()

    expect(mockFetch).toHaveBeenCalled()
    expect(cache.invalidate).toHaveBeenCalled()
  })
})

describe('videoCacheReset arclight revalidation', () => {
  const mockFetch = fetch as MockedFunction<typeof fetch>
  const originalEnv = process.env

  beforeEach(() => {
    vi.clearAllMocks()
    process.env = { ...originalEnv }
    process.env.WATCH_URL = undefined
    process.env.WATCH_REVALIDATE_SECRET = undefined
    process.env.ARCLIGHT_URL = 'https://arclight.example.com'
    process.env.ARCLIGHT_REVALIDATE_SECRET = 'arclight-secret'
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('asks arclight to evict its cached media component', async () => {
    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({
      slug: 'jesus'
    } as any)

    await videoCacheReset('1_jf-0-0')

    expect(mockFetch).toHaveBeenCalledWith(
      'https://arclight.example.com/api/revalidate',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer arclight-secret'
        },
        body: JSON.stringify({ mediaComponentId: '1_jf-0-0' }),
        signal: expect.any(AbortSignal)
      }
    )
  })

  it('purges arclight after the yoga cache is invalidated', async () => {
    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce(null)

    await videoCacheReset('1_jf-0-0')

    expect(
      vi.mocked(cache.invalidate).mock.invocationCallOrder[0]
    ).toBeLessThan(mockFetch.mock.invocationCallOrder[0])
  })

  it('asks arclight even when the video has no slug', async () => {
    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce(null)

    await videoCacheReset('1_jf-0-0')

    expect(mockFetch).toHaveBeenCalledWith(
      'https://arclight.example.com/api/revalidate',
      expect.objectContaining({
        body: JSON.stringify({ mediaComponentId: '1_jf-0-0' })
      })
    )
  })

  it('does not call arclight when it is not configured', async () => {
    process.env.ARCLIGHT_REVALIDATE_SECRET = undefined
    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({
      slug: 'jesus'
    } as any)

    await videoCacheReset('1_jf-0-0')

    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('still invalidates the yoga cache when arclight fails', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Network error'))
    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({
      slug: 'jesus'
    } as any)

    await videoCacheReset('1_jf-0-0')

    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'Video', id: '1_jf-0-0' }
    ])
  })
})

describe('videoVariantCacheReset', () => {
  const mockFetch = fetch as MockedFunction<typeof fetch>
  const originalEnv = process.env

  beforeEach(() => {
    vi.clearAllMocks()
    process.env = { ...originalEnv }
    process.env.WATCH_URL = 'https://watch.example.com'
    process.env.WATCH_REVALIDATE_SECRET = 'test-secret'
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('should call fetch and invalidate cache for valid variant id', async () => {
    const variantId = 'test-variant-id'
    const slug = 'test-variant-slug/english'

    // Since we're only using select: { slug: true } in the function,
    // we can use a type assertion to simplify
    vi.mocked(prisma.videoVariant.findUnique).mockResolvedValueOnce({
      slug
    } as any)

    await videoVariantCacheReset(variantId)

    expect(prisma.videoVariant.findUnique).toHaveBeenCalledWith({
      where: { id: variantId },
      select: { slug: true }
    })

    expect(mockFetch).toHaveBeenCalledWith(
      'https://watch.example.com/api/revalidate?secret=test-secret',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `/watch/test-variant-slug.html/english.html`
        }),
        signal: expect.any(AbortSignal)
      }
    )

    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'VideoVariant', id: variantId }
    ])
  })

  it('should not call fetch or invalidate cache if variant not found', async () => {
    const variantId = 'non-existent-variant-id'

    vi.mocked(prisma.videoVariant.findUnique).mockResolvedValueOnce(null)

    await videoVariantCacheReset(variantId)

    expect(prisma.videoVariant.findUnique).toHaveBeenCalledWith({
      where: { id: variantId },
      select: { slug: true }
    })

    expect(mockFetch).not.toHaveBeenCalled()
    expect(cache.invalidate).not.toHaveBeenCalled()
  })

  it('should not call fetch if env vars are not set', async () => {
    const variantId = 'test-variant-id'
    const slug = 'test-variant-slug'

    process.env.WATCH_URL = undefined
    process.env.WATCH_REVALIDATE_SECRET = undefined

    vi.mocked(prisma.videoVariant.findUnique).mockResolvedValueOnce({
      slug
    } as any)

    await videoVariantCacheReset(variantId)

    expect(prisma.videoVariant.findUnique).toHaveBeenCalledWith({
      where: { id: variantId },
      select: { slug: true }
    })

    expect(mockFetch).not.toHaveBeenCalled()
    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'VideoVariant', id: variantId }
    ])
  })

  it('should continue if fetch fails', async () => {
    const variantId = 'test-variant-id'
    const slug = 'test-variant-slug'

    vi.mocked(prisma.videoVariant.findUnique).mockResolvedValueOnce({
      slug
    } as any)

    mockFetch.mockRejectedValueOnce(new Error('Network error'))

    await videoVariantCacheReset(variantId)

    expect(mockFetch).toHaveBeenCalled()
    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'VideoVariant', id: variantId }
    ])
  })

  it('should handle invalidate failure gracefully', async () => {
    const variantId = 'test-variant-id'
    const slug = 'test-variant-slug'

    vi.mocked(prisma.videoVariant.findUnique).mockResolvedValueOnce({
      slug
    } as any)

    vi.mocked(cache.invalidate).mockRejectedValueOnce(new Error('Cache error'))

    await expect(videoVariantCacheReset(variantId)).resolves.not.toThrow()

    expect(mockFetch).toHaveBeenCalled()
    expect(cache.invalidate).toHaveBeenCalled()
  })
})
