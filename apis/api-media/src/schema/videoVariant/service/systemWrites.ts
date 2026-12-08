// Variant writes the system makes on its own: generated parent placeholders,
// bulk publish and reconciliation. Editor and upload writes live in ./service.
// Kept apart from them because reconciliation imports this file and ./service
// imports reconciliation.

import { Prisma, prisma } from '@core/prisma/media/client'
import type { VideoVariant } from '@core/prisma/media/client'

import { withAvailableLanguagesRecompute } from '../../video/lib/updateAvailableLanguages'
import { lockVideoAndReadSlug } from '../../video/lib/videoSlug'

import { announceVideoVariantChanges } from './announceVideoVariantChanges'

type Placeholder = {
  videoId: string
  languageId: string
  // The last segment of the Variant slug; the Video's slug in front of it is
  // read under the video lock, so a rename cannot land in between.
  languageSlug: string
}

type VariantRef = {
  id: string
  videoId: string
}

// An empty Variant that only marks a language a container's children provide.
function placeholderData(
  { videoId, languageId }: Placeholder,
  slug: string,
  published: boolean
): Prisma.VideoVariantUncheckedCreateInput & { id: string } {
  return {
    id: `${languageId}_${videoId}`,
    videoId,
    edition: 'base',
    languageId,
    slug,
    hls: '',
    dash: '',
    share: '',
    downloadable: false,
    published,
    duration: 0,
    lengthInMilliseconds: 0
  }
}

// Data derived from a write, e.g. availableLanguages up the hierarchy. It runs
// before the change is announced, so search and caches see its result.
type DeriveFromWrite = () => Promise<void>

async function announce(
  { id, videoId }: VariantRef,
  derive?: DeriveFromWrite,
  deleted?: boolean
): Promise<void> {
  try {
    await derive?.()
  } finally {
    // The write is committed whether or not deriving from it worked.
    await announceVideoVariantChanges([{ videoId, variantId: id, deleted }])
  }
}

/**
 * Creates a published placeholder and recomputes the container's
 * availableLanguages in the same transaction.
 */
export async function createPublishedPlaceholderVariant(
  placeholder: Placeholder,
  derive?: DeriveFromWrite
): Promise<VideoVariant> {
  const { value: variant } = await withAvailableLanguagesRecompute(
    placeholder.videoId,
    async (tx) => {
      const videoSlug = await lockVideoAndReadSlug(tx, placeholder.videoId)
      return await tx.videoVariant.create({
        data: placeholderData(
          placeholder,
          `${videoSlug ?? placeholder.videoId}/${placeholder.languageSlug}`,
          true
        )
      })
    }
  )
  await announce({ id: variant.id, videoId: placeholder.videoId }, derive)
  return variant
}

/**
 * Creates a placeholder together with whatever `alsoWrite` records about it,
 * so the two commit or roll back together.
 */
export async function createPlaceholderVariantWith(
  placeholder: Placeholder,
  published: boolean,
  alsoWrite: (tx: Prisma.TransactionClient, variantId: string) => Promise<void>,
  derive?: DeriveFromWrite
): Promise<void> {
  const variantId = `${placeholder.languageId}_${placeholder.videoId}`
  await prisma.$transaction(async (tx) => {
    const videoSlug = await lockVideoAndReadSlug(tx, placeholder.videoId)
    await tx.videoVariant.create({
      data: placeholderData(
        placeholder,
        `${videoSlug ?? placeholder.videoId}/${placeholder.languageSlug}`,
        published
      )
    })
    await alsoWrite(tx, variantId)
  })
  await announce({ id: variantId, videoId: placeholder.videoId }, derive)
}

/**
 * Deletes a container's placeholder, if it has one, and recomputes its
 * availableLanguages either way. `derive` is told whether they differ.
 */
export async function removePlaceholderVariant(
  videoId: string,
  variantId: string | null,
  derive: (changed: boolean) => Promise<void>
): Promise<void> {
  const { changed } = await withAvailableLanguagesRecompute(
    videoId,
    async (tx) => {
      if (variantId != null) {
        await tx.videoVariant.delete({ where: { id: variantId } })
      }
    }
  )
  if (variantId == null) {
    await derive(changed)
    return
  }
  await announce({ id: variantId, videoId }, () => derive(changed), true)
}

/**
 * Publishes Variants inside the caller's transaction. The caller must pass the
 * same Variants to announceVideoVariantChanges once it has committed.
 */
export async function publishVideoVariantsInTransaction(
  tx: Prisma.TransactionClient,
  variantIds: string[]
): Promise<void> {
  await tx.videoVariant.updateMany({
    where: { id: { in: variantIds } },
    data: { published: true }
  })
}

/**
 * Publishes a Variant only if `index` then succeeds; otherwise reverts it and
 * rethrows, announcing nothing because nothing changed.
 */
export async function publishVideoVariantOrRevert(
  variant: VariantRef,
  index: () => Promise<void>
): Promise<void> {
  const setPublished = async (published: boolean): Promise<void> => {
    await prisma.videoVariant.update({
      where: { id: variant.id },
      data: { published }
    })
  }

  await setPublished(true)
  try {
    await index()
  } catch (error) {
    try {
      await setPublished(false)
    } catch {
      // It stayed published after all, so that change must be announced. The
      // caller records the failure from the original error.
      await announce(variant)
    }
    throw error
  }
  await announce(variant)
}

// The two writes below are gated on the reconciliation row's state at write
// time, in the same statement: the sweep read `published` earlier, and an
// editor may have changed it since.

export async function publishVideoVariantIfRequested(
  variant: VariantRef
): Promise<void> {
  const published = await prisma.$executeRaw`
    UPDATE "VideoVariant"
    SET published = true
    WHERE id = ${variant.id}
      AND published = false
      AND EXISTS (
        SELECT 1 FROM "VideoVariantReconciliation"
        WHERE "videoVariantId" = ${variant.id} AND published = true
      )
  `
  if (published > 0) await announce(variant)
}

/**
 * Does nothing when a republish won. Matches rows rather than changing them,
 * so a retry after a partial failure still runs `derive` and finishes the job.
 */
export async function unpublishVideoVariantIfRequested(
  variant: VariantRef,
  derive: DeriveFromWrite
): Promise<void> {
  const unpublished = await prisma.$executeRaw`
    UPDATE "VideoVariant"
    SET published = false
    WHERE id = ${variant.id}
      AND EXISTS (
        SELECT 1 FROM "VideoVariantReconciliation"
        WHERE "videoVariantId" = ${variant.id} AND published = false
      )
  `
  if (unpublished > 0) await announce(variant, derive)
}
