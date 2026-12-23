import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  NormalizedCacheObject
} from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'
import { act, render, screen } from '@testing-library/react'
import { ReactElement } from 'react'
import { of } from 'rxjs'

import {
  GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS,
  useTeam
} from '@core/journeys/ui/TeamProvider'
import { GetLastActiveTeamIdAndTeams } from '@core/journeys/ui/TeamProvider/__generated__/GetLastActiveTeamIdAndTeams'

import { TeamProvider } from '../../components/TeamProvider'
import { createApolloClient, useApollo } from '../apolloClient'
import { AuthContext, User } from '../auth/authContext'

import { initAndAuthApp } from './initAndAuthApp'

vi.mock('../apolloClient', async (importOriginal) => {
  const original = await importOriginal<typeof import('../apolloClient')>()
  return { ...original, createApolloClient: vi.fn() }
})
vi.mock('../auth/firebase', () => ({
  getFirebaseAuth: () => ({ currentUser: null })
}))
vi.mock('../checkConditionalRedirect', () => ({
  checkConditionalRedirect: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('@core/shared/ui/getLaunchDarklyClient', () => ({
  getLaunchDarklyClient: async () => ({
    allFlagsState: async () => ({ toJSON: () => ({}) })
  })
}))
vi.mock('next-i18next/pages/serverSideTranslations', () => ({
  serverSideTranslations: async () => ({})
}))
vi.mock('@next/third-parties/google', () => ({ sendGTMEvent: vi.fn() }))

const user: User = {
  id: 'user-id',
  uid: 'user-id',
  email: 'user@example.com',
  displayName: 'Test User',
  photoURL: null,
  phoneNumber: null,
  emailVerified: true,
  token: 'test-token',
  isAnonymous: false,
  providerId: 'google.com'
}

const oldTeam: GetLastActiveTeamIdAndTeams['teams'][number] = {
  __typename: 'Team',
  id: 'existing-team',
  title: 'Existing Team',
  publicTitle: null,
  userTeams: [],
  customDomains: []
}

const newTeam: GetLastActiveTeamIdAndTeams['teams'][number] = {
  ...oldTeam,
  id: 'new-team',
  title: 'Newly Invited Team'
}

const cachedTeams: GetLastActiveTeamIdAndTeams = {
  getJourneyProfile: {
    __typename: 'JourneyProfile',
    id: 'profile',
    lastActiveTeamId: null
  },
  teams: [oldTeam]
}

function TeamDestinations(): ReactElement {
  const { query, activeTeam } = useTeam()
  return (
    <>
      <span>{activeTeam === null ? 'Shared With Me' : activeTeam?.title}</span>
      {query.data?.teams.map((team) => (
        <span key={team.id}>{team.title}</span>
      ))}
    </>
  )
}

function BrowserPage({
  initialState
}: {
  initialState: NormalizedCacheObject
}): ReactElement {
  const client = useApollo({ initialState, token: user.token })
  return (
    <AuthContext.Provider value={{ user }}>
      <ApolloProvider client={client}>
        <TeamProvider>
          <TeamDestinations />
        </TeamProvider>
      </ApolloProvider>
    </AuthContext.Provider>
  )
}

describe('team membership after accepting invitations', () => {
  it.each([
    { name: 'one team invitation', inviteCount: 1, journeyInviteCount: 0 },
    {
      name: 'multiple team invitations',
      inviteCount: 2,
      journeyInviteCount: 0
    },
    { name: 'no pending invitations', inviteCount: 0, journeyInviteCount: 0 },
    { name: 'only a journey invitation', inviteCount: 0, journeyInviteCount: 1 }
  ])(
    'hydrates membership after accepting $name',
    async ({ inviteCount, journeyInviteCount }) => {
      sessionStorage.setItem('journeys-admin:activeTeamId', '__shared__')
      const operations: string[] = []
      const serverClient = new ApolloClient({
        cache: new InMemoryCache(),
        link: new ApolloLink((operation) => {
          operations.push(operation.operationName ?? '')
          if (operation.operationName === 'AcceptAllInvites') {
            return of({
              data: {
                userTeamInviteAcceptAll: Array.from(
                  { length: inviteCount },
                  (_, index) => ({
                    __typename: 'UserTeamInvite',
                    id: `invitation-${index}`
                  })
                ),
                userInviteAcceptAll: Array.from(
                  { length: journeyInviteCount },
                  (_, index) => ({
                    __typename: 'UserInvite',
                    id: `journey-invitation-${index}`
                  })
                )
              }
            })
          }
          if (operation.operationName === 'GetLastActiveTeamIdAndTeams') {
            return of({ data: { ...cachedTeams, teams: [oldTeam, newTeam] } })
          }
          throw new Error(`Unexpected operation: ${operation.operationName}`)
        })
      })
      serverClient.writeQuery({
        query: GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS,
        data: cachedTeams
      })
      vi.mocked(createApolloClient).mockReturnValueOnce(serverClient)

      const view = render(
        <BrowserPage
          initialState={serverClient.cache.extract() as NormalizedCacheObject}
        />
      )
      expect(await screen.findByText('Existing Team')).toBeInTheDocument()
      expect(await screen.findByText('Shared With Me')).toBeInTheDocument()

      const result = await initAndAuthApp({
        user,
        locale: 'en',
        resolvedUrl: '/templates/template-id',
        allowGuest: true
      })
      const refreshedState =
        result.apolloClient.cache.extract() as NormalizedCacheObject
      await act(async () => {
        view.rerender(<BrowserPage initialState={refreshedState} />)
      })

      if (inviteCount > 0) {
        expect(
          await screen.findByText('Newly Invited Team')
        ).toBeInTheDocument()
      } else {
        expect(screen.queryByText('Newly Invited Team')).not.toBeInTheDocument()
      }
      expect(screen.getByText('Shared With Me')).toBeInTheDocument()
      expect(operations).toEqual(
        inviteCount > 0
          ? ['AcceptAllInvites', 'GetLastActiveTeamIdAndTeams']
          : ['AcceptAllInvites']
      )
      await act(async () => {
        view.rerender(<BrowserPage initialState={{ ...refreshedState }} />)
      })
      expect(operations).toHaveLength(inviteCount > 0 ? 2 : 1)
      serverClient.stop()
    }
  )
})
