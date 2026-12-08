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
  try {
    for (const { variantId } of changes) {
      if (variantId != null) void videoVariantCacheReset(variantId)
    }
    for (const videoId of affectedVideoIds) void videoCacheReset(videoId)
  } catch (error) {
    logger.error({ error, videoIds: affectedVideoIds }, 'Cache reset error')
  }
}
