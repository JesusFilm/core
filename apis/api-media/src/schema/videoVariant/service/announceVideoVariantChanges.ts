import uniq from 'lodash/uniq'

import { bumpVideoAndAncestorsUpdatedAt } from '../../../lib/bumpVideoUpdatedAt'
import {
  videoCacheReset,
  videoVariantCacheReset
} from '../../../lib/videoCacheReset'
import { enqueueVideoAlgoliaSync } from '../../../workers/videoAlgoliaSync'
import { logger } from '../../logger'

export interface VideoVariantChange {
  videoId: string
  // Omitted when only the Video itself changed, e.g. a Variant moved off it.
  variantId?: string
  deleted?: boolean
  // Set when the Video's own published flag changed along with its Variants.
  videoPublished?: boolean
}

/**
 * The "content changed" follow-up for committed Variant writes: bumps
 * `updatedAt` on the Videos and every ancestor, then reindexes and revalidates
 * all of them. Never throws, because the write it follows is already committed.
 */
export async function announceVideoVariantChanges(
  changes: readonly VideoVariantChange[]
): Promise<void> {
  if (changes.length === 0) return

  const changedVideoIds = uniq(changes.map(({ videoId }) => videoId))
  let affectedVideoIds = changedVideoIds
  try {
    affectedVideoIds = uniq([
      ...changedVideoIds,
      ...(await bumpVideoAndAncestorsUpdatedAt(changedVideoIds))
    ])
  } catch (error) {
    logger.error({ error, videoIds: changedVideoIds }, 'updatedAt bump failed')
  }

  const variantIds = (videoId: string, deleted: boolean): string[] =>
    uniq(
      changes.flatMap((change) =>
        change.videoId === videoId &&
        change.variantId != null &&
        (change.deleted ?? false) === deleted
          ? [change.variantId]
          : []
      )
    )

  await Promise.all(
    affectedVideoIds.map(
      async (videoId) =>
        await enqueueVideoAlgoliaSync(
          videoId,
          {
            syncVideoRecord: true,
            syncAllVariants: false,
            syncPublishedFlag: changes.some(
              (change) =>
                change.videoId === videoId && (change.videoPublished ?? false)
            ),
            dirtyVariantIds: variantIds(videoId, false),
            deletedVariantIds: variantIds(videoId, true)
          },
          logger
        )
    )
  )

  // Revalidation is not awaited: the caller should not wait on the watch app.
  // Variants are reset before their Videos so Arclight, purged by
  // videoCacheReset, does not refill from this instance's stale VideoVariant
  // cache entry. Other api-media tasks keep their own in-memory cache.
  void resetCaches(changes, affectedVideoIds)
}

async function resetCaches(
  changes: readonly VideoVariantChange[],
  videoIds: readonly string[]
): Promise<void> {
  try {
    await Promise.allSettled(
      uniq(changes.flatMap(({ variantId }) => variantId ?? [])).map(
        async (variantId) => await videoVariantCacheReset(variantId)
      )
    )
    await Promise.all(
      videoIds.map(async (videoId) => await videoCacheReset(videoId))
    )
  } catch (error) {
    logger.error({ error, videoIds }, 'Cache reset error')
  }
}
