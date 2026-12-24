import { AssetOptions } from '@mux/mux-node/resources/video/assets'
import { Logger } from 'pino'

import {
  Prisma,
  VideoVariantDownloadQuality,
  prisma
} from '@core/prisma/media/client'

const MUX_STREAM_BASE_URL = 'https://stream.mux.com/'
const DISTRO_DOWNLOAD_QUALITIES: VideoVariantDownloadQuality[] = [
  VideoVariantDownloadQuality.distroLow,
  VideoVariantDownloadQuality.distroSd,
  VideoVariantDownloadQuality.distroHigh
]

// The origin server predating the Mux migration. This function also runs on
// every live ingest pass (processVideoDownloads), not just the backfill, so
// it must not treat every non-Mux URL as replaceable -- a publisher can set
// an arbitrary download URL via videoVariantDownloadUpdate, and that should
// survive reprocessing. Only this known legacy host is stale-by-definition.
const LEGACY_DOWNLOAD_URL_HOST = 'api-media-core.jesusfilm.org'

function isLegacyDownloadUrl(url: string): boolean {
  try {
    return new URL(url).hostname === LEGACY_DOWNLOAD_URL_HOST
  } catch {
    return false
  }
}

interface DownloadMetadata {
  size?: number | null
  bitrate?: number | null
  height?: number | null
  width?: number | null
}

function hasMissingDownloadMetadata(download: {
  size?: number | null
  bitrate?: number | null
}): boolean {
  return (
    download.size == null ||
    download.size === 0 ||
    download.bitrate == null ||
    download.bitrate === 0
  )
}

// Rows copied from the legacy downloads and later pointed at Mux kept the
// legacy file's size, bitrate and dimensions: populated, but describing
// another file. A dimension Mux does not report is stored as 0, which says
// nothing about the stored value, so it does not count as a difference.
function hasStaleDownloadMetadata(
  stored: DownloadMetadata,
  current: DownloadMetadata
): boolean {
  return (
    stored.size !== current.size ||
    stored.bitrate !== current.bitrate ||
    (Boolean(current.height) && stored.height !== current.height) ||
    (Boolean(current.width) && stored.width !== current.width)
  )
}

export const qualityEnumToOrder: Record<VideoVariantDownloadQuality, number> = {
  [VideoVariantDownloadQuality.distroLow]: 0,
  [VideoVariantDownloadQuality.distroSd]: 1,
  [VideoVariantDownloadQuality.distroHigh]: 2,
  [VideoVariantDownloadQuality.low]: 3,
  [VideoVariantDownloadQuality.sd]: 4,
  [VideoVariantDownloadQuality.high]: 5,
  [VideoVariantDownloadQuality.fhd]: 6,
  [VideoVariantDownloadQuality.qhd]: 7,
  [VideoVariantDownloadQuality.uhd]: 8,
  [VideoVariantDownloadQuality.highest]: 9 // only here for type safety
}

export function mapStaticResolutionTierToDownloadQuality(
  resolutionTier: AssetOptions.StaticRendition['resolution']
): VideoVariantDownloadQuality | null {
  switch (resolutionTier) {
    case '270p':
      return VideoVariantDownloadQuality.low
    case '360p':
      return VideoVariantDownloadQuality.sd
    case '480p':
      return null // Will be handled by fallback logic
    case '720p':
      return VideoVariantDownloadQuality.high
    case '1080p':
      return VideoVariantDownloadQuality.fhd
    case '1440p':
      return VideoVariantDownloadQuality.qhd
    case '2160p':
      return VideoVariantDownloadQuality.uhd
    default:
      return null
  }
}

// Helper function to get numeric resolution for comparison
function getResolutionHeight(resolution: string): number {
  return parseInt(resolution.replace('p', ''))
}

// Mux can mark a static rendition file as `ready` before its filesize/bitrate
// have propagated. Persisting those as 0 would silently serve broken download
// metadata, so treat a `ready` file without usable metadata as not-yet-ready.
function hasValidRenditionMetadata(file: {
  filesize?: string | null
  bitrate?: number | null
}): boolean {
  const size = file.filesize ? parseInt(file.filesize) : 0
  const bitrate = file.bitrate ?? 0
  return size > 0 && bitrate > 0
}

// Enhanced function that handles fallbacks for sd and high qualities
export function mapStaticResolutionTierToDownloadQualityWithFallback(
  availableFiles: Array<{
    resolution?: string
    status?: string
    filesize?: string | null
    height?: number | null
    width?: number | null
    bitrate?: number | null
  } | null>,
  targetResolution: string
): { resolution: string; quality: VideoVariantDownloadQuality } | null {
  // Get all ready files sorted by resolution height (ascending)
  const readyFiles = availableFiles
    .filter(
      (file) =>
        file != null &&
        file.resolution &&
        file.status !== 'skipped' &&
        file.status !== 'errored'
    )
    .map((file) => ({
      resolution: file!.resolution!,
      height: getResolutionHeight(file!.resolution!)
    }))
    .sort((a, b) => a.height - b.height)

  if (readyFiles.length === 0) return null

  const targetHeight = getResolutionHeight(targetResolution)

  // Check if exact resolution is available
  const exactMatch = readyFiles.find(
    (file) => file.resolution === targetResolution
  )
  if (exactMatch) {
    const quality = mapStaticResolutionTierToDownloadQuality(
      targetResolution as AssetOptions.StaticRendition['resolution']
    )
    if (quality) {
      return { resolution: targetResolution, quality }
    }
  }

  // For sd (360p) and high (720p), find the highest available resolution that's lower than target
  if (targetResolution === '360p' || targetResolution === '720p') {
    const lowerResolutions = readyFiles.filter(
      (file) => file.height < targetHeight
    )

    if (lowerResolutions.length > 0) {
      // Get the highest resolution that's still lower than target
      const fallbackFile = lowerResolutions[lowerResolutions.length - 1]
      const fallbackQuality =
        targetResolution === '360p'
          ? VideoVariantDownloadQuality.sd
          : VideoVariantDownloadQuality.high

      return {
        resolution: fallbackFile.resolution,
        quality: fallbackQuality
      }
    }
  }

  return null
}

export function getHighestResolutionDownload(
  downloads: Prisma.VideoVariantDownloadCreateManyInput[]
): Prisma.VideoVariantDownloadCreateManyInput {
  let highest = downloads[0]
  for (const download of downloads) {
    if (
      qualityEnumToOrder[download.quality] > qualityEnumToOrder[highest.quality]
    ) {
      highest = download
    }
  }
  return { ...highest, quality: VideoVariantDownloadQuality.highest }
}

export function downloadsReadyToStore(muxVideo: {
  static_renditions?: {
    files?: Array<{ status?: string } | null> | null
  } | null
}): boolean {
  return (
    muxVideo.static_renditions?.files?.every(
      (file) =>
        file != null &&
        (file.status === 'ready' ||
          file.status === 'skipped' ||
          file.status === 'errored')
    ) ?? false
  )
}

export interface CreateDownloadsFromMuxAssetOptions {
  variantId: string
  muxVideoAsset: {
    playback_ids?: Array<{ id?: string }> | null
    static_renditions?: {
      files?: Array<{
        resolution?: string
        status?: string
        filesize?: string | null
        height?: number | null
        width?: number | null
        bitrate?: number | null
      } | null> | null
    } | null
  }
  logger?: Logger
}

function buildMuxDownloadRows({
  variantId,
  muxVideoAsset,
  logger
}: CreateDownloadsFromMuxAssetOptions):
  | Prisma.VideoVariantDownloadCreateManyInput[]
  | null {
  if (muxVideoAsset.static_renditions?.files == null) {
    logger?.info({ variantId }, 'No static renditions files available')
    return null
  }

  const playbackId = muxVideoAsset.playback_ids?.[0]?.id
  if (!playbackId) {
    logger?.info({ variantId }, 'No playback ID available')
    return null
  }

  // First, process files with direct mappings
  const directMappings: Prisma.VideoVariantDownloadCreateManyInput[] = []
  const processedQualities = new Set<VideoVariantDownloadQuality>()

  for (const file of muxVideoAsset.static_renditions.files) {
    if (
      file != null &&
      file.resolution != null &&
      file.status !== 'skipped' &&
      file.status !== 'errored'
    ) {
      const quality = mapStaticResolutionTierToDownloadQuality(
        file.resolution as AssetOptions.StaticRendition['resolution']
      )

      if (quality != null) {
        if (!hasValidRenditionMetadata(file)) {
          logger?.warn(
            {
              variantId,
              resolution: file.resolution,
              filesize: file.filesize,
              bitrate: file.bitrate
            },
            'Mux static rendition is ready but missing filesize/bitrate metadata, skipping until refreshed'
          )
        } else {
          directMappings.push({
            videoVariantId: variantId,
            quality,
            url: `https://stream.mux.com/${playbackId}/${file.resolution}.mp4`,
            version: 1,
            size: file.filesize ? parseInt(file.filesize) : 0,
            height: file.height ?? 0,
            width: file.width ?? 0,
            bitrate: file.bitrate ?? 0
          })
          processedQualities.add(quality)
        }
      }
    }
  }

  // Handle fallbacks for sd and high if they're missing
  const fallbackMappings: Prisma.VideoVariantDownloadCreateManyInput[] = []

  // Fallback candidates must have usable metadata, otherwise we'd fall back
  // into the same zero size/bitrate problem the direct mapping just avoided.
  const filesWithValidMetadata = muxVideoAsset.static_renditions.files.filter(
    (file) => file == null || hasValidRenditionMetadata(file)
  )

  // Check for sd fallback (if 360p is not available)
  if (!processedQualities.has(VideoVariantDownloadQuality.sd)) {
    const sdFallback = mapStaticResolutionTierToDownloadQualityWithFallback(
      filesWithValidMetadata,
      '360p'
    )

    if (sdFallback) {
      const fallbackFile = muxVideoAsset.static_renditions.files.find(
        (file) => file?.resolution === sdFallback.resolution
      )

      if (fallbackFile) {
        fallbackMappings.push({
          videoVariantId: variantId,
          quality: sdFallback.quality,
          url: `https://stream.mux.com/${playbackId}/${sdFallback.resolution}.mp4`,
          version: 1,
          size: fallbackFile.filesize ? parseInt(fallbackFile.filesize) : 0,
          height: fallbackFile.height ?? 0,
          width: fallbackFile.width ?? 0,
          bitrate: fallbackFile.bitrate ?? 0
        })

        logger?.info(
          { variantId, fallbackResolution: sdFallback.resolution },
          'Using fallback resolution for sd quality'
        )
      }
    }
  }

  // Check for high fallback (if 720p is not available)
  if (!processedQualities.has(VideoVariantDownloadQuality.high)) {
    const highFallback = mapStaticResolutionTierToDownloadQualityWithFallback(
      filesWithValidMetadata,
      '720p'
    )

    if (highFallback) {
      const fallbackFile = muxVideoAsset.static_renditions.files.find(
        (file) => file?.resolution === highFallback.resolution
      )

      if (fallbackFile) {
        fallbackMappings.push({
          videoVariantId: variantId,
          quality: highFallback.quality,
          url: `https://stream.mux.com/${playbackId}/${highFallback.resolution}.mp4`,
          version: 1,
          size: fallbackFile.filesize ? parseInt(fallbackFile.filesize) : 0,
          height: fallbackFile.height ?? 0,
          width: fallbackFile.width ?? 0,
          bitrate: fallbackFile.bitrate ?? 0
        })

        logger?.info(
          { variantId, fallbackResolution: highFallback.resolution },
          'Using fallback resolution for high quality'
        )
      }
    }
  }

  const validDownloads = [...directMappings, ...fallbackMappings]

  if (validDownloads.length === 0) {
    logger?.info({ variantId }, 'No valid downloads to create')
    return null
  }

  // Find the highest quality by enum up to uhd since mux doesn't generate highest enum
  const highest = getHighestResolutionDownload(validDownloads)
  return [...validDownloads, highest]
}

export function previewMuxDownloadsFromAsset(
  options: CreateDownloadsFromMuxAssetOptions
): Prisma.VideoVariantDownloadCreateManyInput[] {
  return buildMuxDownloadRows(options) ?? []
}

export async function createDownloadsFromMuxAsset({
  variantId,
  muxVideoAsset,
  logger
}: CreateDownloadsFromMuxAssetOptions): Promise<number> {
  const data = buildMuxDownloadRows({
    variantId,
    muxVideoAsset,
    logger
  })

  if (data == null) {
    return 0
  }

  // buildMuxDownloadRows only returns rows when the asset has a playback ID.
  const currentAssetUrlPrefix = `${MUX_STREAM_BASE_URL}${muxVideoAsset.playback_ids?.[0]?.id}/`

  // Create downloads individually to handle duplicates gracefully
  let changedCount = 0
  for (const download of data) {
    try {
      const existingDownload = await prisma.videoVariantDownload.findUnique({
        where: {
          quality_videoVariantId: {
            quality: download.quality,
            videoVariantId: variantId
          }
        }
      })

      if (existingDownload == null) {
        await prisma.videoVariantDownload.create({
          data: download
        })
        changedCount++
        continue
      }

      const isExistingMuxDownload =
        existingDownload.url.startsWith(MUX_STREAM_BASE_URL)

      // Replace a known-legacy row in this quality slot (stale data blocking
      // the Mux-hosted download from landing; not a deliberate alternative
      // like distro* rows or a publisher-set non-Mux URL), or a Mux row that
      // is stale: missing metadata, metadata that disagrees with what Mux
      // reports for the file, or a stored URL that differs from the one
      // the current asset would produce, whether because it is on a previous
      // playback ID (re-upload) or because the selected rendition changed
      // (e.g. a fallback resolution replaced once its target resolution's
      // metadata became valid).
      if (
        isLegacyDownloadUrl(existingDownload.url) ||
        (isExistingMuxDownload &&
          (hasMissingDownloadMetadata(existingDownload) ||
            hasStaleDownloadMetadata(existingDownload, download) ||
            existingDownload.url !== download.url))
      ) {
        // Matching the URL read above keeps a publisher URL edit committed
        // since then from being overwritten.
        const { count } = await prisma.videoVariantDownload.updateMany({
          where: { id: existingDownload.id, url: existingDownload.url },
          data: {
            quality: download.quality,
            size: download.size,
            height: download.height,
            width: download.width,
            bitrate: download.bitrate,
            url: download.url,
            // A legacy row can carry an assetId pointing at a CloudflareR2
            // record from the pre-Mux migration (download-migrate-r2.ts).
            // That asset is no longer associated with this download once
            // the url is replaced with Mux data, so clear the FK rather
            // than leave it dangling/misleading on the publisher-facing
            // `asset` field.
            assetId: null
          }
        })
        changedCount += count
        continue
      }

      logger?.info(
        {
          videoVariantId: variantId,
          quality: download.quality
        },
        'Existing Mux download is already complete, no refresh needed'
      )
    } catch (error) {
      logger?.error(
        {
          error,
          videoVariantId: variantId,
          quality: download.quality
        },
        'Failed to create or update individual download'
      )
    }
  }

  // A quality missing from `data` is only genuinely absent from the current
  // asset once every rendition has a terminal, usable outcome. A `ready`
  // rendition whose filesize/bitrate hasn't propagated yet (see
  // hasValidRenditionMetadata) would otherwise look absent this call and
  // have its previous-asset row deleted, only for a later call to recreate
  // it with version reset to 1 once the metadata arrives.
  const hasPendingRenditionMetadata =
    muxVideoAsset.static_renditions?.files?.some(
      (file) =>
        file != null &&
        file.status === 'ready' &&
        !hasValidRenditionMetadata(file)
    ) ?? false

  if (hasPendingRenditionMetadata) {
    logger?.info(
      { videoVariantId: variantId },
      'Deferring removal of previous-asset downloads until rendition metadata is complete'
    )
  } else {
    // A quality the previous asset had but the current one does not produce
    // would otherwise keep serving the previous asset's file. A row on the
    // current asset is removed only when its own rendition errored or was
    // skipped, so its file does not exist. Non-Mux and distro downloads are
    // kept.
    const unavailableRenditionUrls = (
      muxVideoAsset.static_renditions?.files ?? []
    ).flatMap((file) =>
      file?.resolution != null &&
      (file.status === 'errored' || file.status === 'skipped')
        ? [`${currentAssetUrlPrefix}${file.resolution}.mp4`]
        : []
    )

    try {
      const { count } = await prisma.videoVariantDownload.deleteMany({
        where: {
          videoVariantId: variantId,
          quality: {
            notIn: [
              ...data.map((download) => download.quality),
              ...DISTRO_DOWNLOAD_QUALITIES
            ]
          },
          url: { startsWith: MUX_STREAM_BASE_URL },
          OR: [
            { NOT: { url: { startsWith: currentAssetUrlPrefix } } },
            { url: { in: unavailableRenditionUrls } }
          ]
        }
      })
      if (count > 0) {
        logger?.info(
          { videoVariantId: variantId, count },
          'Removed downloads the current Mux asset does not provide'
        )
        changedCount += count
      }
    } catch (error) {
      logger?.error(
        { error, videoVariantId: variantId },
        'Failed to remove downloads the current Mux asset does not provide'
      )
    }
  }

  return changedCount
}
