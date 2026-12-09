import Typography from '@mui/material/Typography'
import { fireEvent, render, screen } from '@testing-library/react'
import type { GetServerSidePropsContext } from 'next'
import type { ReactNode } from 'react'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import ConnectedAgentsPage, { getServerSideProps } from '../../pages/agents'
import { getServerSideProps as consentProps } from '../../pages/agents/connect'
import { McpOnboardingProvider } from '../../src/components/McpOnboarding/McpOnboarding'
import { getAuthTokens, redirectToLogin, toUser } from '../../src/libs/auth'
import { initAndAuthApp } from '../../src/libs/initAndAuthApp'

vi.mock('../../src/libs/auth', () => ({
  getAuthTokens: vi.fn(),
  redirectToLogin: vi.fn(),
  toUser: vi.fn(),
  useAuth: () => ({ user: { id: 'alice' } })
}))
vi.mock('../../src/libs/initAndAuthApp', () => ({ initAndAuthApp: vi.fn() }))
vi.mock('../../src/components/PageWrapper', () => ({
  PageWrapper: ({
    children,
    title,
    mainHeaderChildren
  }: {
    children: ReactNode
    title: string
    mainHeaderChildren: ReactNode
  }) => (
    <>
      <Typography>{title}</Typography>
      {mainHeaderChildren}
      {children}
    </>
  )
}))
vi.mock('../../src/components/ConnectedAgents', () => ({
  ConnectedAgents: ({ issuer }: { issuer: string | null }) => issuer
}))

const user = { id: 'alice', token: 'server-session' }
const tokens = { token: 'server-session' }
const setHeader = vi.fn()
const context = {
  res: { setHeader },
  locale: 'en',
  resolvedUrl: '/agents'
} as unknown as GetServerSidePropsContext

describe('ConnectedAgentsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(initAndAuthApp).mockResolvedValue({
      flags: { nextstepsMcp: true },
      translations: {},
      apolloClient: { cache: { extract: () => ({}) } }
    } as unknown as Awaited<ReturnType<typeof initAndAuthApp>>)
    vi.stubEnv('MCP_PUBLIC_URL', '')
    vi.stubEnv('AUTH_ISSUER', '')
    vi.stubEnv('MCP_ISSUER_URL', 'https://auth.example')
    vi.mocked(getAuthTokens).mockResolvedValue(
      tokens as unknown as NonNullable<
        Awaited<ReturnType<typeof getAuthTokens>>
      >
    )
    vi.mocked(toUser).mockReturnValue(user as ReturnType<typeof toUser>)
  })

  afterEach(() => vi.unstubAllEnvs())

  it('renders the personal connection view with the configured issuer', () => {
    render(<ConnectedAgentsPage issuer="https://auth.example" />)
    expect(screen.getByText('https://auth.example')).toBeVisible()
  })

  it.each([
    { issuer: null, publicUrl: null },
    { issuer: null, publicUrl: 'https://mcp.example/mcp' },
    { issuer: 'https://auth.example', publicUrl: null },
    { issuer: 'https://auth.example', publicUrl: 'https://mcp.example/mcp' }
  ])('keeps the header and setup usable with settings %j', (config) => {
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <McpOnboardingProvider value={config}>
          <ConnectedAgentsPage issuer={config.issuer} />
        </McpOnboardingProvider>
      </FlagsProvider>
    )
    expect(screen.getByText('Connected agents')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Add an agent' })).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'Set up your AI agent'
    )
  })

  it('renders the authenticated shell without an issuer and prohibits caching', async () => {
    vi.stubEnv('MCP_ISSUER_URL', '')
    expect(await getServerSideProps(context)).toMatchObject({
      props: { issuer: null, mcpOnboarding: { issuer: null, publicUrl: null } }
    })
    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
    expect(setHeader).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer')
    expect(getAuthTokens).toHaveBeenCalledWith(context)
  })

  it.each([
    'http://remote.invalid',
    'https://user:secret@issuer.example',
    'https://issuer.example/internal',
    'https://issuer.example?secret=sentinel',
    'malformed'
  ])(
    'keeps management available and withholds consent for an invalid browser issuer %s',
    async (issuer) => {
      vi.stubEnv('MCP_ISSUER_URL', issuer)
      expect(await getServerSideProps(context)).toMatchObject({
        props: {
          issuer: null,
          mcpOnboarding: { issuer: null, publicUrl: null }
        }
      })
      expect(
        await consentProps({ ...context, query: { interaction: 'valid' } })
      ).toEqual({ notFound: true })
      expect(getAuthTokens).toHaveBeenCalledTimes(1)
    }
  )

  it('rejects a stale standalone issuer and never substitutes a private authority URL', async () => {
    vi.stubEnv('AUTH_ISSUER', 'https://old.example')
    vi.stubEnv('MCP_AUTHORITY_URL', 'https://private.example')
    expect(await getServerSideProps(context)).toMatchObject({
      props: { issuer: null, mcpOnboarding: { issuer: null, publicUrl: null } }
    })
    expect(
      await consentProps({ ...context, query: { interaction: 'valid' } })
    ).toEqual({ notFound: true })
    vi.stubEnv('MCP_ISSUER_URL', '')
    vi.stubEnv('AUTH_ISSUER', 'https://auth.example')
    expect(await getServerSideProps(context)).toMatchObject({
      props: { issuer: null, mcpOnboarding: { issuer: null, publicUrl: null } }
    })
  })

  it.each(['https://auth.example', ''])(
    'redirects unauthenticated management requests with issuer %s',
    async (issuer) => {
      vi.stubEnv('MCP_ISSUER_URL', issuer)
      vi.mocked(getAuthTokens).mockResolvedValue(null)
      const redirect: ReturnType<typeof redirectToLogin> = {
        redirect: { destination: '/users/sign-in', permanent: false }
      }
      vi.mocked(redirectToLogin).mockReturnValue(redirect)
      expect(await getServerSideProps(context)).toEqual(redirect)
      if (issuer)
        expect(
          await consentProps({ ...context, query: { interaction: 'nonce' } })
        ).toEqual(redirect)
      expect(redirectToLogin).toHaveBeenCalledWith(context)
      expect(initAndAuthApp).not.toHaveBeenCalled()
    }
  )

  it('preserves account verification and terms redirects', async () => {
    const redirect = { destination: '/users/verify-email', permanent: false }
    vi.mocked(initAndAuthApp).mockResolvedValue({
      redirect
    } as Awaited<ReturnType<typeof initAndAuthApp>>)
    expect(await getServerSideProps(context)).toEqual({ redirect })
    expect(
      await consentProps({ ...context, query: { interaction: 'nonce' } })
    ).toEqual({ redirect })
    expect(initAndAuthApp).toHaveBeenCalledWith({
      user,
      locale: 'en',
      resolvedUrl: '/agents'
    })
  })

  it.each([false, undefined])(
    'silently redirects eligible first-connect requests with flag %s before rendering',
    async (flag) => {
      vi.mocked(initAndAuthApp).mockResolvedValue({
        redirect: undefined,
        flags: { nextstepsMcp: flag }
      } as unknown as Awaited<ReturnType<typeof initAndAuthApp>>)
      expect(
        await consentProps({ ...context, query: { interaction: 'nonce' } })
      ).toEqual({ redirect: { destination: '/', permanent: false } })
    }
  )

  it.each([undefined, '', ['nonce'], 'invalid/request'])(
    'rejects an invalid interaction before reading the session',
    async (interaction) => {
      expect(
        await consentProps({ ...context, query: { interaction } })
      ).toEqual({ notFound: true })
      expect(getAuthTokens).not.toHaveBeenCalled()
    }
  )

  it('hydrates an authenticated page with only the issuer origin and application state', async () => {
    const initialApolloState = { ROOT_QUERY: { __typename: 'Query' } }
    const state = {
      redirect: undefined,
      translations: { _nextI18Next: { initialLocale: 'en' } },
      flags: { nextstepsMcp: true },
      apolloClient: { cache: { extract: vi.fn(() => initialApolloState) } }
    }
    vi.mocked(initAndAuthApp).mockResolvedValue(
      state as unknown as Awaited<ReturnType<typeof initAndAuthApp>>
    )
    expect(await getServerSideProps(context)).toEqual({
      props: {
        ...state.translations,
        issuer: 'https://auth.example',
        mcpOnboarding: { issuer: 'https://auth.example', publicUrl: null },
        flags: state.flags,
        userSerialized: JSON.stringify(user),
        initialApolloState
      }
    })
    expect(toUser).toHaveBeenCalledWith(tokens)
    vi.stubEnv('MCP_AUTHORITY_URL', 'https://private.example')
    const consent = await consentProps({
      ...context,
      query: { interaction: 'nonce' }
    })
    expect(consent).toEqual({
      props: {
        ...state.translations,
        issuer: 'https://auth.example',
        interaction: 'nonce',
        flags: state.flags,
        userSerialized: JSON.stringify(user),
        initialApolloState
      }
    })
    expect(JSON.stringify(consent)).not.toContain('private.example')
  })
})
