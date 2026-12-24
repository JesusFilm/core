import { type MockedFunction, vi } from 'vitest'

import { UserJourneyRole } from '@core/prisma/journeys/client'
import { prisma as usersDb } from '@core/prisma/users/client'
import { type User, getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

vi.mock('@core/prisma/users/client', () => ({
  prisma: { user: { findUnique: vi.fn() } }
}))

const mockGetUserFromPayload = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>
const findUser = usersDb.user.findUnique as unknown as MockedFunction<
  () => Promise<{ email: string | null; emailVerified: boolean } | null>
>

const USER_INVITE_ACCEPT_ALL = graphql(`
  mutation UserInviteAcceptAll {
    userInviteAcceptAll {
      id
    }
  }
`)

const user: User = {
  id: 'userId',
  firstName: 'Invited',
  email: 'invited@example.org',
  emailVerified: true
}

const invite = {
  id: 'inviteId',
  journeyId: 'journeyId',
  email: 'invited@example.org',
  senderId: 'senderId',
  acceptedAt: null,
  removedAt: null,
  updatedAt: new Date()
}

async function acceptAll(caller: User): Promise<unknown> {
  mockGetUserFromPayload.mockReturnValue(caller)
  return await getClient({
    headers: { authorization: 'token' },
    context: { currentUser: caller }
  })({ document: USER_INVITE_ACCEPT_ALL })
}

describe('userInviteAcceptAll', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findUser.mockResolvedValue(null)
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'userRoleId',
      userId: user.id,
      roles: []
    })
    prismaMock.userInvite.findMany.mockResolvedValue([invite])
    prismaMock.$transaction.mockResolvedValue([{}, invite])
  })

  function expectAccepted(result: unknown): void {
    expect(result).toEqual({
      data: { userInviteAcceptAll: [{ id: 'inviteId' }] }
    })
    expect(prismaMock.userJourney.upsert).toHaveBeenCalledWith({
      where: {
        journeyId_userId: { journeyId: 'journeyId', userId: 'userId' }
      },
      create: {
        journey: { connect: { id: 'journeyId' } },
        userId: 'userId',
        role: UserJourneyRole.editor
      },
      update: { role: UserJourneyRole.editor }
    })
    expect(prismaMock.userInvite.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'inviteId' },
        data: { acceptedAt: expect.any(Date) }
      })
    )
  }

  function expectLeftPending(result: unknown): void {
    expect(result).toEqual({ data: { userInviteAcceptAll: [] } })
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
    expect(prismaMock.userJourney.upsert).not.toHaveBeenCalled()
    expect(prismaMock.userInvite.update).not.toHaveBeenCalled()
  }

  it('accepts pending invites for a verified email', async () => {
    expectAccepted(await acceptAll(user))
    expect(prismaMock.userInvite.findMany).toHaveBeenCalledWith({
      where: { email: 'invited@example.org', acceptedAt: null, removedAt: null }
    })
  })

  it('leaves invites pending until the email is verified', async () => {
    findUser.mockResolvedValue({
      email: 'invited@example.org',
      emailVerified: false
    })
    expectLeftPending(await acceptAll({ ...user, emailVerified: false }))
  })

  it('accepts invites straight after verification, before the token refreshes', async () => {
    findUser.mockResolvedValue({
      email: 'invited@example.org',
      emailVerified: true
    })
    expectAccepted(await acceptAll({ ...user, emailVerified: false }))
  })

  it('leaves invites pending when a different email was verified', async () => {
    findUser.mockResolvedValue({
      email: 'previous@example.org',
      emailVerified: true
    })
    expectLeftPending(await acceptAll({ ...user, emailVerified: false }))
  })

  it('leaves invites pending when the user cannot be looked up', async () => {
    findUser.mockRejectedValue(new Error('users database unavailable'))
    expectLeftPending(await acceptAll({ ...user, emailVerified: false }))
  })

  it('returns an error when the user has no email', async () => {
    expect(await acceptAll({ ...user, email: null })).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'User must have an email to accept invites'
        })
      ]
    })
  })

  it('does not look up the user when nothing is pending', async () => {
    prismaMock.userInvite.findMany.mockResolvedValue([])
    expectLeftPending(await acceptAll({ ...user, emailVerified: false }))
    expect(findUser).not.toHaveBeenCalled()
  })
})
