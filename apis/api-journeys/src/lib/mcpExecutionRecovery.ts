import type { McpReadExecution } from '@core/prisma/journeys/client'
import { postJson } from '@core/yoga/mcp/readContract'

type Execution = Pick<
  McpReadExecution,
  'id' | 'executorId' | 'status' | 'responseExpiresAt' | 'reportedAt'
>
const terminalStatuses = ['committed', 'settled', 'fenced']
interface RecoveryWhere {
  id?: string | { gt: string }
  reportedAt: null
  OR?: Array<{
    status: string | { in: string[] }
    responseExpiresAt?: { lte: Date }
  }>
}
interface ExecutionStore {
  findMany(query: {
    where: RecoveryWhere
    orderBy: { id: 'asc' }
    take: number
  }): PromiseLike<Execution[]>
  findUnique(query: { where: { id: string } }): PromiseLike<Execution | null>
  updateMany(query: {
    where: { id: string; status: 'prepared' }
    data: { status: 'fenced'; completedAt: Date }
  }): PromiseLike<unknown>
  update(query: {
    where: { id: string }
    data: { reportedAt: Date }
  }): PromiseLike<unknown>
}
interface RecoveryOwner {
  store: ExecutionStore
  now: () => Date
  withLock: (
    id: string,
    recover: (
      store: ExecutionStore,
      now: Date
    ) => Promise<Execution | undefined>
  ) => Promise<Execution | undefined>
}

/** Background expiry selects candidates only. Settlement requires an owner lock
 * and a durable fence, or a terminal receipt observed under that same lock.
 * An explicit permit means its caller has completed or abandoned execution.
 */
export async function reconcileExecutions(
  owner: RecoveryOwner,
  config: { authorityUrl: string; authoritySecret: string },
  permitId?: string
): Promise<number> {
  let after: string | undefined
  let failed = 0
  while (true) {
    const pending = await owner.store.findMany({
      where: {
        reportedAt: null,
        ...(permitId
          ? { id: permitId }
          : {
              ...(after ? { id: { gt: after } } : {}),
              OR: [
                { status: { in: terminalStatuses } },
                {
                  status: 'prepared',
                  responseExpiresAt: { lte: owner.now() }
                }
              ]
            })
      },
      orderBy: { id: 'asc' },
      take: 100
    })
    if (!pending.length) return failed
    after = pending[pending.length - 1].id
    for (const candidate of pending) {
      try {
        const execution = await owner.withLock(
          candidate.id,
          async (store, now) => {
            const current = await store.findUnique({
              where: { id: candidate.id }
            })
            if (!current || current.reportedAt) return
            if (current.status === 'prepared') {
              if (
                !permitId &&
                (!current.responseExpiresAt || current.responseExpiresAt > now)
              )
                return
              await store.updateMany({
                where: { id: current.id, status: 'prepared' },
                data: { status: 'fenced', completedAt: now }
              })
            } else if (!terminalStatuses.includes(current.status)) return
            return current
          }
        )
        if (!execution) continue
        await postJson(
          new URL('/internal/reads/fence', config.authorityUrl).href,
          { executorId: execution.executorId, executor: 'journeys' },
          `Bearer ${config.authoritySecret}`
        )
        await owner.store.update({
          where: { id: execution.id },
          data: { reportedAt: owner.now() }
        })
      } catch (error) {
        if (permitId) throw error
        failed++
      }
    }
    if (permitId) return failed
  }
}
