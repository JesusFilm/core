import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import {
  JOURNEY_AI_EDITING,
  JOURNEY_AI_EDITING_SET,
  JourneyAiEditing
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
    const enabled = {
      ...state,
      enabled: true,
      generation: '1',
      revision: '8',
      status: 'ON'
    }
    render(
      <MockedProvider
        mocks={[
          query(),
          {
            request: { query: JOURNEY_AI_EDITING_SET, variables },
            delay: 80,
            result: { data: { journeyAiEditingSet: enabled } }
          },
          query(enabled)
        ]}
      >
        <JourneyAiEditing journeyId="journey" />
      </MockedProvider>
    )
    const control = screen.getByRole('switch', { name: 'Allow AI editing' })
    await waitFor(() => expect(control).toBeEnabled())
    expect(control).not.toBeChecked()
    fireEvent.click(control)
    expect(control).not.toBeChecked()
    expect(screen.getByRole('status')).toHaveTextContent('Pending')
    await waitFor(() => expect(control).toBeChecked())
    expect(screen.getByRole('status')).toHaveTextContent('On')
    expect(
      screen.getByText(/Turning this off does not unpublish/)
    ).toBeVisible()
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
    fireEvent.click(screen.getByRole('button', { name: 'Retry request' }))
    await waitFor(() => expect(retry).toHaveBeenCalledOnce())
    expect(screen.getByRole('switch')).not.toBeChecked()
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
    expect(screen.getByRole('switch')).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Setting unavailable')
  })
})
