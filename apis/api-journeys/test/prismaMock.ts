import { beforeEach, vi } from 'vitest'
import { DeepMockProxy, mockDeep, mockReset } from 'vitest-mock-extended'

import { PrismaClient, prisma } from '@core/prisma/journeys/client'

vi.mock('@core/prisma/journeys/client', async () => ({
  __esModule: true,
  ...(await vi.importActual('@core/prisma/journeys/client')),
  prisma: mockDeep<PrismaClient>()
}))

beforeEach(() => {
  mockReset(prismaMock)
  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(prismaMock)
  )
  prismaMock.action.createMany.mockResolvedValue({ count: 0 })
  prismaMock.journeyAdminAction.createMany.mockResolvedValue({ count: 0 })
  prismaMock.journey.findUniqueOrThrow.mockResolvedValue({
    teamId: 'fixture-team'
  } as never)
})

export const prismaMock = prisma as DeepMockProxy<PrismaClient>

// Legacy handler fixtures override only the delegates they exercise. Inherit
// the remaining delegates when a handler gains transactional reads or capture.
export function createTransactionMock<T extends object>(
  overrides: T
): T & DeepMockProxy<PrismaClient> {
  const transaction = Object.create(prismaMock) as T &
    DeepMockProxy<PrismaClient>
  for (const [key, value] of Object.entries(overrides)) {
    const inherited: unknown = Reflect.get(prismaMock, key)
    const delegate =
      value != null && typeof value === 'object'
        ? new Proxy(value, {
            get(target, property) {
              return Reflect.has(target, property)
                ? Reflect.get(target, property)
                : Reflect.get(inherited as object, property)
            }
          })
        : value
    Object.defineProperty(transaction, key, {
      value: delegate,
      configurable: true
    })
  }
  return transaction
}
