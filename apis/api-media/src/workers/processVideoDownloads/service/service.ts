import Mux from '@mux/mux-node'
import { DelayedError, Job } from 'bullmq'
import { Logger } from 'pino'

import { MuxVideo, prisma } from '@core/prisma/media/client'

import {
  createDownloadsFromMuxAsset,
  downloadsReadyToStore
} from '../../../lib/downloads'
import { notifyMediaSlackOfOperationFailure } from '../../../lib/slack'
import { getVideo } from '../../../schema/mux/video/service'

export interface ProcessVideoDownloadsJobData {
  videoId: string
  assetId: string
  isUserGenerated: boolean
  /** Set once the job has been rescheduled, so later runs check Mux once. */
  isRecheck?: boolean
  /**
   * When the job's first run started (epoch ms), kept across reschedules. The
   * deadline counts from here rather than from enqueue, so time spent waiting
   * behind other jobs doesn't use up the recheck budget.
   */
  checksStartedAt?: number
}

/**
 * How long after a job's first run started it keeps checking Mux for static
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

const MONITORING_INTERVAL_MS = 10 * 1000
const IN_JOB_POLLING_WINDOW_MS = 30 * 60 * 1000
const IN_JOB_POLLING_ATTEMPTS =
  IN_JOB_POLLING_WINDOW_MS / MONITORING_INTERVAL_MS

type DownloadsRunOutcome =
  | 'renditionsSettled'
  | 'renditionsPending'
  | 'videoUnavailable'

export async function service(
  job: Job<ProcessVideoDownloadsJobData>,
  logger: Logger | undefined,
  token: string | undefined
): Promise<void> {
  const outcome = await monitorAndProcessDownloads(job, logger)

  if (outcome !== 'renditionsPending') return

  await recheckLaterOrGiveUp(job, logger, token)
}

async function recheckLaterOrGiveUp(
  job: Job<ProcessVideoDownloadsJobData>,
  logger: Logger | undefined,
  token: string | undefined
): Promise<void> {
  const { videoId, assetId } = job.data
  const checksStartedAt =
    job.data.checksStartedAt ?? job.processedOn ?? job.timestamp
  const now = Date.now()
  const deadline = checksStartedAt + STATIC_RENDITION_DEADLINE_MS
  const context = {
    muxVideoId: videoId,
    assetId,
    checksStartedAt: new Date(checksStartedAt).toISOString()
  }

  if (token == null) {
    giveUp(
      'Static renditions still processing but the job has no lock token to reschedule with, no downloads created',
      context,
      logger
    )
    return
  }

  if (now >= deadline) {
    giveUp(
      'Static renditions were not ready before the deadline, no downloads created',
      context,
      logger
    )
    return
  }

  const recheckAt = Math.min(now + STATIC_RENDITION_RECHECK_DELAY_MS, deadline)
  logger?.info(
    { ...context, recheckAt: new Date(recheckAt).toISOString() },
    'Static renditions still processing, rescheduling download job'
  )
  await job.updateData({ ...job.data, isRecheck: true, checksStartedAt })
  await job.moveToDelayed(recheckAt, token)
  throw new DelayedError()
}

function giveUp(
  reason: string,
  context: { muxVideoId: string; assetId: string; checksStartedAt: string },
  logger: Logger | undefined
): void {
  logger?.error(context, reason)
  notifyMediaSlackOfOperationFailure({
    operation: 'Video downloads not created',
    error: new Error(reason),
    context
  })
}

async function monitorAndProcessDownloads(
  job: Job<ProcessVideoDownloadsJobData>,
  logger: Logger | undefined
): Promise<DownloadsRunOutcome> {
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
      return 'videoUnavailable'
    }

    if (!muxVideo.assetId) {
      logger?.warn({ videoId }, 'Video has no asset ID')
      return 'videoUnavailable'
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
    return finalStatus === 'ready' ? 'renditionsSettled' : 'renditionsPending'
  } catch (error) {
    logger?.error(
      { error, videoId, assetId },
      'Failed to process video downloads'
    )
    throw error
  }
}

async function waitBeforeNextAttempt(
  attempts: number,
  maxAttempts: number
): Promise<void> {
  if (attempts >= maxAttempts) return
  await new Promise((resolve) => setTimeout(resolve, MONITORING_INTERVAL_MS))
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
  let attempts = 0

  while (attempts < maxAttempts) {
    try {
      const muxVideo = await getVideo(assetId, isUserGenerated)

      // Check if static renditions exist
      if (!muxVideo.static_renditions?.files) {
        attempts++
        await waitBeforeNextAttempt(attempts, maxAttempts)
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

      await waitBeforeNextAttempt(attempts, maxAttempts)
    } catch (error) {
      logger?.error(
        { error, assetId, attempt: attempts + 1 },
        'Error monitoring static rendition status'
      )
      attempts++

      await waitBeforeNextAttempt(attempts, maxAttempts)
    }
  }

  logger?.warn(
    {
      assetId,
      maxAttempts,
      totalTimeMinutes: (maxAttempts * MONITORING_INTERVAL_MS) / 60000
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
