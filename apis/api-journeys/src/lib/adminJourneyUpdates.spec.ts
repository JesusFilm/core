import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import {
  readAdminJourneyUpdate,
  subscribeAdminJourneyUpdates
} from './adminJourneyUpdates'

function fixture() {
  const db = mockDeep<PrismaClient>()
  db.journey.findUnique.mockResolvedValue({
    id: 'journey',
    deletedAt: null,
    userJourneys: [],
    team: { userTeams: [{ userId: 'alice', role: 'member' }] }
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
  afterEach(() => vi.useRealTimers())

  it('recovers the latest committed notice on initial subscribe and reconnect without reading content', async () => {
    const db = fixture()
    const first = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
    expect((await first.next()).value).toEqual({
      revision: '6',
      currentRevision: '7',
      focusStepId: 'step'
    })
    await first.return?.()
    const reconnect = subscribeAdminJourneyUpdates(db, 'journey', 'alice')
    expect((await reconnect.next()).value).toMatchObject({ revision: '6' })
    expect(db.block.findMany).not.toHaveBeenCalled()
    await reconnect.return?.()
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
      focusStepId: null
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
