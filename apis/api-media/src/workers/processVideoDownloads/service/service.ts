import Mux from '@mux/mux-node'
import { DelayedError, Job } from 'bullmq'
import { Logger } from 'pino'

import { MuxVideo, prisma } from '@core/prisma/media/client'

import {
  createDownloadsFromMuxAsset,
  downloadsReadyToStore
} from '../../../lib/downloads'
import { getVideo } from '../../../schema/mux/video/service'

export interface ProcessVideoDownloadsJobData {
  videoId: string
  assetId: string
  isUserGenerated: boolean
  /** Set once the job has been rescheduled, so later runs check Mux once. */
  isRecheck?: boolean
}

/**
 * How long after a job was queued it keeps checking Mux for static
 * renditions. A two-hour feature film's renditions can take well over the
 * 30-minute in-job polling window, so a job that runs out of that window is
 * rescheduled until this deadline rather than finishing with no downloads.
 */
export const STATIC_RENDITION_DEADLINE_MS = 6 * 60 * 60 * 1000

/**
 * Delay before a rescheduled job checks Mux again, once, instead of polling
 * for another in-job window. Renditions that miss the first 30 minutes usually
 * take about two hours, so checking more often only adds Mux requests and
 * holds the queue.
 */
export const STATIC_RENDITION_RECHECK_DELAY_MS = 30 * 60 * 1000

const IN_JOB_POLLING_ATTEMPTS = 180 // 30 minutes (180 * 10 seconds)

export async function service(
  job: Job<ProcessVideoDownloadsJobData>,
  logger?: Logger,
  token?: string
): Promise<void> {
  const finalStatus = await monitorAndProcessDownloads(job, logger)

  if (finalStatus !== 'timeout') return

  await recheckLaterOrGiveUp(job, token, logger)
}

async function recheckLaterOrGiveUp(
  job: Job<ProcessVideoDownloadsJobData>,
  token: string | undefined,
  logger?: Logger
): Promise<void> {
  const { videoId, assetId } = job.data
  const now = Date.now()
  const deadline = job.timestamp + STATIC_RENDITION_DEADLINE_MS
  const recheckAt = Math.min(now + STATIC_RENDITION_RECHECK_DELAY_MS, deadline)

  if (token == null || now >= deadline) {
    logger?.error(
      { videoId, assetId, queuedAt: new Date(job.timestamp).toISOString() },
      'Static renditions were not ready before the deadline, no downloads created'
    )
    return
  }

  logger?.info(
    { videoId, assetId, recheckAt: new Date(recheckAt).toISOString() },
    'Static renditions still processing, rescheduling download job'
  )
  await job.updateData({ ...job.data, isRecheck: true })
  await job.moveToDelayed(recheckAt, token)
  throw new DelayedError()
}

async function monitorAndProcessDownloads(
  job: Job<ProcessVideoDownloadsJobData>,
  logger?: Logger
): Promise<'ready' | 'timeout' | null> {
  const { videoId, assetId, isUserGenerated, isRecheck = false } = job.data

  logger?.info(
    { videoId, assetId },
    'Starting video downloads processing with static rendition monitoring for videoId: ' +
      videoId +
      ' and assetId: ' +
      assetId
  )

  try {
    // Get the latest video data with variants
    const muxVideo = await prisma.muxVideo.findUnique({
      where: { id: videoId }
    })

    if (!muxVideo) {
      logger?.warn({ videoId }, 'Video not found')
      return null
    }

    if (!muxVideo.assetId) {
      logger?.warn({ videoId }, 'Video has no asset ID')
      return null
    }

    // Monitor the static rendition status until it reaches a final state
    const { finalStatus, muxVideoAsset } = await monitorStaticRenditionStatus(
      muxVideo.assetId,
      isUserGenerated,
      isRecheck ? 1 : IN_JOB_POLLING_ATTEMPTS,
      logger
    )

    if (finalStatus === 'ready') {
      await processVideoDownloads(muxVideo, muxVideoAsset, logger)
    }

    logger?.info(
      { videoId, finalStatus },
      'Static rendition downloads processing completed'
    )
    return finalStatus
  } catch (error) {
    logger?.error(
      { error, videoId, assetId },
      'Failed to process video downloads'
    )
    throw error
  }
}

async function monitorStaticRenditionStatus(
  assetId: string,
  isUserGenerated: boolean,
  maxAttempts: number,
  logger?: Logger
): Promise<
  | { finalStatus: 'ready'; muxVideoAsset: Mux.Video.Asset }
  | { finalStatus: 'timeout'; muxVideoAsset: null }
> {
  const monitoringIntervalMs = 10000 // 10 seconds
  let attempts = 0

  while (attempts < maxAttempts) {
    try {
      const muxVideo = await getVideo(assetId, isUserGenerated)

      // Check if static renditions exist
      if (!muxVideo.static_renditions?.files) {
        attempts++
        await new Promise((resolve) =>
          setTimeout(resolve, monitoringIntervalMs)
        )
        continue
      }

      const renditionStatuses = muxVideo.static_renditions.files.map(
        (file) => ({
          resolution: file?.resolution_tier,
          status: file?.status,
          filesize: file?.filesize
        })
      )

      // Check if any static renditions are errored
      const hasErrored = muxVideo.static_renditions.files.some(
        (file) => file?.status === 'errored'
      )

      if (hasErrored) {
        logger?.error(
          { assetId, totalAttempts: attempts + 1, renditionStatuses },
          'Static renditions have errored status'
        )
      }

      // Check if all static renditions are ready
      const allReady = muxVideo.static_renditions.files.every(
        (file) =>
          file?.status === 'ready' ||
          file?.status === 'skipped' ||
          file?.status === 'errored'
      )

      if (allReady) {
        return { finalStatus: 'ready', muxVideoAsset: muxVideo }
      }

      // Continue monitoring if renditions are still processing

      attempts++

      // Wait before next check
      await new Promise((resolve) => setTimeout(resolve, monitoringIntervalMs))
    } catch (error) {
      logger?.error(
        { error, assetId, attempt: attempts + 1 },
        'Error monitoring static rendition status'
      )
      attempts++

      // Wait before retrying
      await new Promise((resolve) => setTimeout(resolve, monitoringIntervalMs))
    }
  }

  logger?.warn(
    {
      assetId,
      maxAttempts,
      totalTimeMinutes: (maxAttempts * monitoringIntervalMs) / 60000
    },
    'Static rendition monitoring reached maximum attempts without final status'
  )
  return { finalStatus: 'timeout', muxVideoAsset: null }
}

async function processVideoDownloads(
  muxVideo: MuxVideo,
  muxVideoAsset: Mux.Video.Asset,
  logger?: Logger
): Promise<void> {
  if (
    muxVideoAsset.status === 'ready' &&
    muxVideoAsset.playback_ids?.[0].id != null &&
    (!muxVideo.downloadable || downloadsReadyToStore(muxVideoAsset))
  ) {
    // Update video metadata
    await prisma.muxVideo.update({
      where: { id: muxVideo.id },
      data: {
        readyToStream: muxVideoAsset.status === 'ready',
        playbackId: muxVideoAsset.playback_ids?.[0].id,
        duration: Math.ceil(muxVideoAsset.duration ?? 0)
      }
    })

    const videoVariants = await prisma.videoVariant.findMany({
      where: { muxVideoId: muxVideo.id }
    }) // doesn't seem to work with include on the muxVideo object

    // Process downloads if ready and video has variants
    if (
      muxVideoAsset.static_renditions?.files != null &&
      videoVariants.length > 0
    ) {
      for (const videoVariant of videoVariants) {
        const createdCount = await createDownloadsFromMuxAsset({
          variantId: videoVariant.id,
          muxVideoAsset,
          logger
        })

        logger?.info(
          {
            videoId: muxVideo.id,
            videoVariantId: videoVariant.id,
            downloadsCount: createdCount
          },
          'Successfully created video downloads'
        )
      }
    }
  }
}
