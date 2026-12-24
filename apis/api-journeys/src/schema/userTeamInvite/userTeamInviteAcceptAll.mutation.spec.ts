import { type MockedFunction, vi } from 'vitest'

import { UserTeamRole } from '@core/prisma/journeys/client'
import { prisma as usersDb } from '@core/prisma/users/client'
import { type User, getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'
import { queue } from '../../workers/email/queue'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

vi.mock('@core/prisma/users/client', () => ({
  prisma: { user: { findUnique: vi.fn() } }
}))

vi.mock('../../workers/email/queue', () => ({
  queue: { add: vi.fn() }
}))

const mockGetUserFromPayload = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>
const findUser = usersDb.user.findUnique as unknown as MockedFunction<
  () => Promise<{ email: string | null; emailVerified: boolean } | null>
>

const USER_TEAM_INVITE_ACCEPT_ALL = graphql(`
  mutation UserTeamInviteAcceptAll {
    userTeamInviteAcceptAll {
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
  teamId: 'teamId',
  email: 'invited@example.org',
  senderId: 'senderId',
  receipientId: null,
  acceptedAt: null,
  removedAt: null,
  createdAt: new Date(),
  updatedAt: new Date()
}

async function acceptAll(caller: User): Promise<unknown> {
  mockGetUserFromPayload.mockReturnValue(caller)
  return await getClient({
    headers: { authorization: 'token' },
    context: { currentUser: caller }
  })({ document: USER_TEAM_INVITE_ACCEPT_ALL })
}

describe('userTeamInviteAcceptAll', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findUser.mockResolvedValue(null)
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'userRoleId',
      userId: user.id,
      roles: []
    })
    prismaMock.userTeamInvite.findMany.mockResolvedValue([invite])
    prismaMock.$transaction.mockResolvedValue([{}, invite])
    prismaMock.team.findUnique.mockResolvedValue(null)
  })

  function expectAccepted(result: unknown): void {
    expect(result).toEqual({
      data: { userTeamInviteAcceptAll: [{ id: 'inviteId' }] }
    })
    expect(prismaMock.userTeam.upsert).toHaveBeenCalledWith({
      where: { teamId_userId: { teamId: 'teamId', userId: 'userId' } },
      create: {
        team: { connect: { id: 'teamId' } },
        userId: 'userId',
        role: UserTeamRole.member
      },
      update: { role: UserTeamRole.member }
    })
    expect(prismaMock.userTeamInvite.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'inviteId' },
        data: { acceptedAt: expect.any(Date), receipientId: 'userId' }
      })
    )
  }

  function expectLeftPending(result: unknown): void {
    expect(result).toEqual({ data: { userTeamInviteAcceptAll: [] } })
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
    expect(prismaMock.userTeam.upsert).not.toHaveBeenCalled()
    expect(prismaMock.userTeamInvite.update).not.toHaveBeenCalled()
    expect(queue.add).not.toHaveBeenCalled()
  }

  it('accepts pending invites for a verified email', async () => {
    expectAccepted(await acceptAll(user))
    expect(prismaMock.userTeamInvite.findMany).toHaveBeenCalledWith({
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
    prismaMock.userTeamInvite.findMany.mockResolvedValue([])
    expectLeftPending(await acceptAll({ ...user, emailVerified: false }))
    expect(findUser).not.toHaveBeenCalled()
  })
})
