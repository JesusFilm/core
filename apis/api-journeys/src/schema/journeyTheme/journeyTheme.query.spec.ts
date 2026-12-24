import { vi } from 'vitest'

import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import {
  journeyTheme,
  journeyThemeUser
} from '../../../test/journeyThemeAccess'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

describe('journeyTheme', () => {
  const authClient = getClient({ headers: { authorization: 'token' } })
  const query = graphql(`
    query JourneyThemeFonts($journeyId: ID!) {
      journeyTheme(journeyId: $journeyId) {
        headerFont
        bodyFont
        labelFont
      }
    }
  `)

  it.each(['headerFont', 'bodyFont', 'labelFont'])(
    'returns null only for the unsupported %s',
    async (field) => {
      vi.mocked(getUserFromPayload).mockReturnValue(journeyThemeUser)
      prismaMock.userRole.findUnique.mockResolvedValue(null)
      const fonts = {
        headerFont: 'Playfair Display',
        bodyFont: 'Inter',
        labelFont: 'Baloo 2'
      }
      prismaMock.journeyTheme.findUnique.mockResolvedValue(
        journeyTheme({ ...fonts, [field]: 'Unknown Font' })
      )
      const result = await authClient({
        document: query,
        variables: { journeyId: 'journeyId' }
      })
      expect(result).toEqual({
        data: { journeyTheme: { ...fonts, [field]: null } }
      })
    }
  )
})
