import {
  ApolloClient,
  HttpLink,
  InMemoryCache,
  NormalizedCacheObject,
  gql
} from '@apollo/client'
import { GraphQLError } from 'graphql'
import { Logger } from 'pino'

import { prisma } from '@core/prisma/media/client'
import type {
  MuxVideo,
  VideoVariantUpload,
  VideoVariantUploadStatus
} from '@core/prisma/media/client'

import { notifyMediaSlackOfOperationFailure } from '../../lib/slack'
import { jobName as processVideoUploadsJobName } from '../../workers/processVideoUploads/config'
import { queue as processVideoUploadsQueue } from '../../workers/processVideoUploads/queue'
import { MULTIPART_PRESIGN_EXPIRES_IN_SECONDS } from '../cloudflare/r2/asset'
import {
  createVideoFromUrl,
  getMaxResolutionValue,
  getVideo
} from '../mux/video/service'
import { saveUploadedVideoVariant } from '../videoVariant/service/service'

const FIVE_DAYS = 5 * 24 * 60 * 60

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS

// The server hears nothing while a browser sends parts to R2, so an unfinished
// upload is only provably abandoned once its part URLs have expired. The extra
// hour covers a last part that started just before expiry.
const BROWSER_UPLOAD_WINDOW_MS =
  MULTIPART_PRESIGN_EXPIRES_IN_SECONDS * 1000 + HOUR_MS
// Covers a mutation that has claimed the row and is still calling R2 or Mux. The
// Mux client gives a request up to about three minutes, counting its retries.
const IN_FLIGHT_REQUEST_MS = 5 * MINUTE_MS
// The longest the admin treats Mux processing as healthy.
const MUX_PROCESSING_MS = 2 * HOUR_MS

const CLEARABLE_AFTER_IDLE_MS: Record<VideoVariantUploadStatus, number | null> =
  {
    created: BROWSER_UPLOAD_WINDOW_MS,
    r2Prepared: BROWSER_UPLOAD_WINDOW_MS,
    r2Uploaded: IN_FLIGHT_REQUEST_MS,
    muxCreated: MUX_PROCESSING_MS,
    muxReady: IN_FLIGHT_REQUEST_MS,
    variantCreated: null,
    failed: IN_FLIGHT_REQUEST_MS
  }

const INACTIVE_JOB_STATES = ['completed', 'failed', 'unknown']

// Clearing one of these can throw away a file that only needed finishing.
const MAY_HOLD_FINISHABLE_FILE: VideoVariantUploadStatus[] = [
  'r2Uploaded',
  'muxCreated',
  'muxReady'
]

function getProcessVideoUploadJobId(muxVideoId: string | null): string {
  return `mux:${muxVideoId}`
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isUnrecoverableMuxAssetLookupError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase()

  return (
    message.includes('failed to parse id') ||
    message.includes('invalid_parameters') ||
    message.includes('not_found') ||
    message.includes('not found')
  )
}

function getMuxAssetLookupErrorMessage(error: unknown): string {
  return `Mux asset lookup failed: ${getErrorMessage(error)}`
}

const GET_LANGUAGE_SLUG = gql`
  query GetLanguageSlug($languageId: ID!) {
    language(id: $languageId) {
      id
      slug
    }
  }
`

interface GetLanguageSlugResult {
  language: { id: string; slug: string | null } | null
}

function createLanguageClient(): ApolloClient {
  if (!process.env.GATEWAY_URL) {
    throw new Error('GATEWAY_URL environment variable is required')
  }

  return new ApolloClient({
    link: new HttpLink({
      uri: process.env.GATEWAY_URL,
      headers: {
        'x-graphql-client-name': 'api-media',
        'x-graphql-client-version': process.env.SERVICE_VERSION ?? ''
      }
    }),

    cache: new InMemoryCache(),

    defaultOptions: {
      watchQuery: { fetchPolicy: 'no-cache' },
      query: { fetchPolicy: 'no-cache' }
    }
  })
}

async function getLanguageSlug(
  videoSlug: string,
  languageId: string,
  logger?: Logger
): Promise<string> {
  let apollo: ApolloClient | null = null
  try {
    apollo = createLanguageClient()
    const { data } = await apollo.query<GetLanguageSlugResult>({
      query: GET_LANGUAGE_SLUG,
      variables: { languageId },
      fetchPolicy: 'no-cache'
    })

    if (!data?.language?.slug) {
      throw new Error(`No language slug found for language ID: ${languageId}`)
    }

    return `${videoSlug}/${data.language.slug}`
  } catch (error) {
    logger?.error(
      { error, languageId, videoSlug },
      'Failed to get language slug for variant'
    )
    throw new Error(
      `Failed to create slug for variant: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error }
    )
  } finally {
    if (apollo != null) void apollo.stop()
  }
}

export interface VariantMetadata {
  durationMs: number
  duration: number
  width: number
  height: number
}

export interface CreateVideoVariantInput {
  videoId: string
  edition: string
  languageId: string
  version: number
  muxVideoId: string
  playbackId: string
  metadata: VariantMetadata
  published?: boolean
  uploadId?: string
  logger?: Logger
}

function getVariantId(videoId: string, languageId: string): string {
  const [source, ...restParts] = videoId.split('_')
  const restOfId = restParts.join('_') || videoId
  return `${source}_${languageId}-${restOfId}`
}

export async function createOrUpdateVideoVariant({
  videoId,
  edition,
  languageId,
  version,
  muxVideoId,
  playbackId,
  metadata,
  published = true,
  uploadId,
  logger
}: CreateVideoVariantInput) {
  const variantId = getVariantId(videoId, languageId)
  const muxStreamBaseUrl =
    process.env.MUX_STREAM_BASE_URL || 'https://stream.mux.com/'
  const watchPageBaseUrl =
    process.env.WATCH_PAGE_BASE_URL || 'http://jesusfilm.org/watch/'

  try {
    const [videoInfo, existingVariant] = await Promise.all([
      prisma.video.findUnique({
        where: { id: videoId },
        select: { slug: true }
      }),
      prisma.videoVariant.findFirst({
        where: {
          OR: [
            { id: variantId },
            {
              videoId,
              languageId,
              edition
            }
          ]
        },
        select: { id: true, slug: true }
      })
    ])

    if (videoInfo == null) throw new Error(`Video not found: ${videoId}`)
    if (videoInfo.slug == null)
      throw new Error(`Video slug not found: ${videoId}`)
    const slug =
      existingVariant?.slug ??
      (await getLanguageSlug(videoInfo.slug, languageId, logger))

    return await saveUploadedVideoVariant({
      existingVariantId: existingVariant?.id,
      identity: { id: variantId, videoId, edition, languageId, slug },
      media: {
        hls: `${muxStreamBaseUrl}${playbackId}.m3u8`,
        share: `${watchPageBaseUrl}${slug}`,
        duration: metadata.duration,
        lengthInMilliseconds: metadata.durationMs,
        muxVideoId,
        version
      },
      published,
      uploadId,
      onSaved: async (variant) => {
        if (uploadId == null) return

        await prisma.videoVariantUpload.update({
          where: { id: uploadId },
          data: {
            status: 'variantCreated',
            videoVariantId: variant.id,
            errorMessage: null
          }
        })
      },
      logger
    })
  } catch (error) {
    if (uploadId != null) {
      await prisma.videoVariantUpload.update({
        where: { id: uploadId },
        data: {
          status: 'failed',
          errorMessage: error instanceof Error ? error.message : String(error)
        }
      })
    }
    logger?.error(
      { error, videoId, muxVideoId, variantId, languageId, edition, uploadId },
      'Failed to create video variant'
    )
    throw error
  }
}

export function getVideoVariantUploadClearableAt({
  status,
  updatedAt
}: Pick<VideoVariantUpload, 'status' | 'updatedAt'>): Date | null {
  const idleMs = CLEARABLE_AFTER_IDLE_MS[status]
  if (idleMs == null) return null

  return new Date(updatedAt.getTime() + idleMs)
}

/**
 * Call before doing work on an upload. It rejects cleared uploads, and bumping
 * updatedAt stops the upload being cleared while that work is in flight.
 */
export async function claimVideoVariantUpload(uploadId: string): Promise<void> {
  const { count } = await prisma.videoVariantUpload.updateMany({
    where: { id: uploadId, clearedAt: null },
    data: { updatedAt: new Date() }
  })

  if (count === 0) {
    rejectUploadRequest(
      'This upload was cleared. Add this audio language again.'
    )
  }
}

function rejectUploadRequest(message: string): never {
  throw new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } })
}

async function assertMuxIsNotProcessing(
  upload: VideoVariantUpload & { muxVideo: MuxVideo | null }
): Promise<void> {
  const stillProcessing =
    'This upload is still being processed. Try again when it has finished.'

  const job = await processVideoUploadsQueue.getJob(
    getProcessVideoUploadJobId(upload.muxVideoId)
  )
  const jobState = await job?.getState()
  if (jobState != null && !INACTIVE_JOB_STATES.includes(jobState))
    rejectUploadRequest(stillProcessing)

  if (upload.muxVideo?.assetId == null) return

  try {
    const muxAsset = await getVideo(upload.muxVideo.assetId, false)
    if (muxAsset.status !== 'preparing') return
  } catch (error) {
    if (isUnrecoverableMuxAssetLookupError(error)) return

    rejectUploadRequest(
      'Could not check this upload with Mux. Try again shortly.'
    )
  }

  rejectUploadRequest(stillProcessing)
}

export async function clearVideoVariantUpload({
  uploadId,
  userId,
  discardCompletedFile
}: {
  uploadId: string
  userId: string
  discardCompletedFile: boolean
}): Promise<void> {
  const upload = await prisma.videoVariantUpload.findUnique({
    where: { id: uploadId },
    include: { muxVideo: true }
  })

  if (upload == null) {
    throw new GraphQLError('Video variant upload not found', {
      extensions: { code: 'NOT_FOUND' }
    })
  }

  if (upload.clearedAt != null) return

  const clearableAt = getVideoVariantUploadClearableAt(upload)
  if (clearableAt == null)
    rejectUploadRequest('This upload finished and cannot be cleared.')
  if (clearableAt.getTime() > Date.now()) {
    rejectUploadRequest(
      'This upload may still be in progress and cannot be cleared yet.'
    )
  }

  if (
    !discardCompletedFile &&
    MAY_HOLD_FINISHABLE_FILE.includes(upload.status)
  ) {
    rejectUploadRequest(
      'This upload has a file that may still be finished. Confirm that you want to discard it.'
    )
  }

  if (upload.muxVideoId != null) await assertMuxIsNotProcessing(upload)

  // Matching on status and updatedAt makes any concurrent transition win.
  const { count } = await prisma.videoVariantUpload.updateMany({
    where: {
      id: upload.id,
      clearedAt: null,
      status: upload.status,
      updatedAt: upload.updatedAt
    },
    data: {
      clearedAt: new Date(),
      clearedByUserId: userId,
      // Keep the time the upload last progressed, for debugging.
      updatedAt: upload.updatedAt
    }
  })

  if (count === 0) {
    rejectUploadRequest(
      'This upload changed while it was being cleared. Try again.'
    )
  }
}

export async function queueVideoUploadProcessing(upload: {
  id: string
  videoId: string
  edition: string
  languageId: string
  version: number
  muxVideoId: string | null
  originalFilename: string | null
  durationMs: number | null
  duration: number | null
  width: number | null
  height: number | null
}) {
  if (upload.muxVideoId == null) throw new Error('Upload has no Mux video')
  if (
    upload.durationMs == null ||
    upload.duration == null ||
    upload.width == null ||
    upload.height == null
  ) {
    throw new Error('Upload is missing required metadata')
  }

  await processVideoUploadsQueue.add(
    processVideoUploadsJobName,
    {
      uploadId: upload.id,
      videoId: upload.videoId,
      edition: upload.edition,
      languageId: upload.languageId,
      version: upload.version,
      muxVideoId: upload.muxVideoId,
      metadata: {
        durationMs: upload.durationMs,
        duration: upload.duration,
        width: upload.width,
        height: upload.height
      },
      originalFilename: upload.originalFilename ?? ''
    },
    {
      jobId: getProcessVideoUploadJobId(upload.muxVideoId),
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: { age: FIVE_DAYS, count: 50 }
    }
  )
}

export async function createMuxVideoForUpload({
  uploadId,
  userId,
  muxVideoId,
  maxResolution,
  downloadable = true
}: {
  uploadId: string
  userId: string
  muxVideoId?: string | null
  maxResolution?: string | null
  downloadable?: boolean | null
}): Promise<VideoVariantUpload & { muxVideo: MuxVideo | null }> {
  const upload = await prisma.videoVariantUpload.findUnique({
    where: { id: uploadId },
    include: { r2Asset: true, muxVideo: true }
  })

  if (upload == null) {
    throw new GraphQLError('Video variant upload not found', {
      extensions: { code: 'NOT_FOUND' }
    })
  }

  await claimVideoVariantUpload(upload.id)

  if (upload.muxVideoId != null) {
    try {
      await queueVideoUploadProcessing(upload)
      return upload
    } catch (error) {
      await prisma.videoVariantUpload.update({
        where: { id: upload.id },
        data: {
          status: 'failed',
          errorMessage: error instanceof Error ? error.message : String(error)
        }
      })
      notifyMediaSlackOfOperationFailure({
        operation: 'Video variant upload queue failed',
        error,
        context: {
          uploadId: upload.id,
          videoId: upload.videoId,
          languageId: upload.languageId,
          muxVideoId: upload.muxVideoId,
          userId
        }
      })
      throw error
    }
  }

  if (muxVideoId != null) {
    try {
      const muxVideo = await prisma.muxVideo.findUnique({
        where: { id: muxVideoId }
      })

      if (muxVideo == null) {
        throw new GraphQLError('Mux video not found', {
          extensions: { code: 'NOT_FOUND' }
        })
      }

      const updated = await prisma.videoVariantUpload.update({
        where: { id: upload.id },
        data: {
          status: 'muxCreated',
          muxVideoId: muxVideo.id,
          errorMessage: null
        },
        include: { muxVideo: true }
      })

      await queueVideoUploadProcessing(updated)
      return updated
    } catch (error) {
      await prisma.videoVariantUpload.update({
        where: { id: upload.id },
        data: {
          status: 'failed',
          errorMessage: error instanceof Error ? error.message : String(error)
        }
      })
      notifyMediaSlackOfOperationFailure({
        operation: 'Video variant upload Mux link failed',
        error,
        context: {
          uploadId: upload.id,
          videoId: upload.videoId,
          languageId: upload.languageId,
          muxVideoId,
          userId
        }
      })
      throw error
    }
  }

  if (upload.r2Asset?.publicUrl == null) {
    throw new Error('Upload has no completed R2 public URL')
  }

  try {
    const muxAsset = await createVideoFromUrl(
      upload.r2Asset.publicUrl,
      false,
      getMaxResolutionValue(maxResolution ?? 'uhd'),
      downloadable ?? true
    )

    const muxVideo = await prisma.muxVideo.create({
      data: {
        assetId: muxAsset.id,
        userId,
        name: upload.originalFilename,
        uploadUrl: upload.r2Asset.publicUrl,
        uploadId: upload.r2AssetId,
        downloadable: downloadable ?? true
      }
    })

    const updated = await prisma.videoVariantUpload.update({
      where: { id: upload.id },
      data: {
        status: 'muxCreated',
        muxVideoId: muxVideo.id,
        errorMessage: null
      },
      include: { muxVideo: true }
    })

    await queueVideoUploadProcessing(updated)
    return updated
  } catch (error) {
    await prisma.videoVariantUpload.update({
      where: { id: upload.id },
      data: {
        status: 'failed',
        errorMessage: error instanceof Error ? error.message : String(error)
      }
    })
    notifyMediaSlackOfOperationFailure({
      operation: 'Video variant upload Mux create failed',
      error,
      context: {
        uploadId: upload.id,
        videoId: upload.videoId,
        languageId: upload.languageId,
        r2AssetId: upload.r2AssetId,
        userId
      }
    })
    throw error
  }
}

export async function resumeVideoVariantUpload({
  uploadId,
  userId,
  maxResolution,
  downloadable = true
}: {
  uploadId: string
  userId: string
  maxResolution?: string | null
  downloadable?: boolean | null
}) {
  const upload = await prisma.videoVariantUpload.findUnique({
    where: { id: uploadId },
    include: { muxVideo: true }
  })

  if (upload == null) {
    throw new GraphQLError('Video variant upload not found', {
      extensions: { code: 'NOT_FOUND' }
    })
  }

  if (upload.status === 'variantCreated') return upload

  if (upload.status === 'created' || upload.status === 'r2Prepared') {
    throw new Error(
      'This upload cannot be resumed because the browser did not finish sending the file to R2. Add this audio language again.'
    )
  }

  await claimVideoVariantUpload(upload.id)

  if (upload.muxVideoId == null) {
    return await createMuxVideoForUpload({
      uploadId,
      userId,
      maxResolution,
      downloadable
    })
  }

  let readyPlaybackId =
    upload.muxVideo?.readyToStream === true ? upload.muxVideo.playbackId : null

  if (readyPlaybackId == null && upload.muxVideo?.assetId != null) {
    try {
      const muxAsset = await getVideo(upload.muxVideo.assetId, false)
      const muxPlaybackId = muxAsset.playback_ids?.[0]?.id

      if (muxAsset.status === 'ready' && muxPlaybackId != null) {
        readyPlaybackId = muxPlaybackId
        await prisma.muxVideo.update({
          where: { id: upload.muxVideo.id },
          data: {
            playbackId: muxPlaybackId,
            readyToStream: true,
            duration: Math.ceil(muxAsset.duration ?? 0),
            downloadable: true
          }
        })
      }
    } catch (error) {
      if (isUnrecoverableMuxAssetLookupError(error)) {
        const errorMessage = getMuxAssetLookupErrorMessage(error)
        await prisma.videoVariantUpload.update({
          where: { id: upload.id },
          data: { status: 'failed', errorMessage }
        })

        return await prisma.videoVariantUpload.findUniqueOrThrow({
          where: { id: upload.id },
          include: { muxVideo: true, videoVariant: true }
        })
      }

      // If Mux cannot be reached during a manual retry, keep the existing
      // background queue path below so transient lookup errors do not block it.
    }
  }

  if (upload.muxVideo != null && readyPlaybackId != null) {
    if (
      upload.durationMs == null ||
      upload.duration == null ||
      upload.width == null ||
      upload.height == null
    ) {
      throw new Error('Upload is missing required metadata')
    }

    await createOrUpdateVideoVariant({
      uploadId: upload.id,
      videoId: upload.videoId,
      edition: upload.edition,
      languageId: upload.languageId,
      version: upload.version,
      muxVideoId: upload.muxVideo.id,
      playbackId: readyPlaybackId,
      published: upload.published,
      metadata: {
        durationMs: upload.durationMs,
        duration: upload.duration,
        width: upload.width,
        height: upload.height
      }
    })

    return await prisma.videoVariantUpload.findUniqueOrThrow({
      where: { id: upload.id },
      include: { muxVideo: true, videoVariant: true }
    })
  }

  try {
    await prisma.videoVariantUpload.update({
      where: { id: upload.id },
      data: { status: 'muxCreated', errorMessage: null }
    })
    await queueVideoUploadProcessing(upload)

    return await prisma.videoVariantUpload.findUniqueOrThrow({
      where: { id: upload.id },
      include: { muxVideo: true, videoVariant: true }
    })
  } catch (error) {
    await prisma.videoVariantUpload.update({
      where: { id: upload.id },
      data: {
        status: 'failed',
        errorMessage: error instanceof Error ? error.message : String(error)
      }
    })
    throw error
  }
}
