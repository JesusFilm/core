import { type VideoLabel, prisma } from '@core/prisma/media/client'

import { updateVideoVariantInAlgolia } from '../../lib/algolia/algoliaVideoVariantUpdate'
import { videoCacheReset } from '../../lib/videoCacheReset'
import {
  addLanguageToVideo,
  findContainerParentIds,
  updateParentCollectionLanguages
} from '../video/lib/updateAvailableLanguages'
import { lockVideoAndReadSlug } from '../video/lib/videoSlug'
import { canHavePlaceholderVariant } from '../videoVariant/canHavePlaceholderVariant'

import { reconcileGeneratedParentVariant } from './reconcileReasonSpecificVariant'
import {
  ProcessingStage,
  ProcessingStages,
  ReconciliationStatus,
  completedStage,
  failedStage,
  generatedParentStages,
  syncVideoRecordStage,
  unsyncedGeneratedParentStages
} from './reconciliationStages'

type ChildVariant = {
  id: string
  videoId: string
  languageId: string
  slug?: string
}

type ParentReconciliationResult = {
  publicationReady: false
  status: 'degraded'
  // The stage that blocked this parent, so the first failure of a run can be
  // persisted again after later parents have persisted their own.
  failedStage: ProcessingStage
}

// `stages.parentSync` is a single slot shared across every parent processed in
// one run. Once a parent has failed it, a later parent's outcome must not
// replace it: a clean sync would erase the failure (so a later Video record
// failure would be the only one left, and that one stays quiet), and a second
// failure would count a second attempt for the run -- the same rules as
// syncVideoRecordStage for the shared algoliaVideo slot.
function recordParentSyncFailure(
  stages: ProcessingStages,
  error: unknown
): ProcessingStage {
  if (stages.parentSync.state === 'failed') return stages.parentSync
  stages.parentSync = failedStage(error, stages.parentSync.attempts + 1)
  return stages.parentSync
}

export async function reconcileParentVariants({
  variant,
  stages,
  persistStatus
}: {
  variant: ChildVariant
  stages: ProcessingStages
  persistStatus: (
    status: ReconciliationStatus,
    failedStageValue?: ProcessingStage
  ) => Promise<void>
}): Promise<ParentReconciliationResult | null> {
  // Use the same parent-lookup as the rest of the availableLanguages machinery
  // (findContainerParentIds) so this only ever picks up container videos —
  // collections, series, featureFilms — rather than every video that happens
  // to list variant.videoId in its (separately-maintained) childIds array.
  const parentIds = await findContainerParentIds(variant.videoId)
  if (parentIds.length === 0) return null

  const parentVideos = await prisma.video.findMany({
    where: { id: { in: parentIds } },
    select: { id: true, slug: true, label: true }
  })

  let firstFailure: ParentReconciliationResult | null = null
  for (const parentVideo of parentVideos) {
    const failure = await reconcileParentVariant({
      parentVideo,
      variant,
      stages,
      persistStatus
    })
    if (failure != null && firstFailure == null) firstFailure = failure
  }

  // A later parent persists its own outcome (e.g. a Video record failure), and
  // the last write wins. Write the first failure again so the row's
  // errorMessage and retryAt follow it.
  if (firstFailure != null && parentVideos.length > 1) {
    await persistStatus('degraded', firstFailure.failedStage)
  }

  return firstFailure
}

async function reconcileParentVariant({
  parentVideo,
  variant,
  stages,
  persistStatus
}: {
  parentVideo: { id: string; slug: string | null; label: VideoLabel }
  variant: ChildVariant
  stages: ProcessingStages
  persistStatus: (
    status: ReconciliationStatus,
    failedStageValue?: ProcessingStage
  ) => Promise<void>
}): Promise<ParentReconciliationResult | null> {
  const parentVariantId = `${variant.languageId}_${parentVideo.id}`
  const parentReconciliationId = `status_${parentVariantId}`
  const parentVariant = await prisma.videoVariant.findFirst({
    where: {
      videoId: parentVideo.id,
      languageId: variant.languageId
    },
    include: { downloads: { select: { id: true } } }
  })

  // A container parent that already carries its own media-bearing Variant is
  // normal, not an anomaly: findContainerParentIds includes `featureFilm`, and
  // a featureFilm (1_jf-0-0) legitimately has real media in every language it
  // is dubbed in while also owning its chapter children. Nothing below writes
  // to an *existing* parent Variant -- the only variant write is the create on
  // the `createPlaceholder` branch -- so there was nothing here to clobber.
  // Blocking instead stranded the CHILD's publication: reconcile returned
  // early, the child never got `published: true` or an Algolia entry, and the
  // record retried five futile times before alerting #data-lang-products.
  // Operator review for genuinely ambiguous parents belongs to the offline
  // audit (`src/scripts/audit-parent-variants.ts`), which reports them as
  // `ambiguous` without touching live publication.
  //
  // A playable parent (featureFilm) keeps only its real Variants: it never
  // gets a placeholder, since its own media is expected, not a conflict.
  const createPlaceholder =
    parentVariant == null && canHavePlaceholderVariant(parentVideo.label)

  // Set here rather than defaulted by the database so the run below can
  // guard its own status writes on it (see persistReconciliationStatus).
  const parentCreatedAt = new Date()
  try {
    if (createPlaceholder) {
      await createGeneratedParentVariant({
        parentVideo,
        variant,
        published: false,
        createdAt: parentCreatedAt,
        processingStages: generatedParentStages()
      })
    }
    await syncParentLanguage(parentVideo.id, variant.languageId)
    if (stages.parentSync.state !== 'failed') {
      stages.parentSync = completedStage(stages.parentSync.attempts + 1)
    }
  } catch (error) {
    const failedStageValue = recordParentSyncFailure(stages, error)
    await persistStatus('degraded', failedStageValue)
    return {
      publicationReady: false,
      status: 'degraded',
      failedStage: failedStageValue
    }
  }

  if (createPlaceholder) {
    const result = await reconcileGeneratedParentVariant({
      reconciliationId: parentReconciliationId,
      reconciliation: {
        reason: 'generated-parent',
        videoId: parentVideo.id,
        languageId: variant.languageId,
        videoVariantId: parentVariantId,
        published: true,
        // This parent row was just created, so it has no previous attempts.
        // reconcileGeneratedParentVariant seeds its own stages from what it is
        // given; handing it the already-seeded stages would count this first
        // sync as a second attempt.
        processingStages: {},
        createdAt: parentCreatedAt
      },
      variant: {
        id: parentVariantId,
        videoId: parentVideo.id,
        languageId: variant.languageId,
        published: false,
        muxVideo: null
      },
      store: prisma
    })
    if (result.failure != null) {
      stages[result.failure.stageName] = result.failure.stage
      await persistStatus('degraded', result.failure.stage)
      // A generated parent Video-record failure never blocks: the parent
      // Variant itself is already published and indexed by this point, and
      // the real child Variant (not yet processed) must not get stuck behind
      // its container's search-index sync.
      if (result.failure.stageName !== 'algoliaVideo') {
        return {
          publicationReady: false,
          status: 'degraded',
          failedStage: result.failure.stage
        }
      }
    }
    return null
  }

  stages.algoliaVideo = await syncVideoRecordStage(
    parentVideo.id,
    stages.algoliaVideo
  )

  // A playable parent without a Variant in this language has nothing to index.
  if (parentVariant == null) return null

  try {
    await updateVideoVariantInAlgolia(parentVariant.id)
  } catch (error) {
    stages.algoliaVariant = failedStage(
      error,
      stages.algoliaVariant.attempts + 1
    )
    await persistStatus('degraded', stages.algoliaVariant)
    return {
      publicationReady: false,
      status: 'degraded',
      failedStage: stages.algoliaVariant
    }
  }

  // Record the parent Video-record failure, but don't block on it: the
  // parent Variant's own publish/index above already ran, and the real child
  // Variant (not yet processed by the caller) must not get stuck behind its
  // container's search-index sync.
  if (stages.algoliaVideo.state === 'failed') {
    await persistStatus('degraded', stages.algoliaVideo)
  }

  return null
}

// Puts the child's language on each container parent the moment an editor
// publishes, the same way reconcileParentVariant does for the sweep minus the
// Algolia writes: a missing generated parent Variant is created already
// published, with a reconciliation row that leaves its index entry to the
// next sweep.
export async function publishParentVariants(
  variant: ChildVariant
): Promise<void> {
  const parentIds = await findContainerParentIds(variant.videoId)
  if (parentIds.length === 0) return

  const parentVideos = await prisma.video.findMany({
    where: { id: { in: parentIds } },
    select: { id: true, slug: true, label: true }
  })
  for (const parentVideo of parentVideos) {
    const parentVariant = await prisma.videoVariant.findFirst({
      where: { videoId: parentVideo.id, languageId: variant.languageId },
      select: { id: true }
    })
    if (parentVariant == null && canHavePlaceholderVariant(parentVideo.label)) {
      await createGeneratedParentVariant({
        parentVideo,
        variant,
        published: true,
        createdAt: new Date(),
        processingStages: unsyncedGeneratedParentStages()
      })
    }
    await syncParentLanguage(parentVideo.id, variant.languageId)
  }
}

async function createGeneratedParentVariant({
  parentVideo,
  variant,
  published,
  createdAt,
  processingStages
}: {
  parentVideo: { id: string; slug: string | null }
  variant: ChildVariant
  published: boolean
  createdAt: Date
  processingStages: ProcessingStages
}): Promise<void> {
  const parentVariantId = `${variant.languageId}_${parentVideo.id}`
  const languageSlug =
    variant.slug?.split('/').filter(Boolean).at(-1) ?? variant.languageId
  await prisma.$transaction(async (transaction) => {
    const parentSlug = await lockVideoAndReadSlug(transaction, parentVideo.id)
    await transaction.videoVariant.create({
      data: {
        id: parentVariantId,
        videoId: parentVideo.id,
        languageId: variant.languageId,
        edition: 'base',
        slug: `${parentSlug ?? parentVideo.id}/${languageSlug}`,
        hls: '',
        dash: '',
        share: '',
        published,
        downloadable: false,
        duration: 0,
        lengthInMilliseconds: 0
      }
    })
    await transaction.videoVariantReconciliation.create({
      data: {
        id: `status_${parentVariantId}`,
        reason: 'generated-parent',
        status: 'processing',
        videoId: parentVideo.id,
        languageId: variant.languageId,
        published: true,
        videoVariantId: parentVariantId,
        processingStages,
        createdAt
      }
    })
  })
}

// Route the parent-language write through the canonical, cache-revalidating
// path (used everywhere else availableLanguages is mutated) instead of
// writing the field by hand. addLanguageToVideo sets the language on this
// parent directly (the parent's own children aren't fully in sync yet, so
// a recalculation-based update would drop it); updateParentCollectionLanguages
// cascades the change to any further-up container (nested collections);
// videoCacheReset is what actually revalidates the watch-app language menu
// for this parent's own page (VMT-318).
export async function syncParentLanguage(
  parentVideoId: string,
  languageId: string
): Promise<void> {
  await addLanguageToVideo(parentVideoId, languageId)
  await updateParentCollectionLanguages(parentVideoId)
  await videoCacheReset(parentVideoId)
}
