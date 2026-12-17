import { ApolloClient } from '@apollo/client'
import { useApolloClient } from '@apollo/client/react'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextRouter, useRouter } from 'next/router'
import { SnackbarProvider } from 'notistack'
import { type MockedFunction } from 'vitest'

import {
  GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS,
  TeamProvider
} from '@core/journeys/ui/TeamProvider'
import { GetLastActiveTeamIdAndTeams } from '@core/journeys/ui/TeamProvider/__generated__/GetLastActiveTeamIdAndTeams'

import { User } from '../../../../../libs/auth/authContext'

import { UserMenu } from '.'

vi.mock('next/router', async () => ({
  __esModule: true,
  useRouter: vi.fn()
}))

vi.mock('@apollo/client/react', async () => ({
  __esModule: true,
  ...(await vi.importActual('@apollo/client/react')),
  useApolloClient: vi.fn()
}))

const mockUseRouter = useRouter as MockedFunction<typeof useRouter>
const mockUseApolloClient = useApolloClient as MockedFunction<
  typeof useApolloClient
>

const mockLogout = vi.fn()
vi.mock('../../../../../libs/auth/firebase', async () => ({
  __esModule: true,
  logout: (...args: unknown[]) => mockLogout(...args)
}))

describe('UserMenu', () => {
  const handleProfileClose = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should render the menu', () => {
    const { getByText, getByRole } = render(
      <MockedProvider>
        <SnackbarProvider>
          <UserMenu
            apiUser={{
              __typename: 'AuthenticatedUser',
              id: 'userId',
              firstName: 'Amin',
              lastName: 'One',
              imageUrl: 'https://bit.ly/3Gth4Yf',
              email: 'amin@email.com',
              emailVerified: true,
              superAdmin: false
            }}
            profileOpen
            profileAnchorEl={null}
            handleProfileClose={handleProfileClose}
            user={
              {
                id: 'userId',
                displayName: 'Amin One',
                photoURL: 'https://bit.ly/3Gth4Yf',
                email: 'amin@email.com',
                phoneNumber: null,
                emailVerified: true,
                token: 'mock-token'
              } as unknown as User
            }
          />
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(getByRole('img', { name: 'Amin One' })).toBeInTheDocument()
    expect(getByText('amin@email.com')).toBeInTheDocument()
    expect(getByText('Language')).toBeInTheDocument()
    expect(getByRole('menuitem', { name: 'Logout' })).toBeInTheDocument()
    expect(getByText('Email Preferences')).toBeInTheDocument()
    expect(
      getByRole('menuitem', { name: 'Email Preferences' })
    ).toBeInTheDocument()
    const connectedAgents = getByRole('menuitem', {
      name: 'Connected agents'
    })
    const badge = within(connectedAgents)
      .getByText('AI')
      .closest('[aria-hidden]')
    expect(badge).toHaveAttribute('aria-hidden', 'true')
    expect(badge).toHaveStyle({
      width: '24px',
      height: '24px',
      paddingRight: '0px',
      backgroundColor: '#202020',
      color: '#fff'
    })
    expect(
      within(connectedAgents).queryByLabelText('AI editing enabled')
    ).not.toBeInTheDocument()
    expect(
      within(connectedAgents).queryByText('editing enabled')
    ).not.toBeInTheDocument()
  })

  it.each([
    ['Email Preferences', '/email-preferences/amin@email.com', 'click'],
    ['Connected agents', '/agents', 'click'],
    ['Connected agents', '/agents', '{Enter}'],
    ['Connected agents', '/agents', ' ']
  ])(
    'navigates from %s to its personal page with %s using %s',
    async (label, destination, activation) => {
      const push = vi.fn()
      mockUseRouter.mockReturnValue({ push } as unknown as NextRouter)

      const { getByRole } = render(
        <MockedProvider>
          <SnackbarProvider>
            <UserMenu
              apiUser={{
                __typename: 'AuthenticatedUser',
                id: 'userId',
                firstName: 'Amin',
                lastName: 'One',
                imageUrl: 'https://bit.ly/3Gth4Yf',
                email: 'amin@email.com',
                emailVerified: true,
                superAdmin: false
              }}
              profileOpen
              profileAnchorEl={null}
              handleProfileClose={handleProfileClose}
              user={
                {
                  id: 'userId',
                  displayName: 'Amin One',
                  photoURL: 'https://bit.ly/3Gth4Yf',
                  email: 'amin@email.com',
                  phoneNumber: null,
                  emailVerified: true,
                  token: 'mock-token'
                } as unknown as User
              }
            />
          </SnackbarProvider>
        </MockedProvider>
      )

      const interaction = userEvent.setup()
      const menuItem = getByRole('menuitem', { name: label })
      if (activation === 'click') {
        await interaction.click(menuItem)
      } else {
        await interaction.keyboard('{Home}{ArrowDown}')
        expect(menuItem).toHaveFocus()
        await interaction.keyboard(activation)
      }
      await waitFor(() => expect(push).toHaveBeenCalledWith(destination))
      if (label === 'Connected agents')
        expect(handleProfileClose).toHaveBeenCalled()
    }
  )

  it('should call logout on logout click', async () => {
    const clearStore = vi.fn()
    mockUseApolloClient.mockReturnValue({
      clearStore
    } as unknown as ApolloClient)
    const getTeams: MockLink.MockedResponse<GetLastActiveTeamIdAndTeams> = {
      request: {
        query: GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS
      },
      result: vi.fn(() => ({
        data: {
          teams: [
            {
              id: 'teamId',
              title: 'Team Title',
              publicTitle: null,
              __typename: 'Team',
              userTeams: [],
              customDomains: []
            }
          ],
          getJourneyProfile: {
            __typename: 'JourneyProfile',
            id: 'journeyProfileId',
            lastActiveTeamId: 'teamId'
          }
        }
      })) as MockLink.MockedResponse<GetLastActiveTeamIdAndTeams>['result']
    }
    const { getByRole, getByText } = render(
      <MockedProvider mocks={[getTeams]}>
        <SnackbarProvider>
          <TeamProvider>
            <UserMenu
              apiUser={{
                __typename: 'AuthenticatedUser',
                id: 'userId',
                firstName: 'Amin',
                lastName: 'One',
                imageUrl: 'https://bit.ly/3Gth4Yf',
                email: 'amin@email.com',
                emailVerified: true,
                superAdmin: false
              }}
              profileOpen
              profileAnchorEl={null}
              handleProfileClose={handleProfileClose}
              user={
                {
                  id: 'userId',
                  displayName: 'Amin One',
                  photoURL: 'https://bit.ly/3Gth4Yf',
                  email: 'amin@email.com',
                  phoneNumber: null,
                  emailVerified: true,
                  token: 'mock-token'
                } as unknown as User
              }
            />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    expect(getByRole('img', { name: 'Amin One' })).toBeInTheDocument()
    fireEvent.click(getByRole('menuitem', { name: 'Logout' }))
    await waitFor(() => expect(mockLogout).toHaveBeenCalled())
    await waitFor(() =>
      expect(getByText('Logout successful')).toBeInTheDocument()
    )
    expect(getTeams.result).toHaveBeenCalled()
    expect(clearStore).toHaveBeenCalled()
  })

  it('should open language selector', async () => {
    const { getByText } = render(
      <MockedProvider>
        <SnackbarProvider>
          <UserMenu
            apiUser={{
              __typename: 'AuthenticatedUser',
              id: 'userId',
              firstName: 'Amin',
              lastName: 'One',
              imageUrl: 'https://bit.ly/3Gth4Yf',
              email: 'amin@email.com',
              emailVerified: true,
              superAdmin: false
            }}
            profileOpen
            profileAnchorEl={null}
            handleProfileClose={handleProfileClose}
            user={
              {
                id: 'userId',
                displayName: 'Amin One',
                photoURL: 'https://bit.ly/3Gth4Yf',
                email: 'amin@email.com',
                phoneNumber: null,
                emailVerified: true,
                token: 'mock-token'
              } as unknown as User
            }
          />
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.click(getByText('Language'))
    await waitFor(() =>
      expect(getByText('Change Language')).toBeInTheDocument()
    )
  })
})
