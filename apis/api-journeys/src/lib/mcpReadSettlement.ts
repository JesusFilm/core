import type { PrismaClient } from '@core/prisma/journeys/client'

import { reconcileExecutions } from './mcpExecutionRecovery'

interface SettlementConfig {
  authorityUrl: string
  authoritySecret: string
}

export function createJourneyReadCleanup(
  db: PrismaClient,
  clock: () => Date = () => new Date()
): () => Promise<number> {
  return async () => {
    const now = clock()
    const eligibility = {
      failureCode: { not: null },
      reportedAt: { not: null },
      responseExpiresAt: { lte: now }
    }
    const page = await db.mcpReadExecution.findMany({
      where: eligibility,
      orderBy: { id: 'asc' },
      take: 100,
      select: { id: true }
    })
    const { count } = page.length
      ? await db.mcpReadExecution.deleteMany({
          where: {
            id: { in: page.map(({ id }) => id) },
            ...eligibility
          }
        })
      : { count: 0 }
    return count
  }
}

export async function reconcileJourneyReads(
  db: PrismaClient,
  config: SettlementConfig,
  permitId?: string,
  clock: () => Date = () => new Date()
): Promise<number> {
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
