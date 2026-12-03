import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import { adminActionScope } from './adminActionScope'
import { countJourneySave, readJourneySaveCounts } from './journeySaveCounts'

describe('journey save counts', () => {
  it('counts an authorized Admin action once across committed mutations, then counts a later action', async () => {
    const keys = new Set<string>()
    let actions = 0
    const transaction = () => {
      const tx = mockDeep<PrismaClient>()
      tx.journeyAdminAction.createMany.mockImplementation((args) => {
        const row = args?.data as { journeyId: string; actionHash: string }
        const key = JSON.stringify([row.journeyId, row.actionHash])
        if (keys.has(key)) return Promise.resolve({ count: 0 }) as never
        keys.add(key)
        return Promise.resolve({ count: 1 }) as never
      })
      tx.journeySaveCounts.update.mockImplementation(({ data }) => {
        actions += (data.adminActionCount as { increment: number }).increment
        return Promise.resolve({}) as never
      })
      return tx
    }
    const save = (journeyId = 'journey') =>
      countJourneySave(transaction(), {
        journeyId,
        source: 'admin',
        contentChanged: true
      })
    await adminActionScope.run('gesture-1', async () => {
      await save()
      await save()
    })
    expect(actions).toBe(1)
    await adminActionScope.run('gesture-2', save)
    expect(actions).toBe(2)
    await adminActionScope.run('gesture-1', save)
    expect(actions).toBe(2)
    await adminActionScope.run('gesture-1', () => save('other-journey'))
    expect(actions).toBe(3)
  })

  it('counts three MCP actions in one save without using an Admin identity', async () => {
    const tx = mockDeep<PrismaClient>()
    await adminActionScope.run('unrelated-admin-action', () =>
      countJourneySave(tx, {
        journeyId: 'journey',
        source: 'mcp',
        contentChanged: true,
        actionCount: 3
      })
    )
    expect(tx.$executeRaw).toHaveBeenCalledOnce()
    expect(tx.journeyAdminAction.createMany).not.toHaveBeenCalled()
    expect(tx.journeySaveCounts.update).toHaveBeenCalledWith({
      where: { journeyId: 'journey' },
      data: { mcpActionCount: { increment: 3 } }
    })
  })

  it('does not consume an action identity for a no-op', async () => {
    const tx = mockDeep<PrismaClient>()
    await adminActionScope.run('gesture', () =>
      countJourneySave(tx, {
        journeyId: 'journey',
        source: 'admin',
        contentChanged: false
      })
    )
    expect(tx.journeyAdminAction.createMany).not.toHaveBeenCalled()
    expect(tx.journeySaveCounts.update).not.toHaveBeenCalled()
  })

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
