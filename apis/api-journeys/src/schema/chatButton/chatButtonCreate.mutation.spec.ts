import { type MockedFunction, vi } from 'vitest'

import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { journeyWithAccess } from '../../../test/journeyThemeAccess'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

const mockGetUserFromPayload = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>

describe('chatButtonCreate', () => {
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

  const CHAT_BUTTON_CREATE = graphql(`
    mutation ChatButtonCreate($journeyId: ID!, $input: ChatButtonCreateInput) {
      chatButtonCreate(journeyId: $journeyId, input: $input) {
        id
        link
        platform
      }
    }
  `)

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUserFromPayload.mockReturnValue(mockUser)
    prismaMock.journey.findFirst.mockResolvedValue(
      journeyWithAccess({ teamRole: 'member' })
    )
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'userRoleId',
      userId: mockUser.id,
      roles: []
    })
  })

  it.each([
    ['visitor', null],
    ['signed-in non-editor', 'visitor@example.com']
  ])(
    'denies creation by a %s before checking the button limit',
    async (_, email) => {
      mockGetUserFromPayload.mockReturnValue({ ...mockUser, email })
      prismaMock.journey.findFirst.mockResolvedValue(journeyWithAccess())
      prismaMock.chatButton.findMany.mockResolvedValue([])

      const result = await authClient({
        document: CHAT_BUTTON_CREATE,
        variables: { journeyId: 'journeyId' }
      })

      expect(result).toMatchObject({
        data: null,
        errors: [{ extensions: { code: 'FORBIDDEN' } }]
      })
      expect(prismaMock.chatButton.findMany).not.toHaveBeenCalled()
      expect(prismaMock.chatButton.create).not.toHaveBeenCalled()
    }
  )

  it('creates a chat button for a team member without a journey role', async () => {
    prismaMock.chatButton.findMany.mockResolvedValue([])
    prismaMock.chatButton.create.mockResolvedValue({
      id: 'chatButtonId',
      journeyId: 'journeyId',
      link: 'https://m.me/user',
      platform: 'facebook',
      customizable: null
    } as any)

    const result = await authClient({
      document: CHAT_BUTTON_CREATE,
      variables: {
        journeyId: 'journeyId',
        input: { link: 'https://m.me/user', platform: 'facebook' as any }
      }
    })

    expect(result).toEqual({
      data: {
        chatButtonCreate: {
          id: 'chatButtonId',
          link: 'https://m.me/user',
          platform: 'facebook'
        }
      }
    })

    expect(prismaMock.journey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'journeyId', deletedAt: null } })
    )
    expect(prismaMock.chatButton.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          journeyId: 'journeyId',
          link: 'https://m.me/user',
          platform: 'facebook'
        }
      })
    )
  })

  it('creates a chat button without input for a team manager', async () => {
    prismaMock.journey.findFirst.mockResolvedValue(
      journeyWithAccess({ teamRole: 'manager' })
    )
    prismaMock.chatButton.findMany.mockResolvedValue([])
    prismaMock.chatButton.create.mockResolvedValue({
      id: 'chatButtonId',
      journeyId: 'journeyId',
      link: null,
      platform: null,
      customizable: null
    } as any)

    const result = await authClient({
      document: CHAT_BUTTON_CREATE,
      variables: {
        journeyId: 'journeyId'
      }
    })

    expect(result).toEqual({
      data: {
        chatButtonCreate: {
          id: 'chatButtonId',
          link: null,
          platform: null
        }
      }
    })
  })

  it('throws error when journey already has 2 chat buttons', async () => {
    prismaMock.chatButton.findMany.mockResolvedValue([
      { id: '1' },
      { id: '2' }
    ] as any)

    const result = await authClient({
      document: CHAT_BUTTON_CREATE,
      variables: {
        journeyId: 'journeyId',
        input: { link: 'https://m.me/user', platform: 'facebook' as any }
      }
    })

    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message:
            'There are already 2 chat buttons associated with the given journey'
        })
      ]
    })

    expect(prismaMock.chatButton.create).not.toHaveBeenCalled()
  })

  it('throws error when user is not authenticated', async () => {
    mockGetUserFromPayload.mockReturnValue(null)
    const unauthClient = getClient({
      headers: { authorization: 'token' },
      context: { currentUser: null }
    })

    const result = await unauthClient({
      document: CHAT_BUTTON_CREATE,
      variables: {
        journeyId: 'journeyId',
        input: { link: 'https://m.me/user', platform: 'facebook' as any }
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
