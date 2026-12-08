// The write path for Variants created, changed or deleted by an editor or an
// upload: each operation applies the rules, writes, runs publication and
// language updates, then announces the change (see announceVideoVariantChanges).
// Callers only prepare input and decide what a failure means to them.

import { Logger } from 'pino'

import { Prisma, prisma } from '@core/prisma/media/client'
import type { VideoVariant } from '@core/prisma/media/client'

import { ensureLanguageHasVideosTrue } from '../../../lib/languages/ensureLanguageHasVideos'
import { notifyMediaSlackOfOperationFailure } from '../../../lib/slack'
import { deleteR2File } from '../../cloudflare/r2/asset'
import { logger } from '../../logger'
import { deleteVideo } from '../../mux/video/service'
import {
  addLanguageToVideo,
  updateParentCollectionLanguages
} from '../../video/lib/updateAvailableLanguages'
import { assertVariantWriteAllowedForContainer } from '../../video/lib/videoLabelRules/videoLabelRules'
import {
  assertSlugNotAliasOfOtherVideo,
  assertSlugPrefixOwnedByVideo,
  lockVideoAndReadSlug,
  lockVideoSlug
} from '../../video/lib/videoSlug'
import { applyVariantPublication } from '../../videoVariantReconciliation/applyVariantPublication'
import {
  VideoVariantReconciliationReason,
  requestVideoVariantReconciliation
} from '../../videoVariantReconciliation/requestVideoVariantReconciliation'
import { videoVariantAwaitsMux } from '../../videoVariantReconciliation/videoVariantHasUsableMedia'
import type { VideoVariantCreateInput } from '../inputs/videoVariantCreate'
import type { VideoVariantUpdateInput } from '../inputs/videoVariantUpdate'

import { announceVideoVariantChanges } from './announceVideoVariantChanges'

// The selection a GraphQL resolver wants back.
type VariantQuery = {
  include?: Prisma.VideoVariantInclude
  select?: Prisma.VideoVariantSelect
}

type ReconciliationIntent = Parameters<
  typeof requestVideoVariantReconciliation
>[0]

// A VideoVariant slug is `<videoSlug>/<languageSlug>`. The video-slug prefix
// is what the VideoSlug alias table reserves on rename, so writes must check
// this prefix - not the full variant slug - against that table.
function extractVideoSlugPrefixFromVariantSlug(
  variantSlug: string
): string | null {
  const lastSlashIndex = variantSlug.lastIndexOf('/')
  if (lastSlashIndex <= 0) return null
  return variantSlug.slice(0, lastSlashIndex)
}

async function languageHasVariants(languageId: string): Promise<boolean> {
  const variant = await prisma.videoVariant.findFirst({
    where: { languageId },
    select: { id: true }
  })
  return variant != null
}

async function markLanguageHasVideos(languageId: string): Promise<void> {
  try {
    await ensureLanguageHasVideosTrue(languageId)
  } catch (error) {
    console.error('Language hasVideos update error:', error)
  }
}

// For editor writes, which are already committed (or about to be deleted) and
// must not fail because the sweep could not be asked to follow up.
async function requestReconciliationOrNotify(
  intent: ReconciliationIntent
): Promise<void> {
  try {
    await requestVideoVariantReconciliation(intent)
  } catch (error) {
    console.error('Video variant reconciliation request error:', error)
    notifyMediaSlackOfOperationFailure({
      operation: 'Video variant reconciliation request failed',
      error,
      context: {
        variantId: intent.videoVariantId,
        videoId: intent.videoId,
        languageId: intent.languageId,
        reason: intent.reason
      }
    })
  }
}

export async function createVideoVariant(
  input: typeof VideoVariantCreateInput.$inferInput,
  query: VariantQuery = {}
): Promise<VideoVariant> {
  await assertVariantWriteAllowedForContainer({
    videoId: input.videoId,
    hls: input.hls,
    dash: input.dash,
    muxVideoId: input.muxVideoId,
    share: input.share
  })

  const publicationIntent = input.published ?? true
  const hadAnyVariantsForLanguage = await languageHasVariants(input.languageId)

  const videoSlugPrefix = extractVideoSlugPrefixFromVariantSlug(input.slug)
  // A slug with no '/' has no prefix to check, but its full value can still
  // equal another video's alias, so fall back to the full slug.
  const slugAliasCheckValue = videoSlugPrefix ?? input.slug
  // Fast-fail outside any lock; the authoritative recheck is under lock below.
  await assertSlugNotAliasOfOtherVideo(slugAliasCheckValue, input.videoId)
  await assertSlugPrefixOwnedByVideo(videoSlugPrefix, input.videoId)

  let variant: VideoVariant
  try {
    variant = await prisma.$transaction(async (tx) => {
      await lockVideoSlug(tx, slugAliasCheckValue)
      await assertSlugNotAliasOfOtherVideo(
        slugAliasCheckValue,
        input.videoId,
        tx
      )
      await assertSlugPrefixOwnedByVideo(videoSlugPrefix, input.videoId, tx)
      return await tx.videoVariant.create({
        ...query,
        data: {
          ...input,
          muxVideoId: input.muxVideoId ?? undefined,
          // Reconciliation publishes it, and adds its language, once ready.
          published: false,
          version: input.version ?? undefined
        }
      })
    })
  } catch (error) {
    notifyMediaSlackOfOperationFailure({
      operation: 'Video variant create failed',
      error,
      context: {
        videoId: input.videoId,
        languageId: input.languageId,
        edition: input.edition,
        version: input.version,
        muxVideoId: input.muxVideoId
      }
    })
    throw error
  }

  await requestReconciliationOrNotify({
    videoVariantId: variant.id,
    videoId: variant.videoId,
    languageId: variant.languageId,
    edition: variant.edition,
    published: publicationIntent,
    reason: 'video-variant-create'
  })

  if (!hadAnyVariantsForLanguage) {
    await markLanguageHasVideos(variant.languageId)
  }

  await announceVideoVariantChanges([
    { videoId: variant.videoId, variantId: variant.id }
  ])
  return variant
}

export async function updateVideoVariant(
  input: typeof VideoVariantUpdateInput.$inferInput,
  query: VariantQuery = {}
): Promise<VideoVariant> {
  // Get the current variant to check if published status is changing
  const currentVariant = await prisma.videoVariant.findUnique({
    where: { id: input.id },
    select: {
      published: true,
      videoId: true,
      languageId: true,
      edition: true,
      hls: true,
      dash: true,
      muxVideoId: true,
      share: true,
      slug: true,
      muxVideo: { select: { readyToStream: true } }
    }
  })

  if (!currentVariant) {
    throw new Error(`VideoVariant with id ${input.id} not found`)
  }

  // Only re-check the childless-container guard when this write actually
  // touches a field the guard cares about. Otherwise a legacy variant
  // that already sits on a childless container (predating the guard)
  // can never be unpublished, or have unrelated fields edited, again.
  const touchesContainerOrMedia =
    input.videoId != null ||
    input.hls != null ||
    input.dash != null ||
    input.muxVideoId != null ||
    input.share != null
  if (touchesContainerOrMedia) {
    await assertVariantWriteAllowedForContainer({
      videoId: input.videoId ?? currentVariant.videoId,
      hls: input.hls ?? currentVariant.hls,
      dash: input.dash ?? currentVariant.dash,
      muxVideoId: input.muxVideoId ?? currentVariant.muxVideoId,
      share: input.share ?? currentVariant.share
    })
  }

  const nextLanguageId = input.languageId ?? currentVariant.languageId
  const languageChanged = nextLanguageId !== currentVariant.languageId
  const hadAnyVariantsForNextLanguage = languageChanged
    ? await languageHasVariants(nextLanguageId)
    : true

  // Unpublishing takes effect immediately. Publishing does too, unless a
  // linked Mux asset is still transcoding with nothing else playable (see
  // videoVariantAwaitsMux) -- that publish is left to reconciliation,
  // which publishes the Variant as soon as Mux is ready. This is
  // evaluated against this same call's own hls/share/muxVideoId, not just
  // the pre-update row, so publishing and relinking usable media in one
  // request publishes immediately instead of waiting on reconciliation.
  const awaitingMux = videoVariantAwaitsMux({
    hls: input.hls ?? currentVariant.hls,
    share: input.share ?? currentVariant.share,
    muxVideo:
      input.muxVideoId != null
        ? await prisma.muxVideo.findUnique({
            where: { id: input.muxVideoId },
            select: { readyToStream: true }
          })
        : currentVariant.muxVideo
  })
  const nextPublished =
    input.published === true
      ? awaitingMux
        ? undefined
        : true
      : input.published === false
        ? false
        : undefined

  const targetVideoId = input.videoId ?? currentVariant.videoId
  // Moving a variant to another video without a new slug would keep the old
  // video's prefix, which that video's renames never rewrite, so check the
  // slug it will keep instead.
  const movesToOtherVideo = targetVideoId !== currentVariant.videoId
  const effectiveSlug =
    input.slug ?? (movesToOtherVideo ? currentVariant.slug : null)
  const videoSlugPrefix =
    effectiveSlug != null
      ? extractVideoSlugPrefixFromVariantSlug(effectiveSlug)
      : null
  const slugAliasCheckValue = videoSlugPrefix ?? effectiveSlug

  // Fast-fail outside any lock; the authoritative recheck is under lock below.
  await assertSlugNotAliasOfOtherVideo(slugAliasCheckValue, targetVideoId)
  await assertSlugPrefixOwnedByVideo(videoSlugPrefix, targetVideoId)

  let updated: VideoVariant
  try {
    updated = await prisma.$transaction(async (tx) => {
      if (slugAliasCheckValue != null) {
        await lockVideoSlug(tx, slugAliasCheckValue)
        await assertSlugNotAliasOfOtherVideo(
          slugAliasCheckValue,
          targetVideoId,
          tx
        )
      }
      await assertSlugPrefixOwnedByVideo(videoSlugPrefix, targetVideoId, tx)
      return await tx.videoVariant.update({
        ...query,
        where: { id: input.id },
        data: {
          hls: input.hls ?? undefined,
          dash: input.dash ?? undefined,
          share: input.share ?? undefined,
          duration: input.duration ?? undefined,
          lengthInMilliseconds: input.lengthInMilliseconds ?? undefined,
          languageId: input.languageId ?? undefined,
          slug: input.slug ?? undefined,
          videoId: input.videoId ?? undefined,
          edition: input.edition ?? undefined,
          downloadable: input.downloadable ?? undefined,
          published: nextPublished,
          muxVideoId: input.muxVideoId ?? undefined,
          assetId: input.assetId ?? undefined,
          version: input.version ?? undefined,
          brightcoveId: input.brightcoveId ?? undefined
        }
      })
    })
  } catch (error) {
    notifyMediaSlackOfOperationFailure({
      operation: 'Video variant update failed',
      error,
      context: {
        variantId: input.id,
        videoId: input.videoId ?? currentVariant.videoId,
        languageId: input.languageId ?? currentVariant.languageId,
        edition: input.edition,
        version: input.version,
        muxVideoId: input.muxVideoId
      }
    })
    throw error
  }

  // Handle parent variant changes if published status changed
  const wasPublished = currentVariant.published
  const isNowPublished = input.published ?? currentVariant.published
  // An explicit unpublish must reach reconciliation even when the
  // published column does not change, so it overwrites any pending
  // deferred-publish intent left there by an earlier request -- otherwise
  // reconciliation would still publish the Variant once Mux is ready. A
  // deferred publish needs the same treatment: nextPublished stays
  // undefined while Mux is still processing, so the column itself does
  // not change either.
  const explicitUnpublish = input.published === false
  const deferredPublish =
    input.published === true && nextPublished === undefined

  if (
    wasPublished !== isNowPublished ||
    explicitUnpublish ||
    deferredPublish ||
    languageChanged
  ) {
    // A fresh explicit `published` value always wins over a language
    // change: requestVideoVariantReconciliation treats
    // video-variant-language-change as a reason that must not carry a
    // publish intent (it exists to protect a pending toggle from being
    // clobbered by a stale upload), so routing a real new intent through
    // it would silently drop that intent instead.
    const reason: VideoVariantReconciliationReason =
      input.published !== undefined
        ? 'video-variant-publication-change'
        : languageChanged
          ? 'video-variant-language-change'
          : 'video-variant-publication-change'
    await requestReconciliationOrNotify({
      videoVariantId: updated.id,
      videoId: input.videoId ?? currentVariant.videoId,
      languageId: nextLanguageId,
      edition: input.edition ?? currentVariant.edition,
      published: isNowPublished,
      reason,
      // Only an explicit toggle knows the Variant's media state here; a
      // bare language change keeps whatever the row already records.
      awaitingMux: input.published !== undefined ? awaitingMux : undefined
    })
  }

  // A publish/Draft applied to the column above is applied to the
  // Video's languages and its parents right away too, even when the
  // column was already at that value: the editor's explicit toggle is
  // also how a Video whose language went missing gets it back. It runs
  // after the reconciliation request so that request's createdAt reset
  // already makes any sweep run still in flight on this row step aside.
  // A failure here is not fatal: the requested reconciliation repeats
  // these same writes on the next sweep, and alerts if they keep failing.
  if (nextPublished !== undefined) {
    try {
      await applyVariantPublication(updated)
    } catch (error) {
      logger.error(
        { error, videoVariantId: updated.id, published: updated.published },
        'Video variant publication apply failed; left to reconciliation'
      )
    }
  }

  if (languageChanged && !hadAnyVariantsForNextLanguage) {
    await markLanguageHasVideos(nextLanguageId)
  }

  const videoId = input.videoId ?? updated.videoId
  await announceVideoVariantChanges([
    { videoId, variantId: updated.id },
    // A Variant moved to another Video changes the one it left, too.
    ...(videoId !== currentVariant.videoId && input.videoId != null
      ? [{ videoId: currentVariant.videoId }]
      : [])
  ])

  return updated
}

function replaceTrailingSlug(
  share: string,
  builtSlug: string,
  currentSlug: string
): string {
  if (builtSlug === currentSlug || !share.endsWith(builtSlug)) return share
  return `${share.slice(0, -builtSlug.length)}${currentSlug}`
}

export interface SaveUploadedVideoVariantInput {
  // Set when the upload replaces an existing Variant's media.
  existingVariantId?: string
  identity: {
    id: string
    videoId: string
    edition: string
    languageId: string
    slug: string
  }
  media: {
    hls: string
    share: string
    duration: number
    lengthInMilliseconds: number
    muxVideoId: string
    version: number
  }
  // The uploader's Draft/Published choice. The row is written unpublished
  // either way; reconciliation publishes it.
  published: boolean
  uploadId?: string
  // Runs between the write and the reconciliation request.
  onSaved?: (variant: VideoVariant) => Promise<void>
  logger?: Logger
}

/**
 * Unlike an editor write, every failure here is thrown, so the upload job can
 * record it and retry.
 */
export async function saveUploadedVideoVariant({
  existingVariantId,
  identity,
  media,
  published,
  uploadId,
  onSaved,
  logger
}: SaveUploadedVideoVariantInput): Promise<VideoVariant> {
  const { videoId, languageId, edition } = identity
  await assertVariantWriteAllowedForContainer({
    videoId,
    hls: media.hls,
    share: media.share,
    muxVideoId: media.muxVideoId
  })

  const data = { ...media, published: false, downloadable: true }
  const variant = await prisma.$transaction(async (tx) => {
    // `identity.slug` was built before the lock; a rename may have landed
    // since, so the current slug is read again under it.
    const videoSlug = await lockVideoAndReadSlug(tx, videoId)
    if (existingVariantId != null) {
      const locked = await tx.videoVariant.findUnique({
        where: { id: existingVariantId },
        select: { slug: true }
      })
      const currentSlug = locked?.slug ?? identity.slug
      return await tx.videoVariant.update({
        where: { id: existingVariantId },
        data: {
          ...data,
          share: replaceTrailingSlug(media.share, identity.slug, currentSlug)
        }
      })
    }
    if (videoSlug == null) throw new Error(`Video slug not found: ${videoId}`)
    const currentSlug = `${videoSlug}/${identity.slug.split('/').at(-1)}`
    return await tx.videoVariant.create({
      data: {
        ...identity,
        ...data,
        slug: currentSlug,
        share: replaceTrailingSlug(media.share, identity.slug, currentSlug)
      }
    })
  })

  try {
    if (published) {
      await addLanguageToVideo(videoId, languageId)
      await updateParentCollectionLanguages(videoId)
    }
  } catch (error) {
    const context = {
      videoId,
      languageId,
      variantId: variant.id,
      muxVideoId: media.muxVideoId,
      uploadId
    }
    logger?.error(
      { error, ...context },
      'Failed to sync video available languages after upload variant creation'
    )
    notifyMediaSlackOfOperationFailure({
      operation: 'Video variant upload language sync failed',
      error,
      context
    })
    throw error
  } finally {
    // The row is written whether or not the language sync worked.
    await announceVideoVariantChanges([{ videoId, variantId: variant.id }])
  }

  await onSaved?.(variant)

  await requestVideoVariantReconciliation({
    videoVariantId: variant.id,
    videoId,
    languageId,
    edition,
    published,
    reason: 'process-video-upload'
  })

  return variant
}

// Removes the files and the Mux asset behind a Variant. Failures are reported
// and skipped, so they never block the delete itself.
async function deleteVariantMedia(
  variant: Prisma.VideoVariantGetPayload<{
    include: { downloads: true; muxVideo: true }
  }>
): Promise<void> {
  const { id, videoId, languageId, muxVideoId, muxVideo } = variant
  const assetIds = [
    variant.assetId,
    ...(variant.downloads ?? []).map((download) => download.assetId)
  ].filter((assetId): assetId is string => assetId != null)

  for (const assetId of assetIds) {
    try {
      // Get the R2 asset record to get the fileName
      const r2Asset = await prisma.cloudflareR2.findUnique({
        where: { id: assetId },
        select: { fileName: true }
      })

      if (r2Asset?.fileName != null) {
        await deleteR2File(r2Asset.fileName)
      }

      await prisma.cloudflareR2.delete({ where: { id: assetId } })
    } catch (error) {
      console.error(`Failed to delete R2 asset ${assetId}:`, error)
      notifyMediaSlackOfOperationFailure({
        operation: 'Video variant R2 cleanup failed',
        error,
        context: { variantId: id, videoId, languageId, assetId }
      })
    }
  }

  if (muxVideoId == null || muxVideo == null) return

  try {
    // Delete from Mux first (by its assetId, not our database ID)
    if (muxVideo.assetId != null) {
      await deleteVideo(muxVideo.assetId, false)
    }

    await prisma.muxVideo.delete({ where: { id: muxVideoId } })
  } catch (error) {
    console.error(`Failed to delete Mux video ${muxVideoId}:`, error)
    notifyMediaSlackOfOperationFailure({
      operation: 'Video variant Mux cleanup failed',
      error,
      context: {
        variantId: id,
        videoId,
        languageId,
        muxVideoId,
        muxAssetId: muxVideo.assetId
      }
    })
  }
}

export async function deleteVideoVariant(
  id: string,
  query: VariantQuery = {}
): Promise<VideoVariant> {
  const variant = await prisma.videoVariant.findUnique({
    where: { id },
    include: { downloads: true, muxVideo: true }
  })

  if (variant == null) {
    throw new Error(`VideoVariant with id ${id} not found`)
  }

  const { videoId, languageId, edition } = variant

  await deleteVariantMedia(variant)

  // availableLanguages and the parent cascade for a deleted Variant happen
  // once reconciliation processes this request.
  //
  // Known gap: the orphaned, still-empty generated parent Variant (hls: '', no
  // muxVideoId) left behind once no published child in that language remains
  // is not removed here. handleParentVariantCleanup only runs from
  // videoUpdate. See PR #9386 discussion.
  await requestReconciliationOrNotify({
    videoVariantId: id,
    videoId,
    languageId,
    edition,
    published: false,
    reason: 'video-variant-delete'
  })

  let deleted: VideoVariant
  try {
    deleted = await prisma.videoVariant.delete({ ...query, where: { id } })
  } catch (error) {
    notifyMediaSlackOfOperationFailure({
      operation: 'Video variant delete failed',
      error,
      context: { variantId: id, videoId, languageId }
    })
    throw error
  }

  await announceVideoVariantChanges([{ videoId, variantId: id, deleted: true }])
  return deleted
}
