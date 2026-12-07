import { GraphQLError } from 'graphql'

import { Prisma, VideoLabel, prisma } from '@core/prisma/media/client'

import { canHavePlaceholderVariant } from '../../../videoVariant/canHavePlaceholderVariant'

// Which labels may sit under which. Collections nest in the catalog. Parent
// labels not listed here (shortFilm, trailer, ...) leave children unrestricted.
// Keep in sync with videos-admin's getValidChildLabels, which drives the label
// choices offered when creating or relabelling a child.
const ALLOWED_CHILD_LABELS: Partial<Record<VideoLabel, readonly VideoLabel[]>> =
  {
    collection: ['collection', 'episode', 'featureFilm', 'shortFilm', 'series'],
    featureFilm: ['segment', 'trailer', 'behindTheScenes'],
    series: ['episode', 'trailer', 'behindTheScenes'],
    episode: ['segment', 'trailer', 'behindTheScenes']
  }

// A variant a viewer can actually stream. Neither the empty English variant
// the create form adds to series and collections (no hls, dash or mux) nor the
// placeholder parent variants (hls and dash set to '') count.
//
// PLAYABLE_STRING_FIELDS is the single source of truth for which string
// fields make a variant playable - both PLAYABLE_VARIANT_WHERE (the Prisma
// filter) and isPlayableVariantInput (the plain-JS check) are derived from
// it so the two can't drift out of sync again.
const PLAYABLE_STRING_FIELDS = ['hls', 'dash', 'share'] as const

function isNonEmptyString(value?: string | null): boolean {
  return value != null && value !== ''
}

const PLAYABLE_VARIANT_WHERE: Prisma.VideoVariantWhereInput = {
  OR: [
    ...PLAYABLE_STRING_FIELDS.map((field) => ({
      AND: [{ [field]: { not: null } }, { [field]: { not: '' } }]
    })),
    { muxVideoId: { not: null } }
  ]
}

function isPlayableVariantInput(input: {
  hls?: string | null
  dash?: string | null
  share?: string | null
  muxVideoId?: string | null
}): boolean {
  return (
    PLAYABLE_STRING_FIELDS.some((field) => isNonEmptyString(input[field])) ||
    input.muxVideoId != null
  )
}

// The names videos-admin shows publishers, who read these messages.
const LABEL_NAMES: Record<VideoLabel, string> = {
  collection: 'Collection',
  episode: 'Episode',
  featureFilm: 'Feature Film',
  segment: 'Clip',
  series: 'Series',
  shortFilm: 'Short Film',
  trailer: 'Trailer/Preview',
  behindTheScenes: 'Behind The Scenes'
}

function invalidLabelError(message: string): GraphQLError {
  return new GraphQLError(message, {
    extensions: { code: 'BAD_USER_INPUT' }
  })
}

function assertChildLabelsAllowed(
  parentLabel: VideoLabel,
  children: Array<{ id: string; label: VideoLabel }>
): void {
  const allowed = ALLOWED_CHILD_LABELS[parentLabel]
  if (allowed == null) return

  const invalidChild = children.find((child) => !allowed.includes(child.label))
  if (invalidChild == null) return

  throw invalidLabelError(
    `"${invalidChild.id}" is labelled ${LABEL_NAMES[invalidChild.label]} and cannot be a child of a video labelled ${LABEL_NAMES[parentLabel]}. ` +
      `Allowed child labels: ${allowed.map((label) => LABEL_NAMES[label]).join(', ')}.`
  )
}

/** Throws unless every existing video in `childIds` may sit under `parentLabel`. */
export async function assertChildIdsAllowedUnderLabel(
  parentLabel: VideoLabel,
  childIds: string[]
): Promise<void> {
  if (ALLOWED_CHILD_LABELS[parentLabel] == null || childIds.length === 0) return

  const children = await prisma.video.findMany({
    where: { id: { in: childIds } },
    select: { id: true, label: true }
  })
  assertChildLabelsAllowed(parentLabel, children)
}

/**
 * Throws if `videoId` is a childless collection or series, which cannot have
 * a playable variant. The upload pipeline calls this before it accepts an
 * upload and again before it writes the resulting variant.
 */
export async function assertVideoCanHavePlayableVariant(
  videoId: string
): Promise<void> {
  const video = await prisma.video.findUnique({
    where: { id: videoId },
    select: { label: true, childIds: true }
  })
  if (video == null) return
  if (!canHavePlaceholderVariant(video.label) || video.childIds.length > 0)
    return

  throw invalidLabelError(
    `Video "${videoId}" cannot have a playable variant: it is labelled ${LABEL_NAMES[video.label]} and has no children. ` +
      `Add children to the video, or use a label such as Episode or Feature Film.`
  )
}

/**
 * Throws if a Variant write would give a childless collection or series a
 * playable variant - the same state assertVideoUpdateLabelsValid rejects
 * when relabelling an equivalent video.
 */
export async function assertVariantWriteAllowedForContainer({
  videoId,
  hls,
  dash,
  muxVideoId,
  share
}: {
  videoId: string
  hls?: string | null
  dash?: string | null
  muxVideoId?: string | null
  share?: string | null
}): Promise<void> {
  if (!isPlayableVariantInput({ hls, dash, muxVideoId, share })) return

  await assertVideoCanHavePlayableVariant(videoId)
}

/**
 * Validates a videoUpdate against the label rules. Only what the update
 * changes is checked (a new label, or children added or removed), so saving
 * an unrelated field on an already mislabelled video still works.
 */
export async function assertVideoUpdateLabelsValid({
  videoId,
  label,
  childIds
}: {
  videoId: string
  label?: VideoLabel | null
  childIds?: { next: string[]; added: string[]; changed: boolean }
}): Promise<void> {
  if (label == null && childIds?.changed !== true) return

  const current = await prisma.video.findUnique({
    where: { id: videoId },
    select: {
      label: true,
      childIds: true,
      variants: {
        where: PLAYABLE_VARIANT_WHERE,
        select: { id: true },
        take: 1
      }
    }
  })
  if (current == null) return

  const labelChanged = label != null && label !== current.label
  const childrenChanged = childIds?.changed === true
  if (!labelChanged && !childrenChanged) return

  const nextLabel = label ?? current.label
  const nextChildIds = childIds?.next ?? current.childIds

  if (
    canHavePlaceholderVariant(nextLabel) &&
    nextChildIds.length === 0 &&
    current.variants.length > 0
  ) {
    throw invalidLabelError(
      `Video "${videoId}" has a playable variant, so it cannot be labelled ${LABEL_NAMES[nextLabel]} with no children. ` +
        `Keep at least one child, or use a label such as Episode or Feature Film.`
    )
  }

  if (labelChanged) {
    await assertChildIdsAllowedUnderLabel(nextLabel, nextChildIds)
  } else if (childrenChanged) {
    await assertChildIdsAllowedUnderLabel(nextLabel, childIds.added)
  }

  if (labelChanged) {
    const parents = await prisma.video.findMany({
      where: { childIds: { has: videoId } },
      select: { id: true, label: true }
    })
    for (const parent of parents) {
      assertChildLabelsAllowed(parent.label, [{ id: videoId, label }])
    }
  }
}
