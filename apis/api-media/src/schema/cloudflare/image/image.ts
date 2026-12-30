import { GraphQLError } from 'graphql'

import { Prisma, mediaRootClient, prisma } from '@core/prisma/media/client'

import {
  assertTeamMembership,
  resolveJourneyUploadTeamId,
  resolveUploadTeamId
} from '../../../lib/journeysAccess/journeysAccess'
import { cloudflareUploadProvider } from '../../../lib/mcpImageProvider'
import { mcpImageUploadComplete } from '../../../lib/mcpImageUploadStatus'
import {
  type McpUploadContext,
  allocateMcpImageUpload
} from '../../../lib/mcpMediaUpload'
import { retainUploadObservation } from '../../../lib/mcpMediaUploadEvidence'
import { jobName as processImageBlurhashJobName } from '../../../workers/processImageBlurhash/config'
import { queue as processImageBlurhashQueue } from '../../../workers/processImageBlurhash/queue'
import { builder, toPrismaDateTimeFilter } from '../../builder'

import { ImageAspectRatio } from './enums'
import { ImageInput, VideoImagesFilter } from './inputs'
import {
  createImageByDirectUpload,
  createImageFromText,
  createImageFromUrl,
  deleteImage
} from './service'
import { baseUrl } from './utils/baseUrl'

const TEAM_ID_ARG_DESCRIPTION =
  'The team the upload belongs to when no journey is given; the caller must be a member. Takes precedence over journeyId.'

async function completeCloudflareImageUpload(
  id: string,
  userId: string,
  mcpUpload?: McpUploadContext
): Promise<boolean> {
  if (mcpUpload) {
    const image = await prisma.cloudflareImage.findUniqueOrThrow({
      where: { id, userId }
    })
    if (image.uploaded) {
      await mcpUpload.check()
      return true
    }
  }
  await prisma.cloudflareImage.update({
    where: { id, userId },
    data: { uploaded: true }
  })
  await processImageBlurhashQueue.add(processImageBlurhashJobName, {
    imageId: id
  })
  await mcpUpload?.check()
  return true
}

builder.prismaObject('CloudflareImage', {
  fields: (t) => ({
    id: t.exposeID('id', { nullable: false }),
    updatedAt: t.expose('updatedAt', { type: 'DateTime', nullable: false }),
    videoId: t.exposeID('videoId', { nullable: true }),
    uploadUrl: t.exposeString('uploadUrl'),
    userId: t
      .withAuth({ isAuthenticated: true })
      .exposeID('userId', { nullable: false }),
    createdAt: t.expose('createdAt', {
      type: 'Date',
      nullable: false
    }),
    aspectRatio: t.expose('aspectRatio', {
      type: ImageAspectRatio
    }),
    url: t.field({
      type: 'String',
      resolve: ({ id }) => baseUrl(id)
    }),
    mobileCinematicHigh: t.field({
      type: 'String',
      resolve: ({ id, aspectRatio }) =>
        aspectRatio === 'banner'
          ? `${baseUrl(id)}/f=jpg,w=1280,h=600,q=95`
          : null
    }),
    mobileCinematicLow: t.field({
      type: 'String',
      resolve: ({ id, aspectRatio }) =>
        aspectRatio === 'banner'
          ? `${baseUrl(id)}/f=jpg,w=640,h=300,q=95`
          : null
    }),
    mobileCinematicVeryLow: t.field({
      type: 'String',
      resolve: ({ id, aspectRatio }) =>
        aspectRatio === 'banner'
          ? `${baseUrl(id)}/f=webp,w=640,h=300,q=50`
          : null
    }),
    thumbnail: t.field({
      type: 'String',
      resolve: ({ id, aspectRatio }) =>
        aspectRatio === 'hd' ? `${baseUrl(id)}/f=jpg,w=120,h=68,q=95` : null
    }),
    videoStill: t.field({
      type: 'String',
      resolve: ({ id, aspectRatio }) =>
        aspectRatio === 'hd' ? `${baseUrl(id)}/f=jpg,w=1920,h=1080,q=95` : null
    }),
    blurhash: t.exposeString('blurhash', { nullable: true }),
    isAi: t.exposeBoolean('isAi', { nullable: true })
  })
})

builder.queryFields((t) => ({
  getMyCloudflareImages: t.withAuth({ isAuthenticated: true }).prismaField({
    type: ['CloudflareImage'],
    nullable: false,
    args: {
      offset: t.arg.int({ required: false }),
      limit: t.arg.int({ required: false }),
      isAi: t.arg.boolean({ required: false }),
      teamId: t.arg.id({ required: false })
    },
    resolve: async (
      query,
      _root,
      { offset, limit, isAi, teamId },
      { user }
    ) => {
      if (teamId != null)
        await assertTeamMembership({ teamId, userId: user.id })

      // Single merged grid: personal + team uploads interleaved by createdAt.
      // The `userId OR teamId` predicate is served by a bitmap-OR across the
      // `(userId, createdAt DESC)` and `(teamId, createdAt DESC)` indexes — keep
      // both indexes (see migration) or this degrades to a full table scan.
      return await prisma.cloudflareImage.findMany({
        ...query,
        where: {
          AND: [
            teamId != null
              ? { OR: [{ userId: user.id }, { teamId }] }
              : { userId: user.id },
            // Treat a null isAi as "not AI". Uploads created before the isAi
            // column existed are stored as null, and `isAi = false` would
            // exclude them (NULL != false in SQL) — keeping historical assets
            // out of the Custom tab. Matching false-or-null surfaces them.
            isAi === true
              ? { isAi: true }
              : isAi === false
                ? { OR: [{ isAi: false }, { isAi: null }] }
                : {}
          ]
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit ?? undefined,
        skip: offset ?? undefined
      })
    }
  }),
  getMyCloudflareImage: t.withAuth({ isAuthenticated: true }).prismaField({
    type: 'CloudflareImage',
    nullable: false,
    args: {
      id: t.arg({ type: 'ID', required: true })
    },
    resolve: async (query, _root, { id }, { user }) => {
      return await prisma.cloudflareImage.findFirstOrThrow({
        ...query,
        where: { id, userId: user.id }
      })
    }
  }),
  videoImages: t.prismaField({
    type: ['CloudflareImage'],
    nullable: false,
    args: {
      where: t.arg({ type: VideoImagesFilter, required: false }),
      offset: t.arg.int({ required: false }),
      limit: t.arg.int({ required: false })
    },
    resolve: async (query, _root, { where, offset, limit }) => {
      return await prisma.cloudflareImage.findMany({
        ...query,
        where: {
          videoId: where?.videoId != null ? where.videoId : { not: null },
          uploaded: true,
          updatedAt: toPrismaDateTimeFilter(where?.updatedAt),
          aspectRatio: where?.aspectRatio ?? undefined
        },
        skip: offset ?? 0,
        take: limit ?? 100,
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }]
      })
    }
  }),
  videoImagesCount: t.int({
    nullable: false,
    args: {
      where: t.arg({ type: VideoImagesFilter, required: false })
    },
    resolve: async (_root, { where }) => {
      return await prisma.cloudflareImage.count({
        where: {
          videoId: where?.videoId != null ? where.videoId : { not: null },
          uploaded: true,
          updatedAt: toPrismaDateTimeFilter(where?.updatedAt),
          aspectRatio: where?.aspectRatio ?? undefined
        }
      })
    }
  })
}))

builder.mutationFields((t) => ({
  createCloudflareUploadByFile: t
    .withAuth({ isAuthenticated: true })
    .prismaField({
      type: 'CloudflareImage',
      nullable: false,
      args: {
        input: t.arg({ type: ImageInput, required: false }),
        journeyId: t.arg.id({ required: false }),
        teamId: t.arg.id({
          required: false,
          description: TEAM_ID_ARG_DESCRIPTION
        })
      },
      resolve: async (
        query,
        _root,
        { input, journeyId, teamId: requestedTeamId },
        { user, mcpUpload }
      ) => {
        if (mcpUpload)
          return allocateMcpImageUpload(
            mcpUpload,
            query,
            createImageByDirectUpload
          )

        const teamId = await resolveUploadTeamId({
          journeyId,
          teamId: requestedTeamId,
          userId: user.id
        })
        const { id, uploadURL } = await createImageByDirectUpload()

        return await prisma.cloudflareImage.create({
          ...query,
          data: {
            id,
            uploadUrl: uploadURL,
            userId: user.id,
            aspectRatio: input?.aspectRatio ?? undefined,
            videoId: input?.videoId ?? undefined,
            isAi: false,
            teamId
          }
        })
      }
    }),
  createCloudflareUploadByUrl: t
    .withAuth({ $any: { isAuthenticated: true, isValidInterop: true } })
    .prismaField({
      type: 'CloudflareImage',
      nullable: false,
      args: {
        url: t.arg.string({ required: true }),
        input: t.arg({ type: ImageInput, required: false }),
        journeyId: t.arg.id({ required: false }),
        teamId: t.arg.id({
          required: false,
          description: TEAM_ID_ARG_DESCRIPTION
        })
      },
      resolve: async (
        query,
        _root,
        { url, input, journeyId, teamId: requestedTeamId },
        context
      ) => {
        const user = context.type === 'authenticated' ? context.user : undefined

        const teamId = await resolveUploadTeamId({
          journeyId,
          teamId: requestedTeamId,
          userId: user?.id
        })

        const { id } = await createImageFromUrl(url)
        const image = await prisma.cloudflareImage.create({
          ...query,
          data: {
            id,
            userId: user?.id ?? 'system-ai',
            uploaded: true,
            aspectRatio: input?.aspectRatio ?? undefined,
            videoId: input?.videoId ?? undefined,
            isAi: false,
            teamId
          }
        })

        await processImageBlurhashQueue.add(processImageBlurhashJobName, {
          imageId: image.id
        })

        return image
      }
    }),
  createCloudflareImageFromPrompt: t
    .withAuth({ isAuthenticated: true })
    .prismaField({
      type: 'CloudflareImage',
      nullable: false,
      args: {
        prompt: t.arg.string({ required: true }),
        input: t.arg({ type: ImageInput, required: false }),
        journeyId: t.arg.id({ required: false })
      },
      resolve: async (query, _root, { prompt, input, journeyId }, { user }) => {
        const teamId = await resolveJourneyUploadTeamId({
          journeyId,
          userId: user.id
        })

        const image = await createImageFromText(prompt)

        const createdImage = await prisma.cloudflareImage.create({
          ...query,
          data: {
            id: image.id,
            userId: user.id,
            uploaded: true,
            aspectRatio: input?.aspectRatio ?? undefined,
            videoId: input?.videoId ?? undefined,
            isAi: true,
            teamId
          }
        })

        await processImageBlurhashQueue.add(processImageBlurhashJobName, {
          imageId: createdImage.id
        })

        return createdImage
      }
    }),
  deleteCloudflareImage: t.withAuth({ isAuthenticated: true }).boolean({
    nullable: false,
    args: {
      id: t.arg({ type: 'ID', required: true })
    },
    resolve: async (_root, { id }, { user, currentRoles }) => {
      const where: Prisma.CloudflareImageWhereUniqueInput = { id }
      if (!currentRoles.includes('publisher')) {
        where.userId = user.id
      }
      const image = await prisma.cloudflareImage.findUniqueOrThrow({
        where
      })

      if (image.userId === user.id) {
        if (image.mcpUpload) {
          const status = await cloudflareUploadProvider(process.env).status(id)
          if (status === 'ready')
            await retainUploadObservation(
              mediaRootClient,
              {
                id: image.id,
                kind: 'image_upload',
                userId: image.userId,
                teamId: image.teamId,
                mcpUpload: image.mcpUpload,
                uploadProviderId: id
              },
              { terminal: 'cloudflare:ready' }
            )
        }
        await deleteImage(id)
      }

      await prisma.cloudflareImage.delete({ where: { id } })
      return true
    }
  }),
  reportCloudflareUploadFailure: t.withAuth({ isAuthenticated: true }).boolean({
    nullable: false,
    args: {
      id: t.arg.id({ required: true }),
      httpStatus: t.arg.int({ required: true })
    },
    resolve: async (_root, { id, httpStatus }, { mcpUpload }) => {
      if (!mcpUpload)
        throw new GraphQLError('Access denied', {
          extensions: { code: 'FORBIDDEN' }
        })
      if (!(await mcpImageUploadComplete(mcpUpload, id, httpStatus)))
        return false
      return completeCloudflareImageUpload(id, mcpUpload.userId, mcpUpload)
    }
  }),
  cloudflareUploadComplete: t.withAuth({ isAuthenticated: true }).boolean({
    nullable: false,
    args: {
      id: t.arg({ type: 'ID', required: true })
    },
    resolve: async (_root, { id }, { user, mcpUpload }) => {
      if (mcpUpload && !(await mcpImageUploadComplete(mcpUpload, id)))
        return false
      return completeCloudflareImageUpload(id, user.id, mcpUpload)
    }
  })
}))
