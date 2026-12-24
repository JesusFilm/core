import { vi } from 'vitest'

import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import {
  journeyTheme,
  journeyThemeUser,
  journeyWithAccess
} from '../../../test/journeyThemeAccess'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

describe('journeyThemeCreate', () => {
  const authClient = getClient({ headers: { authorization: 'token' } })

  const JOURNEY_THEME_CREATE = graphql(`
    mutation JourneyThemeCreate($input: JourneyThemeCreateInput!) {
      journeyThemeCreate(input: $input) {
        id
        journeyId
        userId
        headerFont
        bodyFont
        labelFont
      }
    }
  `)

  const variables = {
    input: {
      journeyId: 'journeyId',
      headerFont: 'Montserrat',
      bodyFont: 'Inter',
      labelFont: 'Nunito'
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getUserFromPayload).mockReturnValue(journeyThemeUser)
    prismaMock.userRole.findUnique.mockResolvedValue(null)
    prismaMock.$transaction.mockImplementation(
      async (callback: unknown) =>
        await (callback as (tx: typeof prismaMock) => Promise<unknown>)(
          prismaMock
        )
    )
    prismaMock.journeyTheme.findUnique.mockResolvedValue(null)
    prismaMock.journeyTheme.create.mockResolvedValue(
      journeyTheme({ userId: journeyThemeUser.id, ...variables.input })
    )
  })

  it('stores missing font overrides as null', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(
      journeyWithAccess({ teamRole: 'member' })
    )
    const fonts = { headerFont: 'Inter', bodyFont: null, labelFont: null }
    prismaMock.journeyTheme.create.mockResolvedValue(journeyTheme(fonts))
    const result = await authClient({
      document: JOURNEY_THEME_CREATE,
      variables: {
        input: { journeyId: 'journeyId', headerFont: 'Inter', bodyFont: null }
      }
    })
    expect(prismaMock.journeyTheme.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining(fonts) })
    )
    expect(result).toMatchObject({ data: { journeyThemeCreate: fonts } })
  })

  it.each(['headerFont', 'bodyFont', 'labelFont'])(
    'rejects unsupported %s before writing',
    async (field) => {
      prismaMock.journey.findUnique.mockResolvedValue(
        journeyWithAccess({ teamRole: 'member' })
      )
      const result = await authClient({
        document: JOURNEY_THEME_CREATE,
        variables: {
          ...variables,
          input: { ...variables.input, [field]: 'Unknown Font' }
        }
      })
      expect(result).toMatchObject({
        data: null,
        errors: [{ extensions: { code: 'BAD_USER_INPUT', field } }]
      })
      expect(prismaMock.journeyTheme.create).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['team member with no journey role', { teamRole: 'member' as const }],
    ['team manager', { teamRole: 'manager' as const }],
    ['journey editor outside the team', { journeyRole: 'editor' as const }],
    ['journey owner outside the team', { journeyRole: 'owner' as const }]
  ])('creates the journey theme for a %s', async (_label, access) => {
    prismaMock.journey.findUnique.mockResolvedValue(journeyWithAccess(access))

    const result = await authClient({
      document: JOURNEY_THEME_CREATE,
      variables
    })

    expect(prismaMock.journeyTheme.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          journeyId: 'journeyId',
          userId: journeyThemeUser.id,
          headerFont: 'Montserrat',
          bodyFont: 'Inter',
          labelFont: 'Nunito'
        }
      })
    )
    expect(result).toEqual({
      data: {
        journeyThemeCreate: {
          id: 'journeyThemeId',
          journeyId: 'journeyId',
          userId: journeyThemeUser.id,
          headerFont: 'Montserrat',
          bodyFont: 'Inter',
          labelFont: 'Nunito'
        }
      }
    })
  })

  it.each([
    ['user with no team or journey role', {}],
    [
      'user whose journey invite is still pending',
      { journeyRole: 'inviteRequested' as const }
    ]
  ])('returns FORBIDDEN for a %s', async (_label, access) => {
    prismaMock.journey.findUnique.mockResolvedValue(journeyWithAccess(access))

    const result = await authClient({
      document: JOURNEY_THEME_CREATE,
      variables
    })

    expect(prismaMock.journeyTheme.create).not.toHaveBeenCalled()
    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'user is not allowed to create journey theme',
          extensions: expect.objectContaining({ code: 'FORBIDDEN' })
        })
      ]
    })
  })

  it('returns NOT_FOUND when the journey does not exist', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(null)

    const result = await authClient({
      document: JOURNEY_THEME_CREATE,
      variables
    })

    expect(prismaMock.journeyTheme.create).not.toHaveBeenCalled()
    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'journey not found',
          extensions: expect.objectContaining({ code: 'NOT_FOUND' })
        })
      ]
    })
  })

  it('returns BAD_USER_INPUT when the journey already has a theme', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(
      journeyWithAccess({ teamRole: 'member' })
    )
    prismaMock.journeyTheme.findUnique.mockResolvedValue(journeyTheme())

    const result = await authClient({
      document: JOURNEY_THEME_CREATE,
      variables
    })

    expect(prismaMock.journeyTheme.create).not.toHaveBeenCalled()
    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'journey already has a theme',
          extensions: expect.objectContaining({ code: 'BAD_USER_INPUT' })
        })
      ]
    })
  })
})
