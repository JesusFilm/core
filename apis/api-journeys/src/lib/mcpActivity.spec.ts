import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import {
  type McpJourneyActivity,
  type McpJourneyActivitySignal,
  type PrismaClient,
  UserJourneyRole,
  UserTeamRole
} from '@core/prisma/journeys/client'
import { beginJourneyActivityOperation } from '@core/yoga/mcp/journeyActivity'
import { mockJourneyActivityOperations } from '@core/yoga/mcp/journeyActivity.mock'
import { type ReadCredential, postJson } from '@core/yoga/mcp/readContract'

import {
  readAdminJourneyUpdate,
  subscribeAdminJourneyUpdates
} from './adminJourneyUpdates'
import {
  ensureJourneyActivityAfterEdit,
  readJourneyActivity,
  renewJourneyActivityAfterSave,
  signalJourneyActivity
} from './mcpActivity'
import { cleanupJourneyEdits } from './mcpEditsStore'

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))

const config = {
  authorityUrl: 'https://auth.example',
  authoritySecret: 'controlled-secret-at-least-32-characters'
}
const claims = {
  connectionId: 'connection',
  subject: 'alice',
  clientId: 'client',
  grantVersion: 1
} as ReadCredential
function resolved(value: unknown): never {
  return Promise.resolve(value) as never
}
function fixture() {
  const db = mockDeep<PrismaClient>()
  const operations = mockJourneyActivityOperations(db)
  const activities = new Map<string, McpJourneyActivity>()
  const signals = new Map<string, McpJourneyActivitySignal>()
  const clock = () => new Date()
  db.mcpJourneyActivity.findUnique.mockImplementation(({ where }) =>
    resolved(
      activities.get(
        `${where.connectionId_journeyId!.connectionId}:${where.connectionId_journeyId!.journeyId}`
      ) ?? null
    )
  )
  db.mcpJourneyActivity.upsert.mockImplementation(({ create }) => {
    const row = create as McpJourneyActivity
    activities.set(`${row.connectionId}:${row.journeyId}`, { ...row })
    return resolved(row)
  })
  db.mcpJourneyActivity.update.mockImplementation(({ where, data }) => {
    const row = activities.get(
      `${where.connectionId_journeyId!.connectionId}:${where.connectionId_journeyId!.journeyId}`
    )!
    Object.assign(row, data)
    return resolved(row)
  })
  db.mcpJourneyActivity.updateMany.mockImplementation(({ where, data }) => {
    if (
      typeof where?.connectionId !== 'string' ||
      typeof where.journeyId !== 'string'
    )
      throw new Error('Expected activity identity filters')
    const row = activities.get(`${where.connectionId}:${where.journeyId}`)
    if (
      !row ||
      row.finishedAt ||
      row.expiresAt <= clock() ||
      row.grantVersion !== where.grantVersion ||
      row.actorId !== where.actorId ||
      row.clientId !== where.clientId ||
      row.aiEditingGeneration !== where.aiEditingGeneration
    )
      return resolved({ count: 0 })
    Object.assign(row, data)
    return resolved({ count: 1 })
  })
  db.mcpJourneyActivitySignal.findUnique.mockImplementation(({ where }) => {
    const key = where.connectionId_idempotencyKey!
    return resolved(
      signals.get(`${key.connectionId}:${key.idempotencyKey}`) ?? null
    )
  })
  db.mcpJourneyActivitySignal.create.mockImplementation(({ data }) => {
    const row = data as McpJourneyActivitySignal
    signals.set(`${row.connectionId}:${row.idempotencyKey}`, row)
    return resolved(row)
  })
  db.mcpJourneyActivity.findMany.mockImplementation(({ where } = {}) =>
    resolved(
      [...activities.values()].filter(
        (row) =>
          !row.finishedAt &&
          row.journeyId === where?.journeyId &&
          row.expiresAt > clock() &&
          (!where?.connectionId ||
            row.connectionId > (where.connectionId as { gt: string }).gt)
      )
    )
  )
  db.mcpJourneyActivity.findFirst.mockImplementation(() =>
    resolved(
      [...activities.values()].find(
        (row) => !row.finishedAt && row.expiresAt > clock()
      ) ?? null
    )
  )
  db.journey.findUnique.mockResolvedValue({
    id: 'journey',
    teamId: 'team',
    status: 'draft',
    aiEditingEnabled: true,
    aiEditingGeneration: 1n,
    userJourneys: [],
    team: { userTeams: [{ userId: 'alice', role: 'member' }] }
  } as never)
  db.journeyProfile.findMany.mockResolvedValue([{ userId: 'alice' }] as never)
  vi.mocked(postJson).mockResolvedValue({
    connectionIds: ['connection', 'second']
  })
  const signal = (
    action: 'start' | 'renew' | 'finish',
    activityId: string,
    key = randomUUID(),
    identity = claims,
    journeyId = 'journey'
  ) =>
    signalJourneyActivity(
      db,
      { action, activityId, idempotencyKey: key, journeyId },
      identity,
      1n,
      true,
      clock
    )
  const active = () => readJourneyActivity(db, 'journey', config, clock)
  const begin = () =>
    beginJourneyActivityOperation(
      db,
      {
        journeyId: 'journey',
        connectionId: claims.connectionId,
        actorId: claims.subject,
        clientId: claims.clientId,
        grantVersion: claims.grantVersion,
        aiEditingGeneration: 1n
      },
      clock
    )
  return { db, signal, active, activities, clock, begin, operations }
}

describe('journey activity', () => {
  beforeEach(() => {
    vi.mocked(postJson).mockClear()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-04T00:00:00Z'))
  })

  afterEach(() => vi.useRealTimers())

  it.each([1, 1000])(
    'bounds both actor checks for two active readers with %i team members',
    async (memberCount) => {
      const { db, signal, active } = fixture()
      const journey = await db.journey.findUnique({ where: { id: 'journey' } })
      db.journey.findUnique.mockResolvedValue({
        ...journey,
        userJourneys: Array.from({ length: memberCount - 1 }, (_, index) => ({
          userId: `other-${index}`,
          role: UserJourneyRole.owner
        })),
        team: {
          userTeams: [
            { userId: 'alice', role: UserTeamRole.member },
            ...Array.from({ length: memberCount - 1 }, (_, index) => ({
              userId: `other-${index}`,
              role: UserTeamRole.manager
            }))
          ]
        }
      } as never)
      db.journey.findUnique.mockClear()
      await signal('start', randomUUID())

      expect(await Promise.all([active(), active()])).toEqual([true, true])
      expect(db.journey.findUnique).toHaveBeenCalledTimes(4)
      for (const [query] of db.journey.findUnique.mock.calls) {
        expect(query).toEqual({
          where: {
            id: 'journey',
            deletedAt: null,
            archivedAt: null,
            trashedAt: null
          },
          select: {
            aiEditingEnabled: true,
            aiEditingGeneration: true,
            template: true,
            templateSite: true,
            deletedAt: true,
            archivedAt: true,
            trashedAt: true,
            status: true,
            teamId: true,
            userJourneys: {
              where: { userId: { in: ['alice'] } },
              select: { userId: true, role: true }
            },
            team: {
              select: {
                userTeams: {
                  where: { userId: { in: ['alice'] } },
                  select: { userId: true, role: true }
                }
              }
            }
          }
        })
      }
      expect(db.journeyProfile.findMany).toHaveBeenCalledTimes(4)
      for (const [query] of db.journeyProfile.findMany.mock.calls) {
        expect(query).toEqual({
          where: { userId: { in: ['alice'] } },
          select: { userId: true }
        })
      }
      expect(postJson).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['session', 'operation'] as const)(
    'deduplicates %s actors and rechecks only actors accepted by authority',
    async (store) => {
      const { db, signal, clock, active, operations } = fixture()
      const journey = await db.journey.findUnique({ where: { id: 'journey' } })
      db.journey.findUnique.mockResolvedValue({
        ...journey,
        userJourneys: [
          { userId: 'bob', role: UserJourneyRole.editor },
          { userId: 'charlie', role: UserJourneyRole.inviteRequested }
        ]
      } as never)
      db.journeyProfile.findMany.mockResolvedValue([
        { userId: 'alice' },
        { userId: 'bob' },
        { userId: 'charlie' }
      ] as never)
      for (const [index, [connectionId, actorId]] of [
        ['connection', 'alice'],
        ['second', 'alice'],
        ['third', 'bob'],
        ['fourth', 'charlie']
      ].entries()) {
        if (store === 'session') {
          await signal('start', randomUUID(), randomUUID(), {
            ...claims,
            connectionId,
            subject: actorId
          })
        } else {
          operations.set(String(index), {
            id: String(index),
            journeyId: 'journey',
            connectionId,
            actorId,
            clientId: claims.clientId,
            grantVersion: claims.grantVersion,
            aiEditingGeneration: 1n,
            expiresAt: new Date(clock().getTime() + 90_000)
          })
        }
      }
      db.journey.findUnique.mockClear()
      vi.mocked(postJson).mockResolvedValue({ connectionIds: ['third'] })
      expect(await active()).toBe(true)
      expect(db.journey.findUnique).toHaveBeenCalledTimes(2)
      for (const [index, actorIds] of [
        ['alice', 'bob', 'charlie'],
        ['bob']
      ].entries()) {
        expect(db.journey.findUnique).toHaveBeenNthCalledWith(
          index + 1,
          expect.objectContaining({
            select: expect.objectContaining({
              userJourneys: {
                where: { userId: { in: actorIds } },
                select: { userId: true, role: true }
              },
              team: {
                select: {
                  userTeams: {
                    where: { userId: { in: actorIds } },
                    select: { userId: true, role: true }
                  }
                }
              }
            })
          })
        )
        expect(db.journeyProfile.findMany).toHaveBeenNthCalledWith(index + 1, {
          where: { userId: { in: actorIds } },
          select: { userId: true }
        })
      }
      expect(postJson).toHaveBeenCalledWith(
        expect.any(String),
        {
          journeyId: 'journey',
          teamId: 'team',
          connections: [
            expect.objectContaining({
              connectionId: 'connection',
              actorId: 'alice'
            }),
            expect.objectContaining({
              connectionId: 'second',
              actorId: 'alice'
            }),
            expect.objectContaining({ connectionId: 'third', actorId: 'bob' })
          ]
        },
        expect.any(String)
      )
    }
  )

  it.each(['session', 'operation'] as const)(
    'reports inactive when the %s activity store cannot be read',
    async (store) => {
      const { db, active } = fixture()
      const delegate =
        store === 'session'
          ? db.mcpJourneyActivity
          : db.mcpJourneyActivityOperation
      delegate.findMany.mockRejectedValue(new Error('activity unavailable'))
      await expect(active()).resolves.toBe(false)
    }
  )

  it('delivers revisions through an operation-store outage and reconnect', async () => {
    const { db, clock } = fixture()
    db.$queryRaw.mockImplementation(() => resolved([{ time: clock() }]))
    db.userRole.findUnique.mockResolvedValue(null)
    const marker = {
      journeyId: 'journey',
      revision: 7n,
      lastMcpRevision: 6n,
      lastMcpFocusStepId: 'step',
      lastTransactionId: null
    }
    db.journeyRevision.findUnique.mockResolvedValue(marker)
    db.mcpJourneyActivityOperation.findMany.mockRejectedValue(
      new Error('operation store unavailable')
    )
    const notice = {
      revision: '6',
      currentRevision: '7',
      focusStepId: 'step',
      agentActive: false
    }
    await expect(
      readAdminJourneyUpdate(db, 'journey', 'alice', config)
    ).resolves.toEqual(notice)
    const stream = subscribeAdminJourneyUpdates(db, 'journey', 'alice', config)
    try {
      expect((await stream.next()).value).toEqual(notice)
      db.journeyRevision.findUnique.mockResolvedValue({
        ...marker,
        revision: 8n
      })
      const next = stream.next()
      await vi.advanceTimersByTimeAsync(1000)
      expect((await next).value).toEqual({ ...notice, currentRevision: '8' })
    } finally {
      await stream.return?.()
    }
    const reconnect = subscribeAdminJourneyUpdates(
      db,
      'journey',
      'alice',
      config
    )
    try {
      expect((await reconnect.next()).value).toEqual({
        ...notice,
        currentRevision: '8'
      })
    } finally {
      await reconnect.return?.()
    }
    expect(db.mcpJourneyActivityOperation.findMany).toHaveBeenCalledTimes(4)
    expect(db.block.findMany).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('still denies subscribers revoked during a failed operation lookup', async () => {
    const { db, clock } = fixture()
    db.$queryRaw.mockImplementation(() => resolved([{ time: clock() }]))
    db.userRole.findUnique.mockResolvedValue(null)
    db.journeyRevision.findUnique.mockResolvedValue({
      journeyId: 'journey',
      revision: 7n,
      lastMcpRevision: null,
      lastMcpFocusStepId: null,
      lastTransactionId: null
    })
    await expect(
      readAdminJourneyUpdate(db, 'journey', 'bob', config)
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    db.mcpJourneyActivityOperation.findMany.mockImplementationOnce(() => {
      db.journey.findUnique.mockResolvedValue(null)
      return Promise.reject(new Error('operation store unavailable')) as never
    })
    await expect(
      readAdminJourneyUpdate(db, 'journey', 'alice', config)
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
  })

  it('renews concurrent operations past session expiry and clears only completed work', async () => {
    const { db, begin, operations, clock, active, signal } = fixture()
    await signal('start', randomUUID())
    const first = await begin()
    const second = await begin()
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000)
    expect(operations.size).toBe(2)
    expect(await active()).toBe(true)
    expect(await readJourneyActivity(db, 'other-journey', config, clock)).toBe(
      false
    )
    await first()
    expect(await active()).toBe(true)
    await second()
    expect(await active()).toBe(false)
    expect(operations.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('expires a disappeared worker and removes its stale operation during cleanup', async () => {
    const { db, begin, active, operations, clock } = fixture()
    const finish = await begin()
    expect(await active()).toBe(true)
    vi.clearAllTimers()
    vi.advanceTimersByTime(90_000)
    expect(await active()).toBe(false)
    vi.advanceTimersByTime(30 * 86400000)
    db.mcpEditNamespace.findMany.mockResolvedValue([])
    await cleanupJourneyEdits(db, config, clock)
    expect(operations.size).toBe(0)
    await finish()
  })

  it('does not recreate a deleted operation on renewal', async () => {
    const { db, begin, operations } = fixture()
    const finish = await begin()
    expect(operations.size).toBe(1)
    await db.mcpJourneyActivityOperation.deleteMany({})
    await vi.advanceTimersByTimeAsync(90_000)
    expect(operations.size).toBe(0)
    await finish()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['authority', 'deletion'] as const)(
    'continues bounded retirement pages after a failed first %s and retries without deleting an active owner',
    async (failure) => {
      const { db, operations, clock } = fixture()
      db.mcpEditNamespace.findMany.mockResolvedValue([])
      for (let index = 0; index < 102; index++) {
        const id = `operation-${String(index).padStart(3, '0')}`
        operations.set(id, {
          id,
          connectionId: `connection-${index}`,
          actorId: `actor-${index}`,
          clientId: 'client',
          journeyId: 'journey',
          grantVersion: 1,
          aiEditingGeneration: 1n,
          expiresAt: clock()
        })
      }
      let fail = true
      vi.mocked(postJson).mockImplementation(async (_url, body) => {
        if (failure === 'authority' && fail) {
          fail = false
          throw new Error('Authority unavailable')
        }
        const ids = (body as { connectionIds: string[] }).connectionIds
        expect(ids.length).toBeLessThanOrEqual(100)
        return {
          observedAt: clock().toISOString(),
          connections: ids.map((id) => ({
            id,
            userId: `actor-${id.slice('connection-'.length)}`,
            clientId: 'client',
            expiresAt: clock().toISOString(),
            revokedAt: null,
            accountRetired: id !== 'connection-101',
            historyGeneration: 0,
            historyPurgeRequestedAt: null
          }))
        }
      })
      const deleteMany =
        db.mcpJourneyActivityOperation.deleteMany.getMockImplementation()!
      db.mcpJourneyActivityOperation.deleteMany.mockImplementation((args) => {
        if (failure === 'deletion' && args?.where?.id && fail) {
          fail = false
          throw new Error('Activity deletion unavailable')
        }
        return deleteMany(args)
      })

      expect(await cleanupJourneyEdits(db, config, clock)).toBe(100)
      expect(operations.size).toBe(101)
      expect(operations.has('operation-100')).toBe(false)
      expect(operations.has('operation-101')).toBe(true)
      expect(db.mcpJourneyActivityOperation.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id: { gt: 'operation-099' } },
          take: 100
        })
      )
      expect(await cleanupJourneyEdits(db, config, clock)).toBe(0)
      expect([...operations.keys()]).toEqual(['operation-101'])
      expect(
        db.mcpJourneyActivityOperation.deleteMany
      ).not.toHaveBeenCalledWith({
        where: { connectionId: expect.anything() }
      })
    }
  )

  it.each(['first-read', 'Media-only'])(
    'removes orphaned %s records in one batch without a namespace',
    async (source) => {
      const { db, operations, clock } = fixture()
      db.mcpEditNamespace.findMany.mockResolvedValue([])
      const ids =
        source === 'first-read'
          ? ['first-read-operation']
          : ['media-generation:job', 'media-generation-dispatch:job:worker']
      for (const id of ids)
        operations.set(id, {
          id,
          connectionId: 'connection',
          actorId: 'alice',
          clientId: 'client',
          journeyId: 'journey',
          grantVersion: 1,
          aiEditingGeneration: 1n,
          expiresAt: new Date(clock().getTime() + 360_000)
        })
      vi.mocked(postJson).mockResolvedValue({
        observedAt: clock().toISOString(),
        connections: [
          {
            id: 'connection',
            userId: 'alice',
            clientId: 'client',
            expiresAt: clock().toISOString(),
            revokedAt: null,
            accountRetired: true,
            historyGeneration: 0,
            historyPurgeRequestedAt: null
          }
        ]
      })
      expect(await cleanupJourneyEdits(db, config, clock)).toBe(0)
      expect(operations.size).toBe(0)
      expect(postJson).toHaveBeenCalledWith(
        'https://auth.example/internal/reads/connections',
        { connectionIds: ['connection'] },
        `Bearer ${config.authoritySecret}`
      )
      expect(db.mcpJourneyActivityOperation.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: expect.arrayContaining(ids) } }
      })
    }
  )

  it.each(['missing', 'actor', 'client', 'active', 'revoked'] as const)(
    'deletes only a confirmed retired operation with %s authority',
    async (authority) => {
      const { db, begin, operations, clock } = fixture()
      const finish = await begin()
      db.mcpEditNamespace.findMany.mockResolvedValue([])
      vi.mocked(postJson).mockResolvedValue({
        observedAt: clock().toISOString(),
        connections:
          authority === 'missing'
            ? []
            : [
                {
                  id: 'connection',
                  userId: authority === 'actor' ? 'bob' : 'alice',
                  clientId: authority === 'client' ? 'other-client' : 'client',
                  expiresAt: clock().toISOString(),
                  revokedAt:
                    authority === 'revoked' ? clock().toISOString() : null,
                  accountRetired: !['active', 'revoked'].includes(authority),
                  historyGeneration: 0,
                  historyPurgeRequestedAt: null
                }
              ]
      })
      expect(await cleanupJourneyEdits(db, config, clock)).toBe(
        ['missing', 'actor', 'client'].includes(authority) ? 1 : 0
      )
      expect(operations.size).toBe(authority === 'revoked' ? 0 : 1)
      await finish()
    }
  )

  it.each([
    'revoked',
    'disabled',
    'generation',
    'membership',
    'team',
    'finished',
    'expired'
  ])(
    'does not deliver an operation that becomes %s during authorization',
    async (change) => {
      const { db, begin, active } = fixture()
      const finish = await begin()
      const journey = await db.journey.findUnique({ where: { id: 'journey' } })
      vi.mocked(postJson).mockImplementation(async () => {
        if (change === 'finished') await finish()
        if (change === 'expired') {
          vi.clearAllTimers()
          vi.advanceTimersByTime(90_000)
        }
        if (change === 'disabled')
          db.journey.findUnique.mockResolvedValue({
            ...journey,
            aiEditingEnabled: false
          } as never)
        if (change === 'generation')
          db.journey.findUnique.mockResolvedValue({
            ...journey,
            aiEditingGeneration: 2n
          } as never)
        if (change === 'membership')
          db.journey.findUnique.mockResolvedValue({
            ...journey,
            team: { userTeams: [] }
          } as never)
        if (change === 'team')
          db.journey.findUnique.mockResolvedValue({
            ...journey,
            teamId: 'other-team'
          } as never)
        return { connectionIds: change === 'revoked' ? [] : ['connection'] }
      })
      expect(await active()).toBe(false)
      await finish()
    }
  )

  it('checks authority once per connection for overlapping operations', async () => {
    const { begin, active } = fixture()
    const first = await begin()
    const second = await begin()
    vi.mocked(postJson).mockClear()
    try {
      expect(await active()).toBe(true)
      expect(postJson).toHaveBeenCalledExactlyOnceWith(
        'https://auth.example/internal/reads/activity',
        {
          journeyId: 'journey',
          teamId: 'team',
          connections: [
            {
              connectionId: 'connection',
              actorId: 'alice',
              clientId: 'client',
              grantVersion: 1
            }
          ]
        },
        `Bearer ${config.authoritySecret}`
      )
    } finally {
      await first()
      await second()
    }
  })

  it('checks each distinct connection in a compatible batch', async () => {
    const { db, begin, active, clock } = fixture()
    const first = await begin()
    const duplicate = await begin()
    const second = await beginJourneyActivityOperation(
      db,
      {
        journeyId: 'journey',
        connectionId: 'second',
        actorId: 'alice',
        clientId: 'client',
        grantVersion: 1,
        aiEditingGeneration: 1n
      },
      clock
    )
    vi.mocked(postJson).mockClear()
    try {
      expect(await active()).toBe(true)
      expect(postJson).toHaveBeenCalledExactlyOnceWith(
        'https://auth.example/internal/reads/activity',
        {
          journeyId: 'journey',
          teamId: 'team',
          connections: expect.arrayContaining([
            {
              connectionId: 'connection',
              actorId: 'alice',
              clientId: 'client',
              grantVersion: 1
            },
            {
              connectionId: 'second',
              actorId: 'alice',
              clientId: 'client',
              grantVersion: 1
            }
          ])
        },
        `Bearer ${config.authoritySecret}`
      )
      expect(vi.mocked(postJson).mock.calls[0][1]).toHaveProperty(
        'connections.length',
        2
      )
    } finally {
      await first()
      await duplicate()
      await second()
    }
  })

  it.each(['first', 'second', 'both'] as const)(
    'rechecks all operation IDs when %s completes during authorization',
    async (completed) => {
      const { begin, active, operations } = fixture()
      const first = await begin()
      const firstId = [...operations.keys()][0]
      const second = await begin()
      const finishes =
        firstId === [...operations.keys()].sort()[0]
          ? [first, second]
          : [second, first]
      vi.mocked(postJson).mockImplementation(async () => {
        if (completed !== 'second') await finishes[0]()
        if (completed !== 'first') await finishes[1]()
        return { connectionIds: ['connection'] }
      })
      try {
        expect(await active()).toBe(completed !== 'both')
        await first()
        await second()
        expect(await active()).toBe(false)
      } finally {
        await first()
        await second()
      }
    }
  )

  it.each([
    { grantVersion: 2 },
    { clientId: 'new-client' },
    { actorId: 'bob' }
  ])(
    'does not display an old identity after the accepted %j identity finishes during authorization',
    async (identity) => {
      const { db, begin, active, clock } = fixture()
      const journey = await db.journey.findUnique({ where: { id: 'journey' } })
      db.journey.findUnique.mockResolvedValue({
        ...journey,
        team: {
          userTeams: [
            { userId: 'alice', role: 'member' },
            { userId: 'bob', role: 'member' }
          ]
        }
      } as never)
      db.journeyProfile.findMany.mockResolvedValue([
        { userId: 'alice' },
        { userId: 'bob' }
      ] as never)
      const finishOld = await begin()
      const currentIdentity = {
        journeyId: 'journey',
        connectionId: claims.connectionId,
        actorId: claims.subject,
        clientId: claims.clientId,
        grantVersion: claims.grantVersion,
        aiEditingGeneration: 1n,
        ...identity
      }
      const finishCurrent = await beginJourneyActivityOperation(
        db,
        currentIdentity,
        clock
      )
      vi.mocked(postJson).mockClear()
      vi.mocked(postJson).mockImplementation(async (_url, body) => {
        const { connections } = body as {
          connections: Array<{
            connectionId: string
            actorId: string
            clientId: string
            grantVersion: number
          }>
        }
        await finishCurrent()
        return {
          connectionIds: connections
            .filter(
              (candidate) =>
                candidate.grantVersion === currentIdentity.grantVersion &&
                candidate.clientId === currentIdentity.clientId &&
                candidate.actorId === currentIdentity.actorId
            )
            .map(({ connectionId }) => connectionId)
        }
      })
      try {
        expect(await active()).toBe(false)
        expect(postJson).toHaveBeenCalledTimes(2)
        expect(vi.mocked(postJson).mock.calls.map(([, body]) => body)).toEqual(
          expect.arrayContaining([
            {
              journeyId: 'journey',
              teamId: 'team',
              connections: [
                {
                  connectionId: 'connection',
                  actorId: 'alice',
                  clientId: 'client',
                  grantVersion: 1
                }
              ]
            },
            {
              journeyId: 'journey',
              teamId: 'team',
              connections: [
                {
                  connectionId: 'connection',
                  actorId: currentIdentity.actorId,
                  clientId: currentIdentity.clientId,
                  grantVersion: currentIdentity.grantVersion
                }
              ]
            }
          ])
        )
      } finally {
        await finishCurrent()
        await finishOld()
      }
    }
  )

  it('starts visible work on an edit and reuses its ID on subsequent edits and signals', async () => {
    const { db, clock, signal, active } = fixture()
    const first = await ensureJourneyActivityAfterEdit(
      db,
      'journey',
      claims,
      1n,
      clock
    )
    expect(first).toEqual({
      activityId: expect.any(String),
      expiresAt: '2026-12-04T00:30:00.000Z',
      observedAt: 'commit'
    })
    expect(await active()).toBe(true)
    vi.advanceTimersByTime(20 * 60 * 1000)
    expect(
      await ensureJourneyActivityAfterEdit(db, 'journey', claims, 1n, clock)
    ).toEqual({
      ...first,
      expiresAt: '2026-12-04T00:50:00.000Z'
    })
    expect((await signal('renew', first.activityId)).active).toBe(true)
    await signal('finish', first.activityId)
    expect(await active()).toBe(false)
  })

  it('preserves an explicitly started ID on an edit', async () => {
    const { db, clock, signal } = fixture()
    const activityId = randomUUID()
    await signal('start', activityId)
    vi.advanceTimersByTime(10 * 60 * 1000)
    expect(
      await ensureJourneyActivityAfterEdit(db, 'journey', claims, 1n, clock)
    ).toEqual({
      activityId,
      expiresAt: '2026-12-04T00:40:00.000Z',
      observedAt: 'commit'
    })
  })

  it.each(['expired', 'finished'] as const)(
    'starts a fresh ID after %s work and ignores an old finish',
    async (reason) => {
      const { db, clock, signal, active } = fixture()
      const first = await ensureJourneyActivityAfterEdit(
        db,
        'journey',
        claims,
        1n,
        clock
      )
      if (reason === 'expired') vi.advanceTimersByTime(30 * 60 * 1000)
      else await signal('finish', first.activityId)
      expect(await active()).toBe(false)
      const next = await ensureJourneyActivityAfterEdit(
        db,
        'journey',
        claims,
        1n,
        clock
      )
      expect(next.activityId).not.toBe(first.activityId)
      await signal('finish', first.activityId)
      expect((await signal('renew', first.activityId)).active).toBe(false)
      expect(await active()).toBe(true)
      await signal('finish', next.activityId)
      expect(await active()).toBe(false)
    }
  )

  it.each([
    { subject: 'bob' },
    { clientId: 'other-client' },
    { grantVersion: 2 }
  ])(
    'does not reuse activity with stale identity or grant %j',
    async (change) => {
      const { db, clock, signal } = fixture()
      const activityId = randomUUID()
      await signal('start', activityId)
      const next = await ensureJourneyActivityAfterEdit(
        db,
        'journey',
        { ...claims, ...change },
        1n,
        clock
      )
      expect(next.activityId).not.toBe(activityId)
    }
  )

  it('does not reuse activity from a previous AI-setting generation', async () => {
    const { db, clock, signal } = fixture()
    const activityId = randomUUID()
    await signal('start', activityId)
    expect(
      (await ensureJourneyActivityAfterEdit(db, 'journey', claims, 2n, clock))
        .activityId
    ).not.toBe(activityId)
  })

  it.each(['connection', 'journey'] as const)(
    'cannot renew or finish another %s activity',
    async (boundary) => {
      const { db, clock, signal, active, activities } = fixture()
      const first = await ensureJourneyActivityAfterEdit(
        db,
        'journey',
        claims,
        1n,
        clock
      )
      vi.advanceTimersByTime(10 * 60 * 1000)
      const identity =
        boundary === 'connection'
          ? { ...claims, connectionId: 'second' }
          : claims
      const journeyId = boundary === 'journey' ? 'other-journey' : 'journey'
      expect(
        (
          await signal(
            'renew',
            first.activityId,
            randomUUID(),
            identity,
            journeyId
          )
        ).active
      ).toBe(false)
      await signal(
        'finish',
        first.activityId,
        randomUUID(),
        identity,
        journeyId
      )
      await renewJourneyActivityAfterSave(db, journeyId, identity, 1n, clock)
      expect(
        activities.get('connection:journey')?.expiresAt.toISOString()
      ).toBe(first.expiresAt)
      expect(await active()).toBe(true)
      const next = await ensureJourneyActivityAfterEdit(
        db,
        journeyId,
        identity,
        1n,
        clock
      )
      expect(next.activityId).not.toBe(first.activityId)
      expect(activities.get('connection:journey')?.activityId).toBe(
        first.activityId
      )
    }
  )

  it('erases activity and signal receipts through existing connection-retirement cleanup', async () => {
    const { db, clock } = fixture()
    const namespace = {
      id: 'connection',
      actorId: 'alice',
      clientId: 'client',
      retiredAt: null
    }
    db.mcpEditNamespace.findMany
      .mockResolvedValue([])
      .mockResolvedValueOnce([namespace] as never)
    db.$transaction.mockImplementation(async (callback) =>
      (callback as (tx: PrismaClient) => Promise<unknown>)(db)
    )
    vi.mocked(postJson).mockResolvedValue({
      observedAt: clock().toISOString(),
      connections: [
        {
          id: 'connection',
          userId: 'alice',
          clientId: 'client',
          expiresAt: clock().toISOString(),
          revokedAt: clock().toISOString(),
          accountRetired: false,
          historyGeneration: 0,
          historyPurgeRequestedAt: null
        }
      ]
    })
    expect(await cleanupJourneyEdits(db, config, clock)).toBe(0)
    expect(db.mcpJourneyActivity.deleteMany).toHaveBeenCalledWith({
      where: { connectionId: 'connection' }
    })
    expect(db.mcpJourneyActivitySignal.deleteMany).toHaveBeenCalledWith({
      where: { connectionId: 'connection' }
    })
    expect(db.mcpEditNamespace.updateMany).toHaveBeenCalledWith({
      where: { id: 'connection', retiredAt: null },
      data: { retiredAt: clock() }
    })
  })

  it.each(['expiry', 'retirement', 'lookup'])(
    'keeps history cleanup and purge acknowledgment independent of an activity %s deletion failure',
    async (failure) => {
      const { db, clock, begin, operations } = fixture()
      const finish = await begin()
      const operationIds = [...operations.keys()]
      const tx = mockDeep<PrismaClient>()
      const namespace = {
        id: 'connection',
        actorId: 'alice',
        clientId: 'client',
        retiredAt: null
      }
      db.mcpEditNamespace.findMany
        .mockResolvedValue([])
        .mockResolvedValueOnce([namespace] as never)
      db.$transaction.mockImplementation(async (callback) =>
        (callback as (transaction: PrismaClient) => Promise<unknown>)(tx)
      )
      tx.mcpEditExecution.count.mockResolvedValue(0)
      const deletionError = new Error('Activity operation table unavailable')
      if (failure === 'lookup') {
        db.mcpJourneyActivityOperation.findMany.mockRejectedValueOnce(
          deletionError
        )
      } else if (failure === 'expiry') {
        db.mcpJourneyActivityOperation.deleteMany.mockRejectedValueOnce(
          deletionError
        )
      } else {
        const deleteMany =
          db.mcpJourneyActivityOperation.deleteMany.getMockImplementation()!
        db.mcpJourneyActivityOperation.deleteMany.mockImplementation((args) => {
          if (args?.where?.id) throw deletionError
          return deleteMany(args)
        })
        tx.mcpJourneyActivityOperation.deleteMany.mockRejectedValue(
          deletionError
        )
      }
      vi.mocked(postJson).mockImplementation(async (url) => {
        if (!url.endsWith('/connections')) return {}
        return {
          observedAt: clock().toISOString(),
          connections: [
            {
              id: namespace.id,
              userId: namespace.actorId,
              clientId: namespace.clientId,
              expiresAt: clock().toISOString(),
              revokedAt: clock().toISOString(),
              accountRetired: true,
              historyGeneration: 1,
              historyPurgeRequestedAt: clock().toISOString()
            }
          ]
        }
      })

      expect(await cleanupJourneyEdits(db, config, clock)).toBe(1)
      expect(tx.mcpEditAudit.deleteMany).toHaveBeenCalledWith({
        where: { namespaceId: namespace.id, expiresAt: { lte: clock() } }
      })
      expect(tx.mcpEditHistory.deleteMany).toHaveBeenCalledWith({
        where: { namespaceId: namespace.id }
      })
      expect(tx.mcpEditNamespace.updateMany).toHaveBeenCalledWith({
        where: { id: namespace.id, retiredAt: null },
        data: { retiredAt: clock() }
      })
      expect(tx.mcpEditNamespace.updateMany).toHaveBeenCalledWith({
        where: {
          id: namespace.id,
          OR: [{ actorId: { not: null } }, { clientId: { not: null } }]
        },
        data: { actorId: null, clientId: null }
      })
      expect(postJson).toHaveBeenCalledWith(
        'https://auth.example/internal/reads/purge-complete',
        { connectionId: namespace.id, requestedAt: clock().toISOString() },
        `Bearer ${config.authoritySecret}`
      )
      expect(tx.mcpJourneyActivityOperation.deleteMany).not.toHaveBeenCalled()
      if (failure !== 'lookup')
        expect(db.mcpJourneyActivityOperation.deleteMany).toHaveBeenCalledWith({
          where: { id: { in: operationIds } }
        })

      db.mcpJourneyActivityOperation.deleteMany.mockImplementation(
        ({ where } = {}) => {
          if (where?.id) operations.clear()
          return resolved({ count: 0 })
        }
      )
      db.mcpEditNamespace.findMany.mockResolvedValueOnce([
        {
          ...namespace,
          retiredAt: clock(),
          actorId: null,
          clientId: null
        }
      ] as never)
      expect(await cleanupJourneyEdits(db, config, clock)).toBe(0)
      expect(operations.size).toBe(0)
      await finish()
    }
  )

  it('shows planning work, renews on a substantive turn and finishes without touching content or revisions', async () => {
    const { db, signal, active } = fixture()
    const activity = randomUUID()
    expect(await signal('start', activity)).toMatchObject({
      active: true,
      expiresAt: '2026-12-04T00:30:00.000Z'
    })
    expect(await active()).toBe(true)
    vi.advanceTimersByTime(20 * 60 * 1000)
    expect(await signal('renew', activity)).toMatchObject({
      active: true,
      expiresAt: '2026-12-04T00:50:00.000Z'
    })
    vi.advanceTimersByTime(15 * 60 * 1000)
    expect(await active()).toBe(true)
    await signal('finish', activity)
    expect(await active()).toBe(false)
    expect(db.journey.update).not.toHaveBeenCalled()
    expect(db.journeyRevision.update).not.toHaveBeenCalled()
    expect(db.mcpEditHistory.create).not.toHaveBeenCalled()
  })

  it('expires at exactly 30 minutes and requires an explicit new session after timeout', async () => {
    const { signal, active } = fixture()
    const activity = randomUUID()
    await signal('start', activity)
    vi.advanceTimersByTime(30 * 60 * 1000)
    expect(await active()).toBe(false)
    expect((await signal('renew', activity)).active).toBe(false)
    expect((await signal('start', activity)).active).toBe(false)
    expect((await signal('start', randomUUID())).active).toBe(true)
  })

  it('replays duplicate signals without extending inactivity or restarting finished work', async () => {
    const { signal, active, activities } = fixture()
    const activity = randomUUID(),
      key = randomUUID()
    const first = await signal('start', activity, key)
    vi.advanceTimersByTime(10 * 60 * 1000)
    expect(await signal('start', activity, key)).toEqual(first)
    expect(activities.get('connection:journey')?.expiresAt.toISOString()).toBe(
      '2026-12-04T00:30:00.000Z'
    )
    await signal('finish', activity)
    await signal('start', activity, key)
    expect(await active()).toBe(false)
    await expect(signal('renew', activity, key)).rejects.toThrow(
      'VALIDATION_FAILED'
    )
  })

  it('a delayed finish or renewal cannot end or replace newer work', async () => {
    const { signal, active, activities } = fixture()
    const old = randomUUID(),
      current = randomUUID()
    await signal('start', old)
    await signal('finish', old)
    await signal('start', current)
    await signal('finish', old)
    expect((await signal('renew', old)).active).toBe(false)
    expect(await active()).toBe(true)
    expect(activities.get('connection:journey')?.activityId).toBe(current)
  })

  it('keeps one aggregate display state until both edit connections finish, including a fresh reader', async () => {
    const { db, signal, active, clock } = fixture()
    const first = randomUUID(),
      second = randomUUID()
    await signal('start', first)
    await signal('start', second, randomUUID(), {
      ...claims,
      connectionId: 'second'
    })
    await signal('finish', first)
    expect(await readJourneyActivity(db, 'journey', config, clock)).toBe(true)
    await signal('finish', second, randomUUID(), {
      ...claims,
      connectionId: 'second'
    })
    expect(await active()).toBe(false)
  })

  it('renews only currently active explicit work after a successful save', async () => {
    const { db, signal, activities, clock } = fixture()
    await renewJourneyActivityAfterSave(db, 'journey', claims, 1n, clock)
    expect(activities.size).toBe(0)
    await signal('start', randomUUID())
    vi.advanceTimersByTime(20 * 60 * 1000)
    await renewJourneyActivityAfterSave(db, 'journey', claims, 1n, clock)
    expect(activities.get('connection:journey')?.expiresAt.toISOString()).toBe(
      '2026-12-04T00:50:00.000Z'
    )
    vi.advanceTimersByTime(30 * 60 * 1000)
    await renewJourneyActivityAfterSave(db, 'journey', claims, 1n, clock)
    expect(activities.get('connection:journey')?.expiresAt.toISOString()).toBe(
      '2026-12-04T00:50:00.000Z'
    )
  })

  it('excludes revoked/expired connections and fails closed when current authority is unavailable', async () => {
    const { signal, active } = fixture()
    await signal('start', randomUUID())
    vi.mocked(postJson).mockResolvedValue({ connectionIds: [] })
    expect(await active()).toBe(false)
    vi.mocked(postJson).mockRejectedValue(new Error('offline'))
    expect(await active()).toBe(false)
  })

  it('does not deliver activity that expires during the current-connection check', async () => {
    const { signal, active } = fixture()
    await signal('start', randomUUID())
    vi.mocked(postJson).mockImplementation(async () => {
      vi.advanceTimersByTime(30 * 60 * 1000)
      return { connectionIds: ['connection'] }
    })
    expect(await active()).toBe(false)
  })

  it.each([
    'actor-access',
    'ai-disabled',
    'ai-generation',
    'team-changed',
    'profile-removed',
    'journey-removed'
  ])(
    'rechecks %s after waiting for the connection authority',
    async (change) => {
      const { db, signal, active } = fixture()
      await signal('start', randomUUID())
      const journey = await db.journey.findUnique({ where: { id: 'journey' } })
      vi.mocked(postJson).mockImplementation(async () => {
        if (change === 'profile-removed')
          db.journeyProfile.findMany.mockResolvedValue([])
        else if (change === 'journey-removed')
          db.journey.findUnique.mockResolvedValue(null)
        else
          db.journey.findUnique.mockResolvedValue({
            ...journey,
            ...(change === 'actor-access' ? { team: { userTeams: [] } } : {}),
            ...(change === 'ai-disabled' ? { aiEditingEnabled: false } : {}),
            ...(change === 'ai-generation' ? { aiEditingGeneration: 2n } : {}),
            ...(change === 'team-changed' ? { teamId: 'other-team' } : {})
          } as never)
        return { connectionIds: ['connection'] }
      })
      expect(await active()).toBe(false)
    }
  )

  it('rechecks journey eligibility, AI-setting generation, terms and current authoring rights', async () => {
    const { db, signal, active } = fixture()
    await signal('start', randomUUID())
    const journey = await db.journey.findUnique({ where: { id: 'journey' } })
    for (const patch of [
      { aiEditingEnabled: false },
      { aiEditingGeneration: 2n },
      { template: true },
      { status: 'archived' },
      { team: { userTeams: [] } }
    ]) {
      db.journey.findUnique.mockResolvedValue({ ...journey, ...patch } as never)
      expect(await active()).toBe(false)
    }
    db.journey.findUnique.mockResolvedValue(journey)
    db.journeyProfile.findMany.mockResolvedValue([])
    expect(await active()).toBe(false)
  })
})
