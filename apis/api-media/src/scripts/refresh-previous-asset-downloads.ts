import { prisma } from '@core/prisma/media/client'

import {
  createDownloadsFromMuxAsset,
  downloadsReadyToStore,
  previewMuxDownloadsFromAsset
} from '../lib/downloads'
import { videoVariantCacheReset } from '../lib/videoCacheReset'
import { logger } from '../logger'
import { getVideo } from '../schema/mux/video/service'

import { hasFlag } from './cliFlags'

const MUX_REQUEST_DELAY_MS = 1500

export type PreviousAssetVariant = {
  variantId: string
  assetId: string
  playbackId: string
}

/**
 * Variants with at least one Mux download on a playback ID other than the
 * one they stream: files of the asset the variant had before a re-upload.
 */
export async function findVariantsWithPreviousAssetDownloads(): Promise<
  PreviousAssetVariant[]
> {
  // A column-to-column prefix comparison across three tables has no Prisma
  // query form, so this is the one raw read.
  return await prisma.$queryRaw<PreviousAssetVariant[]>`
    SELECT DISTINCT v."id" AS "variantId", m."assetId", m."playbackId"
    FROM "VideoVariantDownload" d
    JOIN "VideoVariant" v ON v."id" = d."videoVariantId"
    JOIN "MuxVideo" m ON m."id" = v."muxVideoId"
    WHERE m."assetId" IS NOT NULL
      AND m."playbackId" IS NOT NULL
      AND d."url" LIKE 'https://stream.mux.com/%'
      AND d."url" NOT LIKE 'https://stream.mux.com/' || m."playbackId" || '/%'
    ORDER BY v."id"
  `
}

/**
 * Variants with a Mux download that still carries the bitrate of one of the
 * variant's distro downloads: a row copied from the legacy file and later
 * pointed at Mux, which kept that file's bitrate, height and width.
 */
export async function findVariantsWithCopiedDownloadMetadata(): Promise<
  PreviousAssetVariant[]
> {
  return await prisma.$queryRaw<PreviousAssetVariant[]>`
    SELECT DISTINCT v."id" AS "variantId", m."assetId", m."playbackId"
    FROM "VideoVariantDownload" d
    JOIN "VideoVariant" v ON v."id" = d."videoVariantId"
    JOIN "MuxVideo" m ON m."id" = v."muxVideoId"
    WHERE m."assetId" IS NOT NULL
      AND m."playbackId" IS NOT NULL
      AND d."url" LIKE 'https://stream.mux.com/%'
      AND d."bitrate" > 0
      AND EXISTS (
        SELECT 1
        FROM "VideoVariantDownload" distro
        WHERE distro."videoVariantId" = d."videoVariantId"
          AND distro."quality" IN ('distroLow', 'distroSd', 'distroHigh')
          AND distro."bitrate" = d."bitrate"
      )
    ORDER BY v."id"
  `
}

/**
 * An unset filter selects every variant. A blank one is a mistake, and must
 * not widen a run meant for one variant to all of them.
 */
export function parseVariantIdFilter(
  value: string | undefined
): string | undefined {
  if (value == null) return undefined

  const variantId = value.trim()
  if (variantId === '')
    throw new Error(
      'REFRESH_DOWNLOADS_VARIANT_ID is set but blank; unset it to process every selected variant'
    )

  return variantId
}

/**
 * Rewrites the selected variants' downloads from their current Mux asset,
 * through the same code that processes a newly ready asset. By default it
 * selects variants with downloads on a previous asset; with copiedMetadata,
 * those with downloads carrying a distro download's bitrate. variantId limits
 * a run to one selected variant, to preview it without walking the rest.
 */
export async function refreshPreviousAssetDownloads({
  apply,
  copiedMetadata = false,
  variantId: onlyVariantId,
  delayMs = MUX_REQUEST_DELAY_MS
}: {
  apply: boolean
  copiedMetadata?: boolean
  variantId?: string
  delayMs?: number
}): Promise<{ found: number; refreshed: number; skipped: number }> {
  const selected = copiedMetadata
    ? await findVariantsWithCopiedDownloadMetadata()
    : await findVariantsWithPreviousAssetDownloads()
  const variants =
    onlyVariantId == null
      ? selected
      : selected.filter(({ variantId }) => variantId === onlyVariantId)
  logger.info(
    { apply, copiedMetadata, onlyVariantId, found: variants.length },
    `Mux download refresh starting (${apply ? 'apply' : 'dry-run'} mode)`
  )

  let refreshed = 0
  let skipped = 0
  for (const { variantId, assetId, playbackId } of variants) {
    if (delayMs > 0)
      await new Promise((resolve) => setTimeout(resolve, delayMs))

    try {
      const muxVideoAsset = await getVideo(assetId, false)
      if (
        muxVideoAsset.status !== 'ready' ||
        muxVideoAsset.playback_ids?.[0]?.id !== playbackId ||
        !downloadsReadyToStore(muxVideoAsset)
      ) {
        logger.info(
          { variantId, assetId, status: muxVideoAsset.status },
          'Skipping variant: current Mux asset is not ready to store downloads'
        )
        skipped++
        continue
      }

      if (!apply) {
        logger.info(
          {
            variantId,
            playbackId,
            replacements: previewMuxDownloadsFromAsset({
              variantId,
              muxVideoAsset
            }).map(({ quality, url, size, bitrate, height, width }) => ({
              quality,
              url,
              size,
              bitrate,
              height,
              width
            }))
          },
          'Dry run: downloads the current Mux asset provides; --apply writes only those that differ from the stored rows'
        )
        continue
      }

      const changed = await createDownloadsFromMuxAsset({
        variantId,
        muxVideoAsset,
        logger
      })
      if (changed > 0) {
        await videoVariantCacheReset(variantId)
        refreshed++
      }
    } catch (error) {
      logger.error(
        { error, variantId, assetId },
        'Failed to refresh previous-asset downloads'
      )
      skipped++
    }
  }

  const summary = { found: variants.length, refreshed, skipped }
  logger.info(
    { apply, copiedMetadata, ...summary },
    'Mux download refresh finished'
  )
  return summary
}

async function main(): Promise<void> {
  try {
    await refreshPreviousAssetDownloads({
      apply: hasFlag(process.argv, 'apply'),
      copiedMetadata: hasFlag(process.argv, 'copied-metadata'),
      variantId: parseVariantIdFilter(process.env.REFRESH_DOWNLOADS_VARIANT_ID)
    })
  } catch (error) {
    logger.error({ error }, 'Mux download refresh failed')
    process.exitCode = 1
  } finally {
    await prisma.$disconnect()
  }
}

if (require.main === module) {
  void main()
}
