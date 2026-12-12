import { Block, Prisma, prisma } from '@core/prisma/journeys/client'
import { getLocaleRTL } from '@core/shared/ui/rtl'

import { graphqlRequest } from '../../lib/gateway/graphqlRequest'

type TranslationBlock = Pick<
  Block,
  'id' | 'typename' | 'startIconId' | 'endIconId' | 'name' | 'deletedAt'
>

interface TranslationJourney {
  id: string
  languageId: string
  blocks: TranslationBlock[]
}

// These are the horizontal directional pairs supported by the shared renderer.
const oppositeIcons = new Map([
  ['ArrowForwardRounded', 'ArrowBackRounded'],
  ['ArrowBackRounded', 'ArrowForwardRounded'],
  ['ChevronRightRounded', 'ChevronLeftRounded'],
  ['ChevronLeftRounded', 'ChevronRightRounded'],
  ['ArrowRightContained2', 'ArrowLeftContained2'],
  ['ArrowLeftContained2', 'ArrowRightContained2']
])

export async function updateTranslatedJourney({
  journey,
  data
}: {
  journey: TranslationJourney
  data: Prisma.JourneyUpdateInput & { languageId: string }
}) {
  const update = {
    where: { id: journey.id },
    data,
    include: { blocks: true, journeyCustomizationFields: true }
  } as const

  const buttonIconIds = new Set(
    journey.blocks
      .filter(
        (block) => block.typename === 'ButtonBlock' && block.deletedAt == null
      )
      .flatMap((block) => [block.startIconId, block.endIconId])
      .filter((id): id is string => id != null)
  )
  const icons = journey.blocks.flatMap((block) => {
    const opposite =
      block.name == null ? undefined : oppositeIcons.get(block.name)
    if (
      block.typename !== 'IconBlock' ||
      block.deletedAt != null ||
      !buttonIconIds.has(block.id) ||
      opposite == null
    )
      return []

    return [{ id: block.id, original: block.name, opposite }]
  })

  if (icons.length === 0 || journey.languageId === data.languageId)
    return await prisma.journey.update(update)

  // Use language metadata, not localized display names or a second list of IDs.
  const languages = (await graphqlRequest(
    `query JourneyTranslationDirections($sourceId: ID!, $targetId: ID!) {
      sourceLanguage: language(id: $sourceId) { bcp47 }
      targetLanguage: language(id: $targetId) { bcp47 }
    }`,
    { sourceId: journey.languageId, targetId: data.languageId }
  )) as {
    sourceLanguage?: { bcp47: string | null } | null
    targetLanguage?: { bcp47: string | null } | null
  }
  const sourceLocale = languages.sourceLanguage?.bcp47
  const targetLocale = languages.targetLanguage?.bcp47
  if (
    !sourceLocale ||
    !targetLocale ||
    getLocaleRTL(sourceLocale) ||
    !getLocaleRTL(targetLocale)
  )
    return await prisma.journey.update(update)

  // Persist the new language and icons together so a retry cannot flip them back.
  return await prisma.$transaction(async (tx) => {
    for (const icon of icons) {
      await tx.block.updateMany({
        where: {
          id: icon.id,
          journeyId: journey.id,
          typename: 'IconBlock',
          deletedAt: null,
          name: icon.original
        },
        data: { name: icon.opposite }
      })
    }
    return await tx.journey.update(update)
  })
}
