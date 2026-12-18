import { type MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { render, screen, waitFor } from '@testing-library/react'
import { GraphQLError } from 'graphql'
import { NextRouter, useRouter } from 'next/router'
import { ReactElement } from 'react'
import { type Mock, type MockedFunction } from 'vitest'

import { useTeam } from '@core/journeys/ui/TeamProvider'
import { defaultJourney } from '@core/journeys/ui/TemplateView/data'
import { useFlags } from '@core/shared/ui/FlagsProvider'

import {
  GET_ADMIN_JOURNEY,
  USER_JOURNEY_OPEN
} from '../../../../pages/journeys/[journeyId]'
import { checkConditionalRedirect } from '../../../libs/checkConditionalRedirect'
import { useClassicAuth } from '../libs/useClassicAuth'
import { useClassicFlags } from '../libs/useClassicFlags'
import { useClassicTranslations } from '../libs/useClassicTranslations'

import { ClassicJourneyPage } from './ClassicJourneyPage'

vi.mock('next/router', () => ({
  __esModule: true,
  useRouter: vi.fn()
}))

vi.mock('../libs/useClassicAuth', () => ({ useClassicAuth: vi.fn() }))
vi.mock('../libs/useClassicFlags', () => ({ useClassicFlags: vi.fn() }))
vi.mock('../libs/useClassicTranslations', () => ({
  useClassicTranslations: vi.fn()
}))
vi.mock('../../../libs/checkConditionalRedirect', () => ({
  checkConditionalRedirect: vi.fn()
}))
vi.mock('@core/journeys/ui/TeamProvider', () => ({ useTeam: vi.fn() }))
vi.mock('@core/journeys/ui/algolia/InstantSearchProvider', () => ({
  useInstantSearchClient: vi.fn()
}))
vi.mock('react-instantsearch', () => ({
  InstantSearch: ({ children }: { children: ReactElement }) => children,
  Configure: () => null
}))
vi.mock('../../AccessDenied', () => ({
  AccessDenied: () => <div data-testid="AccessDenied" />
}))
vi.mock('../ClassicEditor', () => ({
  ClassicEditor: function MockClassicEditor({
    journey
  }: {
    journey: { title: string }
  }): ReactElement {
    const flags = useFlags()
    return (
      <div data-testid="ClassicEditor">
        {journey.title}:{JSON.stringify(flags)}
      </div>
    )
  }
}))

const mockUseRouter = useRouter as MockedFunction<typeof useRouter>
const mockUseClassicAuth = useClassicAuth as unknown as Mock
const mockUseClassicFlags = useClassicFlags as unknown as Mock
const mockUseClassicTranslations = useClassicTranslations as unknown as Mock
const mockCheckConditionalRedirect = checkConditionalRedirect as unknown as Mock
const mockUseTeam = useTeam as unknown as Mock

const user = {
  id: 'userId',
  uid: 'userId',
  email: 'amin@example.com',
  displayName: 'Amin One',
  photoURL: null,
  phoneNumber: null,
  emailVerified: true,
  token: '',
  isAnonymous: false,
  providerId: 'firebase'
}

const journey = { ...defaultJourney, id: 'journeyId', title: 'My journey' }

function journeyMock(
  result: MockLink.MockedResponse['result']
): MockLink.MockedResponse {
  return {
    request: { query: GET_ADMIN_JOURNEY, variables: { id: 'journeyId' } },
    result
  }
}

function journeyErrorMock(code: string): MockLink.MockedResponse {
  return journeyMock({
    errors: [new GraphQLError(code, { extensions: { code } })]
  })
}

describe('ClassicJourneyPage', () => {
  const replace = vi.fn()
  const refetchTeam = vi.fn()
  const userJourneyOpenResult = vi.fn(() => ({
    data: { userJourneyOpen: { __typename: 'UserJourney', id: 'ujId' } }
  }))
  const userJourneyOpenMock: MockLink.MockedResponse = {
    request: { query: USER_JOURNEY_OPEN, variables: { id: 'journeyId' } },
    result: userJourneyOpenResult
  }

  function mockRouter(overrides: Partial<NextRouter> = {}): void {
    mockUseRouter.mockReturnValue({
      isReady: true,
      query: { journeyId: 'journeyId' },
      asPath: '/classic/journeys/journeyId',
      locale: 'en',
      replace,
      ...overrides
    } as unknown as NextRouter)
  }

  function renderPage(mocks: MockLink.MockedResponse[]): void {
    render(
      <MockedProvider mocks={mocks}>
        <ClassicJourneyPage />
      </MockedProvider>
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockRouter()
    mockUseClassicAuth.mockReturnValue({ authReady: true, user })
    mockUseClassicFlags.mockReturnValue({
      flags: { editorAnalytics: true },
      flagsReady: true
    })
    mockUseClassicTranslations.mockReturnValue(true)
    mockCheckConditionalRedirect.mockResolvedValue(undefined)
    refetchTeam.mockResolvedValue(undefined)
    mockUseTeam.mockReturnValue({ refetch: refetchTeam })
  })

  it('shows the editor with page-level flags for a journey the user can edit', async () => {
    renderPage([journeyMock({ data: { journey } }), userJourneyOpenMock])

    expect(screen.getByTestId('ClassicLoading')).toBeInTheDocument()
    expect(await screen.findByTestId('ClassicEditor')).toHaveTextContent(
      'My journey:{"editorAnalytics":true}'
    )
    expect(mockUseClassicFlags).toHaveBeenCalledWith('userId')
    expect(replace).not.toHaveBeenCalled()
  })

  it('refetches the active team and marks the journey opened', async () => {
    renderPage([journeyMock({ data: { journey } }), userJourneyOpenMock])

    await screen.findByTestId('ClassicEditor')
    expect(refetchTeam).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(userJourneyOpenResult).toHaveBeenCalledTimes(1))
  })

  it('waits for the router and the session before querying', () => {
    mockRouter({ isReady: false, query: {} })
    mockUseClassicAuth.mockReturnValue({ authReady: false, user: null })

    renderPage([])

    expect(screen.getByTestId('ClassicLoading')).toBeInTheDocument()
    expect(mockCheckConditionalRedirect).not.toHaveBeenCalled()
    expect(refetchTeam).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('redirects to sign in when there is no session', async () => {
    mockUseClassicAuth.mockReturnValue({ authReady: true, user: null })

    renderPage([])

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        '/users/sign-in?redirect=%2Fclassic%2Fjourneys%2FjourneyId'
      )
    )
  })

  it('shows access denied for a journey the user cannot view', async () => {
    renderPage([journeyErrorMock('FORBIDDEN')])

    expect(await screen.findByTestId('AccessDenied')).toBeInTheDocument()
    expect(screen.queryByTestId('ClassicEditor')).not.toBeInTheDocument()
    expect(replace).not.toHaveBeenCalled()
  })

  it('redirects home when the journey does not exist', async () => {
    renderPage([journeyErrorMock('NOT_FOUND')])

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
    expect(screen.queryByTestId('ClassicEditor')).not.toBeInTheDocument()
  })

  it('redirects a template to the publisher without opening the editor', async () => {
    renderPage([
      journeyMock({ data: { journey: { ...journey, template: true } } })
    ])

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/publisher/journeyId')
    )
    expect(screen.queryByTestId('ClassicEditor')).not.toBeInTheDocument()
    expect(userJourneyOpenResult).not.toHaveBeenCalled()
  })

  it('follows a conditional redirect instead of opening the editor', async () => {
    mockCheckConditionalRedirect.mockResolvedValue({
      destination: '/users/verify?redirect=%2Fclassic%2Fjourneys%2FjourneyId',
      permanent: false
    })

    renderPage([journeyMock({ data: { journey } }), userJourneyOpenMock])

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        '/users/verify?redirect=%2Fclassic%2Fjourneys%2FjourneyId'
      )
    )
    expect(mockCheckConditionalRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ resolvedUrl: '/classic/journeys/journeyId' })
    )
    expect(screen.queryByTestId('ClassicEditor')).not.toBeInTheDocument()
  })

  it('still opens the editor when the conditional redirect check fails', async () => {
    mockCheckConditionalRedirect.mockRejectedValue(new Error('offline'))

    renderPage([journeyMock({ data: { journey } }), userJourneyOpenMock])

    expect(await screen.findByTestId('ClassicEditor')).toBeInTheDocument()
  })

  it('shows an error when the journey fails to load', async () => {
    renderPage([{ ...journeyMock(undefined), error: new Error('network') }])

    expect(await screen.findByTestId('ClassicLoadError')).toBeInTheDocument()
  })
})
