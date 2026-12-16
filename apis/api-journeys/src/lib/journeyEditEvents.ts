import type {
  JourneyEditKind,
  JourneyEditSource,
  Prisma
} from '@core/prisma/journeys/client'

/** Captures accepted authored actions inside the caller's content transaction. */
export async function captureJourneyEdits(
  tx: Prisma.TransactionClient,
  accepted: {
    creatorId: string
    journeyId: string
    source: JourneyEditSource
    kind: JourneyEditKind
    actionCount: number
  }
): Promise<void> {
  if (!Number.isSafeInteger(accepted.actionCount) || accepted.actionCount < 0)
    throw new Error('Invalid committed edit count')
  if (accepted.actionCount === 0) return

  const { teamId } = await tx.journey.findUniqueOrThrow({
    where: { id: accepted.journeyId, deletedAt: null },
    select: { teamId: true }
  })
  await tx.journeyEditEvent.createMany({
    data: Array.from({ length: accepted.actionCount }, () => ({
      creatorId: accepted.creatorId,
      journeyId: accepted.journeyId,
      teamId,
      source: accepted.source,
      kind: accepted.kind
    }))
  })
}
