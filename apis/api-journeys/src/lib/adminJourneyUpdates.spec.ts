import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import {
  readAdminJourneyUpdate,
  subscribeAdminJourneyUpdates
} from './adminJourneyUpdates'
import { readJourneyActivity } from './mcpActivity'

vi.mock('./mcpActivity', () => ({
  readJourneyActivity: vi.fn(async () => false)
}))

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
  beforeEach(() => vi.mocked(readJourneyActivity).mockResolvedValue(false))

  afterEach(() => vi.useRealTimers())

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
