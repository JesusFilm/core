import { mockDeep } from 'vitest-mock-extended'

import type { Prisma } from '@core/prisma/journeys/client'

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

    await captureJourneyEdits(tx, {
      creatorId: 'authenticated-account',
      journeyId: 'saved-journey',
      source: 'admin',
      kind: 'redo',
      actionCount: 1
    })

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
