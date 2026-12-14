import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import router from 'next-router-mock'
import { SnackbarProvider } from 'notistack'
import { StrictMode } from 'react'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import { McpOnboardingProvider } from '../McpOnboarding/McpOnboarding'

import { AgentSetup } from './AgentSetup/AgentSetup'
import { ConnectedAgents } from './ConnectedAgents'

const authStateReady = vi.hoisted(() =>
  vi.fn(async (): Promise<void> => undefined)
)
const session = vi.hoisted(
  (): { ownerId: string | undefined; firebaseId: string | undefined } => ({
    ownerId: 'alice',
    firebaseId: 'alice'
  })
)
vi.mock('../../libs/auth', () => ({
  useAuth: () => ({ user: session.ownerId ? { id: session.ownerId } : null })
}))
vi.mock('../../libs/auth/firebase', () => ({
  getFirebaseAuth: () => ({
    authStateReady,
    currentUser: {
      get uid() {
        return session.firebaseId
      },
      getIdToken: async () => 'session-token'
    }
  })
}))
const connection = {
  id: 'connection-a',
  clientId: 'client-a',
  version: 7,
  mode: 'view',
  status: 'active',
  expiresAt: '2027-11-16T10:00:00.000Z',
  journeys: [
    { id: 'a', title: 'Selected A' },
    { id: 'b', title: null }
  ]
}

describe('ConnectedAgents', () => {
  beforeEach(() => {
    authStateReady.mockResolvedValue(undefined)
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    void router.push('/agents')
  })

  it.each(['click', 'Enter', 'Space'])(
    'keeps the heading, cards and refresh control mounted during a deferred refresh activated by %s',
    async (activation) => {
      const user = userEvent.setup()
      let finish!: (response: Response) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              finish = resolve
            })
        )
      vi.stubGlobal('fetch', (url: string) =>
        url.endsWith('/completion')
          ? Response.json({ connectionIds: [] })
          : fetchPage()
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      const heading = screen.getByRole('heading', { name: 'Your connections' })
      const cardHeading = await screen.findByRole('heading', {
        name: 'Agent connection connection-a'
      })
      const refresh = screen.getByRole('button', {
        name: 'Refresh connections'
      })
      const headingRow = heading.parentElement!
      const content = headingRow.parentElement!
      const children = Array.from(content.children)
      expect(refresh.textContent).toBe('')
      if (activation === 'click') await user.click(refresh)
      else {
        refresh.focus()
        await user.keyboard(activation === 'Enter' ? '{Enter}' : ' ')
      }
      await waitFor(() => expect(finish).toBeDefined())
      expect(refresh).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Refresh connections' })).toBe(
        refresh
      )
      expect(screen.getByRole('heading', { name: 'Your connections' })).toBe(
        heading
      )
      expect(
        screen.getByRole('heading', { name: 'Agent connection connection-a' })
      ).toBe(cardHeading)
      expect(Array.from(content.children)).toEqual(children)
      expect(refresh).toContainElement(
        screen.getByRole('progressbar', { name: 'Loading connections' })
      )
      expect(screen.getAllByRole('progressbar')).toHaveLength(1)
      fireEvent.click(refresh)
      await user.keyboard('{Enter} ')
      expect(fetchPage).toHaveBeenCalledTimes(2)
      await act(async () =>
        finish(
          Response.json({
            csrf: 'csrf-new',
            connections: [
              { ...connection, expiresAt: '2028-01-01T00:00:00.000Z' }
            ],
            nextCursor: null
          })
        )
      )
      expect(
        await screen.findByText('Expires at 2028-01-01T00:00:00.000Z')
      ).toBeVisible()
      expect(refresh).toBeEnabled()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: 'Agent connection connection-a' })
      ).toBe(cardHeading)
    }
  )

  it('waits for the browser session and shows current grant metadata and disables changes while pending or disconnected', async () => {
    let ready!: () => void
    authStateReady.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        ready = resolve
      })
    )
    const fetchPage = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [
              connection,
              { ...connection, id: 'disconnected', status: 'disconnected' },
              { ...connection, id: 'pending', status: 'pending' }
            ],
            nextCursor: null
          })
        )
    )
    vi.stubGlobal('fetch', fetchPage)
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(fetchPage).not.toHaveBeenCalled()
    await act(async () => {
      ready()
    })
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    for (const details of screen.getAllByRole('button', {
      name: 'Connection details'
    }))
      fireEvent.click(details)
    expect(screen.getAllByText('Client: client-a')[0]).toBeVisible()
    expect(screen.getAllByText('Selected A')).toHaveLength(3)
    expect(
      screen.getAllByText('Journey b is not currently accessible.')
    ).toHaveLength(3)
    expect(
      screen.getByRole('button', { name: 'Renew connection disconnected' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Renew connection pending' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Disconnect connection pending' })
    ).toBeDisabled()
  })

  it.each(['HTTP 503', 'fetch rejection', 'invalid JSON'])(
    'retains loaded cards through %s and retries in the same control',
    async (failure) => {
      const user = userEvent.setup()
      let finish!: (response: Response) => void
      let reject!: (error: Error) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve, rejectResponse) => {
              finish = resolve
              reject = rejectResponse
            })
        )
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'new-csrf',
            connections: [connection],
            nextCursor: null
          })
        )
      vi.stubGlobal('fetch', (url: string) =>
        url.endsWith('/completion')
          ? Response.json({ connectionIds: [] })
          : fetchPage()
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      const card = await screen.findByRole('heading', {
        name: 'Agent connection connection-a'
      })
      const heading = screen.getByRole('heading', { name: 'Your connections' })
      const row = heading.parentElement!
      const content = row.parentElement!
      const children = Array.from(content.children)
      const refresh = screen.getByRole('button', {
        name: 'Refresh connections'
      })
      await user.click(refresh)
      await waitFor(() => expect(finish).toBeDefined())
      await act(async () => {
        if (failure === 'fetch rejection')
          reject(new Error('Network unavailable'))
        else
          finish(
            new Response(failure === 'invalid JSON' ? '{' : '{}', {
              status: failure === 'HTTP 503' ? 503 : 200
            })
          )
      })
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Refresh and review again/
      )
      expect(
        screen.getByRole('heading', { name: 'Agent connection connection-a' })
      ).toBe(card)
      expect(Array.from(content.children).slice(0, children.length)).toEqual(
        children
      )
      expect(refresh).toBeEnabled()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      await user.click(refresh)
      await waitFor(() => expect(refresh).toBeEnabled())
      expect(fetchPage).toHaveBeenCalledTimes(3)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: 'Agent connection connection-a' })
      ).toBe(card)
    }
  )

  it('uses the same named control for initial loading, failure and retry', async () => {
    let finish!: (response: Response) => void
    const fetchPage = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve
          })
      )
      .mockResolvedValueOnce(
        Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      )
    vi.stubGlobal('fetch', (url: string) =>
      url.endsWith('/completion')
        ? Response.json({ connectionIds: [] })
        : fetchPage()
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    const refresh = screen.getByRole('button', { name: 'Refresh connections' })
    expect(refresh).toBeDisabled()
    expect(refresh).toContainElement(
      screen.getByRole('progressbar', { name: 'Loading connections' })
    )
    await waitFor(() => expect(finish).toBeDefined())
    await act(async () => finish(new Response('{}', { status: 503 })))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(refresh).toBeEnabled()
    fireEvent.click(refresh)
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    expect(screen.getByRole('button', { name: 'Refresh connections' })).toBe(
      refresh
    )
    expect(refresh).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(['account switch', 'sign out', 'browser identity change'])(
    'clears loaded information after %s during a deferred refresh',
    async (change) => {
      let finish!: (response: Response) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              finish = resolve
            })
        )
        .mockResolvedValueOnce(
          Response.json({ csrf: 'bob-csrf', connections: [], nextCursor: null })
        )
      vi.stubGlobal('fetch', (url: string) =>
        url.endsWith('/completion')
          ? Response.json({ connectionIds: [] })
          : fetchPage()
      )
      const view = render(<ConnectedAgents issuer="https://auth.example" />)
      await screen.findByRole('heading', {
        name: 'Agent connection connection-a'
      })
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await waitFor(() => expect(finish).toBeDefined())
      session.firebaseId = change === 'sign out' ? undefined : 'bob'
      if (change !== 'browser identity change') {
        session.ownerId = session.firebaseId
        view.rerender(<ConnectedAgents issuer="https://auth.example" />)
        expect(
          screen.queryByRole('heading', {
            name: 'Agent connection connection-a'
          })
        ).not.toBeInTheDocument()
      }
      await act(async () =>
        finish(
          Response.json({
            csrf: 'stale',
            connections: [connection],
            nextCursor: null
          })
        )
      )
      expect(
        screen.queryByRole('heading', { name: 'Agent connection connection-a' })
      ).not.toBeInTheDocument()
      if (change === 'account switch')
        expect(
          await screen.findByText('You have no connected agents.')
        ).toBeVisible()
    }
  )

  it.each([
    ['HTTP 503', 'bob'],
    ['fetch rejection', 'bob'],
    ['invalid JSON', 'bob'],
    ['HTTP 503', undefined],
    ['fetch rejection', undefined],
    ['invalid JSON', undefined]
  ])(
    'clears loaded cards and titles after %s when browser identity becomes %s',
    async (failure, firebaseId) => {
      let finish!: (response: Response) => void
      let reject!: (error: Error) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve, rejectResponse) => {
              finish = resolve
              reject = rejectResponse
            })
        )
      vi.stubGlobal('fetch', (url: string) =>
        url.endsWith('/completion')
          ? Response.json({ connectionIds: [] })
          : fetchPage()
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      const card = await screen.findByRole('heading', {
        name: 'Agent connection connection-a'
      })
      fireEvent.click(
        screen.getByRole('button', { name: 'Connection details' })
      )
      expect(screen.getByText('Selected A')).toBeVisible()
      const refresh = screen.getByRole('button', {
        name: 'Refresh connections'
      })
      fireEvent.click(refresh)
      await waitFor(() => expect(finish).toBeDefined())
      session.firebaseId = firebaseId
      await act(async () => {
        if (failure === 'fetch rejection')
          reject(new Error('Network unavailable'))
        else
          finish(
            new Response(failure === 'invalid JSON' ? '{' : '{}', {
              status: failure === 'HTTP 503' ? 503 : 200
            })
          )
      })
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Refresh and review again/
      )
      expect(card).not.toBeInTheDocument()
      expect(screen.queryByText('Selected A')).not.toBeInTheDocument()
      expect(refresh).toBeEnabled()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(session.ownerId).toBe('alice')
    }
  )

  it('keeps pagination loading separate from the refresh indicator', async () => {
    let finish!: (response: Response) => void
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: 'next'
        })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve
          })
      )
    vi.stubGlobal('fetch', (url: string) =>
      url.endsWith('/completion')
        ? Response.json({ connectionIds: [] })
        : fetchPage()
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    const more = await screen.findByRole('button', {
      name: 'Load more connections'
    })
    fireEvent.click(more)
    await waitFor(() => expect(finish).toBeDefined())
    expect(more).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Refresh connections' })
    ).toBeDisabled()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Agent connection connection-a' })
    ).toBeVisible()
    await act(async () =>
      finish(
        Response.json({
          csrf: 'csrf',
          connections: [{ ...connection, id: 'second' }],
          nextCursor: null
        })
      )
    )
    expect(
      await screen.findByRole('heading', { name: 'Agent connection second' })
    ).toBeVisible()
  })

  it.each(['renew', 'disconnect'])(
    'does not show the refresh spinner during %s or its list reconciliation',
    async (action) => {
      let finish!: (response: Response) => void
      let reconcile!: (response: Response) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              reconcile = resolve
            })
        )
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (url.endsWith('/completion'))
            return Response.json({ connectionIds: [] })
          if (url.endsWith('/review'))
            return Response.json({
              reviewToken: 'review',
              duration: 'week',
              previewExpiresAt: connection.expiresAt,
              previousExpiresAt: connection.expiresAt,
              version: 7
            })
          if (url.endsWith('/approve') || url.endsWith('/disconnect'))
            return new Promise<Response>((resolve) => {
              finish = resolve
            })
          return fetchPage()
        })
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      fireEvent.click(
        await screen.findByRole('button', {
          name:
            action === 'renew'
              ? 'Renew connection connection-a'
              : 'Disconnect connection connection-a'
        })
      )
      if (action === 'renew')
        fireEvent.click(screen.getByRole('button', { name: 'Review renewal' }))
      const approve = await screen.findByRole('button', {
        name: action === 'renew' ? 'Approve renewal' : 'Confirm disconnect'
      })
      fireEvent.click(approve)
      await waitFor(() => expect(finish).toBeDefined())
      expect(approve).toBeDisabled()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      await act(async () =>
        finish(Response.json({ expiresAt: connection.expiresAt }))
      )
      await waitFor(() => expect(reconcile).toBeDefined())
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: 'Agent connection connection-a' })
      ).toBeVisible()
      await act(async () =>
        reconcile(
          Response.json({
            csrf: 'new-csrf',
            connections: [connection],
            nextCursor: null
          })
        )
      )
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    }
  )

  it('previews shortening before an explicit version-bound approval and shows the final expiry', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    const estimatedExpiry = '2026-11-23T10:00:00.000Z'
    const finalExpiry = '2026-11-23T10:00:30.000Z'
    let approved = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        requests.push({ url, body })
        if (url.endsWith('/approve')) approved = true
        return new Response(
          JSON.stringify(
            url.endsWith('/review')
              ? {
                  reviewToken: 'review-token',
                  duration: 'week',
                  previewExpiresAt: estimatedExpiry,
                  previousExpiresAt: connection.expiresAt,
                  version: 7
                }
              : url.endsWith('/approve')
                ? { expiresAt: finalExpiry }
                : {
                    csrf: 'csrf',
                    connections: [
                      approved
                        ? { ...connection, version: 8, expiresAt: finalExpiry }
                        : connection
                    ],
                    nextCursor: null
                  }
          )
        )
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Renew connection connection-a'
      })
    )
    expect(screen.getByRole('combobox')).toHaveTextContent('One week')
    fireEvent.click(screen.getByRole('button', { name: 'Review renewal' }))
    expect(
      await screen.findByText(
        `If approved now, access expires at ${estimatedExpiry}. The chosen duration starts when the server accepts your approval.`
      )
    ).toBeVisible()
    expect(
      screen.getByText(
        'This duration shortens the current connection lifetime.'
      )
    ).toBeVisible()
    expect(requests.some((request) => request.url.endsWith('/approve'))).toBe(
      false
    )
    fireEvent.click(screen.getByRole('button', { name: 'Approve renewal' }))
    expect(
      await screen.findByText(
        /Connection renewed until 2026-11-23T10:00:30.000Z/
      )
    ).toBeVisible()
    expect(await screen.findByText(`Expires at ${finalExpiry}`)).toBeVisible()
    expect(screen.queryByText(/If approved now/)).not.toBeInTheDocument()
    expect(
      screen.queryByText(`Expires at ${connection.expiresAt}`)
    ).not.toBeInTheDocument()
    expect(
      requests.find((request) => request.url.endsWith('/approve'))?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      reviewToken: 'review-token'
    })
  })

  it('requires another review after a stale or denied approval', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(
            JSON.stringify(
              url.endsWith('/review')
                ? {
                    reviewToken: 'review',
                    previewExpiresAt: '2026-11-23T10:00:00.000Z',
                    previousExpiresAt: connection.expiresAt,
                    version: 7
                  }
                : { csrf: 'csrf', connections: [connection], nextCursor: null }
            ),
            { status: url.endsWith('/approve') ? 409 : 200 }
          )
      )
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Renew connection connection-a'
      })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Review renewal' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Approve renewal' })
    )
    expect(
      await screen.findByText(/Connection details changed or are unavailable/)
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Approve renewal' })
    ).not.toBeInTheDocument()
  })
})

describe('connection management boundaries', () => {
  beforeEach(() => {
    authStateReady.mockResolvedValue(undefined)
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
  })

  afterEach(() => vi.unstubAllGlobals())

  it('does not load connections without an authenticated owner', async () => {
    session.ownerId = undefined
    const fetchPage = vi.fn()
    vi.stubGlobal('fetch', fetchPage)
    render(<ConnectedAgents issuer="https://auth.example" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchPage).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('button', { name: /Renew connection/ })
    ).not.toBeInTheDocument()
  })

  it('rejects a browser identity that differs from the server session', async () => {
    session.firebaseId = 'bob'
    const fetchPage = vi.fn()
    vi.stubGlobal('fetch', fetchPage)
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Connection details changed or are unavailable'
    )
    expect(fetchPage).not.toHaveBeenCalled()
  })

  it('discards a response if the browser identity changes during the request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        session.firebaseId = 'bob'
        return new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.queryByText('Selected A')).not.toBeInTheDocument()
  })

  it('appends another page, then replaces the list on refresh and retains it on failure', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: 'cursor-a'
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [
              {
                ...connection,
                id: 'connection-b',
                mode: 'edit',
                status: 'expired',
                credentialsPending: true
              }
            ],
            nextCursor: null
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ csrf: 'csrf', connections: [], nextCursor: null })
        )
      )
      .mockResolvedValueOnce(new Response('{}', { status: 403 }))
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      url.endsWith('/completion')
        ? Response.json({ connectionIds: [] })
        : fetchPage(url, init)
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Load more connections' })
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Agent connection connection-b'
      })
    ).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Agent connection connection-a' })
    ).toBeVisible()
    expect(screen.getByText('View and edit drafts')).toBeVisible()
    expect(screen.getByText('Expired')).toBeVisible()
    expect(
      screen.getByText(
        'Reconnect from your agent to get new credentials for this connection.'
      )
    ).toBeVisible()
    expect(fetchPage.mock.calls[1]).toEqual([
      'https://auth.example/connections',
      expect.objectContaining({
        credentials: 'include',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer session-token',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ after: 'cursor-a' })
      })
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(
      await screen.findByText('You have no connected agents.')
    ).toBeVisible()
    expect(
      screen.queryByText('Connection: connection-a')
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByText('You have no connected agents.')).toBeVisible()
  })

  it('requires a fresh review after review failure or changing the chosen duration', async () => {
    const requests: Array<Record<string, unknown>> = []
    let reviews = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push(
          JSON.parse(init.body as string) as Record<string, unknown>
        )
        if (url.endsWith('/review')) {
          reviews++
          if (reviews === 1) return new Response('{}', { status: 409 })
          return new Response(
            JSON.stringify({
              reviewToken: 'review',
              version: 7,
              previewExpiresAt: '2028-01-01T00:00:00.000Z',
              previousExpiresAt: connection.expiresAt
            })
          )
        }
        return new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Renew connection connection-a'
      })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Review renewal' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Approve renewal' })
    ).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Review renewal' })
      ).toBeEnabled()
    )
    fireEvent.mouseDown(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'One month' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review renewal' }))
    expect(
      await screen.findByRole('button', { name: 'Approve renewal' })
    ).toBeVisible()
    expect(requests.at(-1)).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      duration: 'month'
    })
    expect(
      screen.queryByText(
        'This duration shortens the current connection lifetime.'
      )
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Change duration' }))
    expect(
      screen.queryByRole('button', { name: 'Approve renewal' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveTextContent('One month')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('reviews the selected journeys and View only before a bound access approval, then shows Pending', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    let changed = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        requests.push({ url, body })
        if (url.endsWith('/access-options'))
          return Response.json({
            journeys: [
              { id: 'a', title: 'Selected A' },
              { id: 'c', title: 'New C' }
            ]
          })
        if (url.endsWith('/access-review'))
          return Response.json({
            reviewToken: 'access-token',
            version: 7,
            mode: 'view',
            expiresAt: connection.expiresAt,
            journeys: [
              { id: 'a', title: 'Selected A' },
              { id: 'c', title: 'New C' }
            ]
          })
        if (url.endsWith('/access-approve')) {
          changed = true
          return Response.json({ status: 'pending' })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...connection,
              status: changed ? 'pending' : 'active',
              change: changed
                ? { id: 'change', kind: 'access', status: 'pending' }
                : null
            }
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Change access for connection connection-a'
      })
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'New C' }))
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Journey b is not currently accessible.'
      })
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Review access change' })
    )
    expect(
      await screen.findByRole('button', { name: 'Approve access change' })
    ).toBeEnabled()
    expect(
      requests.find((r) => r.url.endsWith('/access-review'))?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      journeyIds: ['a', 'c'],
      mode: 'view'
    })
    expect(requests.some((r) => r.url.endsWith('/access-approve'))).toBe(false)
    fireEvent.click(
      screen.getByRole('button', { name: 'Approve access change' })
    )
    expect(
      await screen.findByText(/Pending: new work is blocked/)
    ).toBeVisible()
    expect(
      requests.find((r) => r.url.endsWith('/access-approve'))?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      reviewToken: 'access-token'
    })
    expect(
      screen.getByRole('button', { name: 'Renew connection connection-a' })
    ).toBeDisabled()
    expect(screen.getByText('Expires at ' + connection.expiresAt)).toBeVisible()
  })

  it('requires explicit disconnect confirmation and displays its completed receipt', async () => {
    let disconnected = false
    const requests: Array<Record<string, unknown>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/disconnect')) {
          disconnected = true
          requests.push(
            JSON.parse(init.body as string) as Record<string, unknown>
          )
          return Response.json({ status: 'complete' })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...connection,
              status: disconnected ? 'disconnected' : 'active',
              change: disconnected
                ? { id: 'change', kind: 'disconnect', status: 'complete' }
                : null
            }
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Disconnect connection connection-a'
      })
    )
    expect(requests).toHaveLength(0)
    expect(
      screen.getByText(/Saved journeys and successful media are kept/)
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm disconnect' }))
    expect(await screen.findByText('Change complete')).toBeVisible()
    expect(requests).toEqual([
      { csrf: 'csrf', expectedVersion: 7, clientId: 'client-a' }
    ])
    expect(
      screen.getByRole('button', {
        name: 'Change access for connection connection-a'
      })
    ).toBeDisabled()
  })

  it('keeps owner disconnect available when journey titles cannot be loaded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          csrf: 'csrf',
          titlesUnavailable: true,
          connections: [
            { ...connection, journeys: [{ id: 'a', title: null }] }
          ],
          nextCursor: null
        })
      )
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(
      await screen.findByText(
        'Journey titles are unavailable. You can still disconnect a connection.'
      )
    ).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Disconnect connection connection-a' })
    )
    expect(
      screen.getByRole('button', { name: 'Confirm disconnect' })
    ).toBeEnabled()
    expect(screen.queryByText('Selected A')).not.toBeInTheDocument()
  })

  it('inspects current dynamic membership page by page, clearing old titles after rights change and allowing a first-page retry', async () => {
    const requests: Array<Record<string, unknown>> = []
    let membershipReads = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/members')) {
          requests.push(JSON.parse(init.body as string))
          membershipReads++
          if (membershipReads === 1)
            return Response.json({
              journeys: [{ id: 'first', title: 'First current journey' }],
              nextCursor: 'signed-next'
            })
          if (membershipReads === 2)
            return Response.json({
              journeys: [{ id: 'second', title: 'Second current journey' }],
              nextCursor: null
            })
          if (membershipReads === 3) return new Response('{}', { status: 409 })
          return Response.json({ journeys: [], nextCursor: null })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...connection,
              policy: 'eligible-journeys',
              policyVersion: 1,
              journeys: []
            }
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    const load = await screen.findByRole('button', {
      name: 'View current eligible journeys for connection connection-a'
    })
    fireEvent.click(screen.getByRole('button', { name: 'Connection details' }))
    expect(
      screen.getByText(/All current and future AI-enabled journeys/)
    ).toBeVisible()
    fireEvent.click(load)
    expect(await screen.findByText('First current journey')).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Next eligible journeys' })
    )
    expect(await screen.findByText('Second current journey')).toBeVisible()
    expect(screen.queryByText('First current journey')).not.toBeInTheDocument()
    expect(requests[1]).toEqual({
      csrf: 'csrf',
      clientId: 'client-a',
      expectedVersion: 7,
      cursor: 'signed-next'
    })
    fireEvent.click(load)
    expect(
      await screen.findByText(/Membership changed or is unavailable/)
    ).toBeVisible()
    expect(screen.queryByText('Second current journey')).not.toBeInTheDocument()
    fireEvent.click(load)
    expect(
      await screen.findByText(
        'No eligible journeys are available for this account.'
      )
    ).toBeVisible()
    expect(requests.at(-1)).not.toHaveProperty('cursor')
  })

  it('reviews a dynamic mode change without a journey picker and requires fresh review after denied approval', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push({ url, body: JSON.parse(init.body as string) })
        if (url.endsWith('/access-review'))
          return Response.json({
            reviewToken: 'bound-review',
            version: 7,
            mode: 'edit',
            expiresAt: connection.expiresAt,
            journeys: []
          })
        if (url.endsWith('/access-approve'))
          return new Response('{}', { status: 409 })
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...connection,
              policy: 'eligible-journeys',
              policyVersion: 1,
              journeys: []
            }
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Change access for connection connection-a'
      })
    )
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    expect(screen.getByRole('checkbox', { name: 'View only' })).toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: 'View only' }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Review access change' })
    )
    expect(await screen.findByText('View and edit')).toBeVisible()
    expect(
      requests.find((r) => r.url.endsWith('/access-review'))?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      mode: 'edit',
      journeyIds: []
    })
    expect(requests.some((r) => r.url.endsWith('/access-options'))).toBe(false)
    expect(requests.some((r) => r.url.endsWith('/access-approve'))).toBe(false)
    fireEvent.click(
      screen.getByRole('button', { name: 'Approve access change' })
    )
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Approve access change' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Review access change' })
    ).toBeEnabled()
  })

  it('renews one of two dynamic connections with no members and displays the server-approved shorter date', async () => {
    let renewed = false
    const expiresAt = '2026-12-02T10:00:20.000Z'
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push({ url, body: JSON.parse(init.body as string) })
        if (url.endsWith('/review'))
          return Response.json({
            reviewToken: 'renewal',
            version: 7,
            previousExpiresAt: connection.expiresAt,
            previewExpiresAt: '2026-12-02T10:00:00.000Z'
          })
        if (url.endsWith('/approve')) {
          renewed = true
          return Response.json({ expiresAt })
        }
        const dynamic = {
          ...connection,
          policy: 'eligible-journeys',
          policyVersion: 1,
          journeys: []
        }
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...dynamic,
              expiresAt: renewed ? expiresAt : connection.expiresAt,
              version: renewed ? 8 : 7
            },
            { ...dynamic, id: 'connection-b' }
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Renew connection connection-a'
      })
    )
    expect(
      screen.getByText(/Renewal keeps the dynamic policy and access mode/)
    ).toBeVisible()
    fireEvent.mouseDown(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'One day' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review renewal' }))
    expect(
      await screen.findByText(
        'This duration shortens the current connection lifetime.'
      )
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Approve renewal' }))
    expect(
      await screen.findByText(/Connection renewed until 2026-12-02T10:00:20/)
    ).toBeVisible()
    expect(screen.getByText('Expires at ' + expiresAt)).toBeVisible()
    expect(screen.getByText('Expires at ' + connection.expiresAt)).toBeVisible()
    expect(requests.find((r) => r.url.endsWith('/review'))).toMatchObject({
      url: 'https://auth.example/connections/connection-a/review',
      body: { duration: 'day', clientId: 'client-a', expectedVersion: 7 }
    })
    expect(
      requests.filter((r) => r.url.includes('/connection-b/'))
    ).toHaveLength(0)
  })
})

// Onboarding and existing connection management have independent rollout behavior.
describe('ConnectedAgents onboarding', () => {
  beforeEach(() => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      }))
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  it.each([false, undefined])(
    'keeps management available when the onboarding flag is %s',
    async (flag) => {
      render(
        <FlagsProvider flags={flag === undefined ? {} : { nextstepsMcp: flag }}>
          <AgentSetup />
          <ConnectedAgents issuer="https://auth.example" />
        </FlagsProvider>
      )
      expect(
        await screen.findByRole('heading', {
          name: 'Agent connection connection-a'
        })
      ).toBeVisible()
      expect(
        screen.getByRole('button', {
          name: 'Disconnect connection connection-a'
        })
      ).toBeEnabled()
      expect(screen.queryByText('Set up your AI agent')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Add an agent' })
      ).not.toBeInTheDocument()
    }
  )

  it('opens focused setup over the connections and restores focus when closed', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <McpOnboardingProvider
          value={{
            issuer: 'https://auth.example',
            publicUrl: 'https://mcp.example/mcp'
          }}
        >
          <AgentSetup />
          <ConnectedAgents issuer="https://auth.example" />
        </McpOnboardingProvider>
      </FlagsProvider>
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Agent connection connection-a'
      })
    ).toBeVisible()
    const add = screen.getByRole('button', { name: 'Add an agent' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(add)
    expect(
      screen.getByRole('dialog', { name: 'Set up your AI agent' })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Copy MCP URL' }))
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('https://mcp.example/mcp')
    )
    expect(
      screen.getByText(
        'Help me add NextSteps MCP to this client using `https://mcp.example/mcp`. Show me where to add the connector and where to sign in. After I approve the connection, list the journeys I can access.'
      )
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Copy setup prompt' }))
    await waitFor(() =>
      expect(writeText).toHaveBeenLastCalledWith(
        'Help me add NextSteps MCP to this client using `https://mcp.example/mcp`. Show me where to add the connector and where to sign in. After I approve the connection, list the journeys I can access.'
      )
    )
    expect(
      screen.getByRole('link', { name: 'ChatGPT setup guide' })
    ).toHaveAttribute(
      'href',
      'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt'
    )
    expect(
      screen.getByRole('link', { name: 'Claude setup guide' })
    ).toHaveAttribute(
      'href',
      'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp'
    )
    expect(screen.getByText(/original Connected agents tab/)).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(add).toHaveFocus()
  })

  it('copies the configured resource URL even when the OAuth issuer is missing', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <McpOnboardingProvider
          value={{ issuer: null, publicUrl: 'http://localhost:15410/mcp' }}
        >
          <AgentSetup />
        </McpOnboardingProvider>
      </FlagsProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy MCP URL' }))
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('http://localhost:15410/mcp')
    )
  })

  it.each([null, '', 'invalid', 'https://mcp.example/mcp?token=secret'])(
    'keeps instructions readable and reports unavailable copy actions for %s',
    async (publicUrl) => {
      const writeText = vi.fn()
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText }
      })
      render(
        <SnackbarProvider>
          <FlagsProvider flags={{ nextstepsMcp: true }}>
            <McpOnboardingProvider value={{ issuer: null, publicUrl }}>
              <AgentSetup />
            </McpOnboardingProvider>
          </FlagsProvider>
        </SnackbarProvider>
      )
      fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
      expect(screen.getByRole('dialog')).toBeVisible()
      expect(screen.getByText(/custom MCP connection option/)).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Copy MCP URL' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The MCP server URL is unavailable. Try again later.'
      )
      fireEvent.click(screen.getByRole('button', { name: 'Copy setup prompt' }))
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The MCP server URL is unavailable. Try again later.'
      )
      expect(writeText).not.toHaveBeenCalled()
    }
  )

  it.each([
    null,
    '',
    'invalid',
    'http://remote.invalid',
    'https://user:secret@auth.example'
  ])(
    'reports unavailable connection actions without requesting an invalid issuer: %s',
    async (issuer) => {
      const request = vi.fn()
      vi.stubGlobal('fetch', request)
      render(<ConnectedAgents issuer={issuer} />)
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Connection details changed or are unavailable.'
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Refresh connections' })
        ).toBeEnabled()
      )
      expect(request).not.toHaveBeenCalled()
    }
  )

  it('keeps connection management available without a public endpoint', async () => {
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <ConnectedAgents issuer="https://auth.example" />
      </FlagsProvider>
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Agent connection connection-a'
      })
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Copy MCP URL' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Help me add NextSteps MCP/)
    ).not.toBeInTheDocument()
  })
})

describe('verified agent completion', () => {
  beforeEach(() => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    void router.push('/agents')
  })

  it('shows an Active row before callback completion without success, then announces verified completion once across refresh and reload', async () => {
    await router.push('/agents?connected=true')
    let verified = false
    let consumed = false
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/completion')) {
        const connectionIds = verified && !consumed ? [connection.id] : []
        if (
          connectionIds.length &&
          JSON.parse(init.body as string).connectionIds
        )
          consumed = true
        return Response.json({ connectionIds })
      }
      return Response.json({
        csrf: 'csrf',
        connections: [connection],
        nextCursor: null
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const view = render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Agent connection connection-a'
      })
    ).toBeVisible()
    expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
    expect(router.asPath).toBe('/agents?connected=true')
    verified = true
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(screen.getAllByText('Agent connected')).toHaveLength(1)
    expect(consumed).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) => url.endsWith('/completion'))
      ).toHaveLength(4)
    )
    expect(screen.getAllByText('Agent connected')).toHaveLength(1)
    view.unmount()
    render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
  })

  it('loads the completed connection from later pages before announcing it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: ['new-connection'] })
        const body = JSON.parse(init.body as string)
        return Response.json(
          body.after
            ? {
                csrf: 'new-csrf',
                connections: [{ ...connection, id: 'new-connection' }],
                nextCursor: null
              }
            : { csrf: 'csrf', connections: [connection], nextCursor: 'next' }
        )
      })
    )
    render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(
      screen.getByRole('heading', { name: 'Agent connection new-connection' })
    ).toBeVisible()
  })

  it('opens setup from the banner destination in the empty state and keeps refresh available', async () => {
    await router.push('/agents#setup')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ csrf: 'csrf', connections: [], nextCursor: null })
      )
    )
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <McpOnboardingProvider
          value={{
            issuer: 'https://auth.example',
            publicUrl: null
          }}
        >
          <AgentSetup />
          <ConnectedAgents issuer="https://auth.example" />
        </McpOnboardingProvider>
      </FlagsProvider>
    )
    expect(await screen.findByRole('dialog')).toHaveAccessibleName(
      'Set up your AI agent'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(
      await screen.findByText('You have no connected agents.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Add an agent' })).toHaveFocus()
    expect(
      screen.getByRole('button', { name: 'Refresh connections' })
    ).toBeEnabled()
    expect(router.asPath).toBe('/agents')
  })
})

describe('completion account isolation', () => {
  it('discards the list when the browser account changes during completion verification', async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/completion')) {
          session.firebaseId = 'bob'
          return Response.json({ connectionIds: [connection.id] })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      })
    )
    try {
      render(
        <SnackbarProvider>
          <ConnectedAgents issuer="https://auth.example" />
        </SnackbarProvider>
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Connection details changed or are unavailable'
      )
      expect(
        screen.queryByRole('heading', { name: 'Agent connection connection-a' })
      ).not.toBeInTheDocument()
      expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
      session.firebaseId = 'alice'
    }
  })
})

describe('completion refresh retry', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('leaves acknowledgement to the current page effect under StrictMode', async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    let acknowledgements = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/completion')) {
          const ids = acknowledgements ? [] : [connection.id]
          if (JSON.parse(init.body as string).connectionIds) acknowledgements++
          return Response.json({ connectionIds: ids })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      })
    )
    render(
      <StrictMode>
        <SnackbarProvider>
          <ConnectedAgents issuer="https://auth.example" />
        </SnackbarProvider>
      </StrictMode>
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(acknowledgements).toBe(1)
  })

  it('keeps verified completion available when the fresh list fails, then acknowledges it on retry', async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    let listReads = 0
    let consumed = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/completion')) {
          const ids = consumed ? [] : [connection.id]
          if (JSON.parse(init.body as string).connectionIds) consumed = true
          return Response.json({ connectionIds: ids })
        }
        listReads++
        if (listReads === 2) return new Response('{}', { status: 503 })
        return Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      })
    )
    render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Connection details changed or are unavailable'
    )
    expect(consumed).toBe(false)
    expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(consumed).toBe(true)
    expect(
      screen.getByRole('heading', { name: 'Agent connection connection-a' })
    ).toBeVisible()
  })
})

describe('banner setup return to Home', () => {
  const attemptId = '78738afe-ed11-4af7-9a14-31b8b67aed89'

  beforeEach(async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    sessionStorage.clear()
    await router.push('/agents#setup')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    sessionStorage.clear()
  })

  function start(accountId = 'alice') {
    sessionStorage.setItem(
      'nextsteps.bannerSetup',
      JSON.stringify({ accountId, attemptId })
    )
  }
  function response({
    completed = false,
    receipt = false,
    changeAccount = false,
    firstCompletion
  }: {
    completed?: boolean
    receipt?: boolean
    changeAccount?: boolean
    firstCompletion?: Promise<Response>
  } = {}) {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>
      requests.push({ url, body })
      if (url.endsWith('/banner-completion')) {
        if (firstCompletion) {
          const pending = firstCompletion
          firstCompletion = undefined
          return pending
        }
        if (changeAccount) session.firebaseId = 'bob'
        return Response.json({
          completed,
          ...(completed ? { connectionId: connection.id, mode: 'edit' } : {})
        })
      }
      if (url.endsWith('/completion'))
        return Response.json({ connectionIds: receipt ? [connection.id] : [] })
      return Response.json({
        csrf: 'csrf',
        connections: [{ ...connection, mode: 'edit' }],
        nextCursor: null
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    return { requests, fetchMock }
  }

  it.each([
    'stock-client exchange',
    'helper verification acknowledged in another tab'
  ])(
    'returns a verified banner attempt after %s without depending on a toast receipt',
    async () => {
      start()
      const { requests } = response({ completed: true })
      const replace = vi.spyOn(router, 'replace')
      render(
        <SnackbarProvider>
          <ConnectedAgents issuer="https://auth.example" />
        </SnackbarProvider>
      )
      await waitFor(() => expect(router.asPath).toBe('/'))
      expect(replace).toHaveBeenCalledWith('/')
      expect(
        requests.find((request) => request.url.endsWith('/banner-completion'))
          ?.body
      ).toEqual({ csrf: 'csrf', attemptId })
      expect(sessionStorage.getItem('nextsteps.bannerSetup')).toBeNull()
      expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
      replace.mockRestore()
    }
  )

  it('checks completion when the original Admin tab resumes after approval in a separate client tab', async () => {
    start()
    response()
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    expect(router.asPath).toBe('/agents#setup')
    response({ completed: true })
    fireEvent(window, new Event('focus'))
    await waitFor(() => expect(router.asPath).toBe('/'))
  })

  it.each([
    ['initial load', 'focus'],
    ['initial load', 'visibilitychange'],
    ['refresh', 'focus'],
    ['refresh', 'visibilitychange']
  ])(
    'rechecks a queued %s resume from %s after a stale negative result',
    async (operation, event) => {
      start()
      let finish!: (result: Response) => void
      const firstCompletion = new Promise<Response>((resolve) => {
        finish = resolve
      })
      if (operation === 'refresh') response()
      const delayed =
        operation === 'initial load'
          ? response({ completed: true, firstCompletion })
          : undefined
      render(<ConnectedAgents issuer="https://auth.example" />)
      if (operation === 'refresh') {
        await waitFor(() =>
          expect(
            screen.getByRole('button', { name: 'Refresh connections' })
          ).toBeEnabled()
        )
      }
      const { requests } =
        delayed ?? response({ completed: true, firstCompletion })
      if (operation === 'refresh')
        fireEvent.click(
          screen.getByRole('button', { name: 'Refresh connections' })
        )
      await waitFor(() =>
        expect(
          requests.filter(({ url }) => url.endsWith('/banner-completion'))
        ).toHaveLength(1)
      )
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeDisabled()
      const target = event === 'focus' ? window : document
      fireEvent(target, new Event(event))
      fireEvent(target, new Event(event))
      expect(
        requests.filter(({ url }) => url.endsWith('/banner-completion'))
      ).toHaveLength(1)
      await act(async () => {
        finish(Response.json({ completed: false }))
      })
      await waitFor(() => expect(router.asPath).toBe('/'))
      expect(
        requests.filter(({ url }) => url.endsWith('/banner-completion'))
      ).toHaveLength(2)
      expect(sessionStorage.getItem('nextsteps.bannerSetup')).toBeNull()
    }
  )

  it.each(['changed', 'cleared'])(
    'discards a queued resume when its setup intent is %s',
    async (change) => {
      start()
      let finish!: (result: Response) => void
      const firstCompletion = new Promise<Response>((resolve) => {
        finish = resolve
      })
      const { requests } = response({ completed: true, firstCompletion })
      render(<ConnectedAgents issuer="https://auth.example" />)
      await waitFor(() =>
        expect(
          requests.some(({ url }) => url.endsWith('/banner-completion'))
        ).toBe(true)
      )
      fireEvent(window, new Event('focus'))
      if (change === 'cleared') sessionStorage.clear()
      else
        sessionStorage.setItem(
          'nextsteps.bannerSetup',
          JSON.stringify({
            accountId: 'alice',
            attemptId: '8b8899fe-823c-40af-a98c-6502e342605c'
          })
        )
      await act(async () => {
        finish(Response.json({ completed: false }))
      })
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Refresh connections' })
        ).toBeEnabled()
      )
      expect(router.asPath).toBe('/agents#setup')
      expect(
        requests.filter(({ url }) => url.endsWith('/banner-completion'))
      ).toHaveLength(1)
    }
  )

  it('discards a queued resume when the current account changes', async () => {
    start()
    let finish!: (result: Response) => void
    const firstCompletion = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const alice = response({ completed: true, firstCompletion })
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    await waitFor(() =>
      expect(
        alice.requests.some(({ url }) => url.endsWith('/banner-completion'))
      ).toBe(true)
    )
    fireEvent(window, new Event('focus'))
    session.ownerId = 'bob'
    session.firebaseId = 'bob'
    start('bob')
    const bob = response()
    view.rerender(<ConnectedAgents issuer="https://auth.example" />)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    )
    await act(async () => {
      finish(Response.json({ completed: true }))
    })
    expect(router.asPath).toBe('/agents#setup')
    expect(
      bob.requests.filter(({ url }) => url.endsWith('/banner-completion'))
    ).toHaveLength(1)
    expect(
      JSON.parse(sessionStorage.getItem('nextsteps.bannerSetup') ?? 'null')
    ).toEqual({
      accountId: 'bob',
      attemptId
    })
  })

  it.each([
    'previous connection',
    'consent without exchange',
    'denied setup',
    'abandoned setup'
  ])(
    'stays on Connected Agents when the server cannot confirm a fresh attempt: %s',
    async () => {
      start()
      response()
      render(<ConnectedAgents issuer="https://auth.example" />)
      await screen.findByRole('heading', {
        name: 'Agent connection connection-a'
      })
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Refresh connections' })
        ).toBeEnabled()
      )
      expect(router.asPath).toBe('/agents#setup')
      expect(sessionStorage.getItem('nextsteps.bannerSetup')).not.toBeNull()
    }
  )

  it('keeps direct setup and its verified toast on Connected Agents even with navigation flags', async () => {
    await router.push('/agents?connected=true&banner=true')
    const { requests } = response({ completed: true, receipt: true })
    render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(router.asPath).toBe('/agents?connected=true&banner=true')
    expect(
      requests.some((request) => request.url.endsWith('/banner-completion'))
    ).toBe(false)
  })

  it('does not return for another account intent', async () => {
    start('bob')
    const { requests } = response({ completed: true })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    expect(router.asPath).toBe('/agents#setup')
    expect(
      requests.some((request) => request.url.endsWith('/banner-completion'))
    ).toBe(false)
    expect(sessionStorage.getItem('nextsteps.bannerSetup')).toBeNull()
  })

  it('clears abandoned banner intent when someone deliberately starts setup directly', async () => {
    await router.push('/agents')
    start()
    response()
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <AgentSetup />
        <ConnectedAgents issuer="https://auth.example" />
      </FlagsProvider>
    )
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
    expect(sessionStorage.getItem('nextsteps.bannerSetup')).toBeNull()
    response({ completed: true })
    fireEvent(window, new Event('focus'))
    expect(router.asPath).toBe('/agents')
  })

  it('rejects a return after Firebase changes accounts during verification', async () => {
    start()
    response({ completed: true, changeAccount: true })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    )
    expect(router.asPath).toBe('/agents#setup')
  })

  it('consumes a return once across refresh and reload', async () => {
    start()
    const first = response({ completed: true })
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    await waitFor(() => expect(router.asPath).toBe('/'))
    expect(
      first.requests.filter((request) =>
        request.url.endsWith('/banner-completion')
      )
    ).toHaveLength(1)
    view.unmount()
    await router.push('/agents')
    const second = response({ completed: true })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    expect(router.asPath).toBe('/agents')
    expect(
      second.requests.some((request) =>
        request.url.endsWith('/banner-completion')
      )
    ).toBe(false)
  })
})

describe('delete disconnected connections', () => {
  beforeEach(() => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('offers Delete only for disconnected rows and hides once immediately, across refresh and a new session', async () => {
    let finish!: (response: Response) => void
    let deleted = false
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/delete')) {
        const response = await new Promise<Response>((resolve) => {
          finish = resolve
        })
        deleted = true
        return response
      }
      if (url.endsWith('/completion'))
        return Response.json({ connectionIds: [] })
      return Response.json({
        csrf: 'csrf',
        connections: [
          connection,
          { ...connection, id: 'expired', status: 'expired' },
          { ...connection, id: 'pending', status: 'pending' },
          ...(!deleted
            ? [{ ...connection, id: 'disconnected', status: 'disconnected' }]
            : [])
        ],
        nextCursor: null
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    const button = await screen.findByRole('button', {
      name: 'Delete connection disconnected'
    })
    expect(
      screen.getAllByRole('button', { name: /^Delete connection/ })
    ).toHaveLength(1)
    fireEvent.click(button)
    expect(
      screen.queryByRole('heading', { name: 'Agent connection disconnected' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Agent connection connection-a' })
    ).toBeVisible()
    await waitFor(() => expect(finish).toBeDefined())
    expect(fetchMock).toHaveBeenCalledWith(
      'https://auth.example/connections/disconnected/delete',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({
          csrf: 'csrf',
          expectedVersion: 7,
          clientId: 'client-a'
        })
      })
    )
    await act(async () => finish(Response.json({ id: 'disconnected' })))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    )
    expect(
      screen.queryByRole('heading', { name: 'Agent connection disconnected' })
    ).not.toBeInTheDocument()
    view.unmount()
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connection-a'
    })
    expect(
      screen.queryByRole('heading', { name: 'Agent connection disconnected' })
    ).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.filter(([url]) => url.endsWith('/delete'))
    ).toHaveLength(1)
  })

  it('restores a failed deletion in place, shows an error and lets the owner retry', async () => {
    let fail = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/delete'))
          return fail
            ? new Response('{}', { status: 503 })
            : Response.json({ id: 'disconnected' })
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: [] })
        return Response.json({
          csrf: 'csrf',
          connections: [
            { ...connection, id: 'disconnected', status: 'disconnected' },
            connection
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Delete connection disconnected'
      })
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not delete the disconnected connection. Please try again.'
    )
    expect(
      screen
        .getAllByRole('heading', { name: /^Agent connection / })
        .map((heading) => heading.textContent)
    ).toEqual([
      'Agent connection disconnected',
      'Agent connection connection-a'
    ])
    fail = false
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete connection disconnected' })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    )
    expect(
      screen.queryByRole('heading', { name: 'Agent connection disconnected' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not restore the previous owner row after the account changes during a failed delete', async () => {
    let finish!: (response: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/delete'))
          return new Promise<Response>((resolve) => {
            finish = resolve
          })
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: [] })
        return Response.json({
          csrf: 'csrf',
          connections:
            session.ownerId === 'alice'
              ? [{ ...connection, status: 'disconnected' }]
              : [],
          nextCursor: null
        })
      })
    )
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Delete connection connection-a'
      })
    )
    await waitFor(() => expect(finish).toBeDefined())
    session.ownerId = 'bob'
    session.firebaseId = 'bob'
    view.rerender(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByText('You have no connected agents.')
    await act(async () => finish(new Response('{}', { status: 503 })))
    expect(
      screen.queryByRole('heading', { name: 'Agent connection connection-a' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
