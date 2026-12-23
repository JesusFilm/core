import axios from 'axios'
import { type MockedFunction, vi } from 'vitest'

import { decryptSymmetric } from '@core/yoga/crypto'
import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

vi.mock('@core/yoga/crypto', () => ({
  decryptSymmetric: vi.fn(),
  encryptSymmetric: vi.fn()
}))

const mockGetUserFromPayload = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>

const googleIntegration = {
  id: 'googleId',
  type: 'google',
  teamId: 'teamId',
  userId: 'ownerId',
  accountEmail: 'linked@example.com'
}

const growthSpacesIntegration = {
  id: 'growthSpacesId',
  type: 'growthSpaces',
  teamId: 'teamId',
  accessId: 'accessId',
  accessSecretPart: 'secret',
  accessSecretCipherText: 'cipherText',
  accessSecretIv: 'iv',
  accessSecretTag: 'tag'
}

describe('integration access', () => {
  const client = getClient()

  const PUBLIC_JOURNEY_TEAM_INTEGRATIONS = graphql(`
    query PublicJourneyTeamIntegrations($id: ID!) {
      journey(id: $id, idType: databaseId) {
        id
        team {
          id
          integrations {
            id
            ... on IntegrationGoogle {
              accountEmail
              userId
              user {
                id
              }
            }
            ... on IntegrationGrowthSpaces {
              accessId
              accessSecretPart
              routes {
                id
                name
              }
            }
          }
        }
      }
    }
  `)

  const SYNC_INTEGRATION = graphql(`
    query SyncIntegration($journeyId: ID!) {
      googleSheetsSyncs(filter: { journeyId: $journeyId }) {
        id
        integration {
          id
          ... on IntegrationGoogle {
            accountEmail
            userId
            user {
              id
            }
          }
          ... on IntegrationGrowthSpaces {
            accessId
            accessSecretPart
            routes {
              id
            }
          }
        }
      }
    }
  `)

  function signIn(userId: string | null): void {
    mockGetUserFromPayload.mockReturnValue(
      userId == null
        ? null
        : {
            id: userId,
            firstName: 'Test',
            email: `${userId}@example.com`,
            emailVerified: true
          }
    )
  }

  let axiosGet: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    axiosGet = vi
      .fn()
      .mockResolvedValue({ data: [{ id: 'routeId', name: 'Route' }] })
    vi.spyOn(axios, 'create').mockReturnValue({ get: axiosGet } as any)
    vi.mocked(decryptSymmetric).mockResolvedValue('accessSecret')
    prismaMock.userTeam.findFirst.mockImplementation(
      (args) =>
        Promise.resolve(
          args?.where?.teamId === 'teamId' && args.where.userId === 'memberId'
            ? { id: 'userTeamId', teamId: 'teamId', userId: 'memberId' }
            : null
        ) as any
    )
    prismaMock.integration.findUnique.mockResolvedValue(
      growthSpacesIntegration as any
    )
  })

  describe('Team.integrations on a public journey', () => {
    beforeEach(() => {
      const journey = {
        id: 'journeyId',
        status: 'published',
        teamId: 'teamId',
        team: { id: 'teamId' }
      } as any
      prismaMock.integration.findMany.mockResolvedValue([
        googleIntegration,
        growthSpacesIntegration
      ] as any)
      prismaMock.journey.findUnique.mockResolvedValue(journey)
      prismaMock.journey.findFirst.mockResolvedValue(journey)
    })

    it.each([
      ['a signed-out caller', null],
      ['a signed-in user outside the team', 'outsiderId']
    ])('is empty for %s', async (_caller, userId) => {
      signIn(userId)

      const result = await client({
        document: PUBLIC_JOURNEY_TEAM_INTEGRATIONS,
        variables: { id: 'journeyId' }
      })

      expect(result).toEqual({
        data: {
          journey: {
            id: 'journeyId',
            team: { id: 'teamId', integrations: [] }
          }
        }
      })
      expect(prismaMock.integration.findMany).not.toHaveBeenCalled()
      expect(axiosGet).not.toHaveBeenCalled()
    })

    it('lists the linked accounts for a member of the team', async () => {
      signIn('memberId')

      const result = await client({
        document: PUBLIC_JOURNEY_TEAM_INTEGRATIONS,
        variables: { id: 'journeyId' }
      })

      expect(result).toEqual({
        data: {
          journey: {
            id: 'journeyId',
            team: {
              id: 'teamId',
              integrations: [
                {
                  id: 'googleId',
                  accountEmail: 'linked@example.com',
                  userId: 'ownerId',
                  user: { id: 'ownerId' }
                },
                {
                  id: 'growthSpacesId',
                  accessId: 'accessId',
                  accessSecretPart: 'secret',
                  routes: [{ id: 'routeId', name: 'Route' }]
                }
              ]
            }
          }
        }
      })
      expect(prismaMock.integration.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { teamId: 'teamId' } })
      )
    })
  })

  describe('details of an integration reached another way', () => {
    beforeEach(() => {
      prismaMock.googleSheetsSync.findMany.mockResolvedValue([
        { id: 'sync1', integration: googleIntegration },
        { id: 'sync2', integration: growthSpacesIntegration }
      ] as any)
      // Owns the journey, which allows reading its syncs, whatever their team.
      prismaMock.journey.findUnique.mockImplementation(
        () =>
          Promise.resolve({
            id: 'journeyId',
            team: { userTeams: [] },
            userJourneys: [
              { userId: 'memberId', role: 'owner' },
              { userId: 'outsiderId', role: 'owner' }
            ]
          }) as any
      )
    })

    it('are hidden from a user outside the team', async () => {
      signIn('outsiderId')

      const result = await client({
        document: SYNC_INTEGRATION,
        variables: { journeyId: 'journeyId' }
      })

      expect(result).toEqual({
        data: {
          googleSheetsSyncs: [
            {
              id: 'sync1',
              integration: {
                id: 'googleId',
                accountEmail: null,
                userId: null,
                user: null
              }
            },
            {
              id: 'sync2',
              integration: {
                id: 'growthSpacesId',
                accessId: null,
                accessSecretPart: null,
                routes: null
              }
            }
          ]
        }
      })
      expect(axiosGet).not.toHaveBeenCalled()
    })

    it('are returned to a member of the team', async () => {
      signIn('memberId')

      const result = await client({
        document: SYNC_INTEGRATION,
        variables: { journeyId: 'journeyId' }
      })

      expect(result).toMatchObject({
        data: {
          googleSheetsSyncs: [
            { integration: { accountEmail: 'linked@example.com' } },
            {
              integration: { accessId: 'accessId', accessSecretPart: 'secret' }
            }
          ]
        }
      })
    })
  })
})
