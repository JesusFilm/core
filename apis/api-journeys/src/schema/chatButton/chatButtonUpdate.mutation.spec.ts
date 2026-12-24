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

describe('chatButtonUpdate', () => {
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

  const CHAT_BUTTON_UPDATE = graphql(`
    mutation ChatButtonUpdate(
      $id: ID!
      $journeyId: ID!
      $input: ChatButtonUpdateInput!
    ) {
      chatButtonUpdate(id: $id, journeyId: $journeyId, input: $input) {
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
      journeyWithAccess({ journeyRole: 'editor' })
    )
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'userRoleId',
      userId: mockUser.id,
      roles: []
    })
  })

  it.each([
    ['a visitor', null, journeyWithAccess()],
    ['a signed-in non-editor', mockUser.email, journeyWithAccess()],
    [
      'a pending invitee',
      mockUser.email,
      journeyWithAccess({ journeyRole: 'inviteRequested' })
    ],
    [
      'an editor with a mismatched journey',
      mockUser.email,
      {
        ...journeyWithAccess({ journeyRole: 'editor' }),
        id: 'anotherJourney'
      }
    ]
  ] as const)('denies an update by %s', async (_, email, journey) => {
    mockGetUserFromPayload.mockReturnValue({ ...mockUser, email })
    prismaMock.journey.findFirst.mockResolvedValue(journey)

    const result = await authClient({
      document: CHAT_BUTTON_UPDATE,
      variables: {
        id: 'chatButtonId',
        journeyId: 'journeyId',
        input: { customizable: true }
      }
    })

    expect(result).toMatchObject({
      data: null,
      errors: [{ extensions: { code: 'FORBIDDEN' } }]
    })
    expect(prismaMock.chatButton.update).not.toHaveBeenCalled()
    expect(mockRecalculate).not.toHaveBeenCalled()
  })

  it('updates a chat button for a journey editor outside the team', async () => {
    prismaMock.chatButton.update.mockResolvedValue({
      id: 'chatButtonId',
      journeyId: 'journeyId',
      link: 'https://m.me/updated',
      platform: 'facebook',
      customizable: true
    } as any)

    const result = await authClient({
      document: CHAT_BUTTON_UPDATE,
      variables: {
        id: 'chatButtonId',
        journeyId: 'journeyId',
        input: {
          link: 'https://m.me/updated',
          platform: 'facebook' as any,
          customizable: true
        }
      }
    })

    expect(result).toEqual({
      data: {
        chatButtonUpdate: {
          id: 'chatButtonId',
          link: 'https://m.me/updated',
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
    expect(prismaMock.chatButton.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'chatButtonId', journeyId: 'journeyId' },
        data: {
          link: 'https://m.me/updated',
          platform: 'facebook',
          customizable: true
        }
      })
    )

    expect(mockRecalculate).toHaveBeenCalledWith('journeyId')
  })

  it('allows a publisher to update a template button with partial input', async () => {
    prismaMock.journey.findFirst.mockResolvedValue({
      ...journeyWithAccess(),
      template: true
    })
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'userRoleId',
      userId: mockUser.id,
      roles: ['publisher']
    })
    prismaMock.chatButton.update.mockResolvedValue({
      id: 'chatButtonId',
      journeyId: 'journeyId',
      link: 'https://wa.me/updated',
      platform: 'whatsApp',
      customizable: null
    } as any)

    const result = await authClient({
      document: CHAT_BUTTON_UPDATE,
      variables: {
        id: 'chatButtonId',
        journeyId: 'journeyId',
        input: {
          link: 'https://wa.me/updated'
        }
      }
    })

    expect(result).toEqual({
      data: {
        chatButtonUpdate: {
          id: 'chatButtonId',
          link: 'https://wa.me/updated',
          platform: 'whatsApp',
          customizable: null
        }
      }
    })
  })

  it('throws error when user is not authenticated', async () => {
    mockGetUserFromPayload.mockReturnValue(null)
    const unauthClient = getClient({
      headers: { authorization: 'token' },
      context: { currentUser: null }
    })

    const result = await unauthClient({
      document: CHAT_BUTTON_UPDATE,
      variables: {
        id: 'chatButtonId',
        journeyId: 'journeyId',
        input: {
          link: 'https://m.me/updated'
        }
      }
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
