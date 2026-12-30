import { type MockedFunction, vi } from 'vitest'

import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'
import { qrCodeReadAccessWhere } from '../qrCode/qrCode.acl'

import { journeyReadAccessWhere } from './journey.acl'
import { getSimpleJourney } from './simple'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

vi.mock('./simple', () => ({
  getSimpleJourney: vi.fn(),
  updateSimpleJourney: vi.fn()
}))

const mockGetUserFromPayload = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>

describe('related journey access', () => {
  const client = getClient()

  const TEAM_RELATIONS = graphql(`
    query TeamRelations($id: ID!) {
      journey(id: $id, idType: databaseId) {
        id
        team {
          id
          qrCodes {
            id
            toJourneyId
            journey {
              id
            }
          }
        }
      }
    }
  `)

  const JOURNEY_COLLECTION = graphql(`
    query JourneyCollectionJourneys($id: ID!) {
      journeyCollection(id: $id) {
        id
        journeys {
          id
        }
      }
    }
  `)

  const QR_CODE = graphql(`
    query QrCodeById($id: ID!) {
      qrCode(id: $id) {
        id
      }
    }
  `)

  const SIMPLE_JOURNEY = graphql(`
    query SimpleJourney($id: ID!) {
      journeySimpleGet(id: $id)
    }
  `)

  function signIn(
    userId: string | null,
    { email = `${userId}@example.com`, roles = [] as string[] } = {}
  ): void {
    mockGetUserFromPayload.mockReturnValue(
      userId == null
        ? null
        : { id: userId, firstName: 'Test', email, emailVerified: true }
    )
    prismaMock.userRole.findUnique.mockResolvedValue({ userId, roles } as any)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.userTeam.findFirst.mockImplementation(
      (args) =>
        Promise.resolve(
          args?.where?.teamId === 'teamId' && args.where.userId === 'memberId'
            ? { id: 'userTeamId' }
            : null
        ) as any
    )
  })

  describe('Team.qrCodes', () => {
    beforeEach(() => {
      const journey = {
        id: 'publicId',
        status: 'published',
        teamId: 'teamId',
        team: { id: 'teamId' }
      } as any
      prismaMock.journey.findUnique.mockResolvedValue(journey)
      prismaMock.journey.findFirst.mockResolvedValue(journey)
      prismaMock.qrCode.findMany.mockResolvedValue([
        { id: 'qrCodeId', journeyId: 'draftId', toJourneyId: 'draftId' }
      ] as any)
    })

    it.each([
      ['a signed-out caller', null],
      ['a user outside the team', 'outsiderId']
    ])('is empty for %s', async (_caller, userId) => {
      signIn(userId)

      expect(
        await client({
          document: TEAM_RELATIONS,
          variables: { id: 'publicId' }
        })
      ).toEqual({
        data: {
          journey: { id: 'publicId', team: { id: 'teamId', qrCodes: [] } }
        }
      })
      expect(prismaMock.qrCode.findMany).not.toHaveBeenCalled()
    })

    it('lists the QR codes for a member of the team', async () => {
      signIn('memberId')

      expect(
        await client({
          document: TEAM_RELATIONS,
          variables: { id: 'publicId' }
        })
      ).toMatchObject({
        data: { journey: { team: { qrCodes: [{ toJourneyId: 'draftId' }] } } }
      })
      expect(prismaMock.journey.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: 'draftId' },
              {
                OR: [
                  { status: 'published' },
                  journeyReadAccessWhere('memberId', { roles: [] })
                ]
              }
            ]
          }
        })
      )
    })
  })

  it('limits the journeys of a collection to those the caller may see', async () => {
    signIn('memberId')
    const collection = {
      id: 'collectionId',
      team: { userTeams: [{ userId: 'memberId', role: 'manager' }] },
      journeyCollectionJourneys: [{ journey: { id: 'publicId' } }]
    } as any
    prismaMock.journeyCollection.findUnique.mockResolvedValue(collection)
    prismaMock.journeyCollection.findUniqueOrThrow.mockResolvedValue(collection)

    await client({
      document: JOURNEY_COLLECTION,
      variables: { id: 'collectionId' }
    })

    expect(prismaMock.journeyCollection.findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          journeyCollectionJourneys: expect.objectContaining({
            where: {
              journey: {
                OR: [
                  { status: 'published' },
                  journeyReadAccessWhere('memberId', { roles: [] })
                ]
              }
            }
          })
        })
      })
    )
  })

  it('reads a QR code only for a caller with access to it', async () => {
    signIn('outsiderId')
    prismaMock.qrCode.findFirst.mockResolvedValue(null)

    expect(
      await client({ document: QR_CODE, variables: { id: 'qrCodeId' } })
    ).toMatchObject({ errors: [{ extensions: { code: 'NOT_FOUND' } }] })
    expect(prismaMock.qrCode.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: 'qrCodeId' },
            qrCodeReadAccessWhere({ id: 'outsiderId', roles: [] } as any)
          ]
        }
      })
    )
  })

  describe('journeySimpleGet', () => {
    it('is refused to a signed-out caller', async () => {
      signIn(null)

      const result = await client({
        document: SIMPLE_JOURNEY,
        variables: { id: 'journeyId' }
      })

      expect(result).toMatchObject({
        errors: [expect.objectContaining({ path: ['journeySimpleGet'] })]
      })
      expect(getSimpleJourney).not.toHaveBeenCalled()
    })

    it('is not found for a caller without access', async () => {
      signIn('outsiderId')
      prismaMock.journey.findFirst.mockResolvedValue(null)

      expect(
        await client({
          document: SIMPLE_JOURNEY,
          variables: { id: 'journeyId' }
        })
      ).toMatchObject({ errors: [{ extensions: { code: 'NOT_FOUND' } }] })
      expect(getSimpleJourney).not.toHaveBeenCalled()
    })

    it.each([[[]], [['publisher']]])(
      'uses the admin read rule for a caller with roles %j',
      async (roles) => {
        signIn('memberId', { roles })
        prismaMock.journey.findFirst.mockResolvedValue({
          id: 'journeyId'
        } as any)
        vi.mocked(getSimpleJourney).mockResolvedValue({ title: 'T' } as any)

        expect(
          await client({
            document: SIMPLE_JOURNEY,
            variables: { id: 'journeyId' }
          })
        ).toEqual({ data: { journeySimpleGet: { title: 'T' } } })
        expect(prismaMock.journey.findFirst).toHaveBeenCalledWith({
          where: {
            AND: [
              { id: 'journeyId' },
              journeyReadAccessWhere('memberId', { roles })
            ]
          },
          select: { id: true }
        })
      }
    )
  })
})
