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
        })
      }
    )

    expect(cache.invalidate).toHaveBeenCalledWith([
      { typename: 'Video', id: videoId }
    ])
  })

  it('should also revalidate the previous slug when one is given', async () => {
    const videoId = 'test-video-id'
    const slug = 'new-video-slug'
    const previousSlug = 'old-video-slug'

    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({ slug } as any)

    await videoCacheReset(videoId, previousSlug)

    expect(mockFetch).toHaveBeenCalledWith(
      'https://watch.example.com/api/revalidate?secret=test-secret',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `/watch/${encodeURIComponent(slug)}.html/english.html`
        })
      }
    )
    expect(mockFetch).toHaveBeenCalledWith(
      'https://watch.example.com/api/revalidate?secret=test-secret',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `/watch/${encodeURIComponent(previousSlug)}.html/english.html`
        })
      }
    )
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('should not revalidate again when the previous slug matches the current slug', async () => {
    const videoId = 'test-video-id'
    const slug = 'test-video-slug'

    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce({ slug } as any)

    await videoCacheReset(videoId, slug)

    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('should not call fetch or invalidate cache if video not found', async () => {
    const videoId = 'non-existent-video-id'

    vi.mocked(prisma.video.findUnique).mockResolvedValueOnce(null)

    await videoCacheReset(videoId)

    expect(prisma.video.findUnique).toHaveBeenCalledWith({
      where: { id: videoId },
      select: { slug: true }
    })

    expect(mockFetch).not.toHaveBeenCalled()
    expect(cache.invalidate).not.toHaveBeenCalled()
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
        })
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
