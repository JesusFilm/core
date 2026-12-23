import fetch from 'node-fetch'

import { prisma } from '@core/prisma/media/client'

import { cache } from '../cache'

const REVALIDATE_TIMEOUT_MS = 5000

async function revalidateWatchApp(url: string): Promise<void> {
  try {
    const watchUrl = process.env.WATCH_URL
    const secret = process.env.WATCH_REVALIDATE_SECRET
    if (!watchUrl || !secret) return
    const endpoint = `${watchUrl}/api/revalidate?secret=${secret}`
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(REVALIDATE_TIMEOUT_MS)
    })
  } catch {
    // Fail silently
  }
}

async function revalidateArclight(videoId: string): Promise<void> {
  try {
    const arclightUrl = process.env.ARCLIGHT_URL
    const secret = process.env.ARCLIGHT_REVALIDATE_SECRET
    if (!arclightUrl || !secret) return
    await fetch(`${arclightUrl}/api/revalidate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`
      },
      body: JSON.stringify({ mediaComponentId: videoId }),
      signal: AbortSignal.timeout(REVALIDATE_TIMEOUT_MS)
    })
  } catch {
    // Fail silently
  }
}

async function invalidateYogaCache(
  typename: string,
  id: string
): Promise<void> {
  try {
    await cache.invalidate([{ typename, id }])
  } catch {
    // Fail silently
  }
}

async function revalidateWatchVideo(videoId: string): Promise<void> {
  try {
    const slug = await prisma.video.findUnique({
      where: { id: videoId },
      select: { slug: true }
    })
    if (!slug?.slug) return
    // only english since crowdin handles others
    await revalidateWatchApp(
      `/watch/${encodeURIComponent(slug.slug)}.html/english.html`
    )
  } catch {
    // Fail silently
  }
}

/**
 * Arclight rebuilds its cache through the gateway, so it is purged only after
 * this instance's Yoga cache stops serving the old Video. The Yoga cache is
 * in-memory per api-media task, so with several tasks running Arclight can
 * still refill from another task's stale entry until that entry is evicted.
 */
export async function videoCacheReset(videoId: string): Promise<void> {
  await revalidateWatchVideo(videoId)
  await invalidateYogaCache('Video', videoId)
  await revalidateArclight(videoId)
}

export async function videoVariantCacheReset(
  videoVariantId: string
): Promise<void> {
  try {
    const variant = await prisma.videoVariant.findUnique({
      where: { id: videoVariantId },
      select: { slug: true }
    })
    if (!variant?.slug) return

    const slugs = variant.slug.split('/')

    await revalidateWatchApp(
      `/watch/${encodeURIComponent(slugs[0])}.html/${encodeURIComponent(slugs[1])}.html`
    )
    await invalidateYogaCache('VideoVariant', videoVariantId)
  } catch {
    // Fail silently
  }
}
