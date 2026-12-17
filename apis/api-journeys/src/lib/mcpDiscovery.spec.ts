import { mockDeep } from 'vitest-mock-extended'

import type { Prisma } from '@core/prisma/journeys/client'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import { type ReadCredential, listInput } from '@core/yoga/mcp/readContract'

import {
  discoverJourneys,
  discoveryCursor,
  dynamicJourneyWhere
} from './mcpDiscovery'

const secret = 'synthetic-discovery-secret-at-least-32'
const claims = {
  ...dynamicPolicy,
  subject: 'alice',
  clientId: 'client',
  connectionId: 'connection',
  grantVersion: 1,
  mode: 'view'
} as ReadCredential

function fixture(size: number) {
  const db = mockDeep<Prisma.TransactionClient>()
  const journeys = Array.from({ length: size }, (_, index) => ({
    id: `journey-${String(index).padStart(5, '0')}`,
    teamId: 'team',
    title: `Journey ${index}`,
    status: 'draft' as const,
    aiEditingGeneration: 1n,
    revision: { revision: 1n }
  }))
  db.journey.findMany.mockImplementation((args) => {
    const after = args?.where?.id as { gt?: string } | undefined
    return Promise.resolve(
      journeys
        .filter(({ id }) => !after?.gt || id > after.gt)
        .slice(0, args?.take ?? 0)
    ) as never
  })
  const read = (cursor?: string, actor = claims, query?: string) =>
    discoverJourneys(
      db,
      {
        tool: 'journeys_list',
        input: listInput.parse({ limit: 50, cursor, query })
      },
      actor,
      secret
    )
  return { db, journeys, read }
}

describe('current owning discovery', () => {
  it.each([0, 50, 151])(
    'bounds enumeration and page authority for %i eligible journeys',
    async (size) => {
      const { read, db } = fixture(size)
      const seen: string[] = []
      let token: string | undefined
      do {
        const result = await read(token)
        expect(result.journeys.length).toBeLessThanOrEqual(50)
        seen.push(...result.journeys.map(({ id }) => id))
        token = result.hasMore
          ? discoveryCursor(
              result.binding,
              result.offset + result.journeys.length,
              secret
            )
          : undefined
      } while (token)
      expect(new Set(seen).size).toBe(size)
      expect(seen).toHaveLength(size)
      for (const [args] of db.journey.findMany.mock.calls)
        expect(args?.take).toBe(100)
      expect(db.journey.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            aiEditingEnabled: true,
            deletedAt: null,
            archivedAt: null,
            trashedAt: null
          })
        })
      )
    }
  )

  it.each([
    'subject',
    'clientId',
    'connectionId',
    'grantVersion',
    'mode'
  ] as const)('binds cursor to %s', async (field) => {
    const { read } = fixture(51)
    const first = await read()
    const cursor = discoveryCursor(first.binding, 50, secret)
    expect(
      (
        await read(cursor, {
          ...claims,
          [field]: field === 'grantVersion' ? 2 : 'different'
        })
      ).restart
    ).toBe(true)
  })

  it.each(['remove', 'enable', 'generation', 'transfer'] as const)(
    'requires restart after %s between pages',
    async (change) => {
      const { read, journeys } = fixture(51)
      const first = await read()
      if (change === 'remove') journeys.splice(50, 1)
      if (change === 'enable')
        journeys.push({ ...journeys[0], id: 'newly-enabled' })
      if (change === 'generation') journeys[0].aiEditingGeneration++
      if (change === 'transfer') journeys[0].teamId = 'new-team'
      expect(
        (await read(discoveryCursor(first.binding, 50, secret))).restart
      ).toBe(true)
      expect((await read()).offset).toBe(0)
    }
  )

  it('binds filters, rejects forged cursors and unsupported policies', async () => {
    const { read } = fixture(51)
    const first = await read()
    const cursor = discoveryCursor(first.binding, 50, secret)
    expect((await read(cursor, claims, 'different')).restart).toBe(true)
    await expect(read(`${cursor}x`)).rejects.toThrow('VALIDATION_FAILED')
    await expect(
      read(undefined, { ...claims, policyVersion: 2 })
    ).rejects.toThrow('Access denied')
    await expect(
      read(undefined, { ...claims, policy: 'fixed-journeys' })
    ).rejects.toThrow('Access denied')
    expect(dynamicJourneyWhere('alice').AND).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          OR: expect.arrayContaining([
            { userJourneys: { some: { userId: 'alice', role: 'editor' } } },
            {
              team: { userTeams: { some: { userId: 'alice', role: 'member' } } }
            }
          ])
        })
      ])
    )
  })
})
