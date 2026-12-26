import { mockDeep } from 'vitest-mock-extended'

import { journeyCreationDefaults } from '@core/journeys/ui/journeyCreationDefaults'
import type { PrismaClient } from '@core/prisma/journeys/client'

import { journeyWithAcl } from '../../test/journeyWithAcl'
import type { AuthenticatedContext, Context } from '../schema/authScopes'

import { createAiStarterJourney } from './createAiStarterJourney'

const attemptId = '69f56b54-430f-4e85-8cb2-e38cbb4e70a3'
const context: AuthenticatedContext = {
  type: 'authenticated',
  user: {
    id: 'userId',
    firstName: 'Editor',
    email: 'editor@example.com',
    emailVerified: true
  },
  currentRoles: []
}

function fixture() {
  const tx = mockDeep<PrismaClient>()
  const journey = journeyWithAcl({
    id: attemptId,
    status: 'draft',
    userJourneys: [{ userId: 'userId', role: 'owner' }] as never
  })
  tx.journey.findUnique.mockResolvedValue(null)
  tx.journey.findUniqueOrThrow.mockResolvedValue(journey)
  return { tx, journey }
}

describe('isolated AI starter creation', () => {
  it('seeds the standard opening card before publishing and enabling AI', async () => {
    const { tx, journey } = fixture()
    await createAiStarterJourney(tx, attemptId, journey.teamId, context)
    expect(tx.$executeRaw).toHaveBeenCalledOnce()
    expect(tx.journey.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: attemptId,
        title: journeyCreationDefaults.title,
        status: 'draft',
        team: { connect: { id: journey.teamId } },
        userJourneys: { create: { userId: context.user.id, role: 'owner' } }
      })
    })
    const blocks = tx.block.createMany.mock.calls[0][0]!.data
    expect(blocks).toEqual([
      expect.objectContaining({ typename: 'StepBlock', journeyId: attemptId }),
      expect.objectContaining({
        typename: 'CardBlock',
        parentBlockId: expect.any(String)
      }),
      expect.objectContaining({
        typename: 'ImageBlock',
        ...journeyCreationDefaults.coverImage
      }),
      expect.objectContaining({
        typename: 'TypographyBlock',
        ...journeyCreationDefaults.headline
      }),
      expect.objectContaining({
        typename: 'TypographyBlock',
        ...journeyCreationDefaults.body
      }),
      expect.objectContaining({
        typename: 'TypographyBlock',
        ...journeyCreationDefaults.caption
      })
    ])
    expect(tx.block.createMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.journey.update.mock.invocationCallOrder[0]
    )
    expect(tx.journey.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'published',
          aiEditingEnabled: true,
          publishedAt: expect.any(Date),
          firstPublishedAt: expect.any(Date)
        })
      })
    )
  })

  it('recovers the same published attempt without creating or seeding again', async () => {
    const { tx, journey } = fixture()
    Object.assign(journey, { status: 'published', aiEditingEnabled: true })
    tx.journey.findUnique.mockResolvedValue(journey)
    await expect(
      createAiStarterJourney(tx, attemptId, journey.teamId, context)
    ).resolves.toBe(journey)
    expect(tx.journey.create).not.toHaveBeenCalled()
    expect(tx.block.createMany).not.toHaveBeenCalled()
    expect(tx.journey.update).not.toHaveBeenCalled()
  })

  it.each([
    { type: 'public' },
    {
      type: 'interop',
      interopToken: 'synthetic-interop',
      ipAddress: '127.0.0.1'
    },
    { ...context, user: { ...context.user, emailVerified: false } },
    { ...context, user: { ...context.user, email: null } }
  ] satisfies Context[])(
    'denies unverified creation before locking or writing',
    async (caller) => {
      const { tx } = fixture()
      await expect(
        createAiStarterJourney(tx, attemptId, 'teamId', caller)
      ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
      expect(tx.$executeRaw).not.toHaveBeenCalled()
      expect(tx.journey.create).not.toHaveBeenCalled()
    }
  )

  it.each([null, 'invalid'])('requires a stable attempt id %s', async (id) => {
    const { tx } = fixture()
    await expect(
      createAiStarterJourney(tx, id, 'teamId', context)
    ).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } })
    expect(tx.journey.create).not.toHaveBeenCalled()
  })

  it.each([
    { status: 'draft', aiEditingEnabled: true },
    { status: 'published', aiEditingEnabled: false }
  ] as const)(
    'rejects recovery after publication or eligibility changes',
    async (state) => {
      const { tx, journey } = fixture()
      Object.assign(journey, state)
      tx.journey.findUnique.mockResolvedValue(journey)
      await expect(
        createAiStarterJourney(tx, attemptId, journey.teamId, context)
      ).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } })
      expect(tx.journey.update).not.toHaveBeenCalled()
    }
  )

  it('denies recovery by another team or account', async () => {
    const { tx, journey } = fixture()
    Object.assign(journey, { status: 'published', aiEditingEnabled: true })
    tx.journey.findUnique.mockResolvedValue(journey)
    await expect(
      createAiStarterJourney(tx, attemptId, 'other-team', context)
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    await expect(
      createAiStarterJourney(tx, attemptId, journey.teamId, {
        ...context,
        user: { ...context.user, id: 'other' }
      })
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    expect(tx.journey.update).not.toHaveBeenCalled()
  })

  it('does not publish when opening-card seeding fails', async () => {
    const { tx, journey } = fixture()
    tx.block.createMany.mockRejectedValue(new Error('seed failed'))
    await expect(
      createAiStarterJourney(tx, attemptId, journey.teamId, context)
    ).rejects.toThrow('seed failed')
    expect(tx.journey.update).not.toHaveBeenCalled()
  })
})
