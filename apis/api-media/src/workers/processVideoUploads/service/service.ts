import { Job } from 'bullmq'
import { Logger } from 'pino'

import { prisma } from '@core/prisma/media/client'

import { getVideo } from '../../../schema/mux/video/service'
import {
  createOrUpdateVideoVariant,
  isUnrecoverableMuxAssetLookupError
} from '../../../schema/videoVariantUpload/service'
import { jobName as processVideoDownloadsNowJobName } from '../../processVideoDownloads/config'
import { queue as processVideoDownloadsQueue } from '../../processVideoDownloads/queue'

const FIVE_DAYS = 5 * 24 * 60 * 60

export interface ProcessVideoUploadJobData {
  uploadId?: string
  videoId: string
  edition: string
  languageId: string
  version: number
  muxVideoId: string
  metadata: {
    durationMs: number
    duration: number
    width: number
    height: number
  }
  originalFilename: string
}

export async function service(
  job: Job<ProcessVideoUploadJobData>,
  logger?: Logger
): Promise<void> {
  const {
    uploadId,
    videoId,
    edition,
    languageId,
    version,
    muxVideoId,
    metadata
  } = job.data

  logger?.info(
    { videoId, edition, languageId, muxVideoId },
    'Starting video upload processing'
  )

  try {
    const muxVideo = await prisma.muxVideo.findUnique({
      where: { id: muxVideoId }
    })

    if (!muxVideo) {
      logger?.warn({ muxVideoId }, 'Mux video not found')
      return
    }

    if (!muxVideo.assetId) {
      logger?.warn({ muxVideoId }, 'Mux video has no asset ID')
      return
    }

    const durableUpload =
      uploadId != null
        ? await prisma.videoVariantUpload.findUnique({
            where: { id: uploadId },
            select: {
              id: true,
              muxNonStandardInputDetectedAt: true,
              published: true,
              clearedAt: true
            }
          })
        : await prisma.videoVariantUpload.findFirst({
            where: { muxVideoId },
            select: {
              id: true,
              muxNonStandardInputDetectedAt: true,
              published: true,
              clearedAt: true
            }
          })

    if (durableUpload?.clearedAt != null) {
      logger?.warn(
        { videoId, muxVideoId, uploadId: durableUpload.id },
        'Skipping video upload processing for a cleared upload'
      )
      return
    }

    const durableUploadId = uploadId ?? durableUpload?.id
    const muxCompletion = await waitForMuxVideoCompletion(
      muxVideo,
      {
        uploadId: durableUploadId,
        muxNonStandardInputDetected:
          durableUpload?.muxNonStandardInputDetectedAt != null
      },
      logger
    )
    const { finalStatus, playbackId } = muxCompletion

    if (finalStatus === 'ready' && playbackId) {
      if (durableUploadId != null) {
        await prisma.videoVariantUpload.update({
          where: { id: durableUploadId },
          data: { status: 'muxReady', errorMessage: null }
        })
      }

      await createOrUpdateVideoVariant({
        uploadId: durableUploadId,
        videoId,
        edition,
        languageId,
        version,
        muxVideoId,
        playbackId,
        // The uploader's Draft/Published choice lives on the durable upload row;
        // omitting it falls back to createOrUpdateVideoVariant's published=true
        // default and the reconciliation sweep would publish a Draft upload.
        published: durableUpload?.published,
        metadata: {
          ...metadata,
          duration:
            metadata.duration > 0
              ? metadata.duration
              : Math.ceil(muxCompletion.duration ?? 0),
          durationMs:
            metadata.durationMs > 0
              ? metadata.durationMs
              : Math.ceil((muxCompletion.duration ?? 0) * 1000)
        },
        logger
      })
    }
    if (finalStatus === 'errored') {
      if (durableUploadId != null) {
        await prisma.videoVariantUpload.update({
          where: { id: durableUploadId },
          data: {
            status: 'failed',
            errorMessage: 'Mux video processing errored'
          }
        })
      }
      logger?.error(
        { videoId, muxVideoId, finalStatus, uploadId: durableUploadId },
        'Video upload processing failed due to Mux error'
      )
      return
    }

    if (finalStatus === 'timeout') {
      if (durableUploadId != null) {
        await prisma.videoVariantUpload.update({
          where: { id: durableUploadId },
          data: {
            status: 'failed',
            errorMessage: 'Mux video processing timed out'
          }
        })
      }
      logger?.warn(
        { videoId, muxVideoId, finalStatus, uploadId: durableUploadId },
        'Video upload processing failed due to timeout'
      )
    }
  } catch (error) {
    logger?.error(
      { error, videoId, muxVideoId },
      'Video upload processing failed'
    )
    throw error
  }
}

async function waitForMuxVideoCompletion(
  muxVideo: { id: string; assetId: string | null },
  upload: {
    uploadId?: string
    muxNonStandardInputDetected: boolean
  },
  logger?: Logger
): Promise<
  | { finalStatus: 'ready'; playbackId: string; duration: number | null }
  | { finalStatus: 'errored'; playbackId: null }
  | { finalStatus: 'timeout'; playbackId: null }
> {
  const maxAttempts = 480 // 120 minutes (480 * 15 seconds)
  const intervalMs = 15000 // 15 seconds
  let attempts = 0

  if (!muxVideo.assetId) {
    throw new Error(`Mux video ${muxVideo.id} has no assetId`)
  }

  logger?.info(
    { muxVideoId: muxVideo.id, assetId: muxVideo.assetId },
    'Waiting for Mux video to be ready for streaming'
  )

  while (attempts < maxAttempts) {
    try {
      const muxVideoAsset = await getVideo(muxVideo.assetId, false)

      if (
        !upload.muxNonStandardInputDetected &&
        upload.uploadId != null &&
        hasNonStandardInputReasons(muxVideoAsset)
      ) {
        await prisma.videoVariantUpload.update({
          where: { id: upload.uploadId },
          data: { muxNonStandardInputDetectedAt: new Date() }
        })
        upload.muxNonStandardInputDetected = true

        logger?.info(
          {
            muxVideoId: muxVideo.id,
            assetId: muxVideo.assetId,
            uploadId: upload.uploadId
          },
          'Mux detected non-standard input for video upload'
        )
      }

      if (muxVideoAsset.status === 'errored') {
        logger?.error(
          {
            muxVideoId: muxVideo.id,
            assetId: muxVideo.assetId,
            status: muxVideoAsset.status
          },
          'Mux video processing errored'
        )
        return { finalStatus: 'errored', playbackId: null }
      }

      const playbackId = muxVideoAsset?.playback_ids?.[0].id
      if (playbackId != null && muxVideoAsset.status === 'ready') {
        await prisma.muxVideo.update({
          where: { id: muxVideo.id },
          data: {
            playbackId,
            readyToStream: true,
            duration: Math.ceil(muxVideoAsset.duration ?? 0),
            downloadable: true
          }
        })

        // Trigger download processing immediately
        try {
          await processVideoDownloadsQueue.add(
            processVideoDownloadsNowJobName,
            {
              videoId: muxVideo.id,
              assetId: muxVideo.assetId,
              isUserGenerated: false
            },
            {
              jobId: `download:${muxVideo.id}`,
              attempts: 3,
              backoff: { type: 'exponential', delay: 1000 },
              removeOnComplete: true,
              removeOnFail: { age: FIVE_DAYS, count: 50 }
            }
          )

          logger?.info(
            { muxVideoId: muxVideo.id },
            'Queued download processing job'
          )
        } catch (error) {
          logger?.error(
            { error, muxVideoId: muxVideo.id },
            'Failed to queue download processing - will be handled by GraphQL trigger'
          )
        }

        logger?.info(
          { muxVideoId: muxVideo.id, playbackId },
          'Mux video is ready for streaming'
        )
        return {
          finalStatus: 'ready',
          playbackId,
          duration: muxVideoAsset.duration ?? null
        }
      }

      if (attempts % 20 === 0 && attempts > 0) {
        const elapsedMinutes = Math.round((attempts * intervalMs) / 60000)
        logger?.info(
          {
            muxVideoId: muxVideo.id,
            assetId: muxVideo.assetId,
            status: muxVideoAsset.status,
            attempts: attempts + 1,
            elapsedMinutes
          },
          'Still waiting for Mux video to be ready'
        )
      }

      attempts++
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    } catch (error) {
      logger?.error(
        {
          error,
          muxVideoId: muxVideo.id,
          assetId: muxVideo.assetId,
          attempt: attempts + 1
        },
        'Error checking Mux video status'
      )

      if (isUnrecoverableMuxAssetLookupError(error)) {
        return { finalStatus: 'errored', playbackId: null }
      }

      attempts++
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }
  }

  logger?.warn(
    {
      muxVideoId: muxVideo.id,
      assetId: muxVideo.assetId,
      maxAttempts,
      totalTimeMinutes: (maxAttempts * intervalMs) / 60000
    },
    'Mux video processing reached maximum attempts without becoming ready'
  )
  return { finalStatus: 'timeout', playbackId: null }
}

function hasNonStandardInputReasons(asset: {
  non_standard_input_reasons?: unknown
}): boolean {
  const reasons = asset.non_standard_input_reasons

  return (
    reasons != null &&
    typeof reasons === 'object' &&
    Object.keys(reasons).length > 0
  )
}
