import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'
import type { MockedResponse } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import Box from '@mui/material/Box'
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SnackbarProvider } from 'notistack'
import type { ReactElement } from 'react'
import { Observable, type Observer } from 'rxjs'

import { JOURNEY_FIELDS } from '@core/journeys/ui/JourneyProvider/journeyFields'
import { journey as journeyFixture } from '@core/journeys/ui/JourneyProvider/JourneyProvider.mock'
import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import type {
  CreateAiStarter,
  CreateAiStarterVariables
} from '../../../__generated__/CreateAiStarter'
import { JourneyStatus } from '../../../__generated__/globalTypes'
import {
  beginMutationActivityRead,
  getMutationActivity
} from '../../libs/apolloClient'
import { getEditorSnapshotLink } from '../../libs/apolloClient/apolloClient'
import { cache as createCache } from '../../libs/apolloClient/cache'
import {
  EditorSnapshotLink,
  editorDispatchLink
} from '../../libs/apolloClient/EditorSnapshotLink'
import { MutationActivityLink } from '../../libs/apolloClient/MutationActivityLink/MutationActivityLink'
import { MutationQueueLink } from '../../libs/apolloClient/MutationQueueLink'
import { ADMIN_JOURNEY_AI_EDITING } from '../../libs/useAdminJourneyAiEditingQuery'
import {
  GET_ADMIN_JOURNEY,
  useAdminJourneyQuery
} from '../../libs/useAdminJourneyQuery/useAdminJourneyQuery'
import { GET_CUSTOM_DOMAINS } from '../../libs/useCustomDomainsQuery/useCustomDomainsQuery'
import { AgentPromptProvider } from '../AgentPrompt/AgentPrompt'
import { AgentSetup } from '../ConnectedAgents/AgentSetup'
import { McpOnboardingProvider } from '../McpOnboarding'

import {
  AI_SETUP_PROFILE,
  AiSetupBanner,
  CREATE_AI_STARTER,
  SET_AI_SETUP_BANNER_STATE
} from './AiSetupBanner'

const session = vi.hoisted(() => ({
  accountId: 'alice',
  firebaseId: 'alice',
  anonymous: false,
  signedIn: true,
  teamId: 'team'
}))
vi.mock('../../libs/apolloClient', () => ({
  beginMutationActivityRead: vi.fn(() => ({ release: () => undefined })),
  getMutationActivity: vi.fn()
}))
vi.mock('../../libs/apolloClient/apolloClient', () => ({
  getEditorSnapshotLink: vi.fn()
}))
const authStateReady = vi.hoisted(() =>
  vi.fn(async (): Promise<void> => undefined)
)
const getIdToken = vi.hoisted(() => vi.fn(async () => 'token'))
const authListeners = vi.hoisted(
  () => new Set<(user: { uid: string } | null) => void>()
)
vi.mock('firebase/auth', async (original) => ({
  ...(await original<typeof import('firebase/auth')>()),
  onAuthStateChanged: vi.fn((_auth, callback) => {
    authListeners.add(callback)
    return () => authListeners.delete(callback)
  })
}))
const push = vi.hoisted(() => vi.fn(async () => true))
vi.mock('next/router', () => ({ useRouter: () => ({ push, query: {} }) }))
vi.mock('@core/journeys/ui/TeamProvider', () => ({
  useTeam: () => ({
    activeTeam: session.teamId ? { id: session.teamId } : undefined
  })
}))
vi.mock('../../libs/auth', () => ({
  useAuth: () => ({
    user: session.signedIn
      ? {
          id: session.accountId,
          token: 'page-token',
          isAnonymous: session.anonymous
        }
      : null
  })
}))
vi.mock('../../libs/auth/firebase', () => ({
  getFirebaseAuth: () => ({
    authStateReady,
    currentUser: {
      get uid() {
        return session.firebaseId
      },
      getIdToken
    }
  })
}))

const invitation = 'Want an AI agent to help edit your journeys?'
function bannerProfile(collapsed: boolean | null, userId = 'alice') {
  return {
    __typename: 'JourneyProfile',
    id: `profile-${userId}`,
    userId,
    aiSetupBannerDismissed: collapsed
  }
}

function profileRead(collapsed: boolean | null, userId?: string) {
  return {
    request: { query: AI_SETUP_PROFILE },
    result: { data: { getJourneyProfile: bannerProfile(collapsed, userId) } }
  }
}

function preferenceSave(collapsed: boolean) {
  return {
    request: { query: SET_AI_SETUP_BANNER_STATE, variables: { collapsed } },
    result: { data: { journeyProfileUpdate: bannerProfile(collapsed) } }
  }
}

const grant = {
  id: 'grant',
  mode: 'view',
  status: 'active',
  expiresAt: '2099-01-01T00:00:00Z'
}
const journey = {
  id: 'current',
  slug: 'current-journey',
  team: { id: 'journey-team' }
}
const gospelPrompt =
  'Use NextSteps MCP to update the journey at https://your.nextstep.is/untitled-journey-actual-link. Make it a short, welcoming introduction to the Christian gospel for someone exploring faith.\n\nHelp the reader understand that God loves them and wants them to know him. Explain how sin separates us from God and how Jesus’ death and resurrection make it possible to be reconciled to God. Show what it means to respond by trusting Jesus as Savior and Lord. End with a gentle invitation to respond in faith or keep exploring.\n\nDecide how to split the story across cards so it flows naturally. Give readers meaningful choices they can tap, such as exploring a question, taking a moment to reflect, or continuing to the next part. Use relevant images where they help communicate the point of the card, and keep the text and buttons easy to read.\n\nWhichever path a reader takes, add further-reading links to the final card they land on. Choose resources that fit that ending and use link labels that tell readers what they’ll find.'
const copied = 'Prompt copied. Paste it into your AI agent to try it out.'
const starter: CreateAiStarter['journeyCreate'] = {
  ...journeyFixture,
  id: 'created',
  title: 'Untitled Journey',
  slug: 'untitled-journey-actual-link',
  status: JourneyStatus.published,
  publishedAt: '2026-11-20T00:00:00Z',
  blocks: [],
  team: {
    __typename: 'Team',
    id: 'team',
    title: 'My team',
    publicTitle: null
  }
}
function domainMock(teamId: string, hostname?: string) {
  return {
    request: { query: GET_CUSTOM_DOMAINS, variables: { teamId } },
    maxUsageCount: 10,
    result: {
      data: {
        customDomains: hostname
          ? [
              {
                __typename: 'CustomDomain',
                id: teamId + '-domain',
                apexName: hostname,
                name: hostname,
                routeAllTeamJourneys: true,
                journeyCollection: null
              }
            ]
          : []
      }
    }
  }
}
function starterMock(
  result = vi.fn((_variables: CreateAiStarterVariables) => ({
    data: { journeyCreate: starter }
  })),
  delay = 0
): MockedResponse<CreateAiStarter, CreateAiStarterVariables> {
  return {
    request: { query: CREATE_AI_STARTER, variables: () => true },
    result,
    delay
  }
}

function starterAiEditingMock(aiEditingEnabled: boolean): MockedResponse {
  return {
    request: {
      query: ADMIN_JOURNEY_AI_EDITING,
      variables: { id: starter.id }
    },
    maxUsageCount: 10,
    result: {
      data: {
        adminJourney: {
          __typename: 'Journey',
          id: starter.id,
          aiEditingEnabled
        }
      }
    }
  }
}

function renderBanner({
  flags = { nextstepsMcp: true },
  publicUrl = 'https://mcp.example/mcp',
  issuer = 'https://auth.example',
  onJourneyDetails,
  currentJourney,
  aiEnabled = false,
  children,
  savedCollapse = null,
  mocks = []
}: {
  flags?: Record<string, boolean>
  publicUrl?: string | null
  issuer?: string | null
  onJourneyDetails?: () => void
  currentJourney?: typeof journey
  aiEnabled?: boolean
  children?: ReactElement
  savedCollapse?: boolean | null
  mocks?: MockedResponse[]
} = {}) {
  const cache = new InMemoryCache()
  const content = () => (
    <SnackbarProvider>
      <FlagsProvider flags={flags}>
        <McpOnboardingProvider value={{ issuer, publicUrl }}>
          <MockedProvider
            cache={cache}
            mocks={[
              profileRead(savedCollapse),
              ...mocks,
              preferenceSave(true),
              preferenceSave(false),
              {
                request: {
                  query: ADMIN_JOURNEY_AI_EDITING,
                  variables: { id: journey.id }
                },
                result: {
                  data: {
                    adminJourney: {
                      __typename: 'Journey',
                      id: journey.id,
                      aiEditingEnabled: aiEnabled
                    }
                  }
                }
              },
              starterAiEditingMock(true),
              domainMock('team'),
              domainMock('journey-team')
            ]}
          >
            <AgentPromptProvider>
              {children ?? (
                <AiSetupBanner
                  onJourneyDetails={onJourneyDetails}
                  journey={currentJourney}
                />
              )}
            </AgentPromptProvider>
          </MockedProvider>
        </McpOnboardingProvider>
      </FlagsProvider>
    </SnackbarProvider>
  )
  const result = render(content())
  return { ...result, cache, rerenderBanner: () => result.rerender(content()) }
}
function connections(
  pages: Array<{ connections: object[]; nextCursor: string | null }> = [
    { connections: [], nextCursor: null }
  ]
) {
  const fetchMock = vi.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      hasActiveEditConnection: pages.some((page) =>
        page.connections.some((value) => {
          const connection = value as typeof grant & {
            credentialsPending?: boolean
            change?: { status: string }
          }
          return (
            connection.mode === 'edit' &&
            connection.status === 'active' &&
            Date.parse(connection.expiresAt) > Date.now() &&
            !connection.credentialsPending &&
            connection.change?.status !== 'pending'
          )
        })
      )
    })
  })
  for (const page of pages)
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ csrf: 'csrf', ...page })
    })
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ csrf: 'csrf', connections: [], nextCursor: null })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
async function action(name: string) {
  const button = await screen.findByRole('button', { name })
  await waitFor(() => expect(button).toBeEnabled())
  return button
}

describe('AiSetupBanner', () => {
  const writeText = vi.fn(async () => undefined)

  beforeEach(() => {
    vi.mocked(beginMutationActivityRead).mockReturnValue({
      release: () => undefined
    })
    Object.assign(session, {
      accountId: 'alice',
      firebaseId: 'alice',
      anonymous: false,
      signedIn: true,
      teamId: 'team'
    })
    sessionStorage.clear()
    push.mockClear()
    writeText.mockReset().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })
    connections()
    authStateReady.mockReset().mockResolvedValue(undefined)
    getIdToken.mockReset().mockResolvedValue('token')
  })

  it.each(['home', 'editor'])(
    'keeps setup, collapse and reopening keyboard operable on %s',
    async (surface) => {
      const user = userEvent.setup()
      renderBanner({
        ...(surface === 'editor'
          ? { onJourneyDetails: vi.fn(), currentJourney: journey }
          : {})
      })
      expect(screen.getByTestId('AiSetupBanner')).toBeVisible()
      const connect = await action('Set up AI editing')
      await user.tab()
      expect(connect).toHaveFocus()
      await user.keyboard('{Enter}')
      await waitFor(() => expect(push).toHaveBeenCalledWith('/agents#setup'))
      await user.tab()
      const toggle = screen.getByRole('button', {
        name: 'Collapse AI setup banner'
      })
      expect(toggle).toHaveFocus()
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await waitFor(() =>
        expect(toggle).toHaveAttribute('aria-disabled', 'false')
      )
      await user.keyboard('{Enter}')
      expect(screen.queryByTestId('AiSetupBanner')).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Expand AI setup banner' })
      ).toBe(toggle)
      expect(toggle).toHaveTextContent('AI')
      expect(toggle).toHaveFocus()
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await waitFor(() =>
        expect(toggle).toHaveAttribute('aria-disabled', 'false')
      )
      await user.keyboard('{Enter}')
      expect(screen.getByTestId('AiSetupBanner')).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Collapse AI setup banner' })
      ).toBe(toggle)
      expect(toggle).toHaveFocus()
      await waitFor(() =>
        expect(toggle).toHaveAttribute('aria-disabled', 'false')
      )
    }
  )

  it('uses the saved collapse state and persists reopening and collapsing', async () => {
    const { cache } = renderBanner({ savedCollapse: true })
    const toggle = await screen.findByRole('button', {
      name: 'Expand AI setup banner'
    })
    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-disabled', 'false')
    )

    fireEvent.click(toggle)
    await waitFor(() =>
      expect(
        cache.readQuery({ query: AI_SETUP_PROFILE })?.getJourneyProfile
          ?.aiSetupBannerDismissed
      ).toBe(false)
    )
    expect(screen.getByTestId('AiSetupBanner')).toBeVisible()

    fireEvent.click(toggle)
    await waitFor(() =>
      expect(
        cache.readQuery({ query: AI_SETUP_PROFILE })?.getJourneyProfile
          ?.aiSetupBannerDismissed
      ).toBe(true)
    )
    expect(
      screen.getByRole('button', { name: 'Expand AI setup banner' })
    ).toBeVisible()
  })

  it('restores the prior banner state when the preference cannot be saved', async () => {
    renderBanner({
      mocks: [
        {
          request: preferenceSave(true).request,
          error: new Error('Save unavailable')
        }
      ]
    })
    const toggle = screen.getByRole('button', {
      name: 'Collapse AI setup banner'
    })
    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-disabled', 'false')
    )
    fireEvent.click(toggle)
    expect(
      screen.getByRole('button', { name: 'Expand AI setup banner' })
    ).toBeVisible()

    expect(
      await screen.findByText(
        'Could not save the AI banner preference. Try again.'
      )
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Collapse AI setup banner' })
    ).toBeVisible()
  })

  it('does not replace the new account’s preference when an earlier save finishes', async () => {
    const finishOldSave = vi.fn(() => preferenceSave(true).result)
    const { cache, rerenderBanner } = renderBanner({
      mocks: [
        { ...preferenceSave(true), delay: 150, result: finishOldSave },
        profileRead(true, 'bob')
      ]
    })
    const toggle = screen.getByRole('button', {
      name: 'Collapse AI setup banner'
    })
    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-disabled', 'false')
    )
    fireEvent.click(toggle)

    session.accountId = 'bob'
    session.firebaseId = 'bob'
    rerenderBanner()
    await waitFor(() => {
      expect(
        cache.readQuery({ query: AI_SETUP_PROFILE })?.getJourneyProfile?.userId
      ).toBe('bob')
    })
    await waitFor(() => expect(finishOldSave).toHaveBeenCalledOnce())

    expect(
      cache.readQuery({ query: AI_SETUP_PROFILE })?.getJourneyProfile?.userId
    ).toBe('bob')
    expect(
      screen.getByRole('button', { name: 'Expand AI setup banner' })
    ).toBeVisible()
  })

  it('removes the collapsed AI button when the feature flag turns off', async () => {
    const flags = { nextstepsMcp: true }
    const { rerenderBanner } = renderBanner({ flags, savedCollapse: true })
    expect(
      await screen.findByRole('button', { name: 'Expand AI setup banner' })
    ).toBeVisible()

    flags.nextstepsMcp = false
    rerenderBanner()

    expect(
      screen.queryByRole('button', { name: 'Expand AI setup banner' })
    ).not.toBeInTheDocument()
    expect(screen.queryByTestId('AiSetupBanner')).not.toBeInTheDocument()
  })

  it('leaves content clearance only while the banner is expanded', async () => {
    let resize: () => void = () => undefined
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback
        }
        observe = vi.fn()
        disconnect = disconnect
      }
    )
    const { unmount } = renderBanner({
      children: (
        <Box data-ai-setup-banner-region data-testid="banner-region">
          <AiSetupBanner />
        </Box>
      )
    })
    const banner = await screen.findByTestId('AiSetupBanner')
    const region = screen.getByTestId('banner-region')
    let height = 64
    vi.spyOn(banner.parentElement!, 'getBoundingClientRect').mockImplementation(
      () => ({ height }) as DOMRect
    )
    act(() => resize())
    expect(region.style.getPropertyValue('--ai-setup-banner-height')).toBe(
      '64px'
    )
    height = 144
    act(() => resize())
    expect(region.style.getPropertyValue('--ai-setup-banner-height')).toBe(
      '144px'
    )
    const toggle = screen.getByRole('button', {
      name: 'Collapse AI setup banner'
    })
    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-disabled', 'false')
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Collapse AI setup banner' })
    )
    expect(banner).not.toBeVisible()
    height = 56
    act(() => resize())
    expect(region.style.getPropertyValue('--ai-setup-banner-height')).toBe('')
    expect(region.style.getPropertyValue('--ai-setup-overlay-height')).toBe(
      '56px'
    )
    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-disabled', 'false')
    )
    height = 96
    fireEvent.click(
      screen.getByRole('button', { name: 'Expand AI setup banner' })
    )
    expect(region.style.getPropertyValue('--ai-setup-banner-height')).toBe(
      '96px'
    )
    unmount()
    expect(region.style.getPropertyValue('--ai-setup-banner-height')).toBe('')
    expect(region.style.getPropertyValue('--ai-setup-overlay-height')).toBe('')
    expect(disconnect).toHaveBeenCalled()
  })

  afterEach(() => vi.unstubAllGlobals())

  it.each([false, undefined])(
    'withholds onboarding when the flag is %s',
    (flag) => {
      const { cache } = renderBanner({
        flags: flag === undefined ? {} : { nextstepsMcp: flag }
      })
      expect(cache.extract()).toEqual({})
      expect(screen.queryByText(invitation)).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Expand AI setup banner' })
      ).not.toBeInTheDocument()
    }
  )

  it.each(['anonymous', 'signed-out'])(
    'withholds onboarding for %s accounts',
    (state) => {
      session.anonymous = state === 'anonymous'
      session.signedIn = state !== 'signed-out'
      renderBanner()
      expect(screen.queryByTestId('AiSetupBanner')).not.toBeInTheDocument()
    }
  )

  it.each([
    { issuer: null },
    { publicUrl: null },
    { issuer: null, publicUrl: null },
    { issuer: 'invalid' }
  ])('keeps setup reachable with unavailable settings: %j', async (config) => {
    const request = connections()
    renderBanner(config)
    fireEvent.click(await action('Set up AI editing'))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/agents#setup'))
    expect(request.mock.calls[0][0]).toBe(
      '/api/agent-oauth/connections/active-edit'
    )
  })

  it.each(['home', 'editor'])(
    'uses one page-authenticated boolean request on %s before Firebase restores',
    async (surface) => {
      const request = connections()
      session.firebaseId = ''
      renderBanner(
        surface === 'editor'
          ? { onJourneyDetails: vi.fn(), currentJourney: journey }
          : {}
      )
      expect(await action('Set up AI editing')).toBeVisible()
      expect(request).toHaveBeenCalledOnce()
      expect(request).toHaveBeenCalledWith(
        '/api/agent-oauth/connections/active-edit',
        expect.objectContaining({
          method: 'POST',
          credentials: 'omit',
          body: '{}',
          headers: {
            Authorization: 'Bearer page-token',
            'Content-Type': 'application/json'
          }
        })
      )
      expect(authStateReady).not.toHaveBeenCalled()
      expect(getIdToken).not.toHaveBeenCalled()
    }
  )

  it.each([null, { uid: 'bob' }])(
    'discards an in-flight result after observed client session %j with stale page auth',
    async (observed) => {
      let finish: (value: unknown) => void = () => undefined
      vi.stubGlobal(
        'fetch',
        vi.fn(
          () =>
            new Promise((resolve) => {
              finish = resolve
            })
        )
      )
      renderBanner()
      await screen.findByRole('button', { name: 'Loading...' })
      await act(async () => {
        for (const listener of authListeners) listener(observed)
        finish({
          ok: true,
          json: async () => ({ hasActiveEditConnection: true })
        })
      })
      expect(session.accountId).toBe('alice')
      expect(screen.queryByTestId('AiSetupBanner')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Try now' })
      ).not.toBeInTheDocument()
    }
  )

  it('starts a fresh check when the page account signs back in after an observed sign-out', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ hasActiveEditConnection: true })
      })
      .mockResolvedValue({
        ok: true,
        json: async () => ({ hasActiveEditConnection: false })
      })
    vi.stubGlobal('fetch', request)
    renderBanner()
    await action('Try now')
    await act(async () => {
      for (const listener of authListeners) listener(null)
    })
    expect(screen.queryByTestId('AiSetupBanner')).not.toBeInTheDocument()
    await act(async () => {
      for (const listener of [...authListeners]) listener({ uid: 'alice' })
    })
    expect(await action('Set up AI editing')).toBeVisible()
    expect(request).toHaveBeenCalledTimes(2)
  })

  it.each([{}, { hasActiveEditConnection: 'true' }, { connections: [] }])(
    'keeps an invalid success payload %j retryable',
    async (payload) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({ ok: true, json: async () => payload })
      )
      renderBanner()
      expect(await action('Try again')).toBeVisible()
      expect(screen.queryByText(invitation)).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Try now' })
      ).not.toBeInTheDocument()
    }
  )

  it('waits for Firebase restoration only after a setup click and then checks the account', async () => {
    let ready: () => void = () => undefined
    authStateReady.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          ready = resolve
        })
    )
    const request = connections()
    session.firebaseId = ''
    renderBanner()
    fireEvent.click(await action('Set up AI editing'))
    expect(request).toHaveBeenCalledOnce()
    expect(getIdToken).not.toHaveBeenCalled()
    await act(async () => {
      session.firebaseId = 'alice'
      ready()
    })
    await waitFor(() => expect(push).toHaveBeenCalledWith('/agents#setup'))
    expect(getIdToken).toHaveBeenCalled()
  })

  it('disables the action while checking connections', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => undefined))
    )
    renderBanner()
    expect(
      await screen.findByRole('button', { name: 'Loading...' })
    ).toBeDisabled()
    expect(push).not.toHaveBeenCalled()
  })

  it('keeps Add an agent available when the banner is collapsed and settings are missing', async () => {
    renderBanner({
      savedCollapse: true,
      issuer: null,
      publicUrl: null,
      children: (
        <>
          <AiSetupBanner />
          <AgentSetup />
        </>
      )
    })
    await screen.findByRole('button', { name: 'Expand AI setup banner' })
    expect(screen.queryByTestId('AiSetupBanner')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'Set up your AI agent'
    )
  })

  it('shares the saved collapse state between Home and the editor for one account', async () => {
    const user = userEvent.setup()
    renderBanner({
      children: (
        <>
          <AiSetupBanner />
          <AiSetupBanner onJourneyDetails={vi.fn()} />
        </>
      )
    })
    await screen.findAllByRole('button', { name: 'Set up AI editing' })
    await user.tab()
    await user.tab()
    expect(
      screen.getAllByRole('button', { name: 'Collapse AI setup banner' })[0]
    ).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(
      await screen.findAllByRole('button', { name: 'Expand AI setup banner' })
    ).toHaveLength(2)
    expect(screen.queryByText(invitation)).not.toBeInTheDocument()
  })

  it.each(
    [
      {
        name: 'no connections',
        grants: [],
        label: 'Set up AI editing',
        destination: '/agents#setup'
      },
      {
        name: 'expired or pending connections',
        grants: [
          { ...grant, status: 'pending' },
          { ...grant, status: 'disconnected' },
          { ...grant, status: 'expired' },
          { ...grant, expiresAt: '2000-01-01T00:00:00Z' }
        ],
        label: 'Set up AI editing',
        destination: '/agents#setup'
      },
      ...[
        {
          name: 'revoked edit',
          connection: { ...grant, mode: 'edit', status: 'disconnected' }
        },
        {
          name: 'pending-change edit',
          connection: { ...grant, mode: 'edit', change: { status: 'pending' } }
        },
        {
          name: 'pending-credentials edit',
          connection: { ...grant, mode: 'edit', credentialsPending: true }
        }
      ].map(({ name, connection }) => ({
        name,
        grants: [connection],
        label: 'Set up AI editing',
        destination: '/agents#setup'
      })),
      {
        name: 'view access',
        grants: [grant],
        label: 'Set up AI editing',
        destination: '/agents#setup'
      }
    ].flatMap((scenario) =>
      ['home', 'editor'].map((surface) => ({ ...scenario, surface }))
    )
  )(
    'routes $name on $surface to help and records an account-owned setup attempt',
    async ({ grants, label, destination, surface }) => {
      const request = connections([{ connections: grants, nextCursor: null }])
      renderBanner(
        surface === 'editor'
          ? { onJourneyDetails: vi.fn(), currentJourney: journey }
          : {}
      )
      fireEvent.click(await action(label))
      await waitFor(() => expect(push).toHaveBeenCalledWith(destination))
      expect(
        request.mock.calls.some(([url]) => url.endsWith('/banner-start'))
      ).toBe(true)
      expect(
        JSON.parse(sessionStorage.getItem('nextsteps.bannerSetup') ?? '{}')
      ).toMatchObject({ accountId: 'alice', attemptId: expect.any(String) })
    }
  )

  it('opens current Journey Details for edit access on a later page when AI editing is off', async () => {
    connections([
      { connections: [grant], nextCursor: 'next' },
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const onJourneyDetails = vi.fn()
    renderBanner({ onJourneyDetails, currentJourney: journey })
    fireEvent.click(await action('Open Journey Details'))
    expect(onJourneyDetails).toHaveBeenCalledOnce()
    expect(push).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
  })

  it('copies the same gospel prompt for the current AI-enabled journey without creating another', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const onJourneyDetails = vi.fn()
    renderBanner({ onJourneyDetails, currentJourney: journey, aiEnabled: true })
    fireEvent.click(await action('Try now'))
    expect(await screen.findByText(copied)).toBeVisible()
    expect(writeText).toHaveBeenCalledWith(
      gospelPrompt.replace('/untitled-journey-actual-link', '/current-journey')
    )
    expect(onJourneyDetails).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it.each(
    [false, true].flatMap((cached) =>
      [false, true].flatMap((sharedTeam) =>
        [
          'before entry',
          'during the entry read',
          'settles during the entry read',
          'settled before entry'
        ].map((timing) => ({ cached, sharedTeam, timing }))
      )
    )
  )(
    'preserves Team names with an AI starter $timing, cached=$cached, sharedTeam=$sharedTeam',
    async ({ cached, sharedTeam, timing }) => {
      connections([
        { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
      ])
      const activity = new MutationActivityLink()
      const snapshots = new EditorSnapshotLink()
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        activity.beginRead()
      )
      vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
      const team = {
        __typename: 'Team' as const,
        id: sharedTeam ? 'team' : 'other-team',
        title: 'Confirmed name',
        publicTitle: 'Confirmed public name'
      }
      const openedJourney = {
        ...starter,
        id: 'opened-journey',
        slug: 'opened-journey',
        team
      }
      let writeObserver: Observer<ApolloLink.Result> | undefined
      let finishRead: (() => void) | undefined
      let holdRead = timing !== 'settled before entry'
      let starterId: string | undefined
      let loadingWhilePending: boolean | undefined
      const readContent = vi.fn()
      const disposed = vi.fn()
      const refreshed = vi.fn()
      snapshots.onSettled('snapshot-probe', refreshed)
      const client = new ApolloClient({
        cache: createCache(),
        link: ApolloLink.from([
          snapshots,
          activity,
          new MutationQueueLink(),
          editorDispatchLink,
          new ApolloLink(
            (operation) =>
              new Observable((observer) => {
                if (operation.operationType === 'subscription') return
                if (operation.operationName === 'CreateAiStarter') {
                  expect(operation.variables).toEqual({
                    id: expect.any(String),
                    teamId: 'team'
                  })
                  expect(operation.getContext().expectedUserId).toBe('alice')
                  starterId = operation.variables.id
                  writeObserver = observer
                  return disposed
                }
                if (operation.operationName === 'GetAdminJourney') {
                  readContent()
                  const finish = () => {
                    observer.next({ data: { journey: openedJourney } })
                    observer.complete()
                  }
                  if (holdRead) {
                    holdRead = false
                    finishRead = finish
                    return
                  }
                  finish()
                  return
                }
                const data =
                  operation.operationName === 'AiSetupProfile'
                    ? { getJourneyProfile: bannerProfile(false) }
                    : operation.operationName === 'AdminJourneyUpdate'
                      ? {
                          adminJourneyUpdate: {
                            revision: '0',
                            currentRevision: '0',
                            focusStepId: null,
                            agentActive: false
                          }
                        }
                      : operation.operationName === 'GetStepBlocksWithPosition'
                        ? { blocks: [] }
                        : operation.operationName === 'AdminJourneyAiEditing'
                          ? {
                              adminJourney: {
                                __typename: 'Journey',
                                id: starterId,
                                aiEditingEnabled: true
                              }
                            }
                          : { customDomains: [] }
                observer.next({ data })
                observer.complete()
              })
          )
        ])
      })
      const existingJourney = { ...openedJourney, id: 'existing-journey' }
      for (const seededJourney of [
        existingJourney,
        ...(cached ? [openedJourney] : [])
      ])
        client.writeQuery({
          query: GET_ADMIN_JOURNEY,
          variables: { id: seededJourney.id },
          data: { journey: seededJourney }
        })
      const wrapper = ({ children }: { children: ReactElement }) => (
        <ApolloProvider client={client}>
          <SnackbarProvider>
            <FlagsProvider flags={{ nextstepsMcp: true }}>
              <McpOnboardingProvider
                value={{
                  issuer: 'https://auth.example',
                  publicUrl: 'https://mcp.example/mcp'
                }}
              >
                <AgentPromptProvider>{children}</AgentPromptProvider>
              </McpOnboardingProvider>
            </FlagsProvider>
          </SnackbarProvider>
        </ApolloProvider>
      )
      const banner = render(<AiSetupBanner />, { wrapper })
      const entry = renderHook(({ id }) => useAdminJourneyQuery(id, 'alice'), {
        initialProps: { id: '' },
        wrapper
      })
      const start = async () => {
        fireEvent.click(await action('Try now'))
        await waitFor(() => expect(writeObserver).toBeDefined())
      }
      const settle = async () => {
        snapshots.replace(
          'snapshot-probe',
          new Set([openedJourney.id, team.id]),
          () => undefined,
          client.cache,
          []
        )
        await act(async () => {
          writeObserver?.next({
            data: { journeyCreate: { ...starter, id: starterId } }
          })
          writeObserver?.complete()
        })
        await screen.findByText(copied)
        expect(push).toHaveBeenCalledWith('/journeys/' + starterId)
        expect(writeText).toHaveBeenCalledWith(gospelPrompt)
      }
      try {
        const startsBeforeEntry =
          timing === 'before entry' ||
          timing === 'settled before entry' ||
          (!cached && timing === 'settles during the entry read')
        if (startsBeforeEntry) await start()
        if (timing === 'settled before entry') await settle()
        entry.rerender({ id: openedJourney.id })
        if (sharedTeam && cached && timing === 'before entry') {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 150))
          })
          expect(readContent).not.toHaveBeenCalled()
          expect(entry.result.current.loading).toBe(true)
          holdRead = false
          await settle()
        } else if (timing !== 'settled before entry') {
          await waitFor(() => expect(finishRead).toBeDefined())
          if (!startsBeforeEntry) await start()
          if (timing === 'settles during the entry read') await settle()
          await act(async () => finishRead?.())
          if (timing !== 'settles during the entry read') {
            expect(activity.snapshot().pending).toBe(1)
            expect(disposed).not.toHaveBeenCalled()
            loadingWhilePending = entry.result.current.loading
            if (!sharedTeam)
              await waitFor(() =>
                expect(entry.result.current.loading).toBe(false)
              )
            await settle()
          }
        }
        await waitFor(() => expect(entry.result.current.loading).toBe(false))
        expect(entry.result.current.data?.journey.team).toEqual(team)
        expect(
          client.readQuery({
            query: GET_ADMIN_JOURNEY,
            variables: { id: existingJourney.id }
          })
        ).toMatchObject({ journey: { team } })
        if (loadingWhilePending !== undefined)
          expect(loadingWhilePending).toBe(sharedTeam)
        expect(refreshed).toHaveBeenCalledTimes(sharedTeam ? 1 : 0)
        expect(activity.snapshot().pending).toBe(0)
        expect(disposed).toHaveBeenCalledOnce()
      } finally {
        if (activity.snapshot().pending)
          await act(async () => {
            writeObserver?.complete()
          })
        entry.unmount()
        banner.unmount()
        client.stop()
      }
    }
  )

  it('confirms AI editing through the Admin query after creating a published starter, then opens it and copies its link', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const result = vi.fn((_variables: CreateAiStarterVariables) => ({
      data: { journeyCreate: starter }
    }))
    const { cache } = renderBanner({ mocks: [starterMock(result, 50)] })
    const button = await action('Try now')
    fireEvent.click(button)
    fireEvent.click(button)
    expect(await screen.findByText(copied)).toBeVisible()
    expect(result).toHaveBeenCalledOnce()
    expect(result.mock.calls[0][0]).toMatchObject({
      teamId: 'team',
      id: expect.any(String)
    })
    expect(push).toHaveBeenCalledWith('/journeys/created')
    expect(writeText).toHaveBeenCalledWith(gospelPrompt)
    expect(push.mock.invocationCallOrder[0]).toBeLessThan(
      writeText.mock.invocationCallOrder[0]
    )
    expect(
      cache.readFragment({
        id: `Journey:${starter.id}`,
        fragment: JOURNEY_FIELDS,
        fragmentName: 'JourneyFields'
      })
    ).toEqual(starter)
  })

  it.each(['home', 'editor'])(
    'copies the owning team custom domain from %s',
    async (surface) => {
      connections([
        { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
      ])
      renderBanner({
        ...(surface === 'editor'
          ? {
              onJourneyDetails: vi.fn(),
              currentJourney: journey,
              aiEnabled: true
            }
          : {}),
        mocks: [
          starterMock(),
          domainMock(
            surface === 'editor' ? 'journey-team' : 'team',
            'hope.example.org'
          )
        ]
      })
      fireEvent.click(await action('Try now'))
      await screen.findByText(copied)
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining(
          'https://hope.example.org/' +
            (surface === 'editor' ? journey.slug : starter.slug)
        )
      )
      expect(writeText).not.toHaveBeenCalledWith(
        expect.stringContaining('https://your.nextstep.is')
      )
    }
  )

  it('recovers the same starter after a failed domain lookup without copying an unverified root link', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const result = vi.fn((_variables: CreateAiStarterVariables) => ({
      data: { journeyCreate: starter }
    }))
    renderBanner({
      mocks: [
        starterMock(result),
        starterMock(result),
        {
          request: { query: GET_CUSTOM_DOMAINS, variables: { teamId: 'team' } },
          error: new Error('lookup unavailable')
        },
        domainMock('team', 'hope.example.org')
      ]
    })
    fireEvent.click(await action('Try now'))
    await screen.findByRole('alert')
    expect(writeText).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    fireEvent.click(await action('Try now'))
    await screen.findByText(copied)
    expect(result.mock.calls[0]).toEqual(result.mock.calls[1])
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('https://hope.example.org/')
    )
  })

  it.each([
    ['home', 'team'],
    ['editor', 'team'],
    ['home', 'account'],
    ['editor', 'account']
  ])(
    'discards a delayed %s hostname result after the %s changes',
    async (surface, change) => {
      connections([
        { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
      ])
      const lookup = domainMock(
        surface === 'editor' ? 'journey-team' : 'team',
        'hope.example.org'
      )
      const requested = vi.fn(() => true)
      const resolved = vi.fn(() => lookup.result)
      const view = renderBanner({
        ...(surface === 'editor'
          ? {
              onJourneyDetails: vi.fn(),
              currentJourney: journey,
              aiEnabled: true
            }
          : {}),
        mocks: [
          starterMock(),
          {
            ...lookup,
            request: { ...lookup.request, variables: requested },
            result: resolved,
            delay: 100
          }
        ]
      })
      fireEvent.click(await action('Try now'))
      await waitFor(() => expect(requested).toHaveBeenCalledOnce())
      if (change === 'team') {
        session.teamId = 'other-team'
        view.rerenderBanner()
      } else {
        session.firebaseId = 'bob'
      }
      await waitFor(() => expect(resolved).toHaveBeenCalledOnce())
      expect(writeText).not.toHaveBeenCalled()
      expect(push).not.toHaveBeenCalled()
    }
  )

  it.each(['unrouted', 'collection', 'route-all'])(
    'chooses a serving hostname for %s domain configuration',
    async (configuration) => {
      connections([
        { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
      ])
      const domain = domainMock('team', 'hope.example.org').result.data
        .customDomains[0]
      renderBanner({
        mocks: [
          starterMock(),
          {
            request: {
              query: GET_CUSTOM_DOMAINS,
              variables: { teamId: 'team' }
            },
            result: {
              data: {
                customDomains: [
                  {
                    ...domain,
                    routeAllTeamJourneys: false,
                    journeyCollection:
                      configuration === 'collection'
                        ? {
                            __typename: 'JourneyCollection',
                            id: 'collection',
                            journeys: [
                              {
                                __typename: 'Journey',
                                id: starter.id,
                                title: 'Hope'
                              }
                            ]
                          }
                        : null
                  },
                  ...(configuration === 'route-all'
                    ? [{ ...domain, id: 'route-all', name: 'all.example.org' }]
                    : [])
                ]
              }
            }
          }
        ]
      })
      fireEvent.click(await action('Try now'))
      await screen.findByText(copied)
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining(
          configuration === 'unrouted'
            ? 'https://your.nextstep.is/'
            : configuration === 'collection'
              ? 'https://hope.example.org/'
              : 'https://all.example.org/'
        )
      )
    }
  )

  it('keeps the attempt ID after an uncertain creation and recovers the same starter on retry', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const ids: unknown[] = []
    const match = (variables: object) => {
      ids.push(variables)
      return true
    }
    renderBanner({
      mocks: [
        {
          request: { query: CREATE_AI_STARTER, variables: match },
          error: new Error('response lost')
        },
        {
          ...starterMock(),
          request: { query: CREATE_AI_STARTER, variables: match }
        }
      ]
    })
    fireEvent.click(await action('Try now'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not confirm the starter.'
    )
    expect(writeText).not.toHaveBeenCalled()
    fireEvent.click(await action('Try now'))
    expect(await screen.findByText(copied)).toBeVisible()
    expect(ids).toHaveLength(2)
    expect(ids[0]).toEqual(ids[1])
  })

  it('prepares the prompt on refused clipboard access and retries copying without creating another journey', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    writeText.mockRejectedValueOnce(new Error('denied'))
    const result = vi.fn((_variables: CreateAiStarterVariables) => ({
      data: { journeyCreate: starter }
    }))
    renderBanner({ mocks: [starterMock(result)] })
    fireEvent.click(await action('Try now'))
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'untitled-journey-actual-link'
    )
    expect(screen.queryByText(copied)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }))
    expect(await screen.findByText(copied)).toBeVisible()
    expect(result).toHaveBeenCalledOnce()
  })

  it('allows a new starter for a deliberate click after a completed attempt', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const result = vi.fn((_variables: CreateAiStarterVariables) => ({
      data: { journeyCreate: starter }
    }))
    renderBanner({ mocks: [starterMock(result), starterMock(result)] })
    fireEvent.click(await action('Try now'))
    await screen.findByText(copied)
    fireEvent.click(await action('Try now'))
    await waitFor(() => expect(result).toHaveBeenCalledTimes(2))
    expect(result.mock.calls[0][0]).not.toEqual(result.mock.calls[1][0])
  })

  it('does not navigate or copy when the account changes while creation is in flight', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const result = vi.fn((_variables: CreateAiStarterVariables) => ({
      data: { journeyCreate: starter }
    }))
    renderBanner({ mocks: [starterMock(result, 50)] })
    fireEvent.click(await action('Try now'))
    session.firebaseId = 'bob'
    await waitFor(() => expect(result).toHaveBeenCalledOnce())
    expect(writeText).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('discards an old account lookup and does not show its edit access to the next account', async () => {
    let resolve: (value: unknown) => void = () => undefined
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((done) => {
              resolve = done
            })
        )
        .mockResolvedValue({
          ok: true,
          json: async () => ({ hasActiveEditConnection: false })
        })
    )
    const view = renderBanner({ mocks: [profileRead(null, 'bob')] })
    await screen.findByRole('button', { name: 'Loading...' })
    session.accountId = 'bob'
    session.firebaseId = 'bob'
    view.rerenderBanner()
    resolve({
      ok: true,
      json: async () => ({
        hasActiveEditConnection: true
      })
    })
    expect(await action('Set up AI editing')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Try now' })
    ).not.toBeInTheDocument()
  })

  it.each(['home', 'editor'])(
    'retries an expired page token with the current same-account token on %s',
    async (surface) => {
      const request = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 401 })
        .mockResolvedValue({
          ok: true,
          json: async () => ({ hasActiveEditConnection: false })
        })
      vi.stubGlobal('fetch', request)
      renderBanner(
        surface === 'editor'
          ? { onJourneyDetails: vi.fn(), currentJourney: journey }
          : {}
      )
      expect(
        await screen.findByText('Could not check AI editing access. Try again.')
      ).toBeVisible()
      expect(screen.queryByText(invitation)).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Try now' })
      ).not.toBeInTheDocument()
      expect(authStateReady).not.toHaveBeenCalled()
      expect(getIdToken).not.toHaveBeenCalled()
      expect(request.mock.calls[0][1].headers.Authorization).toBe(
        'Bearer page-token'
      )
      fireEvent.click(await action('Try again'))
      expect(await action('Set up AI editing')).toBeVisible()
      expect(push).not.toHaveBeenCalled()
      expect(request).toHaveBeenCalledTimes(2)
      expect(authStateReady).toHaveBeenCalledOnce()
      expect(getIdToken).toHaveBeenCalledOnce()
      expect(request.mock.calls[1][1].headers.Authorization).toBe(
        'Bearer token'
      )
    }
  )

  it('keeps token refresh failures retryable without resending the page token', async () => {
    const request = vi.fn().mockResolvedValue({ ok: false, status: 401 })
    vi.stubGlobal('fetch', request)
    getIdToken.mockRejectedValueOnce(new Error('unavailable'))
    renderBanner()
    fireEvent.click(await action('Try again'))
    await waitFor(() => expect(getIdToken).toHaveBeenCalledOnce())
    expect(await action('Try again')).toBeVisible()
    expect(request).toHaveBeenCalledOnce()
    expect(screen.queryByText(invitation)).not.toBeInTheDocument()
    request.mockResolvedValue({
      ok: true,
      json: async () => ({ hasActiveEditConnection: true })
    })
    fireEvent.click(await action('Try again'))
    expect(await action('Try now')).toBeVisible()
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[1][1].headers.Authorization).toBe('Bearer token')
  })

  it.each([
    ['restoration', 'sign-out'],
    ['restoration', 'account change'],
    ['restoration', 'unmount'],
    ['token', 'sign-out'],
    ['token', 'account change'],
    ['token', 'unmount']
  ])('aborts retry after %s waits across %s', async (phase, change) => {
    let finish: () => void = () => undefined
    if (phase === 'restoration') {
      authStateReady.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          })
      )
    } else {
      getIdToken.mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            finish = () => resolve('token')
          })
      )
    }
    const request = vi.fn().mockResolvedValue({ ok: false, status: 401 })
    vi.stubGlobal('fetch', request)
    const view = renderBanner()
    fireEvent.click(await action('Try again'))
    await waitFor(() => {
      expect(
        phase === 'restoration' ? authStateReady : getIdToken
      ).toHaveBeenCalledOnce()
    })
    await act(async () => {
      if (change === 'unmount') view.unmount()
      else {
        session.firebaseId = change === 'sign-out' ? '' : 'bob'
        for (const listener of authListeners) {
          listener(change === 'sign-out' ? null : { uid: 'bob' })
        }
      }
      finish()
    })
    expect(request).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('AiSetupBanner')).not.toBeInTheDocument()
  })

  it.each(['restoration', 'token'])(
    'rejects an account mismatch after %s even before the auth observer fires',
    async (phase) => {
      const request = vi.fn().mockResolvedValue({ ok: false, status: 401 })
      vi.stubGlobal('fetch', request)
      if (phase === 'restoration') session.firebaseId = 'bob'
      else
        getIdToken.mockImplementationOnce(async () => {
          session.firebaseId = 'bob'
          return 'bob-token'
        })
      renderBanner()
      fireEvent.click(await action('Try again'))
      await waitFor(() => expect(authStateReady).toHaveBeenCalledOnce())
      expect(await action('Try again')).toBeVisible()
      expect(request).toHaveBeenCalledOnce()
      if (phase === 'restoration') expect(getIdToken).not.toHaveBeenCalled()
    }
  )

  it('keeps a prepared editor prompt available when copying is refused', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    writeText.mockRejectedValueOnce(new Error('denied'))
    renderBanner({
      onJourneyDetails: vi.fn(),
      currentJourney: journey,
      aiEnabled: true
    })
    fireEvent.click(await action('Try now'))
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'current-journey'
    )
    expect(screen.queryByText(copied)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }))
    expect(await screen.findByText(copied)).toBeVisible()
    expect(push).not.toHaveBeenCalled()
  })

  it('does not expose a prompt when Admin reports that AI editing is off', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    renderBanner({ mocks: [starterMock(), starterAiEditingMock(false)] })
    fireEvent.click(await action('Try now'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not confirm the starter.'
    )
    expect(writeText).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('does not navigate or copy for a different team after a create started', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const result = vi.fn((_variables: CreateAiStarterVariables) => ({
      data: { journeyCreate: starter }
    }))
    const view = renderBanner({ mocks: [starterMock(result, 50)] })
    fireEvent.click(await action('Try now'))
    session.teamId = 'other-team'
    view.rerenderBanner()
    await waitFor(() => expect(result).toHaveBeenCalledOnce())
    expect(writeText).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('keeps the same attempt when opening the confirmed starter is interrupted', async () => {
    connections([
      { connections: [{ ...grant, mode: 'edit' }], nextCursor: null }
    ])
    const result = vi.fn((_variables: CreateAiStarterVariables) => ({
      data: { journeyCreate: starter }
    }))
    push.mockResolvedValueOnce(false)
    renderBanner({ mocks: [starterMock(result), starterMock(result)] })
    fireEvent.click(await action('Try now'))
    await screen.findByRole('alert')
    expect(writeText).not.toHaveBeenCalled()
    fireEvent.click(await action('Try now'))
    expect(await screen.findByText(copied)).toBeVisible()
    expect(result.mock.calls[0][0]).toEqual(result.mock.calls[1][0])
  })
})
