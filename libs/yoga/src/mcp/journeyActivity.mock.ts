import type { DeepMockProxy } from 'vitest-mock-extended'

import type {
  McpJourneyActivityOperation,
  Prisma,
  PrismaClient
} from '@core/prisma/journeys/client'

export function mockJourneyActivityOperations(db: DeepMockProxy<PrismaClient>) {
  const rows = new Map<string, McpJourneyActivityOperation>()
  function matches(
    row: McpJourneyActivityOperation,
    where: Prisma.McpJourneyActivityOperationWhereInput = {}
  ): boolean {
    if (typeof where.id === 'string' && row.id !== where.id) return false
    if (
      typeof where.id === 'object' &&
      Array.isArray(where.id.in) &&
      !where.id.in.includes(row.id)
    )
      return false
    if (typeof where.id === 'object' && where.id.gt && row.id <= where.id.gt)
      return false
    if (
      typeof where.id === 'object' &&
      typeof where.id.startsWith === 'string' &&
      !row.id.startsWith(where.id.startsWith)
    )
      return false
    if (where.journeyId && row.journeyId !== where.journeyId) return false
    if (where.connectionId && row.connectionId !== where.connectionId)
      return false
    if (
      typeof where.expiresAt === 'object' &&
      !(where.expiresAt instanceof Date)
    ) {
      if (
        where.expiresAt.gt &&
        row.expiresAt <= new Date(where.expiresAt.gt as Date)
      )
        return false
      if (
        where.expiresAt.lte &&
        row.expiresAt > new Date(where.expiresAt.lte as Date)
      )
        return false
    }
    if (where.grantVersion && row.grantVersion !== where.grantVersion)
      return false
    if (
      where.aiEditingGeneration &&
      row.aiEditingGeneration !== where.aiEditingGeneration
    )
      return false
    return !where.OR || where.OR.some((condition) => matches(row, condition))
  }
  function resolved(value: unknown): never {
    return Promise.resolve(value) as never
  }
  db.mcpJourneyActivityOperation.create.mockImplementation(({ data }) => {
    const row = data as McpJourneyActivityOperation
    rows.set(row.id, { ...row })
    return resolved(row)
  })
  db.mcpJourneyActivityOperation.upsert.mockImplementation(
    ({ where, create, update }) => {
      const row = rows.get(where.id!)
      if (row) Object.assign(row, update)
      else rows.set(where.id!, { ...create } as McpJourneyActivityOperation)
      return resolved(rows.get(where.id!))
    }
  )
  db.mcpJourneyActivityOperation.updateMany.mockImplementation(
    ({ where, data }) => {
      const selected = [...rows.values()].filter((row) => matches(row, where))
      selected.forEach((row) => Object.assign(row, data))
      return resolved({ count: selected.length })
    }
  )
  db.mcpJourneyActivityOperation.deleteMany.mockImplementation(
    ({ where } = {}) => {
      const selected = [...rows.values()].filter((row) => matches(row, where))
      selected.forEach((row) => rows.delete(row.id))
      return resolved({ count: selected.length })
    }
  )
  db.mcpJourneyActivityOperation.findMany.mockImplementation(
    ({ where, take } = {}) =>
      resolved(
        [...rows.values()]
          .filter((row) => matches(row, where))
          .sort((a, b) => a.id.localeCompare(b.id))
          .slice(0, take ?? rows.size)
      )
  )
  db.mcpJourneyActivityOperation.findFirst.mockImplementation(
    ({ where } = {}) =>
      resolved([...rows.values()].find((row) => matches(row, where)) ?? null)
  )
  return rows
}
