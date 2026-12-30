import { mockDeep } from 'vitest-mock-extended'

import type { Prisma } from '@core/prisma/journeys/client'

import { adminActionScope } from './adminActionScope'
import { captureJourneyEdits } from './journeyEditEvents'

describe('committed journey edit capture', () => {
  it('uses the supplied transaction for Admin attribution and leaves IDs and time to persistence', async () => {
    const tx = mockDeep<Prisma.TransactionClient>()
    tx.journey.findUniqueOrThrow.mockResolvedValue({
      teamId: 'owning-team'
    } as never)
    const rows: Prisma.JourneyEditEventCreateManyInput[] = []
    tx.journeyEditEvent.createMany.mockImplementation((args) => {
      const data = args!.data
      rows.push(...(Array.isArray(data) ? data : [data]))
      return Promise.resolve({ count: rows.length }) as never
    })

    tx.journeyAdminAction.createMany.mockResolvedValue({ count: 1 })
    await adminActionScope.run(
      { actionHash: 'key', creatorId: 'authenticated-account' },
      () =>
        captureJourneyEdits(tx, {
          journeyId: 'saved-journey',
          source: 'admin',
          kind: 'redo'
        })
    )

    expect(rows).toEqual([
      {
        creatorId: 'authenticated-account',
        journeyId: 'saved-journey',
        teamId: 'owning-team',
        source: 'admin',
        kind: 'redo'
      }
    ])
  })

  it('accepts concurrent requests sharing an Admin Command only once', async () => {
    const tx = mockDeep<Prisma.TransactionClient>()
    const keys = new Set<string>()
    const rows: Prisma.JourneyEditEventCreateManyInput[] = []
    tx.journeyAdminAction.createMany.mockImplementation((args) => {
      const row = args!.data as Prisma.JourneyAdminActionCreateManyInput
      const key = JSON.stringify([row.journeyId, row.actionHash])
      if (keys.has(key)) return Promise.resolve({ count: 0 }) as never
      keys.add(key)
      return Promise.resolve({ count: 1 }) as never
    })
    tx.journey.findUniqueOrThrow.mockResolvedValue({ teamId: 'team' } as never)
    tx.journeyEditEvent.createMany.mockImplementation((args) => {
      const data = Array.isArray(args!.data) ? args!.data : [args!.data]
      rows.push(...data)
      return Promise.resolve({ count: data.length }) as never
    })
    await adminActionScope.run(
      { creatorId: 'actor', actionHash: 'shared' },
      () =>
        Promise.all([
          captureJourneyEdits(tx, { source: 'admin', journeyId: 'journey' }),
          captureJourneyEdits(tx, { source: 'admin', journeyId: 'journey' })
        ])
    )
    expect(keys.size).toBe(1)
    expect(rows).toEqual([
      {
        creatorId: 'actor',
        journeyId: 'journey',
        teamId: 'team',
        source: 'admin',
        kind: 'edit'
      }
    ])
  })

  it('does not inherit Admin identity, replay keys or Undo kind on the MCP path', async () => {
    const tx = mockDeep<Prisma.TransactionClient>()
    tx.journey.findUniqueOrThrow.mockResolvedValue({ teamId: 'team' } as never)
    await adminActionScope.run(
      { creatorId: 'other-actor', actionHash: 'key', kind: 'undo' },
      () =>
        captureJourneyEdits(tx, {
          source: 'mcp',
          creatorId: 'trusted-mcp-actor',
          journeyId: 'journey',
          actionCount: 1,
          kind: 'edit'
        })
    )
    expect(tx.journeyAdminAction.createMany).not.toHaveBeenCalled()
    expect(tx.journeyEditEvent.createMany).toHaveBeenCalledWith({
      data: [
        {
          creatorId: 'trusted-mcp-actor',
          journeyId: 'journey',
          teamId: 'team',
          source: 'mcp',
          kind: 'edit'
        }
      ]
    })
  })

  it('does not need attribution or persistence for zero accepted actions', async () => {
    const tx = mockDeep<Prisma.TransactionClient>()
    tx.journey.findUniqueOrThrow.mockRejectedValue(
      new Error('No journey lookup expected')
    )
    tx.journeyEditEvent.createMany.mockRejectedValue(
      new Error('No write expected')
    )
    await expect(
      captureJourneyEdits(tx, {
        creatorId: 'account',
        journeyId: 'journey',
        source: 'mcp',
        kind: 'edit',
        actionCount: 0
      })
    ).resolves.toBeUndefined()
  })

  it.each([-1, 1.5, NaN, Infinity])(
    'rejects an invalid accepted count of %s',
    async (actionCount) => {
      const tx = mockDeep<Prisma.TransactionClient>()
      await expect(
        captureJourneyEdits(tx, {
          creatorId: 'account',
          journeyId: 'journey',
          source: 'mcp',
          kind: 'edit',
          actionCount
        })
      ).rejects.toThrow('Invalid committed edit count')
      expect(tx.journeyEditEvent.createMany).not.toHaveBeenCalled()
    }
  )
})
