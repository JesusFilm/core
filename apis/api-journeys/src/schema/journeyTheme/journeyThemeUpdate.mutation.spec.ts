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

describe('journeyThemeUpdate', () => {
  const authClient = getClient({ headers: { authorization: 'token' } })

  const JOURNEY_THEME_UPDATE = graphql(`
    mutation JourneyThemeUpdate($id: ID!, $input: JourneyThemeUpdateInput!) {
      journeyThemeUpdate(id: $id, input: $input) {
        id
        journeyId
        headerFont
        bodyFont
        labelFont
      }
    }
  `)

  const variables = {
    id: 'journeyThemeId',
    input: { headerFont: 'Lato', bodyFont: 'Inter', labelFont: 'Poppins' }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getUserFromPayload).mockReturnValue(journeyThemeUser)
    prismaMock.userRole.findUnique.mockResolvedValue(null)
    prismaMock.journeyTheme.update.mockResolvedValue(
      journeyTheme({
        headerFont: 'Lato',
        bodyFont: 'Inter',
        labelFont: 'Poppins'
      })
    )
  })

  function mockThemeOn(journey: ReturnType<typeof journeyWithAccess>): void {
    prismaMock.journey.findUnique.mockResolvedValue(journey)
    prismaMock.journeyTheme.findUnique.mockResolvedValue({
      ...journeyTheme(),
      journey
    } as unknown as ReturnType<typeof journeyTheme>)
  }

  it.each([
    ['team member with no journey role', { teamRole: 'member' as const }],
    ['team manager', { teamRole: 'manager' as const }],
    ['journey editor outside the team', { journeyRole: 'editor' as const }],
    ['journey owner outside the team', { journeyRole: 'owner' as const }]
  ])('updates the journey theme for a %s', async (_label, access) => {
    mockThemeOn(journeyWithAccess(access))

    const result = await authClient({
      document: JOURNEY_THEME_UPDATE,
      variables
    })

    expect(prismaMock.journeyTheme.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'journeyThemeId' },
        data: { headerFont: 'Lato', bodyFont: 'Inter', labelFont: 'Poppins' }
      })
    )
    expect(result).toEqual({
      data: {
        journeyThemeUpdate: {
          id: 'journeyThemeId',
          journeyId: 'journeyId',
          headerFont: 'Lato',
          bodyFont: 'Inter',
          labelFont: 'Poppins'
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
    mockThemeOn(journeyWithAccess(access))

    const result = await authClient({
      document: JOURNEY_THEME_UPDATE,
      variables
    })

    expect(prismaMock.journeyTheme.update).not.toHaveBeenCalled()
    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'user is not allowed to update journey theme',
          extensions: expect.objectContaining({ code: 'FORBIDDEN' })
        })
      ]
    })
  })

  it('returns NOT_FOUND when the journey theme does not exist', async () => {
    prismaMock.journeyTheme.findUnique.mockResolvedValue(null)

    const result = await authClient({
      document: JOURNEY_THEME_UPDATE,
      variables
    })

    expect(prismaMock.journeyTheme.update).not.toHaveBeenCalled()
    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'journey theme not found',
          extensions: expect.objectContaining({ code: 'NOT_FOUND' })
        })
      ]
    })
  })
})
