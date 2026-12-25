import { mockDeep } from 'vitest-mock-extended'

import {
  type PrismaClient,
  UserJourneyRole,
  UserTeamRole
} from '@core/prisma/journeys/client'

import {
  readAdminJourneyUpdate,
  subscribeAdminJourneyUpdates
} from './adminJourneyUpdates'
import { readJourneyActivity } from './mcpActivity'

vi.mock('./mcpActivity', () => ({
  readJourneyActivity: vi.fn(async () => false)
}))

function fixture(unrelatedMemberCount = 0) {
  const db = mockDeep<PrismaClient>()
  db.journey.findUnique.mockResolvedValue({
    id: 'journey',
    deletedAt: null,
    template: false,
    userJourneys: Array.from({ length: unrelatedMemberCount }, (_, index) => ({
      userId: `other-${index}`,
      role: UserJourneyRole.owner
    })),
    team: {
      userTeams: [
        ...Array.from({ length: unrelatedMemberCount }, (_, index) => ({
          userId: `other-${index}`,
          role: UserTeamRole.manager
        })),
        { userId: 'alice', role: UserTeamRole.member }
      ]
    }
  } as never)
  db.userRole.findUnique.mockResolvedValue(null)
  db.journeyRevision.findUnique.mockResolvedValue({
    journeyId: 'journey',
    revision: 7n,
    lastMcpRevision: 6n,
    lastMcpFocusStepId: 'step',
    lastTransactionId: null
  })
  return db
}

describe('authorized Admin revision delivery', () => {
  beforeEach(() => vi.mocked(readJourneyActivity).mockResolvedValue(false))

  afterEach(() => vi.useRealTimers())

  it.each([0, 1000])(
    'keeps two idle tabs scoped to subscriber access with %i unrelated members',
    async (unrelatedMemberCount) => {
      vi.useFakeTimers()
      const db = fixture(unrelatedMemberCount)
      const streams = Array.from({ length: 2 }, () =>
        subscribeAdminJourneyUpdates(db, 'journey', 'alice', {
          authorityUrl: 'https://auth.example',
          authoritySecret: 'controlled-secret'
        })
      )
      const initial = await Promise.all(streams.map((stream) => stream.next()))
      expect(initial.map(({ value }) => value)).toEqual([
        {
          revision: '6',
          currentRevision: '7',
          focusStepId: 'step',
          agentActive: false
        },
        initial[0].value
      ])
      const delivered = vi.fn()
      const pending = streams.map((stream) => stream.next().then(delivered))
      await vi.advanceTimersByTimeAsync(3000)
      expect(delivered).not.toHaveBeenCalled()

      expect(db.journey.findUnique).toHaveBeenCalledTimes(16)
      for (const [query] of db.journey.findUnique.mock.calls) {
        expect(query).toEqual({
          where: { id: 'journey', deletedAt: null },
          select: {
            template: true,
            userJourneys: {
              where: { userId: 'alice' },
              select: { userId: true, role: true }
            },
            team: {
              select: {
                userTeams: {
                  where: { userId: 'alice' },
                  select: { userId: true, role: true }
                }
              }
            }
          }
        })
      }
      expect(db.userRole.findUnique).toHaveBeenCalledTimes(16)
      for (const [query] of db.userRole.findUnique.mock.calls) {
        expect(query).toEqual({
          where: { userId: 'alice' },
          select: { roles: true }
        })
      }
      await Promise.all(streams.map((stream) => stream.return?.()))
      await Promise.all(pending)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it.each([
    { journeyRole: UserJourneyRole.owner },
    { journeyRole: UserJourneyRole.editor },
    { teamRole: UserTeamRole.manager },
    { teamRole: UserTeamRole.member },
    { template: true, roles: ['publisher'] }
  ])('preserves editor access for %j', async (access) => {
    const db = fixture()
    db.journey.findUnique.mockResolvedValue({
      template: access.template ?? false,
      userJourneys: access.journeyRole
        ? [{ userId: 'alice', role: access.journeyRole }]
        : [],
      team: access.teamRole
        ? { userTeams: [{ userId: 'alice', role: access.teamRole }] }
        : null
    } as never)
    db.userRole.findUnique.mockResolvedValue({
      roles: access.roles ?? []
    } as never)

    await expect(
      readAdminJourneyUpdate(db, 'journey', 'alice')
    ).resolves.toEqual({
      revision: '6',
      currentRevision: '7',
      focusStepId: 'step',
      agentActive: false
    })
  })

  it.each([
    { template: false, roles: ['publisher'] },
    { template: true, roles: [] }
  ])('denies pending journey access for %j', async ({ template, roles }) => {
    const db = fixture()
    db.journey.findUnique.mockResolvedValue({
      template,
      userJourneys: [
        { userId: 'alice', role: UserJourneyRole.inviteRequested }
      ],
      team: null
    } as never)
    db.userRole.findUnique.mockResolvedValue({ roles } as never)

    await expect(
      readAdminJourneyUpdate(db, 'journey', 'alice')
    ).rejects.toMatchObject({
      extensions: { code: 'FORBIDDEN' }
    })
    expect(db.journeyRevision.findUnique).not.toHaveBeenCalled()
  })

  it('denies a subscriber whose access is removed during the remote activity lookup', async () => {
    const db = fixture()
    vi.mocked(readJourneyActivity).mockImplementationOnce(async () => {
      db.journey.findUnique.mockResolvedValue(null)
      return true
    })
    await expect(
      readAdminJourneyUpdate(db, 'journey', 'alice', {
        authorityUrl: 'https://auth.example',
        authoritySecret: 'controlled-secret'
      })
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
  })

  it('rechecks membership after remote activity even while other members retain access', async () => {
    const db = fixture()
    vi.mocked(readJourneyActivity).mockImplementationOnce(async () => {
      db.journey.findUnique.mockResolvedValue({
        template: false,
        userJourneys: [{ userId: 'bob', role: UserJourneyRole.owner }],
        team: { userTeams: [{ userId: 'bob', role: UserTeamRole.manager }] }
      } as never)
      return true
    })

    await expect(
      readAdminJourneyUpdate(db, 'journey', 'alice', {
        authorityUrl: 'https://auth.example',
        authoritySecret: 'controlled-secret'
      })
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    expect(db.journey.findUnique).toHaveBeenCalledTimes(2)
  })

  it('rechecks publisher access after remote activity', async () => {
    const db = fixture()
    db.journey.findUnique.mockResolvedValue({
      template: true,
      userJourneys: [],
      team: null
    } as never)
    db.userRole.findUnique.mockResolvedValue({ roles: ['publisher'] } as never)
    vi.mocked(readJourneyActivity).mockImplementationOnce(async () => {
      db.userRole.findUnique.mockResolvedValue({ roles: [] } as never)
      return true
    })

    await expect(
      readAdminJourneyUpdate(db, 'journey', 'alice', {
        authorityUrl: 'https://auth.example',
        authoritySecret: 'controlled-secret'
      })
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    expect(db.userRole.findUnique).toHaveBeenCalledTimes(2)
  })

  it.each([null, 6n])(
    'delivers in-flight activity and reconnects with MCP revision %s',
    async (lastMcpRevision) => {
      vi.useFakeTimers()
      const db = fixture()
      db.journeyRevision.findUnique.mockResolvedValue({
        journeyId: 'journey',
        revision: 7n,
        lastMcpRevision,
        lastMcpFocusStepId: 'step',
        lastTransactionId: null
      })
      const revision = lastMcpRevision?.toString() ?? '0'
      const stream = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
      expect((await stream.next()).value).toMatchObject({
        revision,
        agentActive: false
      })
      vi.mocked(readJourneyActivity).mockResolvedValue(true)
      const next = stream.next()
      await vi.advanceTimersByTimeAsync(1000)
      expect((await next).value).toEqual({
        revision,
        currentRevision: '7',
        focusStepId: 'step',
        agentActive: true
      })
      await stream.return?.()
      const reconnect = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
      expect((await reconnect.next()).value).toMatchObject({
        revision,
        agentActive: true
      })
      vi.mocked(readJourneyActivity).mockResolvedValue(false)
      const expired = reconnect.next()
      await vi.advanceTimersByTimeAsync(1000)
      expect((await expired).value).toMatchObject({
        revision,
        agentActive: false
      })
      await reconnect.return?.()
      expect(db.block.findMany).not.toHaveBeenCalled()
    }
  )

  it('recovers the latest committed notice on initial subscribe and reconnect without reading content', async () => {
    const db = fixture()
    const first = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
    expect((await first.next()).value).toEqual({
      revision: '6',
      currentRevision: '7',
      focusStepId: 'step',
      agentActive: false
    })
    await first.return?.()
    const reconnect = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
    expect((await reconnect.next()).value).toMatchObject({ revision: '6' })
    expect(db.block.findMany).not.toHaveBeenCalled()
    await reconnect.return?.()
  })

  it('delivers an Admin-only commit while the MCP revision and presence stay the same', async () => {
    vi.useFakeTimers()
    const db = fixture()
    const stream = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
    const initial = (await stream.next()).value
    db.journeyRevision.findUnique.mockResolvedValue({
      journeyId: 'journey',
      revision: 8n,
      lastMcpRevision: 6n,
      lastMcpFocusStepId: 'step',
      lastTransactionId: null
    })

    const next = stream.next()
    await vi.advanceTimersByTimeAsync(1000)
    await stream.return?.()
    expect(await next).toEqual({
      done: false,
      value: { ...initial, currentRevision: '8' }
    })
  })

  it('delivers a later database marker once, skipping unchanged marker reads', async () => {
    vi.useFakeTimers()
    const db = fixture()
    const stream = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
    await stream.next()
    const next = stream.next()
    await vi.advanceTimersByTimeAsync(1000)
    db.journeyRevision.findUnique.mockResolvedValue({
      journeyId: 'journey',
      revision: 8n,
      lastMcpRevision: 8n,
      lastMcpFocusStepId: null,
      lastTransactionId: null
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await next).value).toEqual({
      revision: '8',
      currentRevision: '8',
      focusStepId: null,
      agentActive: false
    })
    await stream.return?.()
  })

  it('rejects unrelated users and confirmed permission loss before delivering a marker', async () => {
    vi.useFakeTimers()
    const db = fixture()
    await expect(
      readAdminJourneyUpdate(db, 'journey', 'bob')
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    const stream = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
    await stream.next()
    db.journey.findUnique.mockResolvedValue(null)
    const next = stream.next()
    const denied = expect(next).rejects.toMatchObject({
      extensions: { code: 'FORBIDDEN' }
    })
    await vi.advanceTimersByTimeAsync(1000)
    await denied
    expect(db.journeyRevision.findUnique).toHaveBeenCalledTimes(1)
  })

  it('stops sleeping and reading as soon as the subscription ends', async () => {
    vi.useFakeTimers()
    const db = fixture()
    const stream = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
    await stream.next()
    const next = stream.next()
    await stream.return?.()
    expect((await next).done).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(db.journeyRevision.findUnique).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
