import type { PrismaClient } from '@core/prisma/journeys/client'

import { reconcileExecutions } from './mcpExecutionRecovery'

interface SettlementConfig {
  authorityUrl: string
  authoritySecret: string
}

export async function reconcileJourneyReads(
  db: PrismaClient,
  config: SettlementConfig,
  permitId?: string,
  clock: () => Date = () => new Date()
): Promise<number> {
  await db.mcpReadExecution.deleteMany({
    where: {
      failureCode: { not: null },
      reportedAt: { not: null },
      responseExpiresAt: { lte: clock() }
    }
  })
  return reconcileExecutions(
    {
      store: db.mcpReadExecution,
      now: clock,
      withLock: (id, recover) =>
        db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "McpReadExecution" WHERE id = ${id} FOR UPDATE`
          return recover(tx.mcpReadExecution, clock())
        })
    },
    config,
    permitId
  )
}
