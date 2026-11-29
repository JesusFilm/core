// Shared logic for calculating and updating video availableLanguages
// Single source of truth for managing availableLanguages on videos
// Handles both regular videos and collections
// Used by video.ts and videoVariant.ts

import { Prisma, prisma } from '@core/prisma/media/client'

import { videoCacheReset } from '../../../lib/videoCacheReset'
import {
  enqueueVideoAlgoliaSync,
  videoOnlyScope
} from '../../../workers/videoAlgoliaSync'
import { logger } from '../../logger'

type PrismaClientOrTx = typeof prisma | Prisma.TransactionClient

// An interactive transaction's client. The global `prisma` is structurally a
// TransactionClient too, but passed here it would run lockVideoRow in
// autocommit, releasing the lock as soon as it is taken; ruling out
// `$transaction` makes that a compile error.
type CallerTransaction = Prisma.TransactionClient & { $transaction?: never }

// Calculates what availableLanguages should be for a given video
// Does NOT update the database - only calculates the correct value
export async function calculateAvailableLanguages(
  videoId: string,
  client: PrismaClientOrTx = prisma
): Promise<string[]> {
  const video = await client.video.findUnique({
    where: { id: videoId },
    select: {
      label: true,
      variants: {
        where: { published: true },
        select: { languageId: true }
      },
      children: {
        where: { published: true },
        select: { availableLanguages: true }
      }
    }
  })

  if (video == null) {
    return []
  }

  const languageSet = new Set<string>()
  // Always include published variants on the video itself
  for (const variant of video.variants) {
    languageSet.add(variant.languageId)
  }

  // If there are children, include their availableLanguages
  if (video.children.length > 0) {
    for (const child of video.children) {
      for (const lang of child.availableLanguages) {
        languageSet.add(lang)
      }
    }
  }

  return Array.from(languageSet).sort((a, b) => Number(a) - Number(b))
}

// Takes the row lock a plain UPDATE of the Video row would take, but up
// front, so the read that follows and the write after it run with the row
// held. Must be called inside a transaction: the lock is released at commit.
//
// Why a lock and not a single `UPDATE ... SET "availableLanguages" =
// (subquery)`: the lock keeps calculateAvailableLanguages as the one
// definition of what the column should hold (published Variants plus
// published children, numerically sorted) instead of a second copy in SQL
// that has to be kept in step with it. It closes the race the same way: under
// READ COMMITTED every statement after the lock sees everything committed
// before it was granted, and addLanguageToVideo's UPDATE blocks on the lock
// until this transaction commits, then appends on top of the result rather
// than being overwritten by it.
//
// NO KEY UPDATE rather than UPDATE because it is exactly the lock the UPDATE
// below takes (it does not touch the key), so this adds no new lock mode:
// it still conflicts with addLanguageToVideo's UPDATE, but not with the KEY
// SHARE lock a concurrent VideoVariant insert takes on its Video through the
// foreign key.
//
// Raw SQL because Prisma has no row-lock API; $queryRaw rather than
// $executeRaw because the statement returns a row (apis/AGENTS.md).
async function lockVideoRow(
  tx: CallerTransaction,
  videoId: string
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Video" WHERE id = ${videoId} FOR NO KEY UPDATE`
}

async function recomputeAvailableLanguages(
  tx: CallerTransaction,
  videoId: string
): Promise<string[]> {
  await lockVideoRow(tx, videoId)
  const availableLanguages = await calculateAvailableLanguages(videoId, tx)

  await tx.video.update({
    where: { id: videoId },
    data: {
      availableLanguages: {
        set: availableLanguages
      }
    }
  })

  return availableLanguages
}

// Updates a video's availableLanguages field based on current state
// Handles both regular videos and collections
//
// The read and the write run in one transaction behind lockVideoRow. Pass
// `client` to run inside a caller's transaction instead of opening one; the
// lock is then held until that transaction commits.
export async function updateVideoAvailableLanguages(
  videoId: string,
  options: {
    skipCache?: boolean
    skipAlgolia?: boolean
    client?: CallerTransaction
  } = {}
): Promise<string[]> {
  const availableLanguages =
    options.client != null
      ? await recomputeAvailableLanguages(options.client, videoId)
      : await prisma.$transaction(
          async (tx) => await recomputeAvailableLanguages(tx, videoId)
        )

  // Update cache and search index unless skipped. These are network/queue
  // calls, so they run after the transaction above has committed rather than
  // holding the row lock open for unrelated I/O.
  if (!options.skipAlgolia) {
    await enqueueVideoAlgoliaSync(videoId, videoOnlyScope, logger)
  }

  if (!options.skipCache) {
    try {
      await videoCacheReset(videoId)
    } catch (error) {
      console.error('Cache reset error:', error)
    }
  }

  return availableLanguages
}

// Adds a language to a video's availableLanguages if not already present.
//
// Concurrent published uploads for the same video (different languages
// finishing around the same time) must not lose each other's language. A
// read-then-set (`findUnique` -> `set: [...current, next]`) is a classic
// lost-update race: both transactions read the same array and the second
// write clobbers the first. Instead, do the read-modify-write as a single
// atomic UPDATE so Postgres serializes concurrent callers on the row.
// The column is NOT NULL DEFAULT '{}' at the database level, but COALESCE
// stays as cheap insurance against a NULL row surviving if this code path
// deploys before the NOT NULL migration finishes applying (or a rollback
// briefly reintroduces it mid-migration): without it, a NULL row would make
// the WHERE clause evaluate to NULL and silently no-op instead of adding
// the language.
export async function addLanguageToVideo(
  videoId: string,
  languageId: string
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "Video"
    SET "availableLanguages" = array_append(COALESCE("availableLanguages", ARRAY[]::TEXT[]), ${languageId})
    WHERE id = ${videoId}
      AND NOT (${languageId} = ANY(COALESCE("availableLanguages", ARRAY[]::TEXT[])))
  `
}

// Removes a language from a video's availableLanguages if no published
// Variant of the video's own uses it.
//
// Deliberately not a full recompute: it touches only `languageId`, so a
// language set directly on a parent by syncParentLanguage (whose children are
// not in sync yet, so a recompute would drop it) survives an unrelated
// unpublish. The array it filters is read behind lockVideoRow.
export async function removeLanguageFromVideoIfUnused(
  videoId: string,
  languageId: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockVideoRow(tx, videoId)

    const video = await tx.video.findUnique({
      where: { id: videoId },
      select: { availableLanguages: true }
    })

    if (video == null) return

    // Check if there are any other published variants with this language
    const hasOtherVariants = await tx.videoVariant.count({
      where: { videoId, languageId, published: true }
    })

    // Only remove if no published variants use this language
    if (hasOtherVariants > 0) return

    await tx.video.update({
      where: { id: videoId },
      data: {
        availableLanguages: {
          set: video.availableLanguages.filter(
            (lang: string) => lang !== languageId
          )
        }
      }
    })
  })
}

// Finds the container videos (collections/series/featureFilms) that list
// the given video as a child. Shared by language-cascade and Algolia
// parent-cascade callers.
export async function findContainerParentIds(
  childVideoId: string
): Promise<string[]> {
  const parents = await prisma.video.findMany({
    where: {
      children: {
        some: { id: childVideoId }
      },
      label: {
        in: ['collection', 'series', 'featureFilm']
      }
    },
    select: { id: true }
  })

  return parents.map((parent) => parent.id)
}

// Updates all parent videos (collections) when a child video's languages change
// Ensures collections always reflect the union of their children's languages
export async function updateParentCollectionLanguages(
  childVideoId: string
): Promise<void> {
  const parentIds = await findContainerParentIds(childVideoId)

  // Update each parent collection
  for (const parentId of parentIds) {
    await updateVideoAvailableLanguages(parentId, {
      skipCache: false,
      skipAlgolia: false
    })
  }
}
