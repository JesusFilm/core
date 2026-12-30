import { ExecutionResult } from 'graphql'
import { type MockedFunction, vi } from 'vitest'

import { UserJourneyRole, UserTeamRole } from '@core/prisma/journeys/client'
import { auth, getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'

vi.mock('@core/yoga/firebaseClient', () => ({
  auth: { verifyIdToken: vi.fn() },
  getUserFromPayload: vi.fn()
}))

vi.mock('@core/prisma/users/client', () => ({
  prisma: {
    user: {
      findFirst: vi.fn()
    }
  }
}))

const { prisma: mockPrismaUsers } = await vi.importMock<any>(
  '@core/prisma/users/client'
)

const mockGetUserFromPayload = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>

const JOURNEY_TRANSFER_MUTATION = graphql(`
  mutation JourneyTransferFromAnonymous(
    $journeyId: ID!
    $teamId: ID
    $guestToken: String
  ) {
    journeyTransferFromAnonymous(
      journeyId: $journeyId
      teamId: $teamId
      guestToken: $guestToken
    ) {
      id
    }
  }
`)

describe('journeyTransferFromAnonymous', () => {
  const mockUser = {
    id: 'authUserId',
    email: 'test@example.com',
    emailVerified: true,
    firstName: 'Test',
    lastName: 'User',
    imageUrl: null,
    roles: []
  }

  const authClient = getClient({
    headers: { authorization: 'token' },
    context: { currentUser: mockUser }
  })

  const mockJourney = {
    id: 'journeyId',
    teamId: 'anonTeamId',
    userJourneys: [
      {
        id: 'ujId',
        userId: 'anonUserId',
        journeyId: 'journeyId',
        role: UserJourneyRole.owner,
        updatedAt: new Date()
      }
    ],
    team: {
      id: 'anonTeamId',
      userTeams: [
        {
          id: 'utId',
          userId: 'anonUserId',
          teamId: 'anonTeamId',
          role: UserTeamRole.manager
        }
      ]
    }
  }

  const mockUserTeam = {
    id: 'targetUtId',
    userId: mockUser.id,
    teamId: 'targetTeamId',
    role: UserTeamRole.manager,
    createdAt: new Date(),
    updatedAt: new Date()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUserFromPayload.mockReturnValue(mockUser)
    mockVerifiedToken('anonUserId')
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'userRoleId',
      userId: mockUser.id,
      roles: []
    })
  })

  function mockVerifiedToken(uid: string, provider = 'anonymous'): void {
    vi.mocked(auth.verifyIdToken).mockResolvedValue({
      uid,
      firebase: { sign_in_provider: provider }
    } as any)
  }

  function makeTxMock(targetTeamId = 'targetTeamId') {
    return {
      userJourney: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({
          id: 'newUjId',
          userId: mockUser.id,
          journeyId: 'journeyId',
          role: UserJourneyRole.owner
        })
      },
      journey: {
        update: vi.fn().mockResolvedValue({
          id: 'journeyId',
          teamId: targetTeamId
        }),
        count: vi.fn().mockResolvedValue(0)
      },
      userTeam: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 })
      },
      team: {
        delete: vi.fn().mockResolvedValue({})
      }
    }
  }

  it('should transfer journey with explicit teamId', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(mockJourney as any)
    mockPrismaUsers.user.findFirst.mockResolvedValue({ email: null })
    prismaMock.userTeam.findFirst.mockResolvedValue(mockUserTeam)

    const txMock = makeTxMock()
    prismaMock.$transaction.mockImplementation(async (fn: any) => fn(txMock))

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: {
        journeyId: 'journeyId',
        teamId: 'targetTeamId',
        guestToken: 'guestToken'
      }
    })) as ExecutionResult<{
      journeyTransferFromAnonymous: { id: string }
    }>

    expect(result.errors).toBeUndefined()
    expect(result.data?.journeyTransferFromAnonymous.id).toBe('journeyId')
    expect(txMock.journey.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'journeyId' },
        data: { teamId: 'targetTeamId' }
      })
    )
  })

  it('should auto-resolve to first managed team when teamId is omitted', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(mockJourney as any)
    mockPrismaUsers.user.findFirst.mockResolvedValue({ email: null })

    prismaMock.userTeam.findFirst
      .mockResolvedValueOnce(mockUserTeam)
      .mockResolvedValueOnce(mockUserTeam)

    const txMock = makeTxMock()
    prismaMock.$transaction.mockImplementation(async (fn: any) => fn(txMock))

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: { journeyId: 'journeyId', guestToken: 'guestToken' }
    })) as ExecutionResult<{
      journeyTransferFromAnonymous: { id: string }
    }>

    expect(result.errors).toBeUndefined()
    expect(result.data?.journeyTransferFromAnonymous.id).toBe('journeyId')
    expect(prismaMock.userTeam.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: mockUser.id,
          role: UserTeamRole.manager
        },
        orderBy: { createdAt: 'asc' }
      })
    )
    expect(txMock.journey.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { teamId: 'targetTeamId' }
      })
    )
  })

  it('should return error if journey is not found', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(null)

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: { journeyId: 'nonExistent' }
    })) as ExecutionResult

    expect(result.errors).toBeDefined()
    expect(result.errors?.[0].message).toBe('Journey not found')
  })

  it('should move team without changing ownership when user already owns (linked account)', async () => {
    const ownedJourney = {
      ...mockJourney,
      userJourneys: [
        {
          ...mockJourney.userJourneys[0],
          userId: mockUser.id
        }
      ]
    }
    prismaMock.journey.findUnique.mockResolvedValue(ownedJourney as any)
    prismaMock.userTeam.findFirst.mockResolvedValue(mockUserTeam)

    const txMock = makeTxMock()
    prismaMock.$transaction.mockImplementation(async (fn: any) => fn(txMock))

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: { journeyId: 'journeyId' }
    })) as ExecutionResult<{
      journeyTransferFromAnonymous: { id: string }
    }>

    expect(result.errors).toBeUndefined()
    expect(result.data?.journeyTransferFromAnonymous.id).toBe('journeyId')
    expect(txMock.userJourney.deleteMany).not.toHaveBeenCalled()
    expect(txMock.userJourney.create).not.toHaveBeenCalled()
    expect(txMock.journey.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { teamId: 'targetTeamId' }
      })
    )
  })

  it('should no-op when user already owns and team is already correct', async () => {
    const ownedJourney = {
      ...mockJourney,
      teamId: 'targetTeamId',
      userJourneys: [
        {
          ...mockJourney.userJourneys[0],
          userId: mockUser.id
        }
      ]
    }
    prismaMock.journey.findUnique.mockResolvedValue(ownedJourney as any)
    prismaMock.userTeam.findFirst.mockResolvedValue(mockUserTeam)
    prismaMock.journey.findUniqueOrThrow.mockResolvedValue({
      id: 'journeyId',
      teamId: 'targetTeamId'
    } as any)

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: { journeyId: 'journeyId', guestToken: 'guestToken' }
    })) as ExecutionResult<{
      journeyTransferFromAnonymous: { id: string }
    }>

    expect(result.errors).toBeUndefined()
    expect(result.data?.journeyTransferFromAnonymous.id).toBe('journeyId')
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('should return error if journey owner is not anonymous', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(mockJourney as any)
    mockPrismaUsers.user.findFirst.mockResolvedValue({
      email: 'owner@example.com'
    })

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: { journeyId: 'journeyId', guestToken: 'guestToken' }
    })) as ExecutionResult

    expect(result.errors).toBeDefined()
    expect(result.errors?.[0].message).toContain('not an anonymous user')
  })

  it('should fall through to auto-resolve when provided teamId user is not a member of', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(mockJourney as any)
    mockPrismaUsers.user.findFirst.mockResolvedValue({ email: null })

    prismaMock.userTeam.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(mockUserTeam)
      .mockResolvedValueOnce(mockUserTeam)

    const txMock = makeTxMock()
    prismaMock.$transaction.mockImplementation(async (fn: any) => fn(txMock))

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: {
        journeyId: 'journeyId',
        teamId: 'invalidTeamId',
        guestToken: 'guestToken'
      }
    })) as ExecutionResult<{
      journeyTransferFromAnonymous: { id: string }
    }>

    expect(result.errors).toBeUndefined()
    expect(result.data?.journeyTransferFromAnonymous.id).toBe('journeyId')
    expect(txMock.journey.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { teamId: 'targetTeamId' }
      })
    )
  })

  it.each([
    ['no guest token', undefined, (): void => undefined],
    ['a token of another guest', 'token', () => mockVerifiedToken('otherId')],
    [
      'a token of a permanent account',
      'token',
      () => mockVerifiedToken('anonUserId', 'password')
    ],
    [
      'an invalid token',
      'token',
      () =>
        vi.mocked(auth.verifyIdToken).mockRejectedValue(new Error('expired'))
    ]
  ])('should refuse a transfer with %s', async (_case, guestToken, setUp) => {
    setUp()
    prismaMock.journey.findUnique.mockResolvedValue(mockJourney as any)
    mockPrismaUsers.user.findFirst.mockResolvedValue({ email: null })
    prismaMock.userTeam.findFirst.mockResolvedValue(mockUserTeam)

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: { journeyId: 'journeyId', guestToken }
    })) as ExecutionResult

    expect(result.errors?.[0].extensions?.code).toBe('FORBIDDEN')
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('should return error if user has no teams', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(mockJourney as any)
    mockPrismaUsers.user.findFirst.mockResolvedValue({ email: null })
    prismaMock.userTeam.findFirst.mockResolvedValue(null)

    const result = (await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: { journeyId: 'journeyId', guestToken: 'guestToken' }
    })) as ExecutionResult

    expect(result.errors).toBeDefined()
    expect(result.errors?.[0].message).toContain('No team found')
  })

  it('should not delete old team if other journeys remain', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(mockJourney as any)
    mockPrismaUsers.user.findFirst.mockResolvedValue({ email: null })
    prismaMock.userTeam.findFirst.mockResolvedValue(mockUserTeam)

    const txMock = makeTxMock()
    txMock.journey.count.mockResolvedValue(2)
    prismaMock.$transaction.mockImplementation(async (fn: any) => fn(txMock))

    await authClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: {
        journeyId: 'journeyId',
        teamId: 'targetTeamId',
        guestToken: 'guestToken'
      }
    })

    expect(txMock.userTeam.deleteMany).not.toHaveBeenCalled()
    expect(txMock.team.delete).not.toHaveBeenCalled()
  })

  it('should require authentication', async () => {
    const publicClient = getClient()

    const result = (await publicClient({
      document: JOURNEY_TRANSFER_MUTATION,
      variables: { journeyId: 'journeyId', guestToken: 'guestToken' }
    })) as ExecutionResult

    expect(result.errors).toBeDefined()
  })
})
