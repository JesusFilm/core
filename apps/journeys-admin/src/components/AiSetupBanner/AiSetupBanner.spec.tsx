import { InMemoryCache } from '@apollo/client'
import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import { AgentSetup } from '../ConnectedAgents/AgentSetup/AgentSetup'
import { McpOnboardingProvider } from '../McpOnboarding/McpOnboarding'

import {
  AI_SETUP_PROFILE,
  AiSetupBanner,
  DISMISS_AI_SETUP
} from './AiSetupBanner'

const session = vi.hoisted(() => ({ accountId: 'alice', firebaseId: 'alice' }))
const push = vi.hoisted(() => vi.fn(async () => true))
vi.mock('next/router', () => ({ useRouter: () => ({ push, query: {} }) }))
vi.mock('../../libs/auth', () => ({
  useAuth: () => ({ user: { id: session.accountId } })
}))
vi.mock('../../libs/auth/firebase', () => ({
  getFirebaseAuth: () => ({
    authStateReady: async () => undefined,
    currentUser: {
      get uid() {
        return session.firebaseId
      },
      getIdToken: async () => 'token'
    }
  })
}))

const profile = {
  __typename: 'JourneyProfile',
  id: 'profile-alice',
  userId: 'alice',
  aiSetupBannerDismissed: null
}
const read = (
  value: Omit<typeof profile, 'aiSetupBannerDismissed'> & {
    aiSetupBannerDismissed: boolean | null
  } = profile
) => ({
  request: { query: AI_SETUP_PROFILE },
  result: { data: { getJourneyProfile: value } }
})
const grant = {
  id: 'grant',
  mode: 'view',
  status: 'active',
  expiresAt: '2099-01-01T00:00:00Z'
}
function renderBanner({
  flags = { nextstepsMcp: true },
  publicUrl = 'https://mcp.example/mcp',
  issuer = 'https://auth.example',
  onJourneyDetails,
  children,
  dismissed = false
}: {
  flags?: Record<string, boolean>
  publicUrl?: string | null
  issuer?: string | null
  onJourneyDetails?: () => void
  children?: ReactElement
  dismissed?: boolean
} = {}) {
  const cache = new InMemoryCache()
  const result = render(
    <FlagsProvider flags={flags}>
      <McpOnboardingProvider value={{ issuer, publicUrl }}>
        <MockedProvider
          cache={cache}
          mocks={[
            read({
              ...profile,
              aiSetupBannerDismissed: dismissed ? true : null
            }),
            {
              request: { query: DISMISS_AI_SETUP },
              result: {
                data: {
                  journeyProfileUpdate: {
                    ...profile,
                    aiSetupBannerDismissed: true
                  }
                }
              }
            }
          ]}
        >
          {children ?? <AiSetupBanner onJourneyDetails={onJourneyDetails} />}
        </MockedProvider>
      </McpOnboardingProvider>
    </FlagsProvider>
  )
  return { ...result, cache }
}
function connections(
  pages: Array<{ connections: object[]; nextCursor: string | null }>
) {
  const fetchMock = vi.fn()
  for (const page of pages)
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ csrf: 'csrf', ...page })
    })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('AiSetupBanner', () => {
  beforeEach(() => {
    session.accountId = 'alice'
    session.firebaseId = 'alice'
    push.mockClear()
  })

  afterEach(() => vi.unstubAllGlobals())

  it.each([false, undefined])(
    'withholds onboarding when the flag is %s',
    (flag) => {
      const { cache } = renderBanner({
        flags: flag === undefined ? {} : { nextstepsMcp: flag }
      })
      expect(cache.extract()).toEqual({})
      expect(
        screen.queryByText('Use your AI agent to edit journeys.')
      ).not.toBeInTheDocument()
    }
  )

  it.each([
    { issuer: null },
    { publicUrl: null },
    { issuer: null, publicUrl: null },
    { issuer: 'invalid' }
  ])('keeps setup reachable with unavailable settings: %j', async (config) => {
    const request = connections([{ connections: [], nextCursor: null }])
    renderBanner(config)
    fireEvent.click(await screen.findByRole('button', { name: 'See how' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/agents#setup'))
    if ('issuer' in config) expect(request).not.toHaveBeenCalled()
  })

  it('rejects dismissal from a stale account view after Firebase changes accounts', async () => {
    renderBanner()
    const dismiss = await screen.findByRole('button', {
      name: 'Dismiss AI setup banner'
    })
    session.firebaseId = 'bob'
    fireEvent.click(dismiss)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not dismiss the banner.'
    )
    expect(
      screen.getByText('Use your AI agent to edit journeys.')
    ).toBeVisible()
  })

  it('keeps a previously dismissed invitation hidden on a fresh load', async () => {
    const { cache } = renderBanner({ dismissed: true })
    await waitFor(() =>
      expect(cache.readQuery({ query: AI_SETUP_PROFILE })).toBeTruthy()
    )
    expect(
      screen.queryByText('Use your AI agent to edit journeys.')
    ).not.toBeInTheDocument()
  })

  it('keeps Add an agent available after banner dismissal with missing settings', async () => {
    const { cache } = renderBanner({
      dismissed: true,
      issuer: null,
      publicUrl: null,
      children: (
        <>
          <AiSetupBanner />
          <AgentSetup />
        </>
      )
    })
    await waitFor(() =>
      expect(cache.readQuery({ query: AI_SETUP_PROFILE })).toBeTruthy()
    )
    expect(
      screen.queryByRole('button', { name: 'See how' })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'Set up your AI agent'
    )
  })

  it('dismisses both mounted entry points with the keyboard and updates the shared profile', async () => {
    const user = userEvent.setup()
    renderBanner({
      children: (
        <>
          <AiSetupBanner />
          <AiSetupBanner onJourneyDetails={vi.fn()} />
        </>
      )
    })
    await screen.findAllByRole('button', { name: 'Dismiss AI setup banner' })
    await user.tab()
    await user.tab()
    expect(
      screen.getAllByRole('button', { name: 'Dismiss AI setup banner' })[0]
    ).toHaveFocus()
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(
        screen.queryAllByText('Use your AI agent to edit journeys.')
      ).toHaveLength(0)
    )
  })

  it.each([
    { name: 'no connections', grants: [], destination: '/agents#setup' },
    {
      name: 'expired, pending and disconnected grants',
      grants: [
        { ...grant, mode: 'edit', status: 'expired' },
        { ...grant, status: 'pending' },
        { ...grant, status: 'disconnected' },
        { ...grant, expiresAt: '2000-01-01T00:00:00Z' }
      ],
      destination: '/agents#setup'
    },
    {
      name: 'active view access',
      grants: [grant],
      destination: '/agents?help=access#setup'
    }
  ])(
    'routes $name to the appropriate help',
    async ({ grants, destination }) => {
      connections([{ connections: grants, nextCursor: null }])
      renderBanner({ publicUrl: null })
      fireEvent.click(await screen.findByRole('button', { name: 'See how' }))
      await waitFor(() => expect(push).toHaveBeenCalledWith(destination))
    }
  )

  it('prioritizes an active edit grant on a later page and opens the current Journey Details', async () => {
    const request = connections([
      { connections: [grant], nextCursor: 'next' },
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const onJourneyDetails = vi.fn()
    renderBanner({ onJourneyDetails, publicUrl: null })
    const user = userEvent.setup()
    await screen.findByRole('button', { name: 'See how' })
    await user.tab()
    await user.keyboard(' ')
    await waitFor(() => expect(onJourneyDetails).toHaveBeenCalledOnce())
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ after: 'next' })
    expect(push).not.toHaveBeenCalled()
  })

  it('shows the pick-a-journey tip for edit access from the list', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: 'See how' }))
    expect(
      await screen.findByText(
        'Pick a journey, open Journey Details, and enable Allow AI editing.'
      )
    ).toBeVisible()
  })

  it('opens the setup guide when connection status is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockResolvedValue({
          ok: true,
          json: async () => ({ connections: [], nextCursor: null })
        })
    )
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: 'See how' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/agents#setup'))
  })
})
