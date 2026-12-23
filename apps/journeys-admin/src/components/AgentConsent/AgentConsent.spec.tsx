import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { signOut } from 'firebase/auth'
import router from 'next-router-mock'
import type { Mock } from 'vitest'

import { AgentConsent } from './AgentConsent'

const authStateReady = vi.hoisted(() =>
  vi.fn(async (): Promise<void> => undefined)
)
interface IdentityFixture {
  userId?: string
  firebaseId?: string
  getIdToken: Mock<(force?: boolean) => Promise<string>>
  listener?: (user: { uid: string } | null) => void
}
const identity = vi.hoisted(
  (): IdentityFixture => ({
    userId: 'alice',
    firebaseId: 'alice',
    getIdToken: vi.fn(async (_force?: boolean) => 'firebase-evidence'),
    listener: undefined
  })
)

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, listener: typeof identity.listener) => {
    identity.listener = listener
    return () => {
      identity.listener = undefined
    }
  },
  signOut: vi.fn(async () => undefined)
}))

vi.mock('../../libs/auth', () => ({
  useAuth: () => ({ user: identity.userId ? { id: identity.userId } : null })
}))
vi.mock('../../libs/auth/firebase', () => ({
  getFirebaseAuth: () => ({
    authStateReady,
    get currentUser() {
      return identity.firebaseId
        ? { uid: identity.firebaseId, getIdToken: identity.getIdToken }
        : null
    }
  })
}))

const consentDetails = {
  clientName: 'Synthetic agent',
  clientId: 'client-a',
  redirectUri: 'https://client.example/callback',
  csrf: 'csrf',
  canRequestEdit: true,
  journeys: [{ id: 'draft-a', title: 'Draft A', canEdit: true }]
}
const consentReview = {
  reviewToken: 'review',
  expiresAt: '2027-01-31T14:15:16.000Z',
  mode: 'edit',
  duration: 'week',
  journeyIds: ['draft-a']
}
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

function expectConsentDeadline(
  notice: HTMLElement,
  expiresAt: string,
  locale = router.locale
): void {
  const deadline = notice.textContent
    .split('Access expires at ')[1]
    .split('. Using')[0]
  const date = new Date(expiresAt)
  expect(deadline).toContain(
    date.toLocaleDateString(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    })
  )
  expect(deadline).toContain(
    date.toLocaleTimeString(locale, {
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      timeZoneName: 'short'
    })
  )
}

describe('AgentConsent', () => {
  it.each([
    ['view', true],
    ['edit', true],
    ['view', false]
  ] as const)(
    'reviews dynamic %s consent with edit requested: %s',
    async (mode, canRequestEdit) => {
      const policy = { policy: 'eligible-journeys', policyVersion: 1 }
      const request = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({
            ...consentDetails,
            ...policy,
            canRequestEdit,
            journeys: []
          })
        )
        .mockResolvedValueOnce(
          jsonResponse({ ...consentReview, ...policy, mode, journeyIds: [] })
        )
      vi.stubGlobal('fetch', request)
      render(
        <AgentConsent issuer="https://auth.example" interaction="dynamic" />
      )
      const review = await screen.findByRole('button', {
        name: 'Review connection'
      })
      expect(review).toBeEnabled()
      expect(
        screen.getByText(/current and future ordinary journeys/)
      ).toBeVisible()
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      const viewOnly = screen.getByRole('radio', { name: 'View only' })
      const viewAndEdit = screen.getByRole('radio', { name: 'View and edit' })
      expect(viewOnly).toBeEnabled()
      expect(viewAndEdit).toHaveProperty('disabled', !canRequestEdit)
      if (mode === 'view') fireEvent.click(viewOnly)
      expect(mode === 'view' ? viewOnly : viewAndEdit).toBeChecked()
      fireEvent.click(review)
      expect(
        await screen.findByRole('button', { name: 'Approve connection' })
      ).toBeEnabled()
      expect(
        screen.getByText(mode === 'view' ? 'View only' : 'View and edit')
      ).toBeVisible()
      expect(screen.queryByRole('radio')).not.toBeInTheDocument()
      expectConsentDeadline(
        screen.getByText(/Access expires at/),
        consentReview.expiresAt
      )
      expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
        ...policy,
        mode,
        journeyIds: [],
        duration: 'week'
      })
      expect(request).toHaveBeenCalledTimes(2)
    }
  )

  it.each([
    ['en-US', '2027-01-01T00:15:16.000Z'],
    ['en-GB', '2027-01-01T00:15:16.000Z'],
    ['en-US', '2027-07-01T00:15:16.000Z'],
    ['en-GB', '2027-07-01T00:15:16.000Z']
  ])(
    'shows the same approval instant in %s for %s',
    async (locale, expiresAt) => {
      const previousLocale = router.locale
      router.locale = locale
      try {
        const policy = { policy: 'eligible-journeys', policyVersion: 1 }
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockResolvedValueOnce(
              jsonResponse({ ...consentDetails, ...policy })
            )
            .mockResolvedValueOnce(
              jsonResponse({
                ...consentReview,
                ...policy,
                expiresAt,
                journeyIds: []
              })
            )
        )
        render(
          <AgentConsent
            issuer="https://auth.example"
            interaction="local-time"
          />
        )
        fireEvent.click(
          await screen.findByRole('button', { name: 'Review connection' })
        )
        const notice = await screen.findByText(/Access expires at/)
        expectConsentDeadline(notice, expiresAt, locale)
        expect(notice).not.toHaveTextContent(expiresAt)
      } finally {
        router.locale = previousLocale
      }
    }
  )

  beforeEach(() => {
    authStateReady.mockResolvedValue(undefined)
    identity.userId = 'alice'
    identity.firebaseId = 'alice'
    identity.getIdToken.mockReset().mockResolvedValue('firebase-evidence')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    authStateReady.mockReset()
  })

  it.each(['503', 'network'])(
    'recovers from an initial %s failure without making a decision',
    async (failure) => {
      const request = vi
        .fn()
        .mockImplementationOnce(async () => {
          if (failure === 'network')
            throw new TypeError('controlled network failure')
          return new Response(JSON.stringify({ error: 'request_denied' }), {
            status: 503
          })
        })
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              clientName: 'Synthetic agent',
              clientId: 'client-a',
              redirectUri: 'https://client.example/callback',
              csrf: 'synthetic-csrf',
              canRequestEdit: true,
              journeys: [{ id: 'draft-a', title: 'Draft A', canEdit: true }]
            })
          )
        )
      vi.stubGlobal('fetch', request)
      render(<AgentConsent issuer="https://auth.example" interaction="retry" />)
      expect(await screen.findByRole('alert')).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(
        await screen.findByRole('checkbox', { name: 'Draft A' })
      ).toBeEnabled()
      expect(request).toHaveBeenCalledTimes(2)
      expect(
        request.mock.calls.every(([url]) => String(url).endsWith('/details'))
      ).toBe(true)
      expect(
        screen.queryByRole('button', { name: 'Approve connection' })
      ).not.toBeInTheDocument()
    }
  )

  it('refreshes eligible stale evidence once, then revalidates details without approving', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ recovery: 'identity_refresh_required' }),
          { status: 401 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            clientName: 'Synthetic agent',
            clientId: 'client-a',
            redirectUri: 'https://client.example/callback',
            csrf: 'fresh-csrf',
            canRequestEdit: true,
            journeys: [{ id: 'draft-a', title: 'Draft A', canEdit: true }]
          })
        )
      )
    vi.stubGlobal('fetch', request)
    render(<AgentConsent issuer="https://auth.example" interaction="stale" />)
    expect(await screen.findByText('Draft A')).toBeVisible()
    expect(
      identity.getIdToken.mock.calls.filter(([force]) => force === true)
    ).toHaveLength(1)
    expect(request).toHaveBeenCalledTimes(2)
    expect(
      screen.queryByRole('button', { name: 'Approve connection' })
    ).not.toBeInTheDocument()
  })

  it('stops refreshing when revalidation still rejects the identity', async () => {
    const request = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ recovery: 'identity_refresh_required' }),
          { status: 401 }
        )
    )
    vi.stubGlobal('fetch', request)
    render(
      <AgentConsent issuer="https://auth.example" interaction="still-stale" />
    )
    expect(
      await screen.findByRole('button', { name: 'Sign in again' })
    ).toBeEnabled()
    expect(
      identity.getIdToken.mock.calls.filter(([force]) => force === true)
    ).toHaveLength(1)
    expect(request).toHaveBeenCalledTimes(2)
    expect(
      screen.queryByRole('button', { name: 'Retry' })
    ).not.toBeInTheDocument()
  })

  it.each([
    'sign_in_required',
    'verification_required',
    'interaction_invalid',
    'retry'
  ])('does not refresh evidence for %s', async (recovery) => {
    const request = vi.fn(async () => jsonResponse({ recovery }, 503))
    vi.stubGlobal('fetch', request)
    render(
      <AgentConsent issuer="https://auth.example" interaction="ineligible" />
    )
    await screen.findByRole('alert')
    expect(identity.getIdToken).not.toHaveBeenCalledWith(true)
    expect(request).toHaveBeenCalledTimes(1)
    if (recovery === 'interaction_invalid') {
      expect(
        screen.getByText(/Restart connection from your agent/)
      ).toBeVisible()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    }
  })

  it('requires sign-in when forced refresh fails', async () => {
    identity.getIdToken.mockImplementation(async (force) => {
      if (force) throw new Error('controlled refresh failure')
      return 'stale'
    })
    const request = vi.fn(async () =>
      jsonResponse({ recovery: 'identity_refresh_required' }, 401)
    )
    vi.stubGlobal('fetch', request)
    render(
      <AgentConsent
        issuer="https://auth.example"
        interaction="refresh-failed"
      />
    )
    expect(
      await screen.findByRole('button', { name: 'Sign in again' })
    ).toBeEnabled()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('ignores responses from the previous identity or interaction and after unmount', async () => {
    const completions: Array<(response: Response) => void> = []
    const request = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          completions.push(resolve)
        })
    )
    vi.stubGlobal('fetch', request)
    const view = render(
      <AgentConsent issuer="https://auth.example" interaction="old" />
    )
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1))
    identity.userId = 'bob'
    identity.firebaseId = 'bob'
    view.rerender(
      <AgentConsent issuer="https://auth.example" interaction="new" />
    )
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
    await act(async () => {
      completions[0](jsonResponse(consentDetails))
    })
    expect(screen.queryByText('Draft A')).not.toBeInTheDocument()
    await act(async () => {
      completions[1](
        jsonResponse({ ...consentDetails, clientName: 'Current client' })
      )
    })
    expect(await screen.findByText(/Current client wants access/)).toBeVisible()
    view.rerender(
      <AgentConsent issuer="https://auth.example" interaction="third" />
    )
    expect(screen.queryByText('Draft A')).not.toBeInTheDocument()
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3))
    view.unmount()
    await act(async () => {
      completions[2](jsonResponse(consentDetails))
    })
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('removes reviewed approval on Firebase logout even if the server identity is unchanged', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(consentDetails))
        .mockResolvedValueOnce(jsonResponse(consentReview))
    )
    render(<AgentConsent issuer="https://auth.example" interaction="logout" />)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    await screen.findByRole('button', { name: 'Approve connection' })
    act(() => {
      identity.firebaseId = undefined
      identity.listener?.(null)
    })
    expect(
      screen.queryByRole('button', { name: 'Approve connection' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeEnabled()
  })

  it('blocks duplicate retries while details are pending and survives repeated failure', async () => {
    let complete!: (response: Response) => void
    const request = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ recovery: 'retry' }, 503))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            complete = resolve
          })
      )
      .mockResolvedValueOnce(jsonResponse(consentDetails))
    vi.stubGlobal('fetch', request)
    render(
      <AgentConsent issuer="https://auth.example" interaction="duplicate" />
    )
    const retry = await screen.findByRole('button', { name: 'Retry' })
    fireEvent.click(retry)
    fireEvent.click(retry)
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
    await act(async () => {
      complete(jsonResponse({ recovery: 'retry' }, 503))
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Draft A')).toBeVisible()
    expect(request).toHaveBeenCalledTimes(3)
  })

  it.each(['approve', 'deny'])(
    'requires a restart after a lost %s response without automatically retrying',
    async (decision) => {
      const request = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(consentDetails))
        .mockResolvedValueOnce(jsonResponse(consentReview))
        .mockRejectedValueOnce(new TypeError('lost response'))
      vi.stubGlobal('fetch', request)
      render(
        <AgentConsent issuer="https://auth.example" interaction="uncertain" />
      )
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
      fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
      await screen.findByRole('button', { name: 'Approve connection' })
      fireEvent.click(
        screen.getByRole('button', {
          name:
            decision === 'approve' ? 'Approve connection' : 'Deny connection'
        })
      )
      expect(
        await screen.findByText(/result could not be confirmed/)
      ).toBeVisible()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
      expect(request).toHaveBeenCalledTimes(3)
    }
  )

  it.each([
    'sign_in_required',
    'verification_required',
    'identity_refresh_required'
  ])(
    'offers sign-in after a known decision identity rejection %s without replay',
    async (recovery) => {
      const request = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(consentDetails))
        .mockResolvedValueOnce(jsonResponse(consentReview))
        .mockResolvedValueOnce(jsonResponse({ recovery }, 401))
      vi.stubGlobal('fetch', request)
      render(
        <AgentConsent
          issuer="https://auth.example"
          interaction="decision-identity"
        />
      )
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
      fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
      fireEvent.click(
        await screen.findByRole('button', { name: 'Approve connection' })
      )
      expect(
        await screen.findByRole('button', { name: 'Sign in again' })
      ).toBeEnabled()
      expect(
        screen.queryByRole('button', { name: 'Approve connection' })
      ).not.toBeInTheDocument()
      expect(identity.getIdToken).not.toHaveBeenCalledWith(true)
      expect(request).toHaveBeenCalledTimes(3)
    }
  )

  it('recovers review failures by reloading CSRF while preserving the same access choices', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(consentDetails))
      .mockResolvedValueOnce(jsonResponse({ recovery: 'retry' }, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          ...consentDetails,
          csrf: 'new-csrf',
          journeys: [
            ...consentDetails.journeys,
            { id: 'draft-b', title: 'Draft B', canEdit: true }
          ]
        })
      )
      .mockResolvedValueOnce(jsonResponse(consentReview))
    vi.stubGlobal('fetch', request)
    render(
      <AgentConsent issuer="https://auth.example" interaction="review-retry" />
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('checkbox', { name: 'Draft A' })
    ).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Draft B' })).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    await screen.findByRole('button', { name: 'Approve connection' })
    expect(JSON.parse(request.mock.calls[3][1].body)).toEqual({
      csrf: 'new-csrf',
      journeyIds: ['draft-a'],
      mode: 'edit',
      duration: 'week'
    })
  })

  it.each([true, false])(
    'preserves View only through review recovery when editing is requested: %s',
    async (canRequestEdit) => {
      const details = { ...consentDetails, canRequestEdit }
      const request = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(details))
        .mockResolvedValueOnce(jsonResponse({ recovery: 'retry' }, 503))
        .mockResolvedValueOnce(jsonResponse({ ...details, csrf: 'new-csrf' }))
        .mockResolvedValueOnce(jsonResponse({ ...consentReview, mode: 'view' }))
      vi.stubGlobal('fetch', request)
      render(
        <AgentConsent issuer="https://auth.example" interaction="view-retry" />
      )
      const viewOnly = await screen.findByRole('radio', { name: 'View only' })
      if (canRequestEdit) fireEvent.click(viewOnly)
      expect(viewOnly).toBeChecked()
      fireEvent.click(screen.getByRole('checkbox', { name: 'Draft A' }))
      fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
      expect(
        await screen.findByRole('checkbox', { name: 'Draft A' })
      ).toBeChecked()
      expect(screen.getByRole('radio', { name: 'View only' })).toBeChecked()
      expect(
        screen.getByRole('radio', { name: 'View and edit drafts' })
      ).toHaveProperty('disabled', !canRequestEdit)
      fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
      await screen.findByRole('button', { name: 'Approve connection' })
      expect(JSON.parse(request.mock.calls[3][1].body)).toEqual({
        csrf: 'new-csrf',
        journeyIds: ['draft-a'],
        mode: 'view',
        duration: 'week'
      })
    }
  )

  it.each([
    { mode: 'view' },
    { journeyIds: ['draft-a', 'unselected'] },
    { duration: 'year' },
    { expiresAt: 'invalid' }
  ])('rejects an altered or malformed review response', async (alteration) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(consentDetails))
        .mockResolvedValueOnce(
          jsonResponse({ ...consentReview, ...alteration })
        )
    )
    render(
      <AgentConsent
        issuer="https://auth.example"
        interaction="altered-review"
      />
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    await screen.findByRole('alert')
    expect(
      screen.queryByRole('button', { name: 'Approve connection' })
    ).not.toBeInTheDocument()
  })

  it('rejects a different callback after recovering details', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(consentDetails))
      .mockResolvedValueOnce(jsonResponse({ recovery: 'retry' }, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          ...consentDetails,
          redirectUri: 'https://altered.example/callback'
        })
      )
    vi.stubGlobal('fetch', request)
    render(
      <AgentConsent
        issuer="https://auth.example"
        interaction="altered-callback"
      />
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(/no longer valid/)).toBeVisible()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('signs out and returns through sign-in using only the current local interaction', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ recovery: 'sign_in_required' }, 401)
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', request)
    render(
      <AgentConsent
        issuer="https://auth.example"
        interaction="safe_interaction"
      />
    )
    const button = await screen.findByRole('button', { name: 'Sign in again' })
    const assign = vi.fn()
    vi.stubGlobal(
      'window',
      new Proxy(window, {
        get: (target, property) =>
          property === 'location' ? { assign } : Reflect.get(target, property)
      })
    )
    fireEvent.click(button)
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        '/users/sign-in?redirect=%2Fagents%2Fconnect%3Finteraction%3Dsafe_interaction'
      )
    )
    expect(signOut).toHaveBeenCalled()
    expect(request.mock.calls[1][0]).toBe('/api/logout')
  })

  it.each([
    'https://external.example/return',
    'https://auth.example/auth/another-interaction',
    'https://auth.example/auth/current?redirect=https://external.example'
  ])('rejects an altered decision return address %s', async (redirectUrl) => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(consentDetails))
      .mockResolvedValueOnce(jsonResponse(consentReview))
      .mockResolvedValueOnce(jsonResponse({ redirectUrl }))
    vi.stubGlobal('fetch', request)
    const assign = vi.fn()
    vi.stubGlobal(
      'window',
      new Proxy(window, {
        get: (target, property) =>
          property === 'location' ? { assign } : Reflect.get(target, property)
      })
    )
    render(<AgentConsent issuer="https://auth.example" interaction="current" />)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Approve connection' })
    )
    expect(
      await screen.findByText(/result could not be confirmed/)
    ).toBeVisible()
    expect(assign).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(3)
  })

  it.each(['review', 'decision'])(
    'ignores a stale %s response after the account changes',
    async (step) => {
      let complete!: (response: Response) => void
      const request = vi.fn(async (url: string) => {
        if (url.endsWith('/details')) return jsonResponse(consentDetails)
        if (url.endsWith(`/${step}`))
          return new Promise<Response>((resolve) => {
            complete = resolve
          })
        return jsonResponse(consentReview)
      })
      vi.stubGlobal('fetch', request)
      const assign = vi.fn()
      vi.stubGlobal(
        'window',
        new Proxy(window, {
          get: (target, property) =>
            property === 'location' ? { assign } : Reflect.get(target, property)
        })
      )
      const view = render(
        <AgentConsent issuer="https://auth.example" interaction="old-account" />
      )
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
      fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
      if (step === 'decision')
        fireEvent.click(
          await screen.findByRole('button', { name: 'Approve connection' })
        )
      await waitFor(() => expect(complete).toBeDefined())
      identity.userId = 'bob'
      identity.firebaseId = 'bob'
      view.rerender(
        <AgentConsent issuer="https://auth.example" interaction="old-account" />
      )
      await screen.findByRole('checkbox', { name: 'Draft A' })
      await act(async () => {
        complete(
          jsonResponse(
            step === 'review'
              ? consentReview
              : { redirectUrl: 'https://auth.example/auth/old-account' }
          )
        )
      })
      expect(
        screen.queryByRole('button', { name: 'Approve connection' })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('checkbox', { name: 'Draft A' })
      ).not.toBeChecked()
      expect(assign).not.toHaveBeenCalled()
    }
  )

  it('keeps each consent step and the verified resume on the Admin origin', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(consentDetails))
      .mockResolvedValueOnce(jsonResponse(consentReview))
      .mockResolvedValueOnce(
        jsonResponse({ redirectUrl: 'https://auth.example/auth/current' })
      )
    vi.stubGlobal('fetch', request)
    const assign = vi.fn()
    vi.stubGlobal(
      'window',
      new Proxy(window, {
        get: (target, property) =>
          property === 'location' ? { assign } : Reflect.get(target, property)
      })
    )
    render(<AgentConsent issuer="https://auth.example" interaction="current" />)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Approve connection' })
    )
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('/api/agent-oauth/auth/current')
    )
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      '/api/agent-oauth/interaction/current/details',
      '/api/agent-oauth/interaction/current/review',
      '/api/agent-oauth/interaction/current/decision'
    ])
    expect(
      request.mock.calls.every(([, init]) => init.credentials === 'same-origin')
    ).toBe(true)
  })

  it('waits for Firebase client-session hydration before requesting consent details', async () => {
    let resolve!: () => void
    authStateReady.mockReturnValueOnce(
      new Promise<void>((ready) => {
        resolve = ready
      })
    )
    const fetchDetails = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            clientName: 'Synthetic agent',
            clientId: 'client-a',
            redirectUri: 'https://client.example/callback',
            csrf: 'synthetic-csrf',
            canRequestEdit: true,
            journeys: [{ id: 'draft-a', title: 'Draft A', canEdit: true }]
          })
        )
    )
    vi.stubGlobal('fetch', fetchDetails)
    render(
      <AgentConsent issuer="https://auth.example" interaction="hydrating" />
    )
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchDetails).not.toHaveBeenCalled()
    await act(async () => {
      resolve()
    })
    expect(await screen.findByText('Draft A')).toBeVisible()
  })

  it('defaults to a week, reviews selected journeys and displays the exact server expiry before approval', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push({
          url,
          body: JSON.parse(init.body as string) as Record<string, unknown>
        })
        return new Response(
          JSON.stringify(
            url.endsWith('/details')
              ? {
                  clientName: 'Synthetic agent',
                  clientId: 'client-a',
                  redirectUri: 'https://client.example/callback',
                  csrf: 'synthetic-csrf',
                  canRequestEdit: true,
                  journeys: [
                    { id: 'draft-a', title: 'Draft A', canEdit: true },
                    { id: 'draft-b', title: 'Draft B', canEdit: true }
                  ]
                }
              : {
                  reviewToken: 'server-review',
                  expiresAt: '2027-01-31T14:15:16.000Z',
                  mode: 'edit',
                  duration: 'week',
                  journeyIds: ['draft-a']
                }
          ),
          { status: 200 }
        )
      })
    )
    render(
      <AgentConsent issuer="https://auth.example" interaction="interaction-a" />
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    expect(
      screen.getByRole('combobox', { name: 'Connection duration' })
    ).toHaveTextContent('One week')
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    expectConsentDeadline(
      await screen.findByText(/Access expires at/),
      consentReview.expiresAt
    )
    expect(
      screen.getByRole('button', { name: 'Approve connection' })
    ).toBeEnabled()
    expect(requests[1].body).toEqual({
      csrf: 'synthetic-csrf',
      journeyIds: ['draft-a'],
      mode: 'edit',
      duration: 'week'
    })
    expect(requests).toHaveLength(2)
  })

  it('reviews the connection duration selected with the keyboard', async () => {
    const user = userEvent.setup()
    const request = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(consentDetails))
      .mockResolvedValueOnce(
        jsonResponse({ ...consentReview, duration: 'month' })
      )
    vi.stubGlobal('fetch', request)
    render(
      <AgentConsent issuer="https://auth.example" interaction="keyboard" />
    )
    await user.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    const duration = screen.getByRole('combobox', {
      name: 'Connection duration'
    })
    act(() => duration.focus())
    expect(duration).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(
      await screen.findByRole('option', { name: 'One week', selected: true })
    ).toHaveFocus()
    await user.keyboard('{ArrowDown}{Enter}')
    expect(duration).toHaveTextContent('One month')
    expect(duration).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Review connection' }))
    expect(
      await screen.findByRole('button', { name: 'Approve connection' })
    ).toBeEnabled()
    expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
      journeyIds: ['draft-a'],
      duration: 'month'
    })
  })

  it('offers only View only when authorization requested read access', async () => {
    const requests: Array<Record<string, unknown>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push(
          JSON.parse(init.body as string) as Record<string, unknown>
        )
        return Response.json(
          url.endsWith('/details')
            ? {
                clientName: 'Read agent',
                clientId: 'client-a',
                redirectUri: 'https://client.example/callback',
                csrf: 'synthetic-csrf',
                canRequestEdit: false,
                journeys: [{ id: 'draft-a', title: 'Draft A', canEdit: true }]
              }
            : {
                reviewToken: 'server-review',
                expiresAt: '2027-01-31T14:15:16.000Z',
                mode: 'view',
                duration: 'week',
                journeyIds: ['draft-a']
              }
        )
      })
    )
    render(
      <AgentConsent issuer="https://auth.example" interaction="read-only" />
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    expect(screen.getByRole('radio', { name: 'View only' })).toBeChecked()
    expect(
      screen.getByRole('radio', { name: 'View and edit drafts' })
    ).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    await screen.findByRole('button', { name: 'Approve connection' })
    expect(requests[1].mode).toBe('view')
  })

  it('does not offer approval when the server rejects consent review', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(
            JSON.stringify(
              url.endsWith('/details')
                ? {
                    clientName: 'Synthetic agent',
                    clientId: 'client-a',
                    redirectUri: 'https://client.example/callback',
                    csrf: 'synthetic-csrf',
                    canRequestEdit: true,
                    journeys: [
                      { id: 'draft-a', title: 'Draft A', canEdit: true }
                    ]
                  }
                : { error: 'request_denied' }
            ),
            { status: url.endsWith('/details') ? 200 : 403 }
          )
      )
    )
    render(
      <AgentConsent issuer="https://auth.example" interaction="interaction-b" />
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Draft A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    await waitFor(() => expect(screen.getByRole('alert')).toBeVisible())
    expect(
      screen.queryByRole('button', { name: 'Approve connection' })
    ).not.toBeInTheDocument()
  })

  it('reconnects a renewed identity without allowing its access or expiry to change', async () => {
    const requests: Array<Record<string, unknown>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push(
          JSON.parse(init.body as string) as Record<string, unknown>
        )
        return new Response(
          JSON.stringify(
            url.endsWith('/details')
              ? {
                  clientName: 'Agent',
                  clientId: 'client-a',
                  redirectUri: 'https://client.example/callback',
                  csrf: 'csrf',
                  canRequestEdit: true,
                  journeys: [
                    { id: 'draft-a', title: 'Draft A', canEdit: true }
                  ],
                  reconnectableConnections: [
                    {
                      id: 'renewed-connection',
                      version: 4,
                      journeyIds: ['draft-a'],
                      mode: 'view',
                      expiresAt: '2027-01-01T00:00:00.000Z'
                    }
                  ]
                }
              : {
                  reviewToken: 'review',
                  reconnect: Boolean(requests.at(-1)?.connectionId),
                  expiresAt: '2027-01-01T00:00:00.000Z',
                  mode: 'view',
                  duration: 'week',
                  journeyIds: ['draft-a']
                }
          )
        )
      })
    )
    render(
      <AgentConsent issuer="https://auth.example" interaction="reconnect" />
    )
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Reconnect connection renewed-connection'
      })
    )
    expect(screen.getByRole('checkbox', { name: 'Draft A' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Draft A' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'View only' })).toBeChecked()
    expect(
      screen.getByRole('combobox', { name: 'Connection duration' })
    ).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    expectConsentDeadline(
      await screen.findByText(/Access expires at/),
      '2027-01-01T00:00:00.000Z'
    )
    expect(requests[1]).toMatchObject({
      connectionId: 'renewed-connection',
      expectedVersion: 4,
      journeyIds: ['draft-a'],
      mode: 'view'
    })
    fireEvent.click(screen.getByRole('button', { name: 'Change selection' }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Create a separate connection' })
    )
    expect(screen.getByRole('checkbox', { name: 'Draft A' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'Draft A' })).not.toBeChecked()
    expect(
      screen.getByRole('combobox', { name: 'Connection duration' })
    ).not.toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.getByRole('button', { name: 'Review connection' })
    ).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Draft A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review connection' }))
    await screen.findByRole('button', { name: 'Approve connection' })
    expect(requests[2]).not.toHaveProperty('connectionId')
    expect(requests[2]).not.toHaveProperty('expectedVersion')
  })
})
