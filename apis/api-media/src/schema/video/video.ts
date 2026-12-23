import { GraphQLError } from 'graphql'
import compact from 'lodash/compact'
import isEmpty from 'lodash/isEmpty'
import orderBy from 'lodash/orderBy'

import {
  Prisma,
  Platform as PrismaPlatform,
  prisma
} from '@core/prisma/media/client'

import { bumpVideoAndAncestorsUpdatedAt } from '../../lib/bumpVideoUpdatedAt'
import { isPublicSlug } from '../../lib/slugify'
import { videoCacheReset } from '../../lib/videoCacheReset'
import {
  enqueueVideoAlgoliaSync,
  videoOnlyScope
} from '../../workers/videoAlgoliaSync'
import { Context, builder } from '../builder'
import { ImageAspectRatio } from '../cloudflare/image/enums'
import { deleteR2File } from '../cloudflare/r2/asset'
import { IdType, IdTypeShape } from '../enums/idType'
import { NotUniqueError } from '../error/NotUniqueError'
import { Language, LanguageWithSlug } from '../language'
import { logger } from '../logger'
import { deleteVideo } from '../mux/video/service'
import { VideoSource, VideoSourceShape } from '../videoSource/videoSource'
import { VideoVariantFilter } from '../videoVariant/inputs/videoVariantFilter'
import {
  VideoVariant,
  handleParentVariantCleanup,
  handleParentVariantCreation
} from '../videoVariant/videoVariant'
import { requestVideoVariantReconciliation } from '../videoVariantReconciliation/requestVideoVariantReconciliation'

import { Platform } from './enums/platform'
import { VideoLabel } from './enums/videoLabel'
import { VideoCreateInput } from './inputs/videoCreate'
import { VideosFilter } from './inputs/videosFilter'
import { VideoUpdateInput } from './inputs/videoUpdate'
import {
  findContainerParentIds,
  sameLanguageSet,
  updateParentCollectionLanguages,
  updateVideoAvailableLanguages
} from './lib/updateAvailableLanguages'
import {
  assertChildIdsAllowedUnderLabel,
  assertVideoUpdateLabelsValid
} from './lib/videoLabelRules/videoLabelRules'
import { videosFilter } from './lib/videosFilter'
import {
  assertSlugNotAliasOfOtherVideo,
  lockVideo,
  lockVideoSlug
} from './lib/videoSlug'

// Helper function to check if video viewing is restricted for the current platform
function isVideoViewRestricted(
  restrictViewPlatforms: PrismaPlatform[],
  clientName?: string
): boolean {
  return (
    clientName != null &&
    clientName !== '' &&
    restrictViewPlatforms.includes(clientName as PrismaPlatform)
  )
}

function isValidClientName(clientName?: string): boolean {
  return (
    clientName != null &&
    clientName !== '' &&
    Object.values(PrismaPlatform).includes(clientName as PrismaPlatform)
  )
}

// `clientName` is read straight off a client-supplied header (see yoga.ts), so it
// can be spoofed by any caller of the public video/videos query. Require the
// caller to also be an authenticated publisher before trusting it for the
// videos-admin unpublished/incomplete override below.
function isVideosAdminContext(context: Context): boolean {
  return (
    context.clientName === 'videos-admin' &&
    context.type === 'authenticated' &&
    context.currentRoles.includes('publisher')
  )
}

// A slug-based lookup id is `<videoSlug>/<languageSlug>` (VideoVariant.slug's
// format). Renaming a video resyncs every variant's slug to the new prefix,
// so a stale id no longer matches any variant directly - resolve the video
// slug portion through the VideoSlug alias table and rebuild the id on the
// aliased video's current slug. Callers look that id up the same way as a
// direct hit, so an unknown language 404s on both paths.
async function resolveSlugIdThroughAlias(
  id: string
): Promise<{ videoId: string; slugId: string } | null> {
  const separatorIndex = id.lastIndexOf('/')
  if (separatorIndex === -1) return null
  const baseSlug = id.slice(0, separatorIndex)
  const alias = await prisma.videoSlug.findUnique({
    where: { value: baseSlug },
    select: { videoId: true, video: { select: { slug: true } } }
  })
  if (alias?.video.slug == null) return null
  return {
    videoId: alias.videoId,
    slugId: `${alias.video.slug}${id.slice(separatorIndex)}`
  }
}

async function assertAddedChildrenAreNotAncestors(
  videoId: string,
  addedChildIds: string[]
): Promise<void> {
  if (addedChildIds.length === 0) return

  const addedChildIdSet = new Set(addedChildIds)
  const visited = new Set<string>([videoId])
  let currentLevel = [videoId]

  while (currentLevel.length > 0) {
    const parents = await prisma.video.findMany({
      where: { childIds: { hasSome: currentLevel } },
      select: { id: true }
    })
    const nextLevel: string[] = []
    for (const { id } of parents) {
      if (addedChildIdSet.has(id)) {
        throw new GraphQLError(
          `Video "${id}" cannot be a child of "${videoId}": it already contains "${videoId}".`,
          { extensions: { code: 'BAD_USER_INPUT' } }
        )
      }
      if (visited.has(id)) continue
      visited.add(id)
      nextLevel.push(id)
    }
    currentLevel = nextLevel
  }
}

interface Info {
  variableValues:
    | Record<
        string,
        Array<
          Array<{
            id: string
            primaryLanguageId: string
          }>
        >
      >
    | Array<{ id: string; primaryLanguageId: string }>
}

export function getLanguageIdFromInfo(
  info: unknown,
  parentId: string
): string | undefined {
  return typeof (info as Info).variableValues === 'object'
    ? Object.values((info as Info).variableValues).find(
        (inner) =>
          Array.isArray(inner) &&
          inner.find(({ id }: { id: string }) => id === parentId)
      )?.[0].primaryLanguageId
    : (
        (info as Info).variableValues as Array<{
          id: string
          primaryLanguageId: string
        }>
      )?.find(({ id }: { id: string }) => id === parentId)?.primaryLanguageId
}

export const Video = builder.prismaObject('Video', {
  shareable: true,
  include: {
    childIds: true
  },
  fields: (t) => ({
    bibleCitations: t.relation('bibleCitation', {
      nullable: false,
      query: () => ({
        orderBy: { order: 'asc' }
      })
    }),
    origin: t.relation('origin', {
      nullable: true
    }),
    source: t.field({
      type: VideoSource,
      shareable: true,
      resolve: () => VideoSourceShape.internal
    }),
    keywords: t.relation('keywords', {
      nullable: false,
      args: { languageId: t.arg.id({ required: false }) },
      query: ({ languageId }) => ({
        where: { languageId: languageId ?? '529' }
      })
    }),
    id: t.exposeID('id', { nullable: false }),
    label: t.expose('label', { type: VideoLabel, nullable: false }),
    locked: t.exposeBoolean('locked', { nullable: false }),
    restrictTranslations: t.exposeBoolean('restrictTranslations', {
      nullable: false,
      description:
        'When true, generated translated audio variants or generated subtitle tracks should not be created for this video. Metadata translations (title, description, study questions) are unaffected.'
    }),
    primaryLanguageId: t.exposeID('primaryLanguageId', { nullable: false }),
    published: t.exposeBoolean('published', { nullable: false }),
    cloudflareAssets: t.relation('cloudflareAssets', { nullable: false }),
    videoEditions: t.relation('videoEditions', { nullable: false }),
    availableLanguages: t.stringList({
      nullable: false,
      resolve: ({ availableLanguages }) => availableLanguages
    }),
    title: t.relation('title', {
      nullable: false,
      args: {
        languageId: t.arg.id({ required: false }),
        primary: t.arg.boolean({ required: false })
      },
      query: ({ languageId, primary }) => ({
        where: {
          OR: compact([
            primary != null ? { primary } : undefined,
            { languageId: languageId ?? '529' }
          ])
        },
        orderBy: { primary: 'desc' }
      })
    }),
    snippet: t.relation('snippet', {
      nullable: false,
      args: {
        languageId: t.arg.id({ required: false }),
        primary: t.arg.boolean({ required: false })
      },
      query: ({ languageId, primary }) => ({
        where: {
          OR: compact([
            primary != null ? { primary } : undefined,
            { languageId: languageId ?? '529' }
          ])
        },
        orderBy: { primary: 'desc' }
      })
    }),
    description: t.relation('description', {
      nullable: false,
      args: {
        languageId: t.arg.id({ required: false }),
        primary: t.arg.boolean({ required: false })
      },
      query: ({ languageId, primary }) => ({
        where: {
          OR: compact([
            primary != null ? { primary } : undefined,
            { languageId: languageId ?? '529' }
          ])
        },
        orderBy: { primary: 'desc' }
      })
    }),
    studyQuestions: t.relation('studyQuestions', {
      nullable: false,
      args: {
        languageId: t.arg.id({ required: false }),
        primary: t.arg.boolean({ required: false })
      },
      query: ({ languageId, primary }) => ({
        where: {
          OR: compact([
            primary != null ? { primary } : undefined,
            { languageId: languageId ?? '529' }
          ])
        },
        orderBy: { order: 'asc' }
      })
    }),
    imageAlt: t.relation('imageAlt', {
      nullable: false,
      args: {
        languageId: t.arg.id({ required: false }),
        primary: t.arg.boolean({ required: false })
      },
      query: ({ languageId, primary }) => ({
        where: {
          OR: compact([
            primary != null ? { primary } : undefined,
            { languageId: languageId ?? '529' }
          ])
        },
        orderBy: { primary: 'desc' }
      })
    }),
    variantLanguages: t.field({
      type: [Language],
      nullable: false,
      select: () => ({
        variants: {
          select: {
            languageId: true
          },
          where: {
            published: true
          }
        }
      }),
      resolve: (video) =>
        video.variants.map(({ languageId }) => ({
          id: languageId
        }))
    }),
    variantLanguagesCount: t.relationCount('variants', {
      nullable: false,
      args: {
        input: t.arg({ type: VideoVariantFilter, required: false })
      },
      where: ({ input }) => ({
        published: input?.onlyPublished === false ? undefined : true,
        languageId: input?.languageId ?? undefined
      })
    }),
    slug: t.string({
      nullable: false,
      resolve: ({ slug }) => slug ?? '',
      description: 'slug is a permanent link to the video.'
    }),
    previousSlugs: t.field({
      type: ['String'],
      nullable: false,
      description: 'Former slugs of this video. Redirect them to `slug`.',
      select: () => ({
        previousSlugs: {
          select: { value: true },
          orderBy: { createdAt: 'desc' }
        }
      }),
      resolve: (video) => video.previousSlugs.map(({ value }) => value)
    }),
    noIndex: t.exposeBoolean('noIndex'),
    childrenCount: t.relationCount('children', {
      nullable: false,
      where: { published: true },
      description:
        'The number of published child videos associated with this video'
    }),
    variantLanguagesWithSlug: t.field({
      type: [LanguageWithSlug],
      nullable: false,
      args: {
        input: t.arg({ type: VideoVariantFilter, required: false })
      },
      select: ({ input }) => ({
        variants: {
          select: {
            languageId: true,
            slug: true
          },
          where: {
            published: input?.onlyPublished === false ? undefined : true,
            languageId: input?.languageId ?? undefined
          }
        }
      }),
      resolve: (video) =>
        video.variants.map(({ slug, languageId }) => ({
          slug,
          language: { id: languageId }
        }))
    }),
    variants: t.field({
      type: [VideoVariant],
      nullable: false,
      args: {
        input: t.arg({ type: VideoVariantFilter, required: false })
      },
      select: ({ input }) => ({
        variants: {
          where: {
            published: input?.onlyPublished === false ? undefined : true,
            languageId: input?.languageId ?? undefined
          }
        }
      }),
      resolve: (video) => {
        // languageId is a string, so we need to convert it to a number to sort it correctly
        return orderBy(video.variants, (variant) => +variant.languageId, 'asc')
      }
    }),
    subtitles: t.relation('subtitles', {
      nullable: false,
      args: {
        languageId: t.arg.id({ required: false }),
        primary: t.arg.boolean({ required: false }),
        edition: t.arg.string({ required: false })
      },
      query: ({ languageId, primary, edition }) => ({
        where: {
          OR:
            languageId == null && primary == null && edition == null
              ? undefined
              : [
                  {
                    languageId: languageId ?? undefined
                  },
                  {
                    primary: primary ?? undefined
                  },
                  {
                    edition: edition ?? undefined
                  }
                ]
        },
        orderBy: { primary: 'desc' }
      })
    }),
    variant: t.prismaField({
      deprecationReason: 'Use variants instead',
      type: VideoVariant,
      args: {
        languageId: t.arg.id({ required: false }),
        input: t.arg({ type: VideoVariantFilter, required: false })
      },
      resolve: async (query, video, { languageId, input }, _ctx, info) => {
        const variableValueId =
          (info.variableValues.id as string | undefined) ??
          (info.variableValues.contentId as string | undefined) ??
          (info.variableValues._1_contentId as string | undefined) ??
          (info.variableValues.containerId as string | undefined) ??
          (info.variableValues._1_containerId as string | undefined) ??
          ''
        const requestedLanguage = variableValueId.includes('/')
          ? variableValueId.substring(variableValueId.lastIndexOf('/') + 1)
          : ''

        if (
          info.variableValues.idType !== IdTypeShape.databaseId &&
          !isEmpty(variableValueId) &&
          !isEmpty(requestedLanguage)
        ) {
          // Match the video's current slug exactly, not just the language
          // suffix - an unordered `endsWith` can also return a variant left
          // behind on a different video (e.g. by a videoId move that didn't
          // touch its slug), since its slug can share the same suffix
          // without being this video's canonical variant (see PR #9978
          // review thread). The Video prismaObject uses include mode, so the
          // parent row already carries every scalar, including `slug`.
          if (video.slug == null) return null
          return await prisma.videoVariant.findFirst({
            ...query,
            where: {
              videoId: video.id,
              slug: `${video.slug}/${requestedLanguage}`,
              published: input?.onlyPublished === false ? undefined : true
            }
          })
        }

        // Prefer per-block language set by resolveReference over the legacy batch lookup
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- `_requestedLanguageId` is set dynamically via resolveReference; not typed on the Prisma row
        const requestedLanguageId = (video as any)._requestedLanguageId as
          | string
          | undefined

        const primaryLanguageId =
          languageId ??
          requestedLanguageId ??
          getLanguageIdFromInfo(info, video.id) ??
          '529'

        return await prisma.videoVariant.findUnique({
          ...query,
          where: {
            languageId_videoId: {
              videoId: video.id,
              languageId: primaryLanguageId
            },
            published: input?.onlyPublished === false ? undefined : true
          }
        })
      }
    }),
    images: t.relation('images', {
      nullable: false,
      args: {
        aspectRatio: t.arg({
          type: ImageAspectRatio,
          required: false
        })
      },
      query: ({ aspectRatio }) => ({
        where: {
          aspectRatio: aspectRatio ?? undefined
        },
        orderBy: { aspectRatio: 'desc' }
      })
    }),
    restrictDownloadPlatforms: t.withAuth({ isPublisher: true }).field({
      type: [Platform],
      nullable: false,
      resolve: ({ restrictDownloadPlatforms }) => restrictDownloadPlatforms
    }),
    restrictViewPlatforms: t.withAuth({ isPublisher: true }).field({
      type: [Platform],
      nullable: false,
      resolve: ({ restrictViewPlatforms }) => restrictViewPlatforms
    }),
    gospelPresentation: t.withAuth({ isPublisher: true }).boolean({
      nullable: true,
      resolve: (video) => video.gospelPresentation
    }),
    gospelStartSeconds: t.withAuth({ isPublisher: true }).int({
      nullable: true,
      resolve: (video) => video.gospelStartSeconds
    }),
    gospelEndSeconds: t.withAuth({ isPublisher: true }).int({
      nullable: true,
      resolve: (video) => video.gospelEndSeconds
    }),
    opportunityToRespond: t.withAuth({ isPublisher: true }).boolean({
      nullable: true,
      resolve: (video) => video.opportunityToRespond
    }),
    opportunityToRespondEndSeconds: t.withAuth({ isPublisher: true }).int({
      nullable: true,
      resolve: (video) => video.opportunityToRespondEndSeconds
    }),
    biblicallyAccuratePortrayal: t.withAuth({ isPublisher: true }).boolean({
      nullable: true,
      resolve: (video) => video.biblicallyAccuratePortrayal
    }),
    personOfJesusDisplayed: t.withAuth({ isPublisher: true }).boolean({
      nullable: true,
      resolve: (video) => video.personOfJesusDisplayed
    }),
    validationComments: t.withAuth({ isPublisher: true }).string({
      nullable: true,
      resolve: (video) => video.validationComments
    }),
    publishedAt: t.expose('publishedAt', { type: 'Date', nullable: true }),
    updatedAt: t.expose('updatedAt', { type: 'DateTime', nullable: false })
  })
})

builder.prismaObjectField(Video, 'children', (t) =>
  t.field({
    type: [Video],
    nullable: false,
    select: (_args, context) => {
      const whereCondition: Prisma.VideoWhereInput = {
        // Only show published children with available languages
        published: true,
        availableLanguages: { isEmpty: false }
      }
      // Display unpublished and incomplete children in videos-admin
      if (isVideosAdminContext(context)) {
        whereCondition.published = undefined
        whereCondition.availableLanguages = undefined
      }
      if (isValidClientName(context.clientName)) {
        whereCondition.NOT = {
          restrictViewPlatforms: {
            has: context.clientName as PrismaPlatform
          }
        }
      }
      return {
        children: {
          where: whereCondition
        }
      }
    },
    resolve: (video) => {
      return orderBy(
        video.children,
        ({ id }) => video.childIds.indexOf(id),
        'asc'
      )
    }
  })
)

builder.prismaObjectField(Video, 'parents', (t) =>
  t.field({
    type: [Video],
    nullable: false,
    select: (_args, context) => {
      const whereCondition: Prisma.VideoWhereInput = {
        // Only show published parents with available languages
        published: true,
        availableLanguages: { isEmpty: false }
      }
      // Display unpublished and incomplete parents in videos-admin
      if (isVideosAdminContext(context)) {
        whereCondition.published = undefined
        whereCondition.availableLanguages = undefined
      }
      if (isValidClientName(context.clientName)) {
        whereCondition.NOT = {
          restrictViewPlatforms: {
            has: context.clientName as PrismaPlatform
          }
        }
      }
      return {
        parents: {
          where: whereCondition
        }
      }
    },
    resolve: (video) => video.parents
  })
)

builder.asEntity(Video, {
  key: builder.selection<{ id: string; primaryLanguageId: string }>(
    'id primaryLanguageId'
  ),
  // Preserve the per-block videoVariantLanguageId so the variant resolver can use it
  resolveReference: async (ref) => {
    const video = await prisma.video.findUniqueOrThrow({
      where: { id: ref.id }
    })
    return { ...video, _requestedLanguageId: ref.primaryLanguageId }
  }
})

builder.queryFields((t) => ({
  adminVideo: t.withAuth({ isPublisher: true }).prismaField({
    type: 'Video',
    nullable: false,
    args: {
      id: t.arg.id({ required: true }),
      idType: t.arg({
        type: IdType,
        defaultValue: IdTypeShape.databaseId
      })
    },
    resolve: async (query, _parent, { id, idType }) => {
      if (idType !== IdTypeShape.slug) {
        return await prisma.video.findUniqueOrThrow({
          ...query,
          where: { id }
        })
      }
      try {
        return await prisma.video.findFirstOrThrow({
          ...query,
          where: { variants: { some: { slug: id } } }
        })
      } catch (err) {
        if (
          !(
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === 'P2025'
          )
        ) {
          throw err
        }
        const aliased = await resolveSlugIdThroughAlias(id)
        if (aliased == null) throw err
        return await prisma.video.findFirstOrThrow({
          ...query,
          where: {
            id: aliased.videoId,
            variants: { some: { slug: aliased.slugId } }
          }
        })
      }
    }
  }),
  adminVideos: t.withAuth({ isPublisher: true }).prismaField({
    type: ['Video'],
    nullable: false,
    args: {
      where: t.arg({ type: VideosFilter, required: false }),
      offset: t.arg.int({ required: false }),
      limit: t.arg.int({ required: false })
    },
    resolve: async (query, _parent, { offset, limit, where }) => {
      const filter = videosFilter(where ?? {})
      return await prisma.video.findMany({
        ...query,
        where: filter,
        skip: offset ?? 0,
        take: limit ?? 100
      })
    }
  }),
  adminVideosCount: t.withAuth({ isPublisher: true }).int({
    args: { where: t.arg({ type: VideosFilter, required: false }) },
    nullable: false,
    resolve: async (_parent, { where }) => {
      const filter = videosFilter(where ?? {})
      return await prisma.video.count({
        where: filter
      })
    }
  }),
  video: t.prismaField({
    type: 'Video',
    nullable: false,
    args: {
      id: t.arg.id({ required: true }),
      idType: t.arg({
        type: IdType,
        defaultValue: IdTypeShape.databaseId
      })
    },
    resolve: async (query, _parent, { id, idType }, context) => {
      try {
        const publishedFilter = {
          published: true,
          availableLanguages: { isEmpty: false }
        }
        let video
        if (idType === IdTypeShape.slug) {
          try {
            video = await prisma.video.findFirstOrThrow({
              ...query,
              where: { variants: { some: { slug: id } }, ...publishedFilter }
            })
          } catch (err) {
            if (
              !(
                err instanceof Prisma.PrismaClientKnownRequestError &&
                err.code === 'P2025'
              )
            ) {
              throw err
            }
            const aliased = await resolveSlugIdThroughAlias(id)
            if (aliased == null) throw err
            video = await prisma.video.findFirstOrThrow({
              ...query,
              where: {
                id: aliased.videoId,
                variants: { some: { slug: aliased.slugId } },
                ...publishedFilter
              }
            })
          }
        } else {
          video = await prisma.video.findUniqueOrThrow({
            ...query,
            where: { id, ...publishedFilter }
          })
        }

        // Check if video viewing is restricted for the current platform
        if (
          isVideoViewRestricted(video.restrictViewPlatforms, context.clientName)
        ) {
          throw new GraphQLError(`Video not found with id ${idType}:${id}`)
        }

        return video
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2025'
        ) {
          throw new GraphQLError(`Video not found with id ${idType}:${id}`)
        }
        throw err
      }
    }
  }),
  videos: t.prismaField({
    type: ['Video'],
    nullable: false,
    args: {
      where: t.arg({ type: VideosFilter, required: false }),
      offset: t.arg.int({ required: false }),
      limit: t.arg.int({ required: false })
    },
    resolve: async (query, _parent, { offset, limit, where }, context) => {
      const filter = videosFilter(where ?? {})

      // Public query: only show published videos with available languages
      filter.published = true
      filter.availableLanguages = { isEmpty: false }

      // Add platform restriction filter if clientName is provided
      if (isValidClientName(context.clientName)) {
        filter.NOT = {
          ...filter.NOT,
          restrictViewPlatforms: {
            has: context.clientName as PrismaPlatform
          }
        }
      }

      return await prisma.video.findMany({
        ...query,
        where: filter,
        skip: offset ?? 0,
        take: limit ?? 100
      })
    }
  }),
  videosCount: t.int({
    args: { where: t.arg({ type: VideosFilter, required: false }) },
    nullable: false,
    resolve: async (_parent, { where }, context) => {
      const filter = videosFilter(where ?? {})

      // Public query: only show published videos with available languages
      filter.published = true
      filter.availableLanguages = { isEmpty: false }

      // Add platform restriction filter if clientName is provided
      if (isValidClientName(context.clientName)) {
        filter.NOT = {
          ...filter.NOT,
          restrictViewPlatforms: {
            has: context.clientName as PrismaPlatform
          }
        }
      }

      return await prisma.video.count({
        where: filter
      })
    }
  })
}))

builder.mutationFields((t) => ({
  videoCreate: t.withAuth({ isPublisher: true }).prismaField({
    type: 'Video',
    nullable: false,
    args: {
      input: t.arg({ type: VideoCreateInput, required: true })
    },
    resolve: async (query, _parent, { input }) => {
      if (!isPublicSlug(input.slug)) {
        throw new Error(
          'Slug must be lowercase, with words separated by hyphens (e.g. "jesus-walks-on-water")'
        )
      }
      // Fast-fail pre-check outside any lock, so an obviously-taken slug
      // doesn't pay for opening a transaction. The authoritative recheck
      // happens under lock just before the write, below.
      await assertSlugNotAliasOfOtherVideo(input.slug, input.id)

      // Handle child relation synchronization if childIds is provided
      let childRelationData = {}
      if (input.childIds && input.childIds.length > 0) {
        // Get all existing video IDs to validate child IDs
        const videos = await prisma.video.findMany({
          select: { id: true }
        })
        const existingVideoIds = new Set(videos.map((video) => video.id))

        // Filter out any child IDs that don't exist
        const validChildIds = (input.childIds || []).filter((id) =>
          existingVideoIds.has(id)
        )

        await assertChildIdsAllowedUnderLabel(input.label, validChildIds)

        // Update the children relation, and store only the IDs that actually
        // resolved so the childIds scalar (sort order) never diverges from
        // the children relation it orders.
        childRelationData = {
          childIds: validChildIds,
          children: {
            connect: validChildIds.map((id) => ({ id }))
          }
        }
      }

      const data = {
        ...input,
        // Set publishedAt to current timestamp if published is true
        publishedAt: input.published ? new Date() : undefined,
        ...childRelationData
      }

      try {
        const video = await prisma.$transaction(async (tx) => {
          await lockVideoSlug(tx, input.slug)
          await assertSlugNotAliasOfOtherVideo(input.slug, input.id, tx)
          return await tx.video.create({
            ...query,
            data
          })
        })
        await enqueueVideoAlgoliaSync(video.id, videoOnlyScope, logger)

        try {
          await videoCacheReset(video.id)
        } catch {}

        return video
      } catch (e) {
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ) {
          // Handle unique constraint violation
          const target = e.meta?.target as string[] | undefined
          // The pg driver adapter omits `target`; its cause names the slug.
          if (
            target?.includes('slug') ||
            (target == null && /slug/i.test(JSON.stringify(e.meta)))
          ) {
            throw new NotUniqueError('Video slug already exists', [
              { path: ['input', 'slug'], value: input.slug ?? '' }
            ])
          }
          if (target?.includes('id')) {
            throw new NotUniqueError('Video ID already exists', [
              { path: ['input', 'id'], value: input.id ?? '' }
            ])
          }
          // If it's not a slug or id constraint, throw a generic unique error
          throw new NotUniqueError(
            'Video with this information already exists',
            [{ path: ['input'], value: 'duplicate' }]
          )
        }
        throw e
      }
    }
  }),
  videoUpdate: t.withAuth({ isPublisher: true }).prismaField({
    type: 'Video',
    nullable: false,
    args: {
      input: t.arg({ type: VideoUpdateInput, required: true })
    },
    resolve: async (query, _parent, { input }) => {
      // Fast-fail pre-check outside any lock, so an obviously-taken slug
      // doesn't pay for opening a transaction. The authoritative recheck
      // happens under lock just before the write, below.
      await assertSlugNotAliasOfOtherVideo(input.slug, input.id)

      // Get current video data to check if published status is changing and to record the previous slug
      const currentVideo =
        input.published !== undefined ||
        input.slug !== undefined ||
        input.restrictTranslations === false ||
        input.gospelStartSeconds !== undefined ||
        input.gospelEndSeconds !== undefined
          ? await prisma.video.findUnique({
              where: { id: input.id },
              select: {
                published: true,
                publishedAt: true,
                slug: true,
                restrictTranslations: true,
                gospelStartSeconds: true,
                gospelEndSeconds: true,
                variants: {
                  where: { published: true },
                  select: { languageId: true }
                }
              }
            })
          : null

      const mediaValidationSeconds = [
        input.gospelStartSeconds,
        input.gospelEndSeconds,
        input.opportunityToRespondEndSeconds
      ]
      if (
        mediaValidationSeconds.some(
          (seconds) => typeof seconds === 'number' && seconds < 0
        )
      ) {
        throw new GraphQLError(
          'Media Validation timestamps must be zero or greater',
          { extensions: { code: 'BAD_USER_INPUT' } }
        )
      }

      const effectiveGospelStart =
        input.gospelStartSeconds !== undefined
          ? input.gospelStartSeconds
          : currentVideo?.gospelStartSeconds
      const effectiveGospelEnd =
        input.gospelEndSeconds !== undefined
          ? input.gospelEndSeconds
          : currentVideo?.gospelEndSeconds
      if (
        effectiveGospelStart != null &&
        effectiveGospelEnd != null &&
        effectiveGospelStart > effectiveGospelEnd
      ) {
        throw new GraphQLError(
          'Gospel end time must not be before gospel start time',
          { extensions: { code: 'BAD_USER_INPUT' } }
        )
      }

      if (
        input.slug != null &&
        input.slug !== currentVideo?.slug &&
        !isPublicSlug(input.slug)
      ) {
        throw new Error(
          'Slug must be lowercase, with words separated by hyphens (e.g. "jesus-walks-on-water")'
        )
      }

      if (
        input.restrictTranslations === false &&
        currentVideo?.restrictTranslations === true
      ) {
        throw new Error(
          'Translation restriction cannot be disabled once enabled'
        )
      }

      // If published is being set to true, we need to check if publishedAt should be set
      let publishedAtUpdate = undefined
      if (input.published === true) {
        // Only set publishedAt if it's not already set
        if (currentVideo?.publishedAt == null) {
          publishedAtUpdate = new Date()
        }
      }

      // Handle child relation synchronization if childIds is being updated
      let childRelationUpdate = {}
      let affectedChildIds: string[] = []
      let addedChildIds: string[] = []
      let nextValidChildIds: string[] | undefined
      if (input.childIds !== undefined) {
        const existingParent = await prisma.video.findUnique({
          where: { id: input.id },
          select: { childIds: true }
        })
        // Get all existing video IDs to validate child IDs
        const videos = await prisma.video.findMany({
          select: { id: true }
        })
        const existingVideoIds = new Set(videos.map((video) => video.id))

        // Filter out any child IDs that don't exist
        const validChildIds = (input.childIds || []).filter((id) =>
          existingVideoIds.has(id)
        )
        if (validChildIds.includes(input.id)) {
          throw new GraphQLError(
            `Video "${input.id}" cannot be a child of itself.`,
            { extensions: { code: 'BAD_USER_INPUT' } }
          )
        }
        // Only children that were added or removed change any parent's
        // languages. Reconciling every child on a reorder or a single add
        // queued one record per published Variant of every child (55k on
        // JFM1), and the sweep works oldest first, so every publish toggle
        // waited behind them for days.
        const previousChildIds = new Set(existingParent?.childIds ?? [])
        const nextChildIds = new Set(validChildIds)
        affectedChildIds = [
          ...[...previousChildIds].filter((id) => !nextChildIds.has(id)),
          ...validChildIds.filter((id) => !previousChildIds.has(id))
        ]

        addedChildIds = validChildIds.filter((id) => !previousChildIds.has(id))
        await assertAddedChildrenAreNotAncestors(input.id, addedChildIds)
        nextValidChildIds = validChildIds

        // Update the children relation, and store only the IDs that
        // actually resolved so the childIds scalar (sort order) never
        // diverges from the children relation it orders.
        childRelationUpdate = {
          childIds: validChildIds,
          children: {
            set: validChildIds.map((id) => ({ id }))
          }
        }
      }

      await assertVideoUpdateLabelsValid({
        videoId: input.id,
        label: input.label,
        childIds:
          nextValidChildIds == null
            ? undefined
            : {
                next: nextValidChildIds,
                added: addedChildIds,
                changed: affectedChildIds.length > 0
              }
      })

      const videoWhere: Prisma.VideoWhereUniqueInput =
        input.restrictTranslations === false
          ? { id: input.id, restrictTranslations: false }
          : { id: input.id }

      let video
      let renamedVariantIds: string[] = []
      let renamedFromSlug: string | undefined
      try {
        const videoUpdateArgs = {
          ...query,
          where: videoWhere,
          data: {
            label: input.label ?? undefined,
            primaryLanguageId: input.primaryLanguageId ?? undefined,
            published: input.published ?? undefined,
            publishedAt: publishedAtUpdate,
            slug: input.slug ?? undefined,
            noIndex: input.noIndex ?? undefined,
            restrictTranslations:
              input.restrictTranslations === true ? true : undefined,
            childIds: input.childIds ?? undefined,
            restrictDownloadPlatforms:
              input.restrictDownloadPlatforms ?? undefined,
            restrictViewPlatforms: input.restrictViewPlatforms ?? undefined,
            gospelPresentation: input.gospelPresentation,
            gospelStartSeconds: input.gospelStartSeconds,
            gospelEndSeconds: input.gospelEndSeconds,
            opportunityToRespond: input.opportunityToRespond,
            opportunityToRespondEndSeconds:
              input.opportunityToRespondEndSeconds,
            biblicallyAccuratePortrayal: input.biblicallyAccuratePortrayal,
            personOfJesusDisplayed: input.personOfJesusDisplayed,
            validationComments: input.validationComments,
            ...childRelationUpdate,
            ...(input.keywordIds
              ? { keywords: { set: input.keywordIds.map((id) => ({ id })) } }
              : {})
          },
          include: {
            ...query.include,
            children: true
          }
        } satisfies Prisma.VideoUpdateArgs

        if (input.slug != null) {
          // Narrowed to a plain `string` so it stays narrowed inside the
          // transaction closure below - `input.slug` itself widens back to
          // `string | null | undefined` across the closure boundary.
          const newSlug = input.slug
          video = await prisma.$transaction(async (tx) => {
            // Serialize concurrent renames of this *same* video before
            // reading anything - see lockVideo's doc comment for why the
            // slug-value lock below can't do this on its own.
            await lockVideo(tx, input.id)

            // Re-read the slug fresh, now that the lock above guarantees no
            // concurrent rename of this video can still be in flight -
            // rather than trusting the `currentVideo` snapshot taken before
            // any lock was held. Whether a rename is even needed is also
            // decided from this fresh read, not from `currentVideo?.slug`:
            // that snapshot is taken before any lock is held, so a
            // concurrent rename could land between the snapshot and this
            // transaction and make the snapshot stale, which previously let
            // this call fall through to the unlocked `prisma.video.update`
            // branch below with its own `input.slug` still writing
            // `Video.slug` directly - no lock, no alias bookkeeping, no
            // recheck (see PR #9978 review thread).
            const fresh = await tx.video.findUnique({
              where: { id: input.id },
              select: { slug: true }
            })
            const lockKeys = Array.from(
              new Set(compact([newSlug, fresh?.slug]))
            ).sort()
            for (const slug of lockKeys) {
              await lockVideoSlug(tx, slug)
            }
            // After the slug locks, before any variant row: variant writers take
            // the slug lock first, then Postgres locks the Video row for the FK.
            await tx.$executeRaw`SELECT id FROM "Video" WHERE id = ${input.id} FOR UPDATE`
            await assertSlugNotAliasOfOtherVideo(newSlug, input.id, tx)

            const previousSlug = fresh?.slug
            if (previousSlug != null && newSlug !== previousSlug) {
              // VideoVariant.slug is `${video.slug}/${languageSlug}`, set once at
              // variant-creation time and never recomputed from the parent. Renaming
              // the video must resync every variant's slug prefix so the new slug is
              // actually reachable through the variant-based idType:slug lookup.
              //
              // Read after the slug locks above, not before: a
              // videoVariantCreate/Update racing on the same video-slug
              // prefix only takes lockVideoSlug, not lockVideo, so a variant
              // committed between an earlier read and this lock would
              // otherwise be missed here and left pointing at the
              // now-retired prefix (see PR #9978 review thread).
              // One statement, not one per variant: a video can have thousands
              // of variants, and per-row round trips overrun the interactive
              // transaction's timeout. Raw SQL skips @updatedAt, so set it
              // here for consumers that sync incrementally.
              //
              // `share` is `${WATCH_PAGE_BASE_URL}${variant.slug}` (see
              // videoVariantUpload/service.ts) and is served to clients as
              // the canonical share URL, so it is rewritten alongside `slug`.
              // Only the trailing `/<old variant slug>` path segment is
              // replaced (the SET expressions read the pre-update "slug"), so
              // a share URL that was customised away from that shape is left
              // untouched.
              const variantPrefix = `${previousSlug}/`
              const renamedVariants = await tx.$queryRaw<Array<{ id: string }>>`
                UPDATE "VideoVariant"
                SET "slug" = ${newSlug}::text || substr("slug", char_length(${previousSlug}::text) + 1),
                    "share" = CASE
                      WHEN right("share", char_length("slug") + 1) = '/' || "slug"
                      THEN left("share", char_length("share") - char_length("slug"))
                        || ${newSlug}::text
                        || substr("slug", char_length(${previousSlug}::text) + 1)
                      ELSE "share"
                    END,
                    "updatedAt" = ${new Date()}
                WHERE "videoId" = ${input.id}
                  AND starts_with("slug", ${variantPrefix}::text)
                RETURNING "id"
              `
              renamedVariantIds = renamedVariants.map((variant) => variant.id)
              renamedFromSlug = previousSlug
              await tx.videoSlug.create({
                data: { value: previousSlug, videoId: input.id }
              })
              await tx.videoSlug.deleteMany({
                where: { value: newSlug, videoId: input.id }
              })
            }
            return await tx.video.update(videoUpdateArgs)
          })
        } else {
          video = await prisma.video.update(videoUpdateArgs)
        }
      } catch (e) {
        if (
          input.restrictTranslations === false &&
          currentVideo?.restrictTranslations === false &&
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2025'
        ) {
          throw new Error(
            'Translation restriction cannot be disabled once enabled',
            { cause: e }
          )
        }
        // The bulk variant rename is raw SQL, which reports a unique violation
        // as P2010 wrapping Postgres 23505 instead of P2002.
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2010' &&
          (e.meta?.driverAdapterError as { cause?: { originalCode?: string } })
            ?.cause?.originalCode === '23505'
        ) {
          throw new NotUniqueError('Video slug already exists', [
            { path: ['input', 'slug'], value: input.slug ?? '' }
          ])
        }
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ) {
          // This transaction only ever writes slug-related uniques:
          // VideoSlug.value, VideoVariant.slug, and Video.slug - Postgres
          // reports the bare column name, so VideoSlug's is 'value', not
          // 'slug'. Missing target info is treated as slug-related too, to
          // keep matching the pre-check's "Video slug already exists" rather
          // than regressing to a raw 500 for an unmapped P2002.
          const target = e.meta?.target as string[] | undefined
          const isSlugConstraint =
            target == null ||
            target.some((field) => field === 'slug' || field === 'value')
          if (isSlugConstraint) {
            throw new NotUniqueError('Video slug already exists', [
              { path: ['input', 'slug'], value: input.slug ?? '' }
            ])
          }
          throw new NotUniqueError(
            'Video with this information already exists',
            [{ path: ['input'], value: 'duplicate' }]
          )
        }
        throw e
      }

      // This fires reconciliation for every child added to OR removed from
      // childIds. reconcileParentVariants only ever ADDS a language to the
      // parent's availableLanguages (never removes one) — but availableLanguages
      // correctness after removal doesn't depend on that: the explicit
      // recompute + cascade below fully recalculates this container from its
      // current source data regardless of what reconciliation does.
      if (input.childIds !== undefined && affectedChildIds.length > 0) {
        const affectedVariants =
          (await prisma.videoVariant.findMany({
            where: {
              videoId: { in: affectedChildIds },
              published: true
            },
            select: {
              id: true,
              videoId: true,
              languageId: true,
              edition: true
            }
          })) ?? []
        for (const variant of affectedVariants) {
          try {
            await requestVideoVariantReconciliation({
              videoVariantId: variant.id,
              videoId: variant.videoId,
              languageId: variant.languageId,
              edition: variant.edition,
              published: true,
              reason: 'video-relationship-change'
            })
          } catch (error) {
            console.error('Video variant reconciliation request error:', error)
          }
        }
      }

      // The children relation was just severed/extended above. Recompute
      // this container's own availableLanguages from its current source
      // data (own published variants ∪ live children's current values)
      // rather than incrementally patching the old value — this is what
      // makes removal symmetric with addition: a language uniquely provided
      // by a just-removed child is dropped here, not left stale because the
      // old parent is no longer reachable through the severed relation. If
      // that recompute actually changed this container's value, cascade the
      // change upward through its own parents to the root of the container
      // hierarchy.
      let languageSyncFailed = false
      // `video` was loaded before this recompute, so a client selecting
      // `availableLanguages` would otherwise get the pre-change list.
      let recomputedLanguages: string[] | undefined
      if (input.childIds !== undefined) {
        try {
          const { before, after } = await updateVideoAvailableLanguages(
            video.id,
            { skipCache: true, skipAlgolia: true }
          )
          recomputedLanguages = after
          if (!sameLanguageSet(before, after)) {
            await updateParentCollectionLanguages(video.id)
          }
        } catch (error) {
          logger.error(
            { error, videoId: video.id },
            'availableLanguages recompute error'
          )
          // The children relation is already updated, so the stored value is
          // stale until this recompute succeeds. Remember the failure and
          // report it once the rest of the mutation has run: throwing here
          // would skip the parent-variant, Algolia and cache work below for
          // an update that has already committed, and a retry would not
          // redo it (the published flag no longer differs).
          languageSyncFailed = true
        }
      }

      // Handle parent variant changes if video published status changed
      const publishedChanged =
        currentVideo != null &&
        input.published !== undefined &&
        currentVideo.published !== input.published

      const publishedVariants = currentVideo?.variants ?? []

      if (publishedChanged && publishedVariants.length > 0) {
        try {
          for (const variant of publishedVariants) {
            if (input.published) {
              // Video was unpublished and is now published - create parent variants for all published variants
              await handleParentVariantCreation(input.id, variant.languageId)
            } else {
              // Video was published and is now unpublished - cleanup parent variants for all variants
              await handleParentVariantCleanup(input.id, variant.languageId)
            }
          }
        } catch (error) {
          console.error('Parent variant video update error:', error)
        }
      }

      // Ancestors derive from their children, so tell incremental consumers
      // that they changed too.
      if (affectedChildIds.length > 0 || publishedChanged) {
        try {
          await bumpVideoAndAncestorsUpdatedAt([video.id])
        } catch (error) {
          logger.error({ error, videoId: video.id }, 'updatedAt bump error')
        }
      }

      // label/childIds/restrictViewPlatforms are embedded in every variant's
      // Algolia record (see buildVideoVariantAlgoliaObject), so changing any
      // of them requires re-indexing all of this video's variants.
      const variantEmbeddedFieldsChanged =
        input.label !== undefined ||
        input.childIds !== undefined ||
        input.restrictViewPlatforms !== undefined

      await enqueueVideoAlgoliaSync(
        video.id,
        {
          syncVideoRecord: true,
          syncAllVariants: variantEmbeddedFieldsChanged,
          syncPublishedFlag: publishedChanged,
          dirtyVariantIds: renamedVariantIds,
          deletedVariantIds: []
        },
        logger
      )

      // A child's publish state isn't embedded in its own variant records,
      // but it changes whether the child shows up under its parent
      // collection/series - re-sync the parent(s) too so the series-level
      // page and episode navigation reflect the newly published child.
      if (publishedChanged) {
        const parentIds = await findContainerParentIds(video.id)
        await Promise.all(
          parentIds.map((parentId) =>
            enqueueVideoAlgoliaSync(parentId, videoOnlyScope, logger)
          )
        )
      }

      try {
        await videoCacheReset(video.id, renamedFromSlug)
      } catch {}

      if (languageSyncFailed) {
        throw new GraphQLError(
          `Video ${video.id} was updated but its availableLanguages could not be recomputed; retry the update`
        )
      }

      return recomputedLanguages != null
        ? { ...video, availableLanguages: recomputedLanguages }
        : video
    }
  }),
  videoDelete: t.withAuth({ isPublisher: true }).prismaField({
    type: 'Video',
    nullable: false,
    args: {
      id: t.arg.id({ required: true })
    },
    resolve: async (query, _parent, { id }) => {
      // First, get the video to check if it has ever been published
      const video = await prisma.video.findUnique({
        where: { id },
        select: {
          id: true,
          published: true,
          publishedAt: true,
          // Read before the delete severs the relation.
          parents: { select: { id: true } },
          // Get data for cleanup that won't cascade automatically
          variants: {
            select: {
              id: true,
              muxVideoId: true,
              muxVideo: {
                select: {
                  assetId: true
                }
              }
            }
          },
          cloudflareAssets: {
            select: {
              id: true,
              fileName: true
            }
          }
        }
      })

      if (video == null) {
        throw new GraphQLError(`Video with id ${id} not found`)
      }

      // Only allow deletion of videos that have never been published (publishedAt is null)
      if (video.publishedAt != null) {
        throw new GraphQLError(
          'Cannot delete videos that have been published. Only draft videos that have never been published can be deleted.'
        )
      }

      // Clean up assets that won't cascade automatically

      // 1. Delete CloudflareR2 assets (these don't cascade)
      for (const asset of video.cloudflareAssets) {
        try {
          // Delete the actual file from Cloudflare R2 storage
          if (asset.fileName != null) {
            await deleteR2File(asset.fileName)
          }

          // Delete the database record
          await prisma.cloudflareR2.delete({
            where: { id: asset.id }
          })
        } catch (error) {
          // Log error but continue with other deletions
          console.error(`Failed to delete R2 asset ${asset.id}:`, error)
        }
      }

      // 2. Clean up Mux assets (these don't cascade and need external API calls)
      for (const variant of video.variants) {
        if (variant.muxVideoId != null && variant.muxVideo?.assetId != null) {
          try {
            // Delete from Mux service first
            await deleteVideo(variant.muxVideo.assetId, false)

            // Delete from our database
            await prisma.muxVideo.delete({
              where: { id: variant.muxVideoId }
            })
          } catch (error) {
            // Log error but continue with deletion
            console.error(
              `Failed to delete Mux video ${variant.muxVideoId}:`,
              error
            )
          }
        }
      }

      // 3. Delete BibleCitations manually (these don't cascade)
      await prisma.bibleCitation.deleteMany({
        where: { videoId: id }
      })

      // 4. Delete the video (this will cascade delete most related records automatically)
      const deletedVideo = await prisma.video.delete({
        ...query,
        where: { id }
      })

      try {
        await bumpVideoAndAncestorsUpdatedAt(
          video.parents?.map((parent) => parent.id) ?? []
        )
      } catch (error) {
        logger.error({ error, videoId: id }, 'updatedAt bump error')
      }

      // Deleting the video cascades its variants away in the DB, but their
      // Algolia records are not cascaded — name them explicitly so the sync
      // removes them too, rather than leaving orphans in the variants index
      // that Watch search still returns.
      await enqueueVideoAlgoliaSync(
        id,
        {
          ...videoOnlyScope,
          deletedVariantIds: video.variants.map((variant) => variant.id)
        },
        logger
      )

      try {
        await videoCacheReset(id)
      } catch (error) {
        console.error('Cache reset error:', error)
      }

      return deletedVideo
    }
  }),
  fixVideoLanguages: t.withAuth({ isPublisher: true }).field({
    type: 'Boolean',
    nullable: false,
    args: {
      videoId: t.arg.id({ required: true })
    },
    resolve: async (_parent, { videoId }) => {
      // Verify video exists
      const video = await prisma.video.findUnique({
        where: { id: videoId },
        select: { id: true }
      })

      if (video == null) {
        throw new GraphQLError(`Video with id ${videoId} not found`)
      }

      // Use shared helper to recalculate and update availableLanguages, then
      // cascade the recomputed value all the way to the root of the
      // container hierarchy - a single-hop update here would leave a
      // grandparent (or higher) stuck on a stale value.
      try {
        await updateVideoAvailableLanguages(videoId)
        await updateParentCollectionLanguages(videoId)
      } catch (error) {
        logger.error({ error, videoId }, 'availableLanguages recompute error')
        // This mutation exists to repair availableLanguages, so a failed
        // repair must not report success.
        throw new GraphQLError(
          `Could not recompute availableLanguages for video ${videoId}`
        )
      }

      return true
    }
  })
}))
