// Variant writes the system makes on its own: generated parent placeholders,
// bulk publish and reconciliation. Editor and upload writes live in ./service.
// Kept apart from them because reconciliation imports this file and ./service
// imports reconciliation.

import { Prisma, prisma } from '@core/prisma/media/client'
import type { VideoVariant } from '@core/prisma/media/client'

import { withAvailableLanguagesRecompute } from '../../video/lib/updateAvailableLanguages'

import { announceVideoVariantChanges } from './announceVideoVariantChanges'

type Placeholder = {
  videoId: string
  languageId: string
  slug: string
}

type VariantRef = {
  id: string
  videoId: string
}

// An empty Variant that only marks a language a container's children provide.
function placeholderData(
  { videoId, languageId, slug }: Placeholder,
  published: boolean
): Prisma.VideoVariantUncheckedCreateInput {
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

async function announce({ id, videoId }: VariantRef): Promise<void> {
  await announceVideoVariantChanges([{ videoId, variantId: id }])
}

/**
 * Creates a published placeholder and recomputes the container's
 * availableLanguages in the same transaction.
 */
export async function createPublishedPlaceholderVariant(
  placeholder: Placeholder
): Promise<VideoVariant> {
  const { value: variant } = await withAvailableLanguagesRecompute(
    placeholder.videoId,
    async (tx) =>
      await tx.videoVariant.create({
        data: placeholderData(placeholder, true)
      })
  )
  await announce({ id: variant.id, videoId: placeholder.videoId })
  return variant
}

/**
 * Creates a placeholder together with whatever `alsoWrite` records about it,
 * so the two commit or roll back together.
 */
export async function createPlaceholderVariantWith(
  placeholder: Placeholder,
  published: boolean,
  alsoWrite: (tx: Prisma.TransactionClient, variantId: string) => Promise<void>
): Promise<void> {
  const data = placeholderData(placeholder, published)
  const variantId = data.id as string
  await prisma.$transaction(async (tx) => {
    await tx.videoVariant.create({ data })
    await alsoWrite(tx, variantId)
  })
  await announce({ id: variantId, videoId: placeholder.videoId })
}

/**
 * Deletes a container's placeholder, if it has one, and recomputes its
 * availableLanguages either way. `changed` reports whether they differ.
 */
export async function removePlaceholderVariant(
  videoId: string,
  variantId: string | null
): Promise<{ changed: boolean }> {
  const { changed } = await withAvailableLanguagesRecompute(
    videoId,
    async (tx) => {
      if (variantId != null) {
        await tx.videoVariant.delete({ where: { id: variantId } })
      }
    }
  )
  if (variantId != null) {
    await announceVideoVariantChanges([{ videoId, variantId, deleted: true }])
  }
  return { changed }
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

export async function setVideoVariantPublished(
  variant: VariantRef,
  published: boolean
): Promise<void> {
  await prisma.videoVariant.update({
    where: { id: variant.id },
    data: { published }
  })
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
 * Returns false when a republish won. Matches rows rather than changing them,
 * so a retry after a partial failure still returns true and finishes the job.
 */
export async function unpublishVideoVariantIfRequested(
  variant: VariantRef
): Promise<boolean> {
  const unpublished = await prisma.$executeRaw`
    UPDATE "VideoVariant"
    SET published = false
    WHERE id = ${variant.id}
      AND EXISTS (
        SELECT 1 FROM "VideoVariantReconciliation"
        WHERE "videoVariantId" = ${variant.id} AND published = false
      )
  `
  if (!(unpublished > 0)) return false

  await announce(variant)
  return true
}
