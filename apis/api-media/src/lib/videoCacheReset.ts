import fetch from 'node-fetch'

import { prisma } from '@core/prisma/media/client'

import { cache } from '../cache'
import { logger } from '../logger'

interface WatchVideoRevalidateEntry {
  slug: string
  languageSlug?: string
}

// Contract: https://github.com/JesusFilm/forge/blob/main/apps/web/src/app/api/revalidate/route.ts
async function revalidateWatchApp(
  entry: WatchVideoRevalidateEntry
): Promise<void> {
  const watchUrl = process.env.WATCH_URL
  const secret = process.env.WATCH_REVALIDATE_SECRET
  if (!watchUrl || !secret) return
  try {
    const response = await fetch(`${watchUrl}/api/revalidate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`
      },
      body: JSON.stringify({ model: 'video', entry })
    })
    if (response.ok) return
    logger.warn(
      {
        slug: entry.slug,
        languageSlug: entry.languageSlug,
        status: response.status
      },
      'watch revalidation request failed'
    )
  } catch (error) {
    logger.warn(
      { slug: entry.slug, languageSlug: entry.languageSlug, error },
      'watch revalidation request errored'
    )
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

export async function videoCacheReset(videoId: string): Promise<void> {
  try {
    const video = await prisma.video.findUnique({
      where: { id: videoId },
      select: { slug: true }
    })
    if (!video?.slug) return
    await revalidateWatchApp({ slug: video.slug })
    await invalidateYogaCache('Video', videoId)
  } catch {
    // Fail silently
  }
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

    const [videoSlug, languageSlug] = variant.slug.split('/')

    await revalidateWatchApp({ slug: videoSlug, languageSlug })
    await invalidateYogaCache('VideoVariant', videoVariantId)
  } catch {
    // Fail silently
  }
}
