import compact from 'lodash/compact'

import { Platform, prisma } from '@core/prisma/media/client'
import type {
  VideoVariant as PrismaVideoVariant,
  VideoLabel
} from '@core/prisma/media/client'

import { createConcurrencyLimiter } from '../../lib/concurrencyLimiter'
import { ensureLanguageHasVideosTrue } from '../../lib/languages/ensureLanguageHasVideos'
import { notifyMediaSlackOfOperationFailure } from '../../lib/slack'
import {
  videoCacheReset,
  videoVariantCacheReset
} from '../../lib/videoCacheReset'
import { enqueueVideoAlgoliaSync } from '../../workers/videoAlgoliaSync'
import { builder, toPrismaDateTimeFilter } from '../builder'
import { deleteR2File } from '../cloudflare/r2/asset'
import { Language } from '../language'
import { logger } from '../logger'
import { deleteVideo } from '../mux/video/service'
import {
  CONTAINER_VIDEO_LABELS,
  findContainerParentIds,
  updateParentCollectionLanguages,
  withAvailableLanguagesRecompute
} from '../video/lib/updateAvailableLanguages'
import { assertVariantWriteAllowedForContainer } from '../video/lib/videoLabelRules/videoLabelRules'
import {
  assertSlugNotAliasOfOtherVideo,
  assertSlugPrefixOwnedByVideo,
  lockVideoAndReadSlug,
  lockVideoSlug
} from '../video/lib/videoSlug'
import { VideoSubtitle } from '../video/videoSubtitle'
import { applyVariantPublication } from '../videoVariantReconciliation/applyVariantPublication'
import { syncParentLanguage } from '../videoVariantReconciliation/reconcileParentVariants'
import { requestVideoVariantReconciliation } from '../videoVariantReconciliation/requestVideoVariantReconciliation'
import { videoVariantAwaitsMux } from '../videoVariantReconciliation/videoVariantHasUsableMedia'

import { canHavePlaceholderVariant } from './canHavePlaceholderVariant'
import { VideoVariantCreateInput } from './inputs/videoVariantCreate'
import { VideoVariantFilter } from './inputs/videoVariantFilter'
import { VideoVariantUpdateInput } from './inputs/videoVariantUpdate'
import { VideoVariantDownload } from './videoVariantDownload'

// Helper function to validate and extract language slug from a variant slug
function extractLanguageSlugFromVariantSlug(
  variantSlug: string
): string | null {
  if (!variantSlug || typeof variantSlug !== 'string') {
    return null
  }

  const lastSlashIndex = variantSlug.lastIndexOf('/')
  if (lastSlashIndex === -1 || lastSlashIndex === variantSlug.length - 1) {
    // No slash found or slash is the last character
    return null
  }

  const extractedSlug = variantSlug.substring(lastSlashIndex + 1)

  // Validate that the extracted slug is not empty and contains valid slug characters
  if (!extractedSlug || !/^[a-z0-9-_]+$/i.test(extractedSlug)) {
    return null
  }

  return extractedSlug
}

// A VideoVariant slug is `<videoSlug>/<languageSlug>`. The video-slug prefix
// is what the VideoSlug alias table reserves on rename, so create/update must
// check this prefix - not the full variant slug - against that table.
function extractVideoSlugPrefixFromVariantSlug(
  variantSlug: string
): string | null {
  const lastSlashIndex = variantSlug.lastIndexOf('/')
  if (lastSlashIndex <= 0) return null
  return variantSlug.slice(0, lastSlashIndex)
}

// Helper function to create empty video variant for parent video
export async function createEmptyParentVariant(
  parentVideoId: string,
  languageId: string,
  languageSlug?: string
) {
  // Check if parent variant already exists for this language
  const existingVariant = await prisma.videoVariant.findFirst({
    where: {
      videoId: parentVideoId,
      languageId: languageId
    }
  })

  if (existingVariant) {
    return existingVariant
  }

  // Get parent video info and language slug in one query if not provided
  const [parentVideo, existingVariantWithLanguage] = await Promise.all([
    prisma.video.findUnique({
      where: { id: parentVideoId },
      select: { slug: true, label: true }
    }),
    languageSlug
      ? null
      : prisma.videoVariant.findFirst({
          where: { languageId: languageId },
          select: { slug: true }
        })
  ])

  if (!parentVideo) {
    throw new Error(`Parent video with id ${parentVideoId} not found`)
  }

  // Only pure containers get placeholder variants (see
  // canHavePlaceholderVariant): guard here too, so the rule does not depend
  // on every caller filtering first.
  if (!canHavePlaceholderVariant(parentVideo.label)) {
    throw new Error(
      `Parent video ${parentVideoId} (${parentVideo.label}) cannot have a placeholder variant`
    )
  }

  // Use provided languageSlug or extract from existing variant with validation
  let resolvedLanguageSlug: string
  if (languageSlug) {
    resolvedLanguageSlug = languageSlug
  } else if (existingVariantWithLanguage?.slug) {
    // Safely extract language slug from existing variant slug
    const extractedSlug = extractLanguageSlugFromVariantSlug(
      existingVariantWithLanguage.slug
    )
    if (!extractedSlug) {
      throw new Error(
        `Invalid slug format in existing variant: ${existingVariantWithLanguage.slug}. Cannot extract language slug.`
      )
    }
    resolvedLanguageSlug = extractedSlug
  } else {
    throw new Error(
      `Cannot determine language slug for languageId: ${languageId}. No existing variant found and no languageSlug provided.`
    )
  }

  // Create the empty placeholder variant for the parent video and let the
  // shared recompute engine derive availableLanguages from current source
  // data (the parent's own published variants union its children's current
  // values) rather than hand-rolling the union here. Both happen in one
  // transaction: a recompute that throws must not leave the variant row
  // committed with the parent's availableLanguages stale and no retry.
  const { value: newVariant } = await withAvailableLanguagesRecompute(
    parentVideoId,
    async (tx) => {
      const parentSlug = await lockVideoAndReadSlug(tx, parentVideoId)
      return await tx.videoVariant.create({
        data: {
          id: `${languageId}_${parentVideoId}`,
          videoId: parentVideoId,
          edition: 'base',
          languageId: languageId,
          slug: `${parentSlug}/${resolvedLanguageSlug}`,
          hls: '',
          dash: '',
          share: '',
          downloadable: false,
          published: true,
          duration: 0,
          lengthInMilliseconds: 0
        }
      })
    }
  )

  // Not every caller of handleParentVariantCreation cascades further up the
  // container hierarchy itself (e.g. a video's own publish-status toggle in
  // video.ts does not), so cascade from here to keep grandparents in sync
  // regardless of caller. The variant and the parent's own recompute already
  // committed above, so a cascade failure here must not make this function -
  // and by extension variant creation - appear to have failed.
  // Always cascade here, even when the recompute left the parent's own value
  // unchanged: handleParentVariantCreation may already have written the
  // language onto the parent (syncParentLanguage), and if that call's own
  // cascade failed, this is the only place left that repairs the ancestors.
  try {
    await updateParentCollectionLanguages(parentVideoId)
  } catch (error) {
    logger.error(
      { error, parentVideoId, languageId },
      'availableLanguages cascade failed after parent variant create'
    )
  }

  return newVariant
}

type ParentVideoForCascade = {
  id: string
  label: VideoLabel
  availableLanguages: string[]
}

// Runs one unit of parent work; the batched path passes a concurrency limiter.
type RunParentTask = <T>(task: () => Promise<T>) => Promise<T>

const runParentTaskImmediately: RunParentTask = async (task) => await task()

// A child Video's published Variant cascades its language to the child's
// parents only when the child itself is published and is not a feature film.
// Shared by handleParentVariantCreation and its batched form so the two
// cannot drift.
function canCascadeLanguageToParents(video: {
  label: VideoLabel
  published: boolean
}): boolean {
  return video.published && video.label !== 'featureFilm'
}

// Cascades one language from a published child Variant to the child's parent
// Videos: syncs it onto every parent that doesn't list it yet, then creates
// the empty placeholder Variant on each container parent. Each database step
// goes through `runParentTask`, so a caller can bound how many run at once.
async function cascadeLanguageToParents(
  parentVideos: ParentVideoForCascade[],
  languageId: string,
  runParentTask: RunParentTask = runParentTaskImmediately
): Promise<void> {
  const containerParents = parentVideos.filter((parent) =>
    canHavePlaceholderVariant(parent.label)
  )

  // Cascade the new language to every parent that doesn't list it yet --
  // including featureFilm parents, which aggregate their segments' languages
  // but (unlike collection/series) never get a placeholder Variant -- so
  // availableLanguages stays correct even when no parent is eligible for one.
  // A parent that already lists the language is skipped: syncParentLanguage
  // is an UPDATE, a recompute of every container above it (queuing Algolia)
  // and a cache revalidation, none of which change anything for it.
  const parentsMissingLanguage = parentVideos.filter(
    (parent) => !parent.availableLanguages.includes(languageId)
  )
  await Promise.allSettled(
    parentsMissingLanguage.map(async (parent) => {
      try {
        await runParentTask(
          async () => await syncParentLanguage(parent.id, languageId)
        )
      } catch (error) {
        logger.error(
          { error, parentId: parent.id },
          'Failed to cascade language to parent'
        )
      }
    })
  )

  if (containerParents.length === 0) {
    return
  }

  // Get language slug once for all parent variants
  const existingVariantWithLanguage = await runParentTask(
    async () =>
      await prisma.videoVariant.findFirst({
        where: { languageId: languageId },
        select: { slug: true }
      })
  )

  // Safely extract language slug from existing variant with validation
  let languageSlug: string
  if (existingVariantWithLanguage?.slug) {
    const extractedSlug = extractLanguageSlugFromVariantSlug(
      existingVariantWithLanguage.slug
    )
    if (!extractedSlug) {
      throw new Error(
        `Invalid slug format in existing variant: ${existingVariantWithLanguage.slug}. Cannot extract language slug.`
      )
    }
    languageSlug = extractedSlug
  } else {
    throw new Error(
      `Cannot determine language slug for languageId: ${languageId}. No existing variant found.`
    )
  }

  // Create empty variants for all parent videos in parallel
  const promises = containerParents.map((parent) =>
    runParentTask(
      async () =>
        await createEmptyParentVariant(parent.id, languageId, languageSlug)
    ).catch((error) => {
      logger.error(
        { error, parentId: parent.id, languageId },
        'Failed to create empty variant for parent'
      )
    })
  )

  await Promise.allSettled(promises)
}

export type ParentVariantCreationFailure = {
  // The first child Video found carrying the language -- not a parent.
  childVideoId: string
  languageId: string
  error: unknown
}

// Cap on parent database steps in flight at once: each language sync (an
// UPDATE, a recompute of the containers above the parent and a cache
// revalidation), slug lookup or placeholder write. A bulk publish can carry
// hundreds of languages across several parents, so it must not take the whole
// Prisma connection pool.
const PARENT_VARIANT_CREATION_CONCURRENCY = 5

type LanguageCascade = {
  childVideoId: string
  parentsById: Map<string, ParentVideoForCascade>
}

// Batched handleParentVariantCreation for every published Variant of the
// given child Videos, applying the same per-child guards.
//
// Calling handleParentVariantCreation once per child Variant repeats the
// parent work for every child sharing a parent and language: each call reads
// the parents' availableLanguages before any other call writes, so in a bulk
// publish into a new language every call sees it missing and each one runs
// the sync. Here each (parent, language) pair is cascaded exactly once, with
// at most PARENT_VARIANT_CREATION_CONCURRENCY parent steps running at a time.
//
// A failing language does not stop the others: it is returned, attributed to
// the first child Video that carried it, for the caller to log. Only a failure
// of the initial bulk reads rejects.
export async function handleParentVariantCreationForChildren(
  childVideoIds: string[]
): Promise<ParentVariantCreationFailure[]> {
  if (childVideoIds.length === 0) return []

  const [childVideos, parentVideos, childVariants] = await Promise.all([
    prisma.video.findMany({
      where: { id: { in: childVideoIds } },
      select: { id: true, label: true, published: true }
    }),
    // Reads the live `children` relation, not the hand-maintained `childIds`
    // scalar array, so a child linked to its parent only through the
    // relation is still found -- matching handleParentVariantCreation's
    // single-child lookup below.
    prisma.video.findMany({
      where: {
        children: { some: { id: { in: childVideoIds } } },
        label: { in: CONTAINER_VIDEO_LABELS }
      },
      select: {
        id: true,
        label: true,
        availableLanguages: true,
        children: { where: { id: { in: childVideoIds } }, select: { id: true } }
      }
    }),
    // The published filter is handleParentVariantCreation's
    // published-Variant guard.
    prisma.videoVariant.findMany({
      where: { videoId: { in: childVideoIds }, published: true },
      select: { videoId: true, languageId: true }
    })
  ])

  const eligibleChildIds = new Set(
    childVideos.filter(canCascadeLanguageToParents).map((video) => video.id)
  )

  const parentsByChildId = new Map<string, ParentVideoForCascade[]>()
  for (const parent of parentVideos) {
    for (const { id: childId } of parent.children) {
      if (!eligibleChildIds.has(childId)) continue
      const parents = parentsByChildId.get(childId) ?? []
      parents.push(parent)
      parentsByChildId.set(childId, parents)
    }
  }

  const cascadesByLanguageId = new Map<string, LanguageCascade>()
  for (const { videoId, languageId } of childVariants) {
    const parents = parentsByChildId.get(videoId)
    if (parents == null) continue

    const cascade = cascadesByLanguageId.get(languageId) ?? {
      childVideoId: videoId,
      parentsById: new Map<string, ParentVideoForCascade>()
    }
    for (const parent of parents) cascade.parentsById.set(parent.id, parent)
    cascadesByLanguageId.set(languageId, cascade)
  }

  // The limiter wraps each parent step, not each language: a language's
  // steps are awaited outside it, so no slot is ever held while waiting on
  // another slot.
  const runParentTask = createConcurrencyLimiter(
    PARENT_VARIANT_CREATION_CONCURRENCY
  )
  const failures: ParentVariantCreationFailure[] = []
  await Promise.all(
    Array.from(
      cascadesByLanguageId,
      async ([languageId, { childVideoId, parentsById }]) => {
        try {
          await cascadeLanguageToParents(
            Array.from(parentsById.values()),
            languageId,
            runParentTask
          )
        } catch (error) {
          failures.push({ childVideoId, languageId, error })
        }
      }
    )
  )

  return failures
}

// Helper function to handle parent variant creation for child videos
export async function handleParentVariantCreation(
  videoId: string,
  languageId: string
) {
  // Get the video info (label + published status) and find parent videos in parallel
  const [video, parentVideos, childVariant] = await Promise.all([
    prisma.video.findUnique({
      where: { id: videoId },
      select: { label: true, published: true }
    }),
    prisma.video.findMany({
      where: {
        children: { some: { id: videoId } },
        label: { in: CONTAINER_VIDEO_LABELS }
      },
      select: { id: true, label: true, availableLanguages: true }
    }),
    prisma.videoVariant.findFirst({
      where: {
        videoId: videoId,
        languageId: languageId
      },
      select: { published: true }
    })
  ])

  // Only create parent variants if:
  // 1. Video exists and is not a feature film
  // 2. Video is published
  // 3. Video variant is published
  // 4. Video has parent videos
  if (
    !video ||
    !canCascadeLanguageToParents(video) ||
    !childVariant?.published ||
    parentVideos.length === 0
  ) {
    return
  }

  await cascadeLanguageToParents(parentVideos, languageId)
}

// Helper function to handle parent variant cleanup for child videos
export async function handleParentVariantCleanup(
  videoId: string,
  languageId: string
) {
  // Get the video label and find parent videos in parallel
  const [video, parentIds] = await Promise.all([
    prisma.video.findUnique({
      where: { id: videoId },
      select: { label: true }
    }),
    findContainerParentIds(videoId)
  ])

  if (!video || video.label === 'featureFilm' || parentIds.length === 0) {
    return
  }

  // Check and remove empty variants for all parent videos in parallel
  const promises = parentIds.map((parentId) =>
    checkAndRemoveEmptyParentVariant(parentId, languageId).catch((error) => {
      logger.error(
        { error, parentId, languageId },
        'Failed to cleanup empty variant for parent'
      )
    })
  )

  await Promise.allSettled(promises)
}

// Updated helper function to check if empty parent variant should be removed
async function checkAndRemoveEmptyParentVariant(
  parentVideoId: string,
  languageId: string
) {
  // Get the parent video's live children via the same relation the rest of
  // the cascade uses, not the hand-maintained childIds scalar array.
  const parentVideo = await prisma.video.findUnique({
    where: { id: parentVideoId },
    select: {
      availableLanguages: true,
      children: { select: { id: true } }
    }
  })

  if (!parentVideo || parentVideo.children.length === 0) {
    return
  }

  const childVideoIds = parentVideo.children.map((child) => child.id)

  // Check if any child videos still have PUBLISHED variants in this language and get the parent variant
  const [publishedChildVariantsCount, parentVariant] = await Promise.all([
    prisma.videoVariant.count({
      where: {
        videoId: { in: childVideoIds },
        languageId: languageId,
        published: true,
        video: {
          published: true
        }
      }
    }),
    prisma.videoVariant.findFirst({
      where: {
        videoId: parentVideoId,
        languageId: languageId,
        // Only remove truly empty variants (no video content)
        AND: [{ hls: '' }, { muxVideoId: null }]
      }
    })
  ])

  // Other published children still carry this language: the parent keeps it.
  if (publishedChildVariantsCount > 0) return

  // No published child variants remain in this language. A parent with an
  // empty placeholder loses it; a parent without one (a featureFilm never has
  // one) still lists the language only because of its segments, so it must
  // come off too, or Arclight and Algolia keep advertising a language with
  // nothing behind it.
  if (
    parentVariant == null &&
    !parentVideo.availableLanguages.includes(languageId)
  ) {
    return
  }

  // Delete the placeholder (when there is one) and recompute the parent's
  // availableLanguages in one transaction, so the two commit or roll back
  // together. The recompute reads current source data, so it keeps the
  // language when the parent has a published Variant of its own in it.
  const { changed } = await withAvailableLanguagesRecompute(
    parentVideoId,
    async (tx) => {
      if (parentVariant != null) {
        await tx.videoVariant.delete({ where: { id: parentVariant.id } })
      }
    }
  )

  // Not every caller cascades further up the container hierarchy itself, so
  // cascade from here to keep grandparents in sync. The delete and the
  // parent's own recompute already committed above, so a cascade failure
  // must not make the cleanup - which already succeeded - appear to have
  // failed.
  try {
    if (changed) await updateParentCollectionLanguages(parentVideoId)
  } catch (error) {
    logger.error(
      { error, parentVideoId, languageId },
      'availableLanguages cascade failed after parent variant cleanup'
    )
  }
}

export const VideoVariant = builder.prismaObject('VideoVariant', {
  fields: (t) => ({
    id: t.exposeID('id', { nullable: false }),
    updatedAt: t.expose('updatedAt', { type: 'DateTime', nullable: false }),
    asset: t
      .withAuth({ isPublisher: true })
      .relation('asset', { nullable: true, description: 'master video file' }),
    videoId: t.exposeID('videoId'),
    hls: t.exposeString('hls'),
    dash: t.exposeString('dash'),
    share: t.exposeString('share'),
    downloadable: t.exposeBoolean('downloadable', { nullable: false }),
    downloads: t.field({
      type: [VideoVariantDownload],
      nullable: false,
      // parent is any due to nested types not being passed in relation context
      select: () => ({
        video: {
          select: {
            restrictDownloadPlatforms: true
          }
        },
        downloads: true
      }),
      resolve: async (videoVariant, _args, context) => {
        if (
          context.clientName != null &&
          videoVariant.video?.restrictDownloadPlatforms.includes(
            context.clientName as Platform
          )
        ) {
          return []
        }
        return videoVariant.downloads
      }
    }),
    duration: t.int({
      nullable: false,
      resolve: ({ duration }) => duration ?? 0
    }),
    lengthInMilliseconds: t.int({
      nullable: false,
      resolve: ({ lengthInMilliseconds }) => lengthInMilliseconds ?? 0
    }),
    language: t.field({
      type: Language,
      nullable: false,
      resolve: ({ languageId: id }) => ({ id })
    }),
    muxVideo: t.relation('muxVideo', { nullable: true }),
    brightcoveId: t.exposeString('brightcoveId', { nullable: true }),
    published: t.exposeBoolean('published', { nullable: false }),
    videoEdition: t.relation('videoEdition', { nullable: false }),
    subtitle: t.field({
      type: [VideoSubtitle],
      nullable: false,
      args: {
        languageId: t.arg.id({ required: false }),
        primary: t.arg.boolean({ required: false })
      },
      select: ({ languageId, primary }) => ({
        videoEdition: {
          include: {
            videoSubtitles: {
              where:
                primary != null || languageId != null
                  ? {
                      OR: compact([
                        primary != null ? { primary } : undefined,
                        languageId != null ? { languageId } : undefined
                      ])
                    }
                  : {}
            }
          }
        },
        orderBy: { primary: 'desc' }
      }),
      resolve: (videoVariant) => videoVariant.videoEdition.videoSubtitles
    }),
    subtitleCount: t.int({
      nullable: false,
      select: () => ({
        videoEdition: {
          include: {
            _count: {
              select: {
                videoSubtitles: true
              }
            }
          }
        }
      }),
      // any because of nested types not being passed in relation context
      resolve: (videoVariant: any) =>
        videoVariant.videoEdition._count.videoSubtitles
    }),
    slug: t.exposeString('slug', {
      nullable: false,
      description: 'slug is a permanent link to the video variant.'
    }),
    version: t.withAuth({ isPublisher: true }).exposeInt('version', {
      nullable: false,
      description: 'version control for master video file'
    }),
    video: t.relation('video'),
    reconciliation: t
      .withAuth({ isPublisher: true })
      .relation('reconciliation', { nullable: true })
  })
})

builder.queryFields((t) => ({
  videoVariant: t.prismaField({
    type: 'VideoVariant',
    nullable: false,
    args: {
      id: t.arg.id({ required: true })
    },
    resolve: async (query, _parent, { id }) => {
      const videoVariant = await prisma.videoVariant.findUnique({
        ...query,
        where: { id }
      })
      if (videoVariant == null)
        throw new Error(`VideoVariant with id ${id} not found`)
      return videoVariant
    }
  }),
  videoVariants: t.prismaField({
    type: ['VideoVariant'],
    nullable: false,
    args: {
      input: t.arg({ type: VideoVariantFilter, required: false }),
      offset: t.arg.int({ required: false }),
      limit: t.arg.int({ required: false })
    },
    resolve: async (query, _parent, { input, offset, limit }) =>
      await prisma.videoVariant.findMany({
        ...query,
        where: {
          published: input?.onlyPublished === false ? undefined : true,
          languageId: input?.languageId ?? undefined,
          updatedAt: toPrismaDateTimeFilter(input?.updatedAt)
        },
        skip: offset ?? undefined,
        take: limit ?? undefined
      })
  }),
  videoVariantsCount: t.int({
    nullable: false,
    args: {
      input: t.arg({ type: VideoVariantFilter, required: false })
    },
    resolve: async (_parent, { input }) =>
      await prisma.videoVariant.count({
        where: {
          published: input?.onlyPublished === false ? undefined : true,
          languageId: input?.languageId ?? undefined,
          updatedAt: toPrismaDateTimeFilter(input?.updatedAt)
        }
      })
  })
}))

builder.mutationFields((t) => ({
  videoVariantCreate: t.withAuth({ isPublisher: true }).prismaField({
    type: 'VideoVariant',
    nullable: false,
    args: {
      input: t.arg({ type: VideoVariantCreateInput, required: true })
    },
    resolve: async (query, _parent, { input }) => {
      await assertVariantWriteAllowedForContainer({
        videoId: input.videoId,
        hls: input.hls,
        dash: input.dash,
        muxVideoId: input.muxVideoId,
        share: input.share
      })

      const publicationIntent = input.published ?? true
      const videoSlugPrefix = extractVideoSlugPrefixFromVariantSlug(input.slug)
      // A slug with no '/' has no prefix for assertSlugPrefixOwnedByVideo to
      // check, but its full value can still equal another video's alias -
      // the same hijack the prefix check exists to close, just reachable
      // via a slash-less slug instead of a mismatched prefix (see PR #9978
      // review thread). Fall back to the full slug so that case is still
      // locked and rechecked below.
      const slugAliasCheckValue = videoSlugPrefix ?? input.slug

      // Fast-fail pre-check outside any lock, so an obviously-taken slug
      // doesn't pay for opening a transaction. The authoritative recheck
      // happens under lock just before the write, below - otherwise a freed
      // slug (e.g. a video's previous slug, now a VideoSlug alias) could be
      // claimed here for a different video, silently hijacking that alias.
      await assertSlugNotAliasOfOtherVideo(slugAliasCheckValue, input.videoId)
      // A prefix that isn't aliased to another video could still be that
      // video's still-live slug - require it to match this variant's own
      // video instead, so it can never squat on a slug that later becomes
      // someone else's alias (see PR #9978 review thread).
      await assertSlugPrefixOwnedByVideo(videoSlugPrefix, input.videoId)

      const hadAnyVariantsForLanguage =
        (await prisma.videoVariant.findFirst({
          where: { languageId: input.languageId },
          select: { id: true }
        })) != null

      let newVariant: PrismaVideoVariant
      try {
        newVariant = await prisma.$transaction(async (tx) => {
          if (slugAliasCheckValue != null) {
            await lockVideoSlug(tx, slugAliasCheckValue)
            await assertSlugNotAliasOfOtherVideo(
              slugAliasCheckValue,
              input.videoId,
              tx
            )
          }
          if (videoSlugPrefix != null) {
            await assertSlugPrefixOwnedByVideo(
              videoSlugPrefix,
              input.videoId,
              tx
            )
          }
          return await tx.videoVariant.create({
            ...query,
            data: {
              ...input,
              muxVideoId: input.muxVideoId ?? undefined,
              published: false,
              version: input.version ?? undefined
            }
          })
        })
      } catch (error) {
        notifyMediaSlackOfOperationFailure({
          operation: 'Video variant create failed',
          error,
          context: {
            videoId: input.videoId,
            languageId: input.languageId,
            edition: input.edition,
            version: input.version,
            muxVideoId: input.muxVideoId
          }
        })
        throw error
      }
      try {
        await requestVideoVariantReconciliation({
          videoVariantId: newVariant.id,
          videoId: newVariant.videoId,
          languageId: newVariant.languageId,
          edition: newVariant.edition,
          published: publicationIntent,
          reason: 'video-variant-create'
        })
      } catch (error) {
        console.error('Video variant reconciliation request error:', error)
        notifyMediaSlackOfOperationFailure({
          operation: 'Video variant reconciliation request failed',
          error,
          context: {
            variantId: newVariant.id,
            videoId: newVariant.videoId,
            languageId: newVariant.languageId,
            reason: 'video-variant-create'
          }
        })
      }
      // availableLanguages / parent-collection cascade for a newly-created
      // Variant now happens once reconciliation confirms the Variant is
      // publication-ready (see reconcileVideoVariantReconciliation) — the
      // Variant is always created unpublished above, so this used to be
      // unreachable dead code.

      try {
        if (!hadAnyVariantsForLanguage) {
          await ensureLanguageHasVideosTrue(newVariant.languageId)
        }
      } catch (error) {
        console.error('Language hasVideos update error:', error)
      }

      // Save the videoId before the try/catch block
      const { id, videoId } = newVariant

      await enqueueVideoAlgoliaSync(
        videoId,
        {
          syncVideoRecord: true,
          syncAllVariants: false,
          syncPublishedFlag: false,
          dirtyVariantIds: [id],
          deletedVariantIds: []
        },
        logger
      )

      try {
        void videoVariantCacheReset(id)
        void videoCacheReset(videoId)
      } catch (error) {
        // Log the error but don't throw it
        console.error('Cache reset error:', error)
      }
      return newVariant
    }
  }),
  videoVariantUpdate: t.withAuth({ isPublisher: true }).prismaField({
    type: 'VideoVariant',
    nullable: false,
    args: {
      input: t.arg({ type: VideoVariantUpdateInput, required: true })
    },
    resolve: async (query, _parent, { input }) => {
      // Get the current variant to check if published status is changing
      const currentVariant = await prisma.videoVariant.findUnique({
        where: { id: input.id },
        select: {
          published: true,
          videoId: true,
          languageId: true,
          edition: true,
          hls: true,
          dash: true,
          muxVideoId: true,
          share: true,
          slug: true,
          muxVideo: { select: { readyToStream: true } }
        }
      })

      if (!currentVariant) {
        throw new Error(`VideoVariant with id ${input.id} not found`)
      }

      // Only re-check the childless-container guard when this write actually
      // touches a field the guard cares about. Otherwise a legacy variant
      // that already sits on a childless container (predating the guard)
      // can never be unpublished, or have unrelated fields edited, again.
      const touchesContainerOrMedia =
        input.videoId != null ||
        input.hls != null ||
        input.dash != null ||
        input.muxVideoId != null ||
        input.share != null
      if (touchesContainerOrMedia) {
        await assertVariantWriteAllowedForContainer({
          videoId: input.videoId ?? currentVariant.videoId,
          hls: input.hls ?? currentVariant.hls,
          dash: input.dash ?? currentVariant.dash,
          muxVideoId: input.muxVideoId ?? currentVariant.muxVideoId,
          share: input.share ?? currentVariant.share
        })
      }

      const nextLanguageId = input.languageId ?? currentVariant.languageId
      const languageChanged = nextLanguageId !== currentVariant.languageId
      const hadAnyVariantsForNextLanguage = languageChanged
        ? (await prisma.videoVariant.findFirst({
            where: { languageId: nextLanguageId },
            select: { id: true }
          })) != null
        : true

      // Unpublishing takes effect immediately. Publishing does too, unless a
      // linked Mux asset is still transcoding with nothing else playable (see
      // videoVariantAwaitsMux) -- that publish is left to reconciliation,
      // which publishes the Variant as soon as Mux is ready. This is
      // evaluated against this same call's own hls/share/muxVideoId, not just
      // the pre-update row, so publishing and relinking usable media in one
      // request publishes immediately instead of waiting on reconciliation.
      const awaitingMux = videoVariantAwaitsMux({
        hls: input.hls ?? currentVariant.hls,
        share: input.share ?? currentVariant.share,
        muxVideo:
          input.muxVideoId != null
            ? await prisma.muxVideo.findUnique({
                where: { id: input.muxVideoId },
                select: { readyToStream: true }
              })
            : currentVariant.muxVideo
      })
      const nextPublished =
        input.published === true
          ? awaitingMux
            ? undefined
            : true
          : input.published === false
            ? false
            : undefined

      const targetVideoId = input.videoId ?? currentVariant.videoId
      // Moving a variant to another video without a new slug would keep the
      // old video's prefix, which that video's later renames never rewrite
      // (see PR #9978 review thread) - check the slug it will keep instead.
      const movesToOtherVideo = targetVideoId !== currentVariant.videoId
      const effectiveSlug =
        input.slug ?? (movesToOtherVideo ? currentVariant.slug : null)
      const videoSlugPrefix =
        effectiveSlug != null
          ? extractVideoSlugPrefixFromVariantSlug(effectiveSlug)
          : null
      // A slug with no '/' has no prefix for assertSlugPrefixOwnedByVideo to
      // check, but its full value can still equal another video's alias -
      // the same hijack the prefix check exists to close, just reachable
      // via a slash-less slug instead of a mismatched prefix (see PR #9978
      // review thread). Fall back to the full slug so that case is still
      // locked and rechecked below.
      const slugAliasCheckValue = videoSlugPrefix ?? effectiveSlug

      // Fast-fail pre-check outside any lock, so an obviously-taken slug
      // doesn't pay for opening a transaction. The authoritative recheck
      // happens under lock just before the write, below - otherwise a freed
      // slug (e.g. a video's previous slug, now a VideoSlug alias) could be
      // claimed here for a different video, silently hijacking that alias.
      await assertSlugNotAliasOfOtherVideo(slugAliasCheckValue, targetVideoId)
      // A prefix that isn't aliased to another video could still be that
      // video's still-live slug - require it to match this variant's own
      // video instead, so it can never squat on a slug that later becomes
      // someone else's alias (see PR #9978 review thread).
      await assertSlugPrefixOwnedByVideo(videoSlugPrefix, targetVideoId)

      let updated: PrismaVideoVariant
      try {
        updated = await prisma.$transaction(async (tx) => {
          if (slugAliasCheckValue != null) {
            await lockVideoSlug(tx, slugAliasCheckValue)
            await assertSlugNotAliasOfOtherVideo(
              slugAliasCheckValue,
              targetVideoId,
              tx
            )
          }
          if (videoSlugPrefix != null) {
            await assertSlugPrefixOwnedByVideo(
              videoSlugPrefix,
              targetVideoId,
              tx
            )
          }
          return await tx.videoVariant.update({
            ...query,
            where: { id: input.id },
            data: {
              hls: input.hls ?? undefined,
              dash: input.dash ?? undefined,
              share: input.share ?? undefined,
              duration: input.duration ?? undefined,
              lengthInMilliseconds: input.lengthInMilliseconds ?? undefined,
              languageId: input.languageId ?? undefined,
              slug: input.slug ?? undefined,
              videoId: input.videoId ?? undefined,
              edition: input.edition ?? undefined,
              downloadable: input.downloadable ?? undefined,
              published: nextPublished,
              muxVideoId: input.muxVideoId ?? undefined,
              assetId: input.assetId ?? undefined,
              version: input.version ?? undefined,
              brightcoveId: input.brightcoveId ?? undefined
            }
          })
        })
      } catch (error) {
        notifyMediaSlackOfOperationFailure({
          operation: 'Video variant update failed',
          error,
          context: {
            variantId: input.id,
            videoId: input.videoId ?? currentVariant.videoId,
            languageId: input.languageId ?? currentVariant.languageId,
            edition: input.edition,
            version: input.version,
            muxVideoId: input.muxVideoId
          }
        })
        throw error
      }

      // Handle parent variant changes if published status changed
      const wasPublished = currentVariant.published
      const isNowPublished = input.published ?? currentVariant.published
      // An explicit unpublish must reach reconciliation even when the
      // published column does not change, so it overwrites any pending
      // deferred-publish intent left there by an earlier request -- otherwise
      // reconciliation would still publish the Variant once Mux is ready. A
      // deferred publish needs the same treatment: nextPublished stays
      // undefined while Mux is still processing, so the column itself does
      // not change either.
      const explicitUnpublish = input.published === false
      const deferredPublish =
        input.published === true && nextPublished === undefined

      if (
        wasPublished !== isNowPublished ||
        explicitUnpublish ||
        deferredPublish ||
        languageChanged
      ) {
        // A fresh explicit `published` value always wins over a language
        // change: requestVideoVariantReconciliation treats
        // video-variant-language-change as a reason that must not carry a
        // publish intent (it exists to protect a pending toggle from being
        // clobbered by a stale upload), so routing a real new intent through
        // it would silently drop that intent instead.
        const reason =
          input.published !== undefined
            ? 'video-variant-publication-change'
            : languageChanged
              ? 'video-variant-language-change'
              : 'video-variant-publication-change'
        try {
          await requestVideoVariantReconciliation({
            videoVariantId: updated.id,
            videoId: input.videoId ?? currentVariant.videoId,
            languageId: nextLanguageId,
            edition: input.edition ?? currentVariant.edition,
            published: isNowPublished,
            reason,
            // Only an explicit toggle knows the Variant's media state here; a
            // bare language change keeps whatever the row already records.
            awaitingMux: input.published !== undefined ? awaitingMux : undefined
          })
        } catch (error) {
          console.error('Video variant reconciliation request error:', error)
          notifyMediaSlackOfOperationFailure({
            operation: 'Video variant reconciliation request failed',
            error,
            context: {
              variantId: updated.id,
              videoId: input.videoId ?? currentVariant.videoId,
              languageId: nextLanguageId,
              reason
            }
          })
        }
      }

      // A publish/Draft applied to the column above is applied to the
      // Video's languages and its parents right away too, even when the
      // column was already at that value: the editor's explicit toggle is
      // also how a Video whose language went missing gets it back. It runs
      // after the reconciliation request so that request's createdAt reset
      // already makes any sweep run still in flight on this row step aside.
      // A failure here is not fatal: the requested reconciliation repeats
      // these same writes on the next sweep, and alerts if they keep failing.
      if (nextPublished !== undefined) {
        try {
          await applyVariantPublication(updated)
        } catch (error) {
          logger.error(
            { error, videoVariantId: updated.id, published: updated.published },
            'Video variant publication apply failed; left to reconciliation'
          )
        }
      }

      if (languageChanged && !hadAnyVariantsForNextLanguage) {
        try {
          await ensureLanguageHasVideosTrue(nextLanguageId)
        } catch (error) {
          console.error('Language hasVideos update error:', error)
        }
      }

      // Store the videoId before the try/catch block
      const videoId = input.videoId ?? updated.videoId

      await enqueueVideoAlgoliaSync(
        videoId,
        {
          syncVideoRecord: true,
          syncAllVariants: false,
          syncPublishedFlag: false,
          dirtyVariantIds: [updated.id],
          deletedVariantIds: []
        },
        logger
      )

      try {
        void videoVariantCacheReset(updated.id)
        // Reset the video cache if we have a videoId
        if (videoId) {
          void videoCacheReset(videoId)
        }
      } catch (error) {
        // Log the error but don't throw it
        console.error('Cache reset error:', error)
      }
      // `updated` was read before reconciliation was requested, so re-read
      // to return the request just made: videos-admin reads the response's
      // `reconciliation` to tell a publish waiting on Mux from one that
      // already applied.
      return await prisma.videoVariant.findUniqueOrThrow({
        ...query,
        where: { id: updated.id }
      })
    }
  }),
  videoVariantDelete: t.withAuth({ isPublisher: true }).prismaField({
    type: 'VideoVariant',
    nullable: false,
    args: {
      id: t.arg.id({ required: true })
    },
    resolve: async (query, _parent, { id }) => {
      // Get the video variant with all associated assets
      const variant = await prisma.videoVariant.findUnique({
        where: { id },
        include: {
          downloads: {
            include: {
              asset: true
            }
          },
          asset: true,
          muxVideo: true
        }
      })

      if (variant == null) {
        throw new Error(`VideoVariant with id ${id} not found`)
      }

      // Store videoId and languageId to use later
      const { videoId, languageId } = variant

      // Clean up R2 assets
      const assetsToDelete: string[] = []

      // Add main variant asset if it exists
      if (variant.assetId != null) {
        assetsToDelete.push(variant.assetId)
      }

      // Add download assets if they exist
      if (variant.downloads) {
        variant.downloads.forEach((download) => {
          if (download.assetId != null) {
            assetsToDelete.push(download.assetId)
          }
        })
      }

      // Delete R2 assets
      for (const assetId of assetsToDelete) {
        try {
          // Get the R2 asset record to get the fileName
          const r2Asset = await prisma.cloudflareR2.findUnique({
            where: { id: assetId },
            select: { fileName: true }
          })

          if (r2Asset?.fileName != null) {
            // Delete the actual file from Cloudflare R2 storage
            await deleteR2File(r2Asset.fileName)
          }

          // Delete the database record
          await prisma.cloudflareR2.delete({
            where: { id: assetId }
          })
        } catch (error) {
          // Log error but continue with other deletions
          console.error(`Failed to delete R2 asset ${assetId}:`, error)
          notifyMediaSlackOfOperationFailure({
            operation: 'Video variant R2 cleanup failed',
            error,
            context: {
              variantId: id,
              videoId,
              languageId,
              assetId
            }
          })
        }
      }

      // Clean up Mux asset
      if (variant.muxVideoId != null && variant.muxVideo != null) {
        try {
          // Delete from Mux service first (using assetId, not our database ID)
          if (variant.muxVideo.assetId != null) {
            await deleteVideo(variant.muxVideo.assetId, false)
          }

          // Delete from our database
          await prisma.muxVideo.delete({
            where: { id: variant.muxVideoId }
          })
        } catch (error) {
          // Log error but continue with variant deletion
          console.error(
            `Failed to delete Mux video ${variant.muxVideoId}:`,
            error
          )
          notifyMediaSlackOfOperationFailure({
            operation: 'Video variant Mux cleanup failed',
            error,
            context: {
              variantId: id,
              videoId,
              languageId,
              muxVideoId: variant.muxVideoId,
              muxAssetId: variant.muxVideo.assetId
            }
          })
        }
      }

      try {
        await requestVideoVariantReconciliation({
          videoVariantId: variant.id,
          videoId,
          languageId,
          edition: variant.edition,
          published: false,
          reason: 'video-variant-delete'
        })
      } catch (error) {
        console.error('Video variant reconciliation request error:', error)
        notifyMediaSlackOfOperationFailure({
          operation: 'Video variant reconciliation request failed',
          error,
          context: {
            variantId: variant.id,
            videoId,
            languageId,
            reason: 'video-variant-delete'
          }
        })
      }

      // Delete the video variant
      let deleted: PrismaVideoVariant
      try {
        deleted = await prisma.videoVariant.delete({
          ...query,
          where: { id }
        })
      } catch (error) {
        notifyMediaSlackOfOperationFailure({
          operation: 'Video variant delete failed',
          error,
          context: {
            variantId: id,
            videoId,
            languageId
          }
        })
        throw error
      }

      // availableLanguages / parent-collection cascade for a deleted Variant
      // now happens once reconciliation processes the 'video-variant-delete'
      // request above (see reconcileReasonSpecificVariant's
      // video-variant-delete branch, which calls
      // removeLanguageFromVideoIfUnused + updateParentCollectionLanguages) —
      // mirrors the same cascade already removed from videoVariantCreate and
      // videoVariantUpdate.
      //
      // Known gap (not fixed here): the old handleParentVariantCleanup call
      // that used to run here also deleted the orphaned, still-empty
      // generated parent VideoVariant row (hls: '', no muxVideoId) once no
      // published child in that language remained. Reconciliation has no
      // equivalent step, so that placeholder row can now be left behind
      // after this kind of delete. handleParentVariantCleanup itself is
      // unchanged and still runs from video.ts's videoUpdate, so this only
      // affects the direct-variant-delete trigger. See PR #9386 discussion.

      await enqueueVideoAlgoliaSync(
        videoId,
        {
          syncVideoRecord: true,
          syncAllVariants: false,
          syncPublishedFlag: false,
          dirtyVariantIds: [],
          deletedVariantIds: [id]
        },
        logger
      )
      try {
        void videoVariantCacheReset(id)
        void videoCacheReset(videoId)
      } catch (error) {
        // Log the error but don't throw it
        console.error('Cache reset error:', error)
      }
      return deleted
    }
  })
}))
