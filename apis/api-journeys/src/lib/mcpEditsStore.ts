import { z } from 'zod'

import { Prisma, type PrismaClient } from '@core/prisma/journeys/client'
import { postJson } from '@core/yoga/mcp/readContract'

import { reconcileExecutions } from './mcpExecutionRecovery'

interface AuthorityConfig {
  authorityUrl: string
  authoritySecret: string
}

export async function editDatabaseTime(
  tx: Prisma.TransactionClient,
  clock?: () => Date
): Promise<Date> {
  if (clock) return clock()
  const [row] = await tx.$queryRaw<Array<{ time: Date }>>`
    SELECT clock_timestamp() AS time`
  return row.time
}

export async function reconcileJourneyEdits(
  db: PrismaClient,
  config: AuthorityConfig,
  permitId?: string,
  clock?: () => Date
): Promise<number> {
  return reconcileExecutions(
    {
      store: db.mcpEditExecution,
      now: clock ?? (() => new Date()),
      withLock: (id, recover) =>
        db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "McpEditExecution" WHERE id = ${id} FOR UPDATE`
          return recover(tx.mcpEditExecution, await editDatabaseTime(tx, clock))
        })
    },
    config,
    permitId
  )
}

const connectionLifecycle = z.object({
  observedAt: z.string().datetime(),
  connections: z.array(
    z.object({
      id: z.string(),
      userId: z.string(),
      clientId: z.string(),
      expiresAt: z.string().datetime(),
      revokedAt: z.string().datetime().nullable(),
      historyGeneration: z.number().int().nonnegative(),
      accountRetired: z.boolean(),
      historyPurgeRequestedAt: z.string().datetime().nullable()
    })
  )
})

async function cleanupJourneyActivityOperations(
  db: PrismaClient,
  config: AuthorityConfig
): Promise<number> {
  let failed = 0
  let after: string | undefined
  while (true) {
    const operations = await db.mcpJourneyActivityOperation.findMany({
      where: after ? { id: { gt: after } } : {},
      orderBy: { id: 'asc' },
      take: 100,
      select: { id: true, connectionId: true, actorId: true, clientId: true }
    })
    if (!operations.length) return failed
    after = operations[operations.length - 1].id
    try {
      const { connections } = connectionLifecycle.parse(
        await postJson(
          new URL('/internal/reads/connections', config.authorityUrl).href,
          {
            connectionIds: [
              ...new Set(operations.map(({ connectionId }) => connectionId))
            ]
          },
          `Bearer ${config.authoritySecret}`
        )
      )
      const retiredIds: string[] = []
      for (const operation of operations) {
        const connection = connections.find(
          ({ id }) => id === operation.connectionId
        )
        if (
          !connection ||
          connection.userId !== operation.actorId ||
          connection.clientId !== operation.clientId
        ) {
          failed++
          continue
        }
        if (connection.revokedAt || connection.accountRetired)
          retiredIds.push(operation.id)
      }
      if (retiredIds.length)
        await db.mcpJourneyActivityOperation.deleteMany({
          where: { id: { in: retiredIds } }
        })
    } catch {
      failed += operations.length
    }
  }
}

/** Consent/result/inverse cleanup has no media participant. Namespace tombstones
 * remain permanently closed before any accepted-key marker is removed.
 */
export async function cleanupJourneyEdits(
  db: PrismaClient,
  config: AuthorityConfig,
  clock?: () => Date
): Promise<number> {
  let failed = 0
  try {
    await db.mcpJourneyActivityOperation.deleteMany({
      where: {
        expiresAt: {
          lte: new Date((clock?.() ?? new Date()).getTime() - 30 * 86400000)
        }
      }
    })
  } catch {
    failed++
  }
  try {
    failed += await cleanupJourneyActivityOperations(db, config)
  } catch {
    failed++
  }
  let after: string | undefined
  while (true) {
    const namespaces = await db.mcpEditNamespace.findMany({
      where: after ? { id: { gt: after } } : {},
      orderBy: { id: 'asc' },
      take: 100
    })
    if (!namespaces.length) return failed
    after = namespaces[namespaces.length - 1].id
    try {
      const { connections, observedAt } = connectionLifecycle.parse(
        await postJson(
          new URL('/internal/reads/connections', config.authorityUrl).href,
          { connectionIds: namespaces.map(({ id }) => id) },
          `Bearer ${config.authoritySecret}`
        )
      )
      // Expiry is decided from the authority's locked lifecycle snapshot. A
      // later local lock wait cannot turn an early-renewal snapshot into expiry.
      const lifecycleTime = new Date(observedAt)
      for (const namespace of namespaces) {
        const connection = connections.find(({ id }) => id === namespace.id)
        // Unavailable authority never authorizes cleanup or revival.
        if (
          !connection ||
          (namespace.actorId !== null &&
            namespace.actorId !== connection.userId) ||
          (namespace.clientId !== null &&
            namespace.clientId !== connection.clientId)
        ) {
          failed++
          continue
        }
        const retired = Boolean(
          connection.revokedAt || connection.accountRetired
        )
        try {
          await db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM "McpEditNamespace" WHERE id = ${namespace.id} FOR UPDATE`
            const now = await editDatabaseTime(tx, clock)
            await tx.mcpEditAudit.deleteMany({
              where: { namespaceId: namespace.id, expiresAt: { lte: now } }
            })
            await tx.mcpEditExecution.deleteMany({
              where: {
                connectionId: namespace.id,
                failureCode: { not: null },
                responseExpiresAt: { lte: now },
                reportedAt: { not: null }
              }
            })
            if (retired) {
              await tx.mcpEditNamespace.updateMany({
                where: { id: namespace.id, retiredAt: null },
                data: { retiredAt: now }
              })
              await tx.mcpJourneyActivity.deleteMany({
                where: { connectionId: namespace.id }
              })
              await tx.mcpJourneyActivitySignal.deleteMany({
                where: { connectionId: namespace.id }
              })
            }
            await tx.mcpEditOperation.updateMany({
              where: {
                namespaceId: namespace.id,
                result: { not: Prisma.DbNull },
                ...(connection.accountRetired
                  ? {}
                  : { resultExpiresAt: { lte: now } })
              },
              data: { result: Prisma.DbNull }
            })
            await tx.mcpEditHistory.deleteMany({
              where: {
                namespaceId: namespace.id,
                historyGeneration: { lt: connection.historyGeneration }
              }
            })
            const inverseExpired =
              new Date(connection.expiresAt).getTime() + 30 * 86400000 <=
              lifecycleTime.getTime()
            if (
              connection.accountRetired ||
              connection.historyPurgeRequestedAt ||
              inverseExpired
            ) {
              await tx.mcpEditHistory.deleteMany({
                where: {
                  namespaceId: namespace.id,
                  ...(connection.accountRetired ||
                  connection.historyPurgeRequestedAt
                    ? {}
                    : { historyGeneration: connection.historyGeneration })
                }
              })
            }
            if (!connection.accountRetired) return
            // Only private recovery data for this retired namespace is removed.
            // Keep unresolved physical actions and their minimal receipt markers.
            await tx.mcpEditEffect.deleteMany({
              where: {
                namespaceId: namespace.id,
                status: {
                  in: ['recorded', 'settled', 'cancelled', 'delivered']
                }
              }
            })
            await tx.mcpEditExecution.deleteMany({
              where: {
                connectionId: namespace.id,
                reportedAt: { not: null }
              }
            })
            const unfinished = await tx.mcpEditExecution.count({
              where: { connectionId: namespace.id, reportedAt: null }
            })
            if (unfinished) return
            await tx.mcpEditOperation.deleteMany({
              where: { namespaceId: namespace.id, effects: { none: {} } }
            })
            await tx.mcpEditNamespace.updateMany({
              where: {
                id: namespace.id,
                OR: [{ actorId: { not: null } }, { clientId: { not: null } }]
              },
              data: { actorId: null, clientId: null }
            })
          })
          if (connection.historyPurgeRequestedAt)
            await postJson(
              new URL('/internal/reads/purge-complete', config.authorityUrl)
                .href,
              {
                connectionId: namespace.id,
                requestedAt: connection.historyPurgeRequestedAt
              },
              `Bearer ${config.authoritySecret}`
            )
        } catch {
          failed++
        }
      }
    } catch {
      failed += namespaces.length
    }
  }
}
