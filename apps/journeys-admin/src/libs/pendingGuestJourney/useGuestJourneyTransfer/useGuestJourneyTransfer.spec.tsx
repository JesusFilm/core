import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { renderHook, waitFor } from '@testing-library/react'
import { ReactNode } from 'react'

import { useAuth } from '../../auth'
import {
  getPendingGuestJourney,
  setPendingGuestJourney
} from '../pendingGuestJourney'

import {
  JOURNEY_TRANSFER_FROM_ANONYMOUS,
  useGuestJourneyTransfer
} from './useGuestJourneyTransfer'

vi.mock('../../auth', () => ({ useAuth: vi.fn() }))

function signIn(isAnonymous: boolean | null): void {
  vi.mocked(useAuth).mockReturnValue({
    user: isAnonymous == null ? null : { id: 'userId', isAnonymous }
  } as unknown as ReturnType<typeof useAuth>)
}

const request = {
  query: JOURNEY_TRANSFER_FROM_ANONYMOUS,
  variables: { journeyId: 'journeyId', guestToken: 'guest-token' }
}

function transferMock() {
  return {
    request,
    result: vi.fn(() => ({
      data: {
        journeyTransferFromAnonymous: { __typename: 'Journey', id: 'journeyId' }
      }
    }))
  }
}

function renderTransfer(mock: MockLink.MockedResponse = transferMock()) {
  return renderHook(() => useGuestJourneyTransfer('journeyId'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MockedProvider mocks={[mock]}>{children}</MockedProvider>
    )
  })
}

function storePendingJourney(journeyId = 'journeyId'): void {
  sessionStorage.setItem(
    'pendingGuestJourney',
    JSON.stringify({ journeyId, guestToken: 'guest-token' })
  )
}

describe('useGuestJourneyTransfer', () => {
  beforeEach(() => {
    sessionStorage.clear()
    signIn(false)
  })

  it('is ready straight away without a pending journey', () => {
    expect(renderTransfer().result.current).toBe(true)
  })

  it('is ready straight away when another journey is pending', () => {
    storePendingJourney('otherId')
    expect(renderTransfer().result.current).toBe(true)
    expect(getPendingGuestJourney()?.journeyId).toBe('otherId')
  })

  it.each([
    ['a signed-out visitor', null],
    ['a guest', true]
  ])('leaves the journey pending for %s', (_visitor, isAnonymous) => {
    signIn(isAnonymous)
    setPendingGuestJourney('journeyId', null)

    expect(renderTransfer().result.current).toBe(true)
    expect(getPendingGuestJourney()?.journeyId).toBe('journeyId')
  })

  it('is ready only after the journey has been transferred', async () => {
    storePendingJourney()
    const mock = transferMock()
    const { result } = renderTransfer(mock)

    expect(result.current).toBe(false)
    await waitFor(() => expect(result.current).toBe(true))
    expect(mock.result).toHaveBeenCalledTimes(1)
    expect(getPendingGuestJourney()).toBeNull()
  })

  it('is ready and keeps the journey pending when the transfer fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    storePendingJourney()
    const { result } = renderTransfer({ request, error: new Error('failed') })

    expect(result.current).toBe(false)
    await waitFor(() => expect(result.current).toBe(true))
    expect(getPendingGuestJourney()?.journeyId).toBe('journeyId')
  })
})
