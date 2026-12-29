import { mockDeep } from 'vitest-mock-extended'

import { type Prisma, type PrismaClient } from '@core/prisma/journeys/client'

import { journeyWithAcl } from '../../test/journeyWithAcl'
import type { AuthenticatedContext, Context } from '../schema/authScopes'

import {
  canReadJourneyAiEditing,
  changeJourneyAiEditing,
  readJourneyAiEditing
} from './journeyAiEditing'

const context: AuthenticatedContext = {
  type: 'authenticated',
  user: {
    id: 'editor',
    firstName: 'Editor',
    email: 'editor@example.com',
    emailVerified: true
  },
  currentRoles: []
}
const input = {
  id: 'journeyId',
  enabled: true,
  expectedRevision: '7',
  expectedGeneration: '0',
  requestId: '69f56b54-430f-4e85-8cb2-e38cbb4e70a3'
}

function prismaResult<T>(value: T): Prisma.PrismaPromise<T> {
  return Object.defineProperty(Promise.resolve(value), Symbol.toStringTag, {
    value: 'PrismaPromise'
  }) as Prisma.PrismaPromise<T>
}

function fixture() {
  const db = mockDeep<PrismaClient>()
  const journey = journeyWithAcl({
    userJourneys: [],
    team: {
      id: 'team',
      userTeams: [{ userId: 'editor', role: 'member' }]
    } as ReturnType<typeof journeyWithAcl>['team']
  })
  db.journey.findUnique.mockResolvedValue(journey)
  db.journeyRevision.findUnique.mockResolvedValue({
    journeyId: 'journeyId',
    revision: 7n,
    lastTransactionId: null,
    lastMcpRevision: null,
    lastMcpFocusStepId: null
  })
  db.mcpPermissionExecution.findFirst.mockResolvedValue(null)
  db.journey.update.mockImplementation((({
    data
  }: Prisma.JourneyUpdateArgs) => {
    journey.aiEditingEnabled = data.aiEditingEnabled as boolean
    journey.aiEditingGeneration++
    db.journeyRevision.findUnique.mockResolvedValue({
      journeyId: journey.id,
      revision: 8n,
      lastTransactionId: null,
      lastMcpRevision: null,
      lastMcpFocusStepId: null
    })
    return prismaResult(journey)
  }) as unknown as typeof db.journey.update)
  return { db, journey }
}

describe('human journey AI editing setting', () => {
  it.each([false, true])(
    'allows badge access for authorized editors with saved enabled=%s',
    (enabled) => {
      const { journey } = fixture()
      journey.aiEditingEnabled = enabled
      expect(canReadJourneyAiEditing(journey, context)).toBe(true)
      expect(canReadJourneyAiEditing(null, context)).toBe(false)
      expect(canReadJourneyAiEditing(journey, { type: 'public' })).toBe(false)
      journey.team.userTeams = []
      expect(canReadJourneyAiEditing(journey, context)).toBe(false)
    }
  )

  it('returns persisted Off and the shared revision to a second authorized session', async () => {
    const { db } = fixture()
    await expect(
      readJourneyAiEditing(db, 'journeyId', context)
    ).resolves.toEqual({
      journeyId: 'journeyId',
      enabled: false,
      generation: '0',
      revision: '7',
      status: 'OFF',
      changeId: null
    })
  })

  it.each(['draft', 'published'] as const)(
    'changes an ordinary %s and advances its generation and shared revision',
    async (status) => {
      const { db, journey } = fixture()
      journey.status = status
      await expect(
        changeJourneyAiEditing(db, input, context)
      ).resolves.toMatchObject({
        enabled: true,
        generation: '1',
        revision: '8',
        status: 'ON'
      })
      await expect(
        readJourneyAiEditing(db, journey.id, context)
      ).resolves.toMatchObject({ enabled: true, generation: '1', status: 'ON' })
      expect(journey.status).toBe(status)
    }
  )

  it('advances the generation when reaffirming a value to fence older queued changes', async () => {
    const { db } = fixture()
    await expect(
      changeJourneyAiEditing(db, { ...input, enabled: false }, context)
    ).resolves.toMatchObject({ status: 'OFF', generation: '1', revision: '8' })
    expect(db.journey.update).toHaveBeenCalledOnce()
  })

  it.each([{ expectedRevision: '6' }, { expectedGeneration: '9' }])(
    'rejects a stale human request without changing the setting',
    async (stale) => {
      const { db } = fixture()
      await expect(
        changeJourneyAiEditing(db, { ...input, ...stale }, context)
      ).resolves.toMatchObject({
        status: 'CONFLICT',
        enabled: false,
        generation: '0',
        revision: '7'
      })
      expect(db.journey.update).not.toHaveBeenCalled()
    }
  )

  it.each([
    { type: 'public' },
    { type: 'interop', user: context.user },
    { ...context, user: { ...context.user, emailVerified: false } },
    { ...context, user: { ...context.user, email: null } }
  ] as Context[])(
    'denies anonymous, unverified and forged service identities',
    async (caller) => {
      const { db } = fixture()
      await expect(
        readJourneyAiEditing(db, input.id, caller)
      ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
      await expect(
        changeJourneyAiEditing(db, input, caller)
      ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
      expect(db.journey.update).not.toHaveBeenCalled()
    }
  )

  it('denies a viewer or an editor who lost destination rights', async () => {
    const { db, journey } = fixture()
    journey.team.userTeams = []
    await expect(
      changeJourneyAiEditing(db, input, context)
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    expect(db.journey.update).not.toHaveBeenCalled()
  })

  it.each(['owner', 'editor'] as const)(
    'allows a surviving direct %s after a team transfer',
    async (role) => {
      const { db, journey } = fixture()
      journey.teamId = 'destination'
      journey.team.userTeams = []
      journey.userJourneys = [
        { userId: 'editor', role }
      ] as typeof journey.userJourneys
      await expect(
        changeJourneyAiEditing(db, input, context)
      ).resolves.toMatchObject({ status: 'ON' })
    }
  )

  it.each([
    { status: 'archived' },
    { archivedAt: new Date() },
    { trashedAt: new Date() },
    { deletedAt: new Date() },
    { template: true },
    { templateSite: true }
  ] as const)('denies lifecycle-ineligible changes', async (state) => {
    const { db, journey } = fixture()
    Object.assign(journey, state)
    await expect(
      changeJourneyAiEditing(db, input, context)
    ).rejects.toMatchObject({ extensions: { code: 'NOT_EDITABLE' } })
    expect(db.journey.update).not.toHaveBeenCalled()
  })

  it('keeps Pending while a durable execution lacks a settlement receipt, regardless of its age', async () => {
    const { db, journey } = fixture()
    journey.aiEditingEnabled = true
    db.mcpPermissionExecution.findFirst.mockResolvedValue({
      id: input.requestId,
      createdAt: new Date(0),
      status: 'committed',
      reportedAt: null
    } as Awaited<ReturnType<typeof db.mcpPermissionExecution.findFirst>>)
    await expect(
      readJourneyAiEditing(db, input.id, context)
    ).resolves.toMatchObject({
      status: 'PENDING',
      enabled: true,
      changeId: input.requestId
    })
    db.mcpPermissionExecution.findFirst.mockResolvedValue(null)
    await expect(
      readJourneyAiEditing(db, input.id, context)
    ).resolves.toMatchObject({ status: 'ON', changeId: null })
  })
})
