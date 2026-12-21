import { MockedProvider } from '@apollo/client/testing/react'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import IndexPage from '../../pages'
import { AI_SETUP_PROFILE } from '../../src/components/AiSetupBanner/AiSetupBanner'
import { McpOnboardingProvider } from '../../src/components/McpOnboarding/McpOnboarding'

const query = vi.hoisted((): { type?: string } => ({}))
vi.mock('firebase/auth', async (original) => ({
  ...(await original<typeof import('firebase/auth')>()),
  onAuthStateChanged: vi.fn(() => vi.fn())
}))
vi.mock('../../src/libs/auth/firebase', () => ({
  getFirebaseAuth: () => ({ currentUser: { uid: 'alice' } })
}))

vi.mock('next/router', () => ({ useRouter: () => ({ query }) }))
vi.mock('@core/journeys/ui/TeamProvider', () => ({
  useTeam: () => ({ activeTeam: { id: 'team' }, query: {}, refetch: vi.fn() })
}))
vi.mock('../../src/libs/auth', () => ({
  useAuth: () => ({ user: { id: 'alice', token: 'page-token' } })
}))
vi.mock('../../src/components/PageWrapper', () => ({
  PageWrapper: ({
    mainBodyOverlay,
    mainHeaderChildren,
    children
  }: {
    mainBodyOverlay: ReactNode
    mainHeaderChildren: ReactNode
    children: ReactNode
  }) => (
    <>
      {mainHeaderChildren}
      {children}
      {mainBodyOverlay}
    </>
  )
}))
vi.mock('../../src/components/Team/TeamSelect', () => ({
  TeamSelect: () => 'Team switcher'
}))
vi.mock('../../src/components/Team/TeamMenu', () => ({ TeamMenu: () => null }))
vi.mock('../../src/components/JourneyList', () => ({
  JourneyList: () => 'Journey list'
}))
vi.mock('../../src/components/OnboardingPanel', () => ({
  OnboardingPanel: () => null
}))
vi.mock('../../src/components/UseTemplateDeepLink', () => ({
  UseTemplateDeepLink: () => null,
  useTemplateDeepLinkActive: () => false
}))

function renderList() {
  return render(
    <FlagsProvider flags={{ nextstepsMcp: true }}>
      <McpOnboardingProvider
        value={{
          issuer: 'https://auth.example',
          publicUrl: 'https://mcp.example/mcp'
        }}
      >
        <MockedProvider
          mocks={[
            {
              request: { query: AI_SETUP_PROFILE },
              result: {
                data: {
                  getJourneyProfile: {
                    __typename: 'JourneyProfile',
                    id: 'profile',
                    userId: 'alice',
                    aiSetupBannerDismissed: null
                  }
                }
              }
            }
          ]}
        >
          <IndexPage />
        </MockedProvider>
      </McpOnboardingProvider>
    </FlagsProvider>
  )
}

describe('Journeys list AI setup entry point', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ hasActiveEditConnection: false })
      })
    )
    query.type = undefined
  })

  it('renders the Home overlay after the list and keeps the team switcher available', async () => {
    renderList()
    const invitation = await screen.findByText(
      'Want an AI agent to help edit your journeys?'
    )
    await screen.findByRole('button', { name: 'Set up AI editing' })
    expect(fetch).toHaveBeenCalledWith(
      '/api/agent-oauth/connections/active-edit',
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer page-token',
          'Content-Type': 'application/json'
        }
      })
    )
    expect(
      screen.getByText('Journey list').compareDocumentPosition(invitation) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(screen.getByText('Journey list')).toBeVisible()
  })

  it.each(['templates', 'campaigns', 'collections'])(
    'excludes the %s list',
    (type) => {
      query.type = type
      renderList()
      expect(
        screen.queryByText('Want an AI agent to help edit your journeys?')
      ).not.toBeInTheDocument()
    }
  )
})
