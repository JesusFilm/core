import { mockDeep } from 'vitest-mock-extended'

import type { Prisma } from '@core/prisma/users/authorizationClient'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import { type Database, databaseTime } from './store'
import { beginConnectionChange, reconcileConnectionChanges } from './withdrawal'

vi.mock('./store', async (original) => ({
  ...(await original<typeof import('./store')>()),
  databaseTime: vi.fn(),
  audit: vi.fn()
}))

const now = new Date('2026-12-01T08:00:00.000Z')
function prismaResult<T>(value: T): Prisma.PrismaPromise<T> {
  return Object.defineProperty(Promise.resolve(value), Symbol.toStringTag, {
    value: 'PrismaPromise'
  }) as Prisma.PrismaPromise<T>
}
function fixture(kind = 'access') {
  const db = mockDeep<Database>()
  db.$queryRaw.mockResolvedValue([{ time: now }])
  const connection = {
    ...dynamicPolicy,
    id: 'connection-a',
    userId: 'owner',
    clientId: 'client',
    mode: 'view',
    journeyIds: [],
    version: 2,
    expiresAt: new Date(now.getTime() + 86400000),
    historyGeneration: 4,
    revokedAt: kind === 'disconnect' ? now : null
  }
  const change = {
    id: 'change-a',
    connectionId: connection.id,
    mode: 'view',
    journeyIds: [],
    version: 2,
    expectedVersion: 1,
    gateGeneration: 5,
    kind,
    status: 'pending'
  }
  db.connectionChange.findMany.mockImplementation((args) =>
    prismaResult(
      (args?.where?.id || change.status !== 'pending' ? [] : [change]) as never
    )
  )
  db.connectionChange.findUniqueOrThrow.mockResolvedValue(change as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  db.userAIAgent.findUniqueOrThrow.mockResolvedValue(connection as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  db.authorizationGate.findUniqueOrThrow.mockResolvedValue({
    open: false,
    generation: 5
  } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  db.readPermit.count.mockResolvedValue(1)
  db.$transaction.mockImplementation(async (callback) =>
    (callback as (tx: Database) => Promise<unknown>)(db)
  )
  db.connectionChange.update.mockImplementation(() => {
    change.status = 'complete'
    return prismaResult(change as never)
  })
  return { db, change, connection }
}

describe('durable dynamic withdrawal settlement', () => {
  beforeEach(() => vi.mocked(databaseTime).mockResolvedValue(now))

  it.each(['access', 'disconnect'])(
    'keeps %s Pending across restart while accepted executor state is unknown',
    async (kind) => {
      const { db } = fixture(kind)
      await reconcileConnectionChanges(db)
      await reconcileConnectionChanges(db)
      expect(db.readPermit.count).toHaveBeenCalledTimes(2)
      expect(db.readPermit.count).toHaveBeenCalledWith({
        where: { connectionId: 'connection-a', status: 'accepted' }
      })
      expect(db.authorizationGate.update).not.toHaveBeenCalled()
      expect(db.connectionChange.update).not.toHaveBeenCalled()
      expect(db.connectionHistoryPurge.upsert).not.toHaveBeenCalled()
      expect(db.readPermit.deleteMany).not.toHaveBeenCalled()
    }
  )

  it('opens only the reduced connection after positive settlement, preserving retention and policy', async () => {
    const { db, change } = fixture()
    await reconcileConnectionChanges(db)
    db.readPermit.count.mockResolvedValue(0)
    await reconcileConnectionChanges(db)
    expect(change.status).toBe('complete')
    expect(db.userAIAgent.update).toHaveBeenCalledWith({
      where: { id: 'connection-a' },
      data: { mode: 'view', journeyIds: [] }
    })
    expect(db.authorizationGate.update).toHaveBeenCalledWith({
      where: { id: 'connection:connection-a' },
      data: { open: true, generation: { increment: 1 } }
    })
    expect(db.connectionHistoryPurge.upsert).not.toHaveBeenCalled()
  })

  it('schedules durable history deletion only after disconnect settlement and never reopens its gate', async () => {
    const { db } = fixture('disconnect')
    await reconcileConnectionChanges(db)
    expect(db.connectionHistoryPurge.upsert).not.toHaveBeenCalled()
    db.readPermit.count.mockResolvedValue(0)
    await reconcileConnectionChanges(db)
    expect(db.connectionHistoryPurge.upsert).toHaveBeenCalledWith({
      where: { connectionId: 'connection-a' },
      create: {
        connectionId: 'connection-a',
        changeId: 'change-a',
        requestedAt: now
      },
      update: {}
    })
    expect(db.authorizationGate.update).not.toHaveBeenCalled()
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
  })

  it.each(['version', 'generation', 'revoked'])(
    'cannot complete a stale broader change after %s changed on another instance',
    async (field) => {
      const { db, connection } = fixture()
      db.readPermit.count.mockResolvedValue(0)
      if (field === 'version') connection.version++
      if (field === 'revoked') connection.revokedAt = now
      if (field === 'generation')
        db.authorizationGate.findUniqueOrThrow.mockResolvedValue({
          open: false,
          generation: 6
        } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      expect(await reconcileConnectionChanges(db)).toBe(1)
      expect(db.authorizationGate.update).not.toHaveBeenCalled()
      expect(db.userAIAgent.update).not.toHaveBeenCalled()
      expect(db.connectionChange.update).not.toHaveBeenCalled()
    }
  )

  it('publishes the reduction and fences prepared output without deleting accepted work or replay records', async () => {
    const { db, connection } = fixture()
    db.authorizationGate.update.mockResolvedValue({ generation: 5 } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    db.connectionChange.create.mockResolvedValue({ journeyIds: [] } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    await beginConnectionChange(
      db,
      { ...connection, version: 1, mode: 'edit' } as never, // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      { mode: 'view', journeyIds: [] }
    )
    expect(db.userAIAgent.update).toHaveBeenCalledWith({
      where: { id: 'connection-a' },
      data: { version: { increment: 1 }, mode: 'view' }
    })
    expect(db.readPermit.updateMany).toHaveBeenCalledWith({
      where: { connectionId: 'connection-a', status: 'prepared' },
      data: { status: 'cancelled', settledAt: now }
    })
    expect(db.readPermit.deleteMany).not.toHaveBeenCalled()
    expect(db.connectionHistoryPurge.upsert).not.toHaveBeenCalled()
    expect(db.oAuthArtifact.deleteMany).not.toHaveBeenCalled()
  })
})
