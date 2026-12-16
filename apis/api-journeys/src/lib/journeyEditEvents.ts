import type { JourneyEditKind, Prisma } from '@core/prisma/journeys/client'

import { adminActionScope } from './adminActionScope'

/** Captures accepted authored actions inside the caller's content transaction. */
export async function captureJourneyEdits(
  tx: Prisma.TransactionClient,
  accepted: {
    journeyId: string
    kind?: JourneyEditKind
  } & (
    | { source: 'mcp'; creatorId: string; actionCount: number }
    | { source: 'admin' }
  )
): Promise<void> {
  const admin =
    accepted.source === 'admin' ? adminActionScope.getStore() : undefined
  if (accepted.source === 'admin' && admin == null) return
  const actionCount = accepted.source === 'mcp' ? accepted.actionCount : 1
  if (!Number.isSafeInteger(actionCount) || actionCount < 0)
    throw new Error('Invalid committed edit count')
  if (actionCount === 0) return

  const { teamId } = await tx.journey.findUniqueOrThrow({
    where: { id: accepted.journeyId, deletedAt: null },
    select: { teamId: true }
  })
  if (admin != null) {
    const acceptedKey = await tx.journeyAdminAction.createMany({
      data: { journeyId: accepted.journeyId, actionHash: admin.actionHash },
      skipDuplicates: true
    })
    if (acceptedKey.count === 0) return
  }
  await tx.journeyEditEvent.createMany({
    data: Array.from({ length: actionCount }, () => ({
      creatorId:
        accepted.source === 'mcp' ? accepted.creatorId : admin!.creatorId,
      journeyId: accepted.journeyId,
      teamId,
      source: accepted.source,
      kind: admin?.kind ?? accepted.kind ?? 'edit'
    }))
  })
}
