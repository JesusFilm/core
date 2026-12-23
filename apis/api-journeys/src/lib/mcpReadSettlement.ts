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
  let after: string | undefined
  return async () => {
    const page = await db.mcpReadExecution.findMany({
      where: after ? { id: { gt: after } } : {},
      orderBy: { id: 'asc' },
      take: 100,
      select: {
        id: true,
        failureCode: true,
        reportedAt: true,
        responseExpiresAt: true
      }
    })
    const now = clock()
    const expired = page.filter(
      (row) =>
        row.failureCode !== null &&
        row.reportedAt !== null &&
        row.responseExpiresAt !== null &&
        row.responseExpiresAt <= now
    )
    const { count } = expired.length
      ? await db.mcpReadExecution.deleteMany({
          where: {
            id: { in: expired.map(({ id }) => id) },
            failureCode: { not: null },
            reportedAt: { not: null },
            responseExpiresAt: { lte: now }
          }
        })
      : { count: 0 }
    after = page.length === 100 ? page[page.length - 1].id : undefined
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
