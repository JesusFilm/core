import { MockedProvider } from '@apollo/client/testing/react'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import IndexPage from '../../pages'
import { AI_SETUP_PROFILE } from '../../src/components/AiSetupBanner/AiSetupBanner'
import { McpOnboardingProvider } from '../../src/components/McpOnboarding/McpOnboarding'

const query = vi.hoisted((): { type?: string } => ({}))
vi.mock('next/router', () => ({ useRouter: () => ({ query }) }))
vi.mock('@core/journeys/ui/TeamProvider', () => ({
  useTeam: () => ({ activeTeam: { id: 'team' }, query: {}, refetch: vi.fn() })
}))
vi.mock('../../src/libs/auth', () => ({
  useAuth: () => ({ user: { id: 'alice' } })
}))
vi.mock('../../src/components/PageWrapper', () => ({
  PageWrapper: ({
    mainHeaderBanner,
    mainHeaderChildren,
    children
  }: {
    mainHeaderBanner: ReactNode
    mainHeaderChildren: ReactNode
    children: ReactNode
  }) => (
    <>
      {mainHeaderBanner}
      {mainHeaderChildren}
      {children}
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
  beforeEach(() => {
    query.type = undefined
  })

  it('places the banner above the team switcher', async () => {
    renderList()
    const invitation = await screen.findByText(
      'Connect an AI agent to help edit your journeys.'
    )
    expect(
      invitation.compareDocumentPosition(screen.getByText('Team switcher')) &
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
        screen.queryByText('Connect an AI agent to help edit your journeys.')
      ).not.toBeInTheDocument()
    }
  )
})
