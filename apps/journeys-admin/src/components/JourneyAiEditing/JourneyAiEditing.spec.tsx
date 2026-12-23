import { MockedProvider } from '@apollo/client/testing/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'

import {
  JOURNEY_AI_EDITING,
  JOURNEY_AI_EDITING_SET,
  JourneyAiEditing,
  JourneyAiEditingSave
} from './JourneyAiEditing'

const flags = vi.hoisted((): { nextstepsMcp?: boolean } => ({
  nextstepsMcp: true
}))
vi.mock('@core/shared/ui/FlagsProvider', () => ({ useFlags: () => flags }))
const state = {
  __typename: 'JourneyAiEditingState' as const,
  journeyId: 'journey',
  enabled: false,
  generation: '0',
  revision: '7',
  status: 'OFF',
  changeId: null
}
const query = (value = state) => ({
  request: { query: JOURNEY_AI_EDITING, variables: { id: 'journey' } },
  result: { data: { journeyAiEditing: value } }
})
const requestId = 'e7a75088-6d93-4188-9250-513483022d1e'
vi.mock('uuid', () => ({ v4: () => 'e7a75088-6d93-4188-9250-513483022d1e' }))
const variables = {
  id: 'journey',
  enabled: true,
  expectedRevision: '7',
  expectedGeneration: '0',
  requestId
}

describe('JourneyAiEditing', () => {
  beforeEach(() => {
    flags.nextstepsMcp = true
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows loading instead of an Off switch until the saved value is known', async () => {
    vi.useFakeTimers()
    render(
      <MockedProvider
        mocks={[
          { ...query({ ...state, enabled: true, status: 'ON' }), delay: 80 }
        ]}
      >
        <JourneyAiEditing journeyId="journey" />
      </MockedProvider>
    )
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByText('Off')).not.toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(80)
    })
    expect(screen.getByRole('switch')).toBeChecked()
    expect(screen.getByRole('status')).toHaveTextContent('On')
  })

  it.each([false, undefined])(
    'hides onboarding when the flag is %s',
    (flag) => {
      flags.nextstepsMcp = flag
      render(
        <MockedProvider>
          <JourneyAiEditing journeyId="journey" />
        </MockedProvider>
      )
      expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    }
  )

  it('offers the provisional editing prompt only after AI editing is enabled', async () => {
    render(
      <MockedProvider
        mocks={[query({ ...state, enabled: true, status: 'ON' })]}
      >
        <JourneyAiEditing journeyId="journey" journeyTitle="My journey" />
      </MockedProvider>
    )
    expect(
      await screen.findByText(
        'Use NextSteps MCP to open `My journey`. Summarize its current flow and suggest one concrete change based on my goal. Wait for me to choose a change before saving it.'
      )
    ).toBeVisible()
  })

  it('shows authoritative Off and waits for server confirmation before showing On', async () => {
    vi.useFakeTimers()
    const enabled = {
      ...state,
      enabled: true,
      generation: '1',
      revision: '8',
      status: 'ON'
    }
    const save = vi.fn(() => ({ data: { journeyAiEditingSet: enabled } }))
    render(
      <MockedProvider
        mocks={[
          { ...query(), delay: 0 },
          {
            request: { query: JOURNEY_AI_EDITING_SET, variables },
            delay: 80,
            result: save
          },
          { ...query(enabled), delay: 80 }
        ]}
      >
        <JourneyAiEditing journeyId="journey" />
      </MockedProvider>
    )
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const control = screen.getByRole('switch', { name: 'Allow AI editing' })
    expect(control).toBeEnabled()
    expect(control).not.toBeChecked()
    fireEvent.click(control)
    expect(control).toBeDisabled()
    expect(control).not.toBeChecked()
    fireEvent.click(control)
    expect(screen.getByRole('status')).toHaveTextContent('Pending')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(80)
    })
    expect(save).toHaveBeenCalledOnce()
    expect(control).toBeDisabled()
    expect(control).not.toBeChecked()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(80)
    })
    expect(control).toBeChecked()
    expect(control).toBeEnabled()
    expect(save).toHaveBeenCalledOnce()
    expect(screen.getByRole('status')).toHaveTextContent('On')
    expect(
      screen.getByText(/Turning this off does not unpublish/)
    ).toBeVisible()
  })

  it('keeps the confirmed switch steady during polls and applies a newer result', async () => {
    vi.useFakeTimers()
    const enabled = { ...state, enabled: true, status: 'ON' }
    const pollStarted = vi.fn(() => 500)
    const pollResult = vi.fn(() => ({ data: { journeyAiEditing: enabled } }))
    try {
      render(
        <MockedProvider
          mocks={[
            { ...query(enabled), delay: 0 },
            {
              request: query().request,
              delay: pollStarted,
              result: pollResult
            },
            {
              ...query({ ...state, generation: '1', revision: '8' }),
              delay: 0
            }
          ]}
        >
          <JourneyAiEditing journeyId="journey" />
        </MockedProvider>
      )
      expect(screen.queryByRole('switch')).not.toBeInTheDocument()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      const control = screen.getByRole('switch', { name: 'Allow AI editing' })
      expect(control).toBeChecked()
      expect(control).toBeEnabled()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000)
      })
      expect(pollStarted).toHaveBeenCalledOnce()
      expect(pollResult).not.toHaveBeenCalled()
      expect(screen.getByRole('switch')).toBe(control)
      expect(control).toBeChecked()
      expect(control).toBeEnabled()
      expect(screen.getByRole('status')).toHaveTextContent('On')

      await act(async () => {
        await vi.advanceTimersByTimeAsync(500)
      })
      expect(pollResult).toHaveBeenCalledOnce()
      expect(screen.getByRole('switch')).toBe(control)
      expect(control).toBeChecked()
      expect(control).toBeEnabled()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3001)
      })
      expect(screen.getByRole('switch')).toBe(control)
      expect(control).not.toBeChecked()
      expect(control).toBeEnabled()
      expect(screen.getByRole('status')).toHaveTextContent('Off')
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows Pending and disables changes until the server reports settlement', async () => {
    render(
      <MockedProvider mocks={[query({ ...state, status: 'PENDING' })]}>
        <JourneyAiEditing journeyId="journey" />
      </MockedProvider>
    )
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Pending')
    )
    expect(screen.getByRole('switch')).toBeDisabled()
  })

  it.each(['reverted', 'satisfied'] as const)(
    'retires a %s draft before later polls change the saved setting',
    async (draft) => {
      vi.useFakeTimers()
      const deferredSaveRef = createRef<JourneyAiEditingSave>()
      const onDirtyChange = vi.fn()
      const polledEnabled = {
        ...state,
        enabled: true,
        generation: '1',
        revision: '8',
        status: 'ON'
      }
      render(
        <MockedProvider
          mocks={[
            { ...query(), delay: 0 },
            { ...query(polledEnabled), delay: 0 },
            { ...query({ ...state, generation: '2', revision: '9' }), delay: 0 }
          ]}
        >
          <JourneyAiEditing
            journeyId="journey"
            deferredSaveRef={deferredSaveRef}
            onDirtyChange={onDirtyChange}
          />
        </MockedProvider>
      )
      await act(async () => vi.advanceTimersByTimeAsync(0))
      fireEvent.click(screen.getByRole('switch'))
      expect(onDirtyChange).toHaveBeenLastCalledWith(true)
      if (draft === 'reverted') {
        fireEvent.click(screen.getByRole('switch'))
        expect(onDirtyChange).toHaveBeenLastCalledWith(false)
      }
      await act(async () => vi.advanceTimersByTimeAsync(3001))
      expect(screen.getByRole('switch')).toBeChecked()
      expect(onDirtyChange).toHaveBeenLastCalledWith(false)
      if (draft === 'satisfied') {
        await act(async () => vi.advanceTimersByTimeAsync(3001))
        expect(screen.getByRole('switch')).not.toBeChecked()
        expect(onDirtyChange).toHaveBeenLastCalledWith(false)
      }
      await act(async () => {
        expect(await deferredSaveRef.current?.save()).toBe(true)
      })
    }
  )

  it('retains the same intent after a missing response and retries without optimistic enablement', async () => {
    const retry = vi.fn(() => ({ data: { journeyAiEditingSet: state } }))
    render(
      <MockedProvider
        mocks={[
          query(),
          {
            request: { query: JOURNEY_AI_EDITING_SET, variables },
            error: new Error('authority unavailable')
          },
          query(),
          {
            request: { query: JOURNEY_AI_EDITING_SET, variables },
            result: retry
          },
          query()
        ]}
      >
        <JourneyAiEditing journeyId="journey" />
      </MockedProvider>
    )
    await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled())
    fireEvent.click(screen.getByRole('switch'))
    await screen.findByText(
      'The setting could not be confirmed. Refresh or retry the request.'
    )
    expect(screen.getByRole('switch')).not.toBeChecked()
    const retryButton = screen.getByRole('button', { name: 'Retry request' })
    await waitFor(() => expect(retryButton).toBeEnabled())
    fireEvent.click(retryButton)
    await waitFor(() => expect(retry).toHaveBeenCalledOnce())
    expect(screen.getByRole('switch')).not.toBeChecked()
  })

  it('retries an uncertain deferred request even when a refresh matches the draft', async () => {
    const deferredSaveRef = createRef<JourneyAiEditingSave>()
    const enabled = {
      ...state,
      enabled: true,
      generation: '1',
      revision: '8',
      status: 'ON'
    }
    const retry = vi.fn(() => ({ data: { journeyAiEditingSet: enabled } }))
    render(
      <MockedProvider
        mocks={[
          { ...query(), delay: 0 },
          { ...query(), delay: 0 },
          {
            request: { query: JOURNEY_AI_EDITING_SET, variables },
            error: new Error('response lost'),
            delay: 0
          },
          { ...query(enabled), delay: 0 },
          {
            request: { query: JOURNEY_AI_EDITING_SET, variables },
            result: retry,
            delay: 0
          },
          { ...query(enabled), delay: 0 }
        ]}
      >
        <JourneyAiEditing
          journeyId="journey"
          deferredSaveRef={deferredSaveRef}
        />
      </MockedProvider>
    )
    fireEvent.click(await screen.findByRole('switch'))
    await act(async () => {
      expect(await deferredSaveRef.current?.save()).toBe(false)
    })
    expect(screen.getByRole('switch')).toBeChecked()
    expect(screen.getByRole('switch')).toBeDisabled()
    await act(async () => {
      expect(await deferredSaveRef.current?.save()).toBe(true)
    })
    expect(retry).toHaveBeenCalledOnce()
  })

  it('asks the editor to review a conflict and refreshes current state', async () => {
    render(
      <MockedProvider
        mocks={[
          query(),
          {
            request: { query: JOURNEY_AI_EDITING_SET, variables },
            result: {
              data: { journeyAiEditingSet: { ...state, status: 'CONFLICT' } }
            }
          },
          query()
        ]}
      >
        <JourneyAiEditing journeyId="journey" />
      </MockedProvider>
    )
    await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled())
    fireEvent.click(screen.getByRole('switch'))
    await screen.findByText(
      'The journey changed. Review the current setting and try again.'
    )
    await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled())
    expect(screen.getByRole('switch')).not.toBeChecked()
  })

  it('keeps the control unavailable when authority or current rights cannot be read', async () => {
    render(
      <MockedProvider
        mocks={[{ request: query().request, error: new Error('denied') }]}
      >
        <JourneyAiEditing journeyId="journey" />
      </MockedProvider>
    )
    await screen.findByText('The setting is unavailable. Refresh to try again.')
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Setting unavailable')
  })
})
