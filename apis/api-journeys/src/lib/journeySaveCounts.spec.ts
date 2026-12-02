import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import { countJourneySave, readJourneySaveCounts } from './journeySaveCounts'

describe('journey save counts', () => {
  it('reads existing journeys without captured saves as zero', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.journeySaveCounts.findUnique.mockResolvedValue(null)
    await expect(readJourneySaveCounts(tx, 'existing')).resolves.toEqual({
      adminSaveCount: 0n,
      mcpSaveCount: 0n
    })
  })

  it('reads lifetime totals without exposing the deduplication marker', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.journeySaveCounts.findUnique.mockResolvedValue({
      adminSaveCount: 2n,
      mcpSaveCount: 3n
    } as never)
    await expect(readJourneySaveCounts(tx, 'journey')).resolves.toEqual({
      adminSaveCount: 2n,
      mcpSaveCount: 3n
    })
    expect(tx.journeySaveCounts.findUnique).toHaveBeenCalledWith({
      where: { journeyId: 'journey' },
      select: { adminSaveCount: true, mcpSaveCount: true }
    })
  })

  it('does not write for a non-content operation', async () => {
    const tx = mockDeep<PrismaClient>()
    await countJourneySave(tx, {
      journeyId: 'journey',
      source: 'mcp',
      contentChanged: false
    })
    expect(tx.$executeRaw).not.toHaveBeenCalled()
  })

  it.each(['admin', 'mcp'] as const)(
    'binds the explicit journey and %s source to the owning transaction only',
    async (source) => {
      const tx = mockDeep<PrismaClient>()
      await countJourneySave(tx, {
        journeyId: 'direct-owner',
        source,
        contentChanged: true
      })
      const [, journeyId, adminCount, mcpCount] = tx.$executeRaw.mock.calls[0]
      expect([journeyId, adminCount, mcpCount]).toEqual(
        source === 'admin' ? ['direct-owner', 1n, 0n] : ['direct-owner', 0n, 1n]
      )
      expect(tx.$executeRaw).toHaveBeenCalledOnce()
      expect(tx.journey.update).not.toHaveBeenCalled()
      expect(tx.journeyRevision.update).not.toHaveBeenCalled()
    }
  )
})
