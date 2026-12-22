import type { DeepMockProxy } from 'vitest-mock-extended'

import type {
  McpMediaAllocation,
  PrismaClient
} from '@core/prisma/media/client'

export function mockMediaAllocations(media: DeepMockProxy<PrismaClient>) {
  const allocations = new Map<string, McpMediaAllocation>()
  const identity = (value: { connectionId: string; key: string }) =>
    JSON.stringify([value.connectionId, value.key])
  media.mcpMediaAllocation.createMany.mockImplementation(
    ({ data } = { data: [] }) => {
      let count = 0
      for (const allocation of Array.isArray(data) ? data : [data]) {
        const key = identity(allocation)
        if (allocations.has(key)) continue
        allocations.set(key, { ...allocation })
        count++
      }
      return Promise.resolve({ count }) as never
    }
  )
  media.mcpMediaAllocation.findUnique.mockImplementation(
    ({ where }) =>
      Promise.resolve(
        allocations.get(identity(where.connectionId_key!)) ?? null
      ) as never
  )
  media.mcpMediaAllocation.findUniqueOrThrow.mockImplementation(({ where }) => {
    const allocation = allocations.get(identity(where.connectionId_key!))
    if (!allocation) throw new Error('Missing allocation')
    return Promise.resolve(allocation) as never
  })
  media.mcpMediaAllocation.update.mockImplementation(({ where, data }) => {
    const allocation = allocations.get(identity(where.connectionId_key!))!
    Object.assign(allocation, data)
    return Promise.resolve(allocation) as never
  })
  let pending = Promise.resolve<unknown>(undefined)
  media.$transaction.mockImplementation((operation) => {
    const result = pending.then(async () => {
      const snapshot = structuredClone([...allocations])
      try {
        return await (typeof operation === 'function'
          ? operation(media)
          : Promise.all(operation))
      } catch (error) {
        allocations.clear()
        for (const [key, allocation] of snapshot)
          allocations.set(key, allocation)
        throw error
      }
    })
    pending = result.catch(() => undefined)
    return result as never
  })
  return allocations
}
