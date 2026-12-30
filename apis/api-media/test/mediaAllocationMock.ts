import type { DeepMockProxy } from 'vitest-mock-extended'

import type {
  McpMediaAllocation,
  McpMediaLegacyUpload,
  PrismaClient
} from '@core/prisma/media/client'

export function mockMediaAllocations(media: DeepMockProxy<PrismaClient>) {
  const allocations = new Map<string, McpMediaAllocation>()
  const identity = (value: { connectionId: string; key: string }) =>
    JSON.stringify([value.connectionId, value.key])
  media.$queryRaw.mockImplementation((query, ...values) => {
    if (
      Array.isArray(query) &&
      query.join('').includes('upload_observation_candidates')
    ) {
      return Promise.resolve(
        [...allocations.values()]
          .filter(
            (row) =>
              !row.uploadTerminal &&
              row.kind !== 'image_generation' &&
              (!row.uploadNextObservationAt ||
                row.uploadNextObservationAt <= new Date())
          )
          .sort((left, right) => {
            const position = (row: McpMediaAllocation) =>
              [
                'allocation',
                row.connectionId,
                row.key,
                row.kind,
                row.resourceId
              ].join('\0')
            const priority = (row: McpMediaAllocation) => {
              const scheduled = row.uploadNextObservationAt !== null
              const cursor = values[scheduled ? 2 : 1] as string[]
              return [
                Number(scheduled === values[0]),
                Number(position(row) > cursor.join('\0'))
              ]
            }
            const leftPriority = priority(left)
            const rightPriority = priority(right)
            return (
              rightPriority[0] - leftPriority[0] ||
              rightPriority[1] - leftPriority[1] ||
              (position(left) < position(right) ? -1 : 1)
            )
          })
          .slice(0, 10)
          .map((row) => ({
            source: 'allocation',
            scheduled: row.uploadNextObservationAt !== null,
            ...structuredClone(row)
          }))
      ) as never
    }
    if (
      Array.isArray(query) &&
      query.join('').includes('active_file_uploads')
    ) {
      const count = [...allocations.values()].filter(
        (allocation) =>
          allocation.userId === values[0] &&
          allocation.kind !== 'image_generation' &&
          !allocation.uploadTerminal
      ).length
      return Promise.resolve([{ count }]) as never
    }
    return Promise.resolve([{ now: new Date() }]) as never
  })
  media.mcpMediaAllocation.createMany.mockImplementation(
    ({ data } = { data: [] }) => {
      let count = 0
      for (const allocation of Array.isArray(data) ? data : [data]) {
        const key = identity(allocation)
        if (allocations.has(key)) continue
        allocations.set(key, {
          uploadProviderId: null,
          uploadAssetId: null,
          uploadTerminal: null,
          ...allocation,
          uploadObservedAt: allocation.uploadObservedAt
            ? new Date(allocation.uploadObservedAt)
            : null,
          uploadNextObservationAt: allocation.uploadNextObservationAt
            ? new Date(allocation.uploadNextObservationAt)
            : null
        })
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
    return Promise.resolve(structuredClone(allocation)) as never
  })
  media.mcpMediaAllocation.updateMany.mockImplementation(({ where, data }) => {
    let count = 0
    for (const allocation of allocations.values()) {
      if (
        allocation.resourceId !== where?.resourceId ||
        allocation.kind !== where?.kind ||
        (where?.uploadProviderId === null &&
          allocation.uploadProviderId !== null)
      )
        continue
      Object.assign(allocation, data)
      count++
    }
    return Promise.resolve({ count }) as never
  })
  media.mcpMediaAllocation.findMany.mockImplementation(
    ({ where } = {}) =>
      Promise.resolve(
        [...allocations.values()]
          .filter(
            (allocation) =>
              (!where?.resourceId ||
                allocation.resourceId === where.resourceId) &&
              (!where?.userId || allocation.userId === where.userId) &&
              (!where?.kind ||
                typeof where.kind !== 'string' ||
                allocation.kind === where.kind) &&
              allocation.kind !== 'image_generation' &&
              (where?.resourceId ||
                (!allocation.uploadTerminal &&
                  (!allocation.uploadNextObservationAt ||
                    allocation.uploadNextObservationAt <= new Date())))
          )
          .slice(0, where?.resourceId ? undefined : 10)
          .map((allocation) => structuredClone(allocation))
      ) as never
  )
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
    return result
  })
  return allocations
}

export function mockLegacyUploads(media: DeepMockProxy<PrismaClient>) {
  const rows = new Map<string, McpMediaLegacyUpload>()
  const identity = (key: { kind: string; id: string }) =>
    JSON.stringify([key.kind, key.id])
  media.mcpMediaLegacyUpload.createMany.mockImplementation(
    ({ data } = { data: [] }) => {
      let count = 0
      for (const source of Array.isArray(data) ? data : [data]) {
        const key = identity(source)
        if (rows.has(key)) continue
        rows.set(key, {
          uploadProviderId: null,
          uploadAssetId: null,
          uploadTerminal: null,
          uploadObservedAt: null,
          uploadNextObservationAt: null,
          ...source
        } as McpMediaLegacyUpload)
        count++
      }
      return Promise.resolve({ count }) as never
    }
  )
  media.mcpMediaLegacyUpload.findUnique.mockImplementation(
    ({ where }) =>
      Promise.resolve(rows.get(identity(where.kind_id!)) ?? null) as never
  )
  media.mcpMediaLegacyUpload.findUniqueOrThrow.mockImplementation(
    ({ where }) => {
      const row = rows.get(identity(where.kind_id!))
      if (!row) throw new Error('Missing legacy row')
      return Promise.resolve(structuredClone(row)) as never
    }
  )
  media.mcpMediaLegacyUpload.update.mockImplementation(({ where, data }) => {
    const row = rows.get(identity(where.kind_id!))!
    Object.assign(row, data)
    return Promise.resolve(structuredClone(row)) as never
  })
  return rows
}
