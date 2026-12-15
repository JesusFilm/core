import { createRequire } from 'node:module'

import { journeyWithAcl } from '../../../test/journeyWithAcl'
import { prismaMock } from '../../../test/prismaMock'
import { Action } from '../../lib/auth/ability'
import { AuthenticatedContext, Context } from '../authScopes'
import { schema } from '../schema'

const journeyAuthorization = await import(
  /* webpackChunkName: "journey.acl" */ './journey.acl'
)

const { graphql } = createRequire(import.meta.url)(
  'graphql'
) as typeof import('graphql')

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

function query(source: string, contextValue: Context = context) {
  return graphql({ schema, source, contextValue })
}

describe('Admin journey AI editing badge state', () => {
  beforeEach(() => {
    vi.spyOn(journeyAuthorization, 'journeyAcl').mockImplementation(
      (action, journey) => action === Action.Read || journey.id !== 'read-only'
    )
  })

  afterEach(() => vi.restoreAllMocks())

  it.each(['draft', 'published'] as const)(
    'returns only the saved Boolean for editable %s journeys in a mixed list',
    async (status) => {
      const journeys = [
        journeyWithAcl({ id: 'enabled', status, aiEditingEnabled: true }),
        journeyWithAcl({ id: 'disabled', status, aiEditingEnabled: false }),
        journeyWithAcl({ id: 'read-only', status, aiEditingEnabled: true })
      ]
      prismaMock.journey.findMany.mockResolvedValue(journeys)
      prismaMock.journey.findUnique.mockResolvedValue(journeys[0])

      const result = await query(`{
        adminJourneys(allAccessible: true) { id aiEditingEnabled }
      }`)

      expect(result.errors).toBeUndefined()
      expect(result.data?.adminJourneys).toEqual([
        { id: 'enabled', aiEditingEnabled: true },
        { id: 'disabled', aiEditingEnabled: false },
        { id: 'read-only', aiEditingEnabled: null }
      ])
      expect(prismaMock.journey.findMany).toHaveBeenCalledTimes(1)
      expect(journeyAuthorization.journeyAcl).toHaveBeenCalledWith(
        Action.Update,
        expect.objectContaining({ id: 'read-only' }),
        context.user
      )
      expect(prismaMock.mcpPermissionExecution.findFirst).not.toHaveBeenCalled()
      expect(prismaMock.journeyRevision.findUnique).not.toHaveBeenCalled()
    }
  )

  it('uses the same saved value in the Admin editor', async () => {
    const journey = journeyWithAcl({ aiEditingEnabled: true })
    prismaMock.journey.findUnique.mockResolvedValue(journey)
    prismaMock.journey.findUniqueOrThrow.mockResolvedValue(journey)

    const result = await query(`{
      adminJourney(id: "journeyId", idType: databaseId) { id aiEditingEnabled }
    }`)

    expect(result.errors).toBeUndefined()
    expect(result.data?.adminJourney).toEqual({
      id: 'journeyId',
      aiEditingEnabled: true
    })
  })

  it.each<Context>([
    { type: 'public' },
    { ...context, user: { ...context.user, email: null } },
    { ...context, user: { ...context.user, emailVerified: false } }
  ])('hides the saved state from unverified identities', async (identity) => {
    prismaMock.journey.findMany.mockResolvedValue([
      journeyWithAcl({ aiEditingEnabled: true })
    ])

    const result = await query(
      '{ adminJourneys { aiEditingEnabled } }',
      identity
    )

    expect(result.data?.adminJourneys ?? null).toEqual(
      identity.type === 'authenticated' && identity.user.email
        ? [{ aiEditingEnabled: null }]
        : null
    )
    expect(journeyAuthorization.journeyAcl).not.toHaveBeenCalledWith(
      Action.Update,
      expect.anything(),
      expect.anything()
    )
  })

  it('keeps the saved state out of public query paths, including an Admin sibling', async () => {
    const journey = journeyWithAcl({ aiEditingEnabled: true })
    prismaMock.journey.findUnique.mockResolvedValue(journey)
    prismaMock.journey.findMany.mockResolvedValue([journey])

    const result = await query(`{
      adminJourneys { aiEditingEnabled }
      journey(id: "journeyId", idType: databaseId) { aiEditingEnabled }
    }`)

    expect(result.errors).toBeUndefined()
    expect(result.data?.adminJourneys).toEqual([{ aiEditingEnabled: true }])
    expect(result.data?.journey).toEqual({ aiEditingEnabled: null })

    const publicResult = await query(
      '{ journey(id: "journeyId", idType: databaseId) { aiEditingEnabled } }',
      { type: 'public' }
    )
    expect(publicResult.errors).toBeUndefined()
    expect(publicResult.data?.journey).toEqual({ aiEditingEnabled: null })
  })
})
