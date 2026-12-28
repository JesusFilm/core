import { ApolloClient, ApolloLink, InMemoryCache, gql } from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'
import { act, render } from '@testing-library/react'
import { ReactElement } from 'react'
import { Observable } from 'rxjs'

import IndexPage from '../../../pages/index'
import TemplateIndexPage from '../../../pages/templates/index'
import { AuthContext, User } from '../../libs/auth/authContext'

import { TeamProvider } from './TeamProvider'

vi.mock('../JourneyList', () => ({ JourneyList: () => null }))
vi.mock('../OnboardingPanel', () => ({ OnboardingPanel: () => null }))
vi.mock('../PageWrapper', () => ({ PageWrapper: () => null }))
vi.mock('../SidePanelTitle/SidePanelTitle', () => ({
  SidePanelTitle: () => null
}))
vi.mock('../Team/TeamMenu', () => ({ TeamMenu: () => null }))
vi.mock('../Team/TeamSelect', () => ({ TeamSelect: () => null }))
vi.mock('../UseTemplateDeepLink', () => ({
  UseTemplateDeepLink: () => null,
  useTemplateDeepLinkActive: () => false
}))
vi.mock(
  '../../libs/auth',
  () =>
    import(
      /* webpackChunkName: "team-provider-test-auth" */ '../../libs/auth/authContext'
    )
)
vi.mock('../../libs/auth/getAuthTokens', () => ({}))
vi.mock('../../libs/initAndAuthApp', () => ({}))
vi.mock('next-seo', () => ({ NextSeo: () => null }))
vi.mock('@next/third-parties/google', () => ({ sendGTMEvent: vi.fn() }))
vi.mock('notistack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: vi.fn() })
}))
vi.mock('../HelpScoutBeacon', () => ({ HelpScoutBeacon: () => null }))
vi.mock('@core/journeys/ui/TemplateGallery', () => ({
  TemplateGallery: () => null
}))
vi.mock('@core/journeys/ui/TemplateGallery/HeaderAndLanguageFilter', () => ({}))
vi.mock('@core/journeys/ui/useJourneysQuery', () => ({}))
vi.mock('@core/journeys/ui/useLanguagesQuery', () => ({}))
vi.mock('@core/journeys/ui/useTagsQuery', () => ({}))
vi.mock(
  '../TemplateCustomization/utils/customizationRoutes/customizationRoutes',
  () => ({
    JOURNEY_NOT_FOUND_ERROR: 'missing'
  })
)
vi.mock('../PageWrapper/NavigationDrawer/UserNavigation', () => ({
  GET_ME: gql`
    query GetMe {
      me {
        __typename
      }
    }
  `
}))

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

function createClient() {
  const teamRequest = vi.fn()
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          if (operation.operationName !== 'GetLastActiveTeamIdAndTeams') {
            observer.next({ data: { me: null } })
            observer.complete()
            return
          }
          teamRequest()
          const timer = setTimeout(() => {
            observer.next({
              data: {
                getJourneyProfile: {
                  __typename: 'JourneyProfile',
                  id: 'profile',
                  lastActiveTeamId: null
                },
                teams: []
              }
            })
            observer.complete()
          }, 5)
          return () => clearTimeout(timer)
        })
    )
  })
  return { client, teamRequest }
}

async function settleQueries(): Promise<void> {
  for (let iteration = 0; iteration < 10; iteration++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
  }
}

describe('authenticated team queries', () => {
  beforeEach(() => vi.useFakeTimers())

  afterEach(() => vi.useRealTimers())

  it('does not request teams for signed-out public template visitors', async () => {
    const { client, teamRequest } = createClient()
    render(
      <AuthContext.Provider value={{ user: null }}>
        <ApolloProvider client={client}>
          <TeamProvider>
            <TemplateIndexPage />
          </TeamProvider>
        </ApolloProvider>
      </AuthContext.Provider>
    )
    await settleQueries()
    expect(teamRequest).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'template gallery', Page: TemplateIndexPage },
    { name: 'dashboard in Shared With Me', Page: IndexPage }
  ])('requests teams once on the signed-in $name', async ({ Page }) => {
    const { client, teamRequest } = createClient()
    render(
      <AuthContext.Provider value={{ user }}>
        <ApolloProvider client={client}>
          <TeamProvider>
            <Page />
          </TeamProvider>
        </ApolloProvider>
      </AuthContext.Provider>
    )
    await settleQueries()
    expect(teamRequest).toHaveBeenCalledTimes(1)
  })

  it('loads teams once when client authentication becomes available', async () => {
    const { client, teamRequest } = createClient()
    function page(currentUser: User | null): ReactElement {
      return (
        <AuthContext.Provider value={{ user: currentUser }}>
          <ApolloProvider client={client}>
            <TeamProvider>
              <TemplateIndexPage />
            </TeamProvider>
          </ApolloProvider>
        </AuthContext.Provider>
      )
    }
    const view = render(page(null))
    await settleQueries()
    expect(teamRequest).not.toHaveBeenCalled()
    view.rerender(page(user))
    await settleQueries()
    expect(teamRequest).toHaveBeenCalledTimes(1)
    view.rerender(page(user))
    await settleQueries()
    expect(teamRequest).toHaveBeenCalledTimes(1)
  })
})
