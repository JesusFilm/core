import { GraphQLError } from 'graphql'

import { Prisma, mediaRootClient, prisma } from '@core/prisma/media/client'
import type { MuxVideo as PrismaMuxVideo } from '@core/prisma/media/client'

import {
  assertTeamMembership,
  resolveJourneyUploadTeamId
} from '../../../lib/journeysAccess/journeysAccess'
import { allocateMcpVideoUpload } from '../../../lib/mcpMediaUpload'
import { retainUploadObservation } from '../../../lib/mcpMediaUploadEvidence'
import {
  retainMuxAssetStatus,
  retainMuxUploadStatus
} from '../../../lib/mcpVideoUploadStatus'
import { notifyMediaSlackOfOperationFailure } from '../../../lib/slack'
import { queue as processVideoDownloadsQueue } from '../../../workers/processVideoDownloads/queue'
import { builder } from '../../builder'
import { logger } from '../../logger'
import { assertVideoCanHavePlayableVariant } from '../../video/lib/videoLabelRules/videoLabelRules'
import { VideoSource, VideoSourceShape } from '../../videoSource/videoSource'
import { queueVideoUploadProcessing } from '../../videoVariantUpload/service'

import { MaxResolutionTier } from './enums'
import { GenerateSubtitlesInput } from './inputs/generateSubtitlesInput'
import {
  createVideoByDirectUpload,
  createVideoFromUrl,
  deleteVideo,
  enableDownload,
  getMaxResolutionValue,
  getUpload,
  getVideo
} from './service'

const FIVE_DAYS = 5 * 24 * 60 * 60
const DOWNLOAD_RESOLUTIONS = ['1080p', '720p', '360p', '270p'] as const

async function queueVideoDownloadProcessing(
  video: { id: string; assetId: string | null },
  isUserGenerated: boolean
): Promise<void> {
  if (video.assetId == null) return

  try {
    await processVideoDownloadsQueue.add(
      'process-video-downloads',
      {
        videoId: video.id,
        assetId: video.assetId,
        isUserGenerated
      },
      {
        jobId: `download:${video.id}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: { age: FIVE_DAYS, count: 50 }
      }
    )
  } catch (error) {
    // Log error but don't fail the request - downloads can be processed later
    console.error('Failed to queue video downloads processing:', error)
  }
}

function validateDownloadResolutions(resolutions: string[]): void {
  if (
    resolutions.length === 0 ||
    resolutions.some(
      (resolution) =>
        !DOWNLOAD_RESOLUTIONS.includes(
          resolution as (typeof DOWNLOAD_RESOLUTIONS)[number]
        )
    )
  ) {
    throw new GraphQLError('Invalid resolution', {
      extensions: { code: 'BAD_REQUEST' }
    })
  }
}

const MuxVideo = builder.prismaObject('MuxVideo', {
  fields: (t) => ({
    id: t.exposeID('id', { nullable: false }),
    name: t.exposeString('name'),
    source: t.field({
      type: VideoSource,
      shareable: true,
      resolve: () => VideoSourceShape.mux
    }),
    primaryLanguageId: t.id({
      nullable: true,
      shareable: true,
      resolve: () => null
    }),
    assetId: t.exposeString('assetId'),
    duration: t.exposeInt('duration'),
    uploadId: t.withAuth({ isAuthenticated: true }).exposeString('uploadId'),
    playbackId: t.exposeString('playbackId'),
    uploadUrl: t.withAuth({ isAuthenticated: true }).exposeString('uploadUrl'),
    userId: t
      .withAuth({ isAuthenticated: true })
      .exposeID('userId', { nullable: false }),
    createdAt: t.withAuth({ isAuthenticated: true }).expose('createdAt', {
      type: 'Date',
      nullable: false
    }),
    readyToStream: t.exposeBoolean('readyToStream', { nullable: false }),
    downloadable: t.exposeBoolean('downloadable', { nullable: false }),
    videoVariants: t.relation('videoVariants', { nullable: false })
  })
})

builder.queryFields((t) => ({
  getMyMuxVideos: t.withAuth({ isAuthenticated: true }).prismaField({
    type: ['MuxVideo'],
    nullable: false,
    args: {
      offset: t.arg.int({ required: false }),
      limit: t.arg.int({ required: false }),
      teamId: t.arg.id({ required: false })
    },
    resolve: async (query, _root, { offset, limit, teamId }, { user }) => {
      if (user == null)
        throw new GraphQLError('User not found', {
          extensions: { code: 'NOT_FOUND' }
        })

      if (teamId != null)
        await assertTeamMembership({ teamId, userId: user.id })

      // Single merged grid: personal + team uploads interleaved by createdAt.
      // The `userId OR teamId` predicate is served by a bitmap-OR across the
      // `(userId, createdAt DESC)` and `(teamId, createdAt DESC)` indexes — keep
      // both indexes (see migration) or this degrades to a full table scan.
      return await prisma.muxVideo.findMany({
        ...query,
        where: {
          ...(teamId != null
            ? { OR: [{ userId: user.id }, { teamId }] }
            : { userId: user.id }),
          readyToStream: true,
          playbackId: { not: null }
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit ?? undefined,
        skip: offset ?? undefined
      })
    }
  }),
  getMyMuxVideo: t.withAuth({ isAuthenticated: true }).prismaField({
    type: 'MuxVideo',
    nullable: false,
    args: {
      id: t.arg({ type: 'ID', required: true }),
      userGenerated: t.arg({ type: 'Boolean', required: false })
    },
    resolve: async (
      query,
      _root,
      { id, userGenerated },
      { user, currentRoles, mcpUpload }
    ) => {
      if (user == null)
        throw new GraphQLError('User not found', {
          extensions: { code: 'NOT_FOUND' }
        })

      const isUserGenerated = !currentRoles.includes('publisher')
        ? true
        : (userGenerated ?? true)
      let video = await prisma.muxVideo.findFirstOrThrow({
        ...query,
        where: { id, userId: user.id }
      })

      if (video.assetId == null && video.uploadId != null) {
        await mcpUpload?.check()
        const muxUpload = await getUpload(video.uploadId, isUserGenerated)
        if (isUserGenerated) await retainMuxUploadStatus(video, muxUpload)
        if (
          mcpUpload &&
          ['errored', 'cancelled', 'timed_out'].includes(muxUpload.status)
        )
          throw new GraphQLError('Upload failed', {
            extensions: { code: 'MEDIA_UPLOAD_FAILED' }
          })
        if (muxUpload.asset_id != null) {
          video = await prisma.muxVideo.update({
            ...query,
            where: { id },
            data: {
              assetId: muxUpload.asset_id
            }
          })
        }
      }
      if (
        video.assetId != null &&
        (!video.readyToStream || video.playbackId == null)
      ) {
        const muxVideo = await getVideo(video.assetId, isUserGenerated)
        if (isUserGenerated) await retainMuxAssetStatus(video, muxVideo)
        if (mcpUpload && muxVideo.status === 'errored')
          throw new GraphQLError('Processing failed', {
            extensions: { code: 'MEDIA_UPLOAD_FAILED' }
          })
        if (
          mcpUpload &&
          muxVideo.status === 'ready' &&
          (!muxVideo.playback_ids?.[0]?.id || (muxVideo.duration ?? 0) < 3)
        )
          throw new GraphQLError('Video is not playable', {
            extensions: { code: 'MEDIA_UPLOAD_FAILED' }
          })

        if (
          muxVideo.status === 'ready' &&
          muxVideo.playback_ids?.[0].id != null
        ) {
          video = await prisma.muxVideo.update({
            ...query,
            where: { id },
            data: {
              readyToStream: muxVideo.status === 'ready',
              playbackId: muxVideo.playback_ids?.[0].id,
              duration: Math.ceil(muxVideo.duration ?? 0)
            }
          })

          // Queue download processing if the video is downloadable
          if (video.downloadable) {
            await queueVideoDownloadProcessing(video, isUserGenerated)
          }
        }
      }
      await mcpUpload?.check()
      return video
    }
  }),
  getMuxVideo: t.prismaField({
    type: 'MuxVideo',
    nullable: true,
    args: {
      id: t.arg({ type: 'ID', required: true }),
      userGenerated: t.arg({ type: 'Boolean', required: false })
    },
    resolve: async (query, _parent, { id, userGenerated }) => {
      let video = await prisma.muxVideo.findFirst({
        ...query,
        where: { id }
      })
      if (video == null) return null
      const isUserGenerated = userGenerated ?? true

      if (video.assetId == null && video.uploadId != null) {
        const muxUpload = await getUpload(video.uploadId, isUserGenerated)
        if (muxUpload.asset_id != null) {
          video = await prisma.muxVideo.update({
            ...query,
            where: { id },
            data: {
              assetId: muxUpload.asset_id
            }
          })
        }
      }
      if (
        video.assetId != null &&
        (!video.readyToStream || video.playbackId == null)
      ) {
        const muxVideo = await getVideo(video.assetId, isUserGenerated)

        if (
          muxVideo.status === 'ready' &&
          muxVideo.playback_ids?.[0].id != null
        ) {
          video = await prisma.muxVideo.update({
            ...query,
            where: { id },
            data: {
              readyToStream: muxVideo.status === 'ready',
              playbackId: muxVideo.playback_ids?.[0].id,
              duration: Math.ceil(muxVideo.duration ?? 0)
            }
          })
        }
      }
      return video
    }
  })
}))

builder.mutationFields((t) => ({
  createMuxVideoAndQueueUpload: t.withAuth({ isPublisher: true }).prismaField({
    type: 'MuxVideo',
    nullable: false,
    args: {
      videoId: t.arg({ type: 'ID', required: true }),
      edition: t.arg({ type: 'String', required: true }),
      languageId: t.arg({ type: 'ID', required: true }),
      version: t.arg({ type: 'Int', required: true }),
      r2PublicUrl: t.arg({ type: 'String', required: true }),
      originalFilename: t.arg({ type: 'String', required: true }),
      durationMs: t.arg({ type: 'Int', required: true }),
      duration: t.arg({ type: 'Int', required: true }),
      width: t.arg({ type: 'Int', required: true }),
      height: t.arg({ type: 'Int', required: true }),
      downloadable: t.arg({
        type: 'Boolean',
        required: false,
        defaultValue: true
      }),
      maxResolution: t.arg({
        type: MaxResolutionTier,
        required: false,
        defaultValue: 'fhd'
      })
    },
    resolve: async (
      query,
      _root,
      {
        videoId,
        edition,
        languageId,
        version,
        r2PublicUrl,
        originalFilename,
        durationMs,
        duration,
        width,
        height,
        downloadable
      },
      { user }
    ) => {
      if (user == null)
        throw new GraphQLError('User not found', {
          extensions: { code: 'NOT_FOUND' }
        })

      await assertVideoCanHavePlayableVariant(videoId)

      let muxVideo: PrismaMuxVideo
      const r2Asset = await prisma.cloudflareR2.findFirst({
        where: { publicUrl: r2PublicUrl },
        select: { id: true, contentType: true, contentLength: true }
      })
      const upload = await prisma.videoVariantUpload.create({
        data: {
          source: 'createMuxVideoAndQueueUpload',
          sourceKey: r2PublicUrl,
          status: 'r2Uploaded',
          videoId,
          edition,
          languageId,
          version,
          published: true,
          originalFilename,
          contentType: r2Asset?.contentType,
          contentLength: r2Asset?.contentLength,
          duration,
          durationMs,
          width,
          height,
          r2AssetId: r2Asset?.id
        }
      })

      try {
        const muxAsset = await createVideoFromUrl(
          r2PublicUrl,
          false,
          '2160p',
          downloadable ?? true
        )

        muxVideo = await prisma.muxVideo.create({
          ...query,
          data: {
            assetId: muxAsset.id,
            userId: user.id,
            name: originalFilename,
            uploadUrl: r2PublicUrl,
            uploadId: r2Asset?.id,
            downloadable: downloadable ?? true
          }
        })

        await prisma.videoVariantUpload.update({
          where: { id: upload.id },
          data: {
            status: 'muxCreated',
            muxVideoId: muxVideo.id,
            errorMessage: null
          }
        })
      } catch (error) {
        await prisma.videoVariantUpload.update({
          where: { id: upload.id },
          data: {
            status: 'failed',
            errorMessage: error instanceof Error ? error.message : String(error)
          }
        })
        notifyMediaSlackOfOperationFailure({
          operation: 'Mux video create from R2 failed',
          error,
          context: {
            uploadId: upload.id,
            videoId,
            languageId,
            version,
            originalFilename,
            userId: user.id
          }
        })
        throw error
      }

      try {
        await queueVideoUploadProcessing({
          ...upload,
          muxVideoId: muxVideo.id
        })
      } catch (error) {
        await prisma.videoVariantUpload.update({
          where: { id: upload.id },
          data: {
            status: 'failed',
            errorMessage: error instanceof Error ? error.message : String(error)
          }
        })
        logger.error(
          { error, uploadId: upload.id, muxVideoId: muxVideo.id },
          'Failed to queue video uploads processing'
        )
        notifyMediaSlackOfOperationFailure({
          operation: 'Mux video upload queue failed',
          error,
          context: {
            uploadId: upload.id,
            videoId,
            languageId,
            version,
            muxVideoId: muxVideo.id,
            originalFilename
          }
        })
      }

      return muxVideo
    }
  }),
  createMuxVideoUploadByFile: t
    .withAuth({ isAuthenticated: true })
    .prismaField({
      type: 'MuxVideo',
      nullable: false,
      args: {
        name: t.arg({ type: 'String', required: true }),
        userGenerated: t.arg({ type: 'Boolean', required: false }),
        downloadable: t.arg({
          type: 'Boolean',
          required: false,
          defaultValue: false
        }),
        maxResolution: t.arg({
          type: MaxResolutionTier,
          required: false,
          defaultValue: 'fhd'
        }),
        generateSubtitlesInput: t.arg({
          type: GenerateSubtitlesInput,
          required: false
        }),
        journeyId: t.arg.id({ required: false })
      },
      resolve: async (
        query,
        _root,
        {
          name,
          userGenerated,
          downloadable,
          maxResolution,
          generateSubtitlesInput,
          journeyId
        },
        { user, currentRoles, mcpUpload }
      ) => {
        if (user == null)
          throw new GraphQLError('User not found', {
            extensions: { code: 'NOT_FOUND' }
          })

        const isUserGenerated = !currentRoles.includes('publisher')
          ? true
          : (userGenerated ?? true)
        const maxResolutionValue = getMaxResolutionValue(maxResolution)

        const options = [
          isUserGenerated,
          maxResolutionValue,
          downloadable ?? false,
          generateSubtitlesInput
        ] as const
        if (mcpUpload)
          return allocateMcpVideoUpload(mcpUpload, query, (id) =>
            createVideoByDirectUpload(...options, id)
          )

        const teamId = await resolveJourneyUploadTeamId({
          journeyId,
          userId: user.id
        })
        try {
          const { id, uploadUrl } = await createVideoByDirectUpload(...options)

          return await prisma.muxVideo.create({
            ...query,
            data: {
              uploadId: id,
              uploadUrl,
              userId: user.id,
              name,
              downloadable: downloadable ?? false,
              teamId
            }
          })
        } catch (error) {
          notifyMediaSlackOfOperationFailure({
            operation: 'Mux direct upload create failed',
            error,
            context: {
              name,
              userId: user.id,
              userGenerated: isUserGenerated,
              downloadable: downloadable ?? false
            }
          })
          throw new GraphQLError((error as Error).message, {
            extensions: { code: 'BAD_REQUEST' }
          })
        }
      }
    }),
  createMuxVideoUploadByUrl: t.withAuth({ isAuthenticated: true }).prismaField({
    type: 'MuxVideo',
    nullable: false,
    args: {
      url: t.arg({ type: 'String', required: true }),
      userGenerated: t.arg({ type: 'Boolean', required: false }),
      downloadable: t.arg({
        type: 'Boolean',
        required: false,
        defaultValue: false
      }),
      maxResolution: t.arg({
        type: MaxResolutionTier,
        required: false,
        defaultValue: 'fhd'
      }),
      journeyId: t.arg.id({ required: false })
    },
    resolve: async (
      query,
      _root,
      { url, userGenerated, downloadable, maxResolution, journeyId },
      { user, currentRoles }
    ) => {
      if (user == null)
        throw new GraphQLError('User not found', {
          extensions: { code: 'NOT_FOUND' }
        })

      const teamId = await resolveJourneyUploadTeamId({
        journeyId,
        userId: user.id
      })

      const isUserGenerated = !currentRoles.includes('publisher')
        ? true
        : (userGenerated ?? true)
      const maxResolutionValue = getMaxResolutionValue(maxResolution)

      try {
        const { id } = await createVideoFromUrl(
          url,
          isUserGenerated,
          maxResolutionValue,
          downloadable ?? false
        )

        return await prisma.muxVideo.create({
          ...query,
          data: {
            assetId: id,
            userId: user.id,
            downloadable: downloadable ?? false,
            teamId
          }
        })
      } catch (error) {
        notifyMediaSlackOfOperationFailure({
          operation: 'Mux URL upload create failed',
          error,
          context: {
            userId: user.id,
            userGenerated: isUserGenerated,
            downloadable: downloadable ?? false
          }
        })
        throw error
      }
    }
  }),
  enableMuxDownload: t.withAuth({ isPublisher: true }).prismaField({
    type: 'MuxVideo',
    args: {
      id: t.arg({ type: 'ID', required: true }),
      resolution: t.arg({ type: 'String', required: false })
    },
    resolve: async (query, _root, { id, resolution }, { user }) => {
      if (user == null)
        throw new GraphQLError('User not found', {
          extensions: { code: 'NOT_FOUND' }
        })
      const res = resolution ?? '1080p'
      validateDownloadResolutions([res])
      const video = await prisma.muxVideo.findUniqueOrThrow({
        where: { id }
      })
      if (video.assetId == null) {
        throw new GraphQLError('Asset not found', {
          extensions: { code: 'NOT_FOUND' }
        })
      }
      await enableDownload(video.assetId, false, res)
      return await prisma.muxVideo.update({
        ...query,
        where: { id },
        data: {
          downloadable: true
        }
      })
    }
  }),
  deleteMuxVideo: t.withAuth({ isAuthenticated: true }).boolean({
    nullable: false,
    args: {
      id: t.arg({ type: 'ID', required: true }),
      userGenerated: t.arg({ type: 'Boolean', required: false })
    },
    resolve: async (_root, { id, userGenerated }, { user, currentRoles }) => {
      if (user == null)
        throw new GraphQLError('User not found', {
          extensions: { code: 'NOT_FOUND' }
        })

      const where: Prisma.MuxVideoWhereUniqueInput = { id }
      const isUserGenerated = !currentRoles.includes('publisher')
        ? true
        : (userGenerated ?? true)
      if (!currentRoles.includes('publisher')) {
        where.userId = user.id
      }
      const video = await prisma.muxVideo.findUniqueOrThrow({
        where
      })

      if (video.mcpUpload)
        await retainUploadObservation(
          mediaRootClient,
          {
            id: video.id,
            kind: 'video_upload',
            userId: video.userId,
            teamId: video.teamId,
            mcpUpload: video.mcpUpload,
            uploadProviderId: video.uploadId,
            uploadAssetId: video.assetId
          },
          video.assetId ? { assetId: video.assetId } : {}
        )

      if (video.assetId != null) {
        const deleted = await deleteVideo(video.assetId, isUserGenerated)
        if (deleted && video.mcpUpload)
          await retainUploadObservation(
            prisma,
            {
              id: video.id,
              kind: 'video_upload',
              userId: video.userId,
              teamId: video.teamId,
              mcpUpload: video.mcpUpload,
              uploadProviderId: video.uploadId,
              uploadAssetId: video.assetId
            },
            { assetId: video.assetId, terminal: 'mux_asset:deleted' }
          )
      }

      await prisma.muxVideo.delete({ where: { id } })

      return true
    }
  })
}))

builder.asEntity(MuxVideo, {
  key: builder.selection<{ id: string; primaryLanguageId: string }>(
    'id primaryLanguageId'
  ),
  resolveReference: async ({ id }) =>
    await prisma.muxVideo.findUniqueOrThrow({ where: { id } })
})
