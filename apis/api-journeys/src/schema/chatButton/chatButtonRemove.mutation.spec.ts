import { type MockedFunction, vi } from 'vitest'

import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { journeyWithAccess } from '../../../test/journeyThemeAccess'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'
import { recalculateJourneyCustomizable } from '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

vi.mock(
  '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable',
  () => ({
    recalculateJourneyCustomizable: vi.fn()
  })
)

const mockGetUserFromPayload = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>

const mockRecalculate = recalculateJourneyCustomizable as MockedFunction<
  typeof recalculateJourneyCustomizable
>

describe('chatButtonRemove', () => {
  const mockUser = {
    id: 'userId',
    email: 'editor@example.com',
    firstName: 'Test',
    emailVerified: true
  }
  const authClient = getClient({
    headers: { authorization: 'token' },
    context: { currentUser: mockUser }
  })

  const CHAT_BUTTON_REMOVE = graphql(`
    mutation ChatButtonRemove($id: ID!) {
      chatButtonRemove(id: $id) {
        id
        link
        platform
        customizable
      }
    }
  `)

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUserFromPayload.mockReturnValue(mockUser)
    prismaMock.journey.findFirst.mockResolvedValue(
      journeyWithAccess({ journeyRole: 'owner' })
    )
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'userRoleId',
      userId: mockUser.id,
      roles: []
    })
  })

  it.each([
    ['a visitor', null, journeyWithAccess(), 'FORBIDDEN'],
    [
      'a signed-in non-editor',
      mockUser.email,
      journeyWithAccess(),
      'FORBIDDEN'
    ],
    ['a missing journey', mockUser.email, null, 'NOT_FOUND']
  ] as const)('rejects removal for %s', async (_, email, journey, code) => {
    mockGetUserFromPayload.mockReturnValue({ ...mockUser, email })
    prismaMock.journey.findFirst.mockResolvedValue(journey)

    const result = await authClient({
      document: CHAT_BUTTON_REMOVE,
      variables: { id: 'chatButtonId' }
    })

    expect(result).toMatchObject({
      data: null,
      errors: [{ extensions: { code } }]
    })
    expect(prismaMock.chatButton.delete).not.toHaveBeenCalled()
    expect(mockRecalculate).not.toHaveBeenCalled()
  })

  it('removes a chat button for a journey owner outside the team', async () => {
    prismaMock.chatButton.delete.mockResolvedValue({
      id: 'chatButtonId',
      journeyId: 'journeyId',
      link: 'https://m.me/user',
      platform: 'facebook',
      customizable: true
    } as any)

    const result = await authClient({
      document: CHAT_BUTTON_REMOVE,
      variables: { id: 'chatButtonId' }
    })

    expect(result).toEqual({
      data: {
        chatButtonRemove: {
          id: 'chatButtonId',
          link: 'https://m.me/user',
          platform: 'facebook',
          customizable: true
        }
      }
    })

    expect(prismaMock.journey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          chatButtons: { some: { id: 'chatButtonId' } },
          deletedAt: null
        }
      })
    )
    expect(prismaMock.chatButton.delete).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'chatButtonId', journeyId: 'journeyId' }
      })
    )

    expect(mockRecalculate).toHaveBeenCalledWith('journeyId')
  })

  it('removes a chat button with null fields', async () => {
    prismaMock.chatButton.delete.mockResolvedValue({
      id: 'chatButtonId',
      journeyId: 'journeyId',
      link: null,
      platform: null,
      customizable: null
    } as any)

    const result = await authClient({
      document: CHAT_BUTTON_REMOVE,
      variables: { id: 'chatButtonId' }
    })

    expect(result).toEqual({
      data: {
        chatButtonRemove: {
          id: 'chatButtonId',
          link: null,
          platform: null,
          customizable: null
        }
      }
    })

    expect(mockRecalculate).toHaveBeenCalledWith('journeyId')
  })

  it('throws error when user is not authenticated', async () => {
    mockGetUserFromPayload.mockReturnValue(null)
    const unauthClient = getClient({
      headers: { authorization: 'token' },
      context: { currentUser: null }
    })

    const result = await unauthClient({
      document: CHAT_BUTTON_REMOVE,
      variables: { id: 'chatButtonId' }
    })

    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: expect.stringContaining('Not authorized')
        })
      ]
    })
  })
})
