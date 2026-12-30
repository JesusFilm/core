import { ApolloLink } from '@apollo/client'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { render, screen, waitFor } from '@testing-library/react'
import { GraphQLError } from 'graphql'
import { GetServerSidePropsContext } from 'next'
import { NextRouter, useRouter } from 'next/router'

import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { journey } from '@core/journeys/ui/JourneyProvider/JourneyProvider.mock'
import { GET_JOURNEY } from '@core/journeys/ui/useJourneyQuery'

import { IdType } from '../../../../__generated__/globalTypes'
import CustomizePage, {
  getServerSideProps
} from '../../../../pages/templates/[journeyId]/customize'
import { useAuth } from '../../../libs/auth'
import { initAndAuthApp } from '../../../libs/initAndAuthApp'
import { JOURNEY_TRANSFER_FROM_ANONYMOUS } from '../../../libs/pendingGuestJourney/useGuestJourneyTransfer'

vi.mock('next/router', () => ({ useRouter: vi.fn() }))
vi.mock('../../../libs/auth', () => ({ useAuth: vi.fn() }))
vi.mock('../../../libs/auth/getAuthTokens', () => ({
  getAuthTokens: vi.fn().mockResolvedValue(null),
  redirectToLogin: vi.fn(),
  toUser: vi.fn()
}))
vi.mock('../../../libs/initAndAuthApp', () => ({ initAndAuthApp: vi.fn() }))
vi.mock('../../PageWrapper', () => ({
  PageWrapper: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../GuestCustomizeHeader', () => ({ GuestCustomizeHeader: () => null }))
vi.mock('../MultiStepForm', () => ({
  MultiStepForm: function MockMultiStepForm() {
    return <div>{useJourney().journey?.title}</div>
  }
}))

const notFound = {
  errors: [new GraphQLError('journey not found')]
}

describe('customize page', () => {
  const replace = vi.fn()
  const requests: string[] = []

  const transferMock: MockLink.MockedResponse = {
    request: {
      query: JOURNEY_TRANSFER_FROM_ANONYMOUS,
      variables: { journeyId: 'journeyId', guestToken: 'guest-token' }
    },
    result: () => {
      requests.push('transfer')
      return {
        data: {
          journeyTransferFromAnonymous: {
            __typename: 'Journey',
            id: 'journeyId'
          }
        }
      }
    }
  }

  function journeyMock(result: ApolloLink.Result): MockLink.MockedResponse {
    return {
      request: {
        query: GET_JOURNEY,
        variables: {
          id: 'journeyId',
          idType: IdType.databaseId,
          options: { skipRoutingFilter: true }
        }
      },
      result: () => {
        requests.push('journey')
        return result
      }
    }
  }

  function renderPage(mocks: MockLink.MockedResponse[]): void {
    render(
      <MockedProvider mocks={mocks}>
        <CustomizePage />
      </MockedProvider>
    )
  }

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    sessionStorage.clear()
    requests.length = 0
    replace.mockReset()
    vi.mocked(useRouter).mockReturnValue({
      query: { journeyId: 'journeyId' },
      replace
    } as unknown as NextRouter)
    vi.mocked(useAuth).mockReturnValue({
      user: { id: 'userId', email: 'user@example.com', isAnonymous: false }
    } as unknown as ReturnType<typeof useAuth>)
  })

  it('loads the journey in the browser', async () => {
    renderPage([journeyMock({ data: { journey } })])

    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(await screen.findByText(journey.title)).toBeInTheDocument()
    expect(requests).toEqual(['journey'])
  })

  it('takes over the pending journey before loading it', async () => {
    sessionStorage.setItem(
      'pendingGuestJourney',
      JSON.stringify({ journeyId: 'journeyId', guestToken: 'guest-token' })
    )

    renderPage([transferMock, journeyMock({ data: { journey } })])

    expect(await screen.findByText(journey.title)).toBeInTheDocument()
    expect(requests).toEqual(['transfer', 'journey'])
  })

  it('returns to the templates when the journey is not found', async () => {
    renderPage([journeyMock(notFound)])

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/templates?error=journeyNotFound')
    )
  })

  it('shows an error when the journey cannot be loaded', async () => {
    renderPage([journeyMock({ errors: [new GraphQLError('unavailable')] })])

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong'
    )
    expect(replace).not.toHaveBeenCalled()
  })

  describe('getServerSideProps', () => {
    const ctx = {
      params: { journeyId: 'journeyId' },
      query: {},
      resolvedUrl: '/templates/journeyId/customize'
    } as unknown as GetServerSidePropsContext

    function mockJourneyError(message: string): void {
      vi.mocked(initAndAuthApp).mockResolvedValue({
        apolloClient: {
          query: vi.fn().mockRejectedValue(new Error(message)),
          cache: { extract: () => ({}) }
        },
        flags: { templateCustomizationGuestFlow: true },
        translations: {}
      } as unknown as Awaited<ReturnType<typeof initAndAuthApp>>)
    }

    it('renders the page when the server cannot find the journey', async () => {
      mockJourneyError('journey not found')

      expect(await getServerSideProps(ctx)).toMatchObject({
        props: { initialApolloState: {} }
      })
    })

    it('throws any other error', async () => {
      mockJourneyError('unavailable')

      await expect(getServerSideProps(ctx)).rejects.toThrow('unavailable')
    })
  })
})
