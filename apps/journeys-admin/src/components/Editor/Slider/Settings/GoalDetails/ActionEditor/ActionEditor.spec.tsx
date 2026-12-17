import { ApolloLink } from '@apollo/client'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, waitFor } from '@testing-library/react'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { journey } from '@core/journeys/ui/TemplateView/TemplateFooter/data'

import { MULTIPLE_LINK_ACTION_UPDATE } from './ActionEditor'

import { ActionEditor } from '.'

describe('ActionDetails', () => {
  const url =
    'https://www.youtube.com/watch?v=ga057VTHdP0&list=RDga057VTHdP0&start_radio=1'

  const buttonBlock = journey.blocks?.[2]
  const signUpBlock = journey.blocks?.[6]

  const result1 = vi.fn(() => ({
    data: {
      blockUpdateLinkAction: {
        parentBlockId: buttonBlock?.id,
        gtmEventName: 'gtmEventName',
        url
      }
    }
  }))

  const result2 = vi.fn(() => ({
    data: {
      blockUpdateLinkAction: {
        parentBlockId: signUpBlock?.id,
        gtmEventName: 'gtmEventName',
        url
      }
    }
  }))

  const mocks = [
    {
      request: {
        query: MULTIPLE_LINK_ACTION_UPDATE,
        variables: {
          id: buttonBlock?.id,
          journeyId: 'journeyId',
          input: {
            url
          }
        }
      },
      result: result1
    },
    {
      request: {
        query: MULTIPLE_LINK_ACTION_UPDATE,
        variables: {
          id: signUpBlock?.id,
          journeyId: 'journeyId',
          input: {
            url
          }
        }
      },
      result: result2
    }
  ]

  it('should call the mutation for all the affected blocks', async () => {
    const actionIds: unknown[] = []
    const link = ApolloLink.from([
      new ApolloLink((operation, forward) => {
        actionIds.push(operation.getContext().adminActionId)
        return forward(operation)
      }),
      new MockLink(mocks)
    ])
    const { getByRole } = render(
      <MockedProvider link={link}>
        <JourneyProvider value={{ journey, renderMode: 'admin' }}>
          <ActionEditor url="https://www.google.com/" />
        </JourneyProvider>
      </MockedProvider>
    )
    fireEvent.change(getByRole('textbox'), {
      target: { value: url }
    })
    fireEvent.blur(getByRole('textbox'))
    await waitFor(() => expect(result1).toHaveBeenCalled())
    await waitFor(() => expect(result2).toHaveBeenCalled())
    expect(actionIds).toHaveLength(2)
    expect(actionIds[0]).toEqual(expect.any(String))
    expect(actionIds[1]).toBe(actionIds[0])
  })

  it('accept links without protocol as a URL', async () => {
    const { getByRole, queryByText } = render(
      <MockedProvider mocks={mocks}>
        <JourneyProvider value={{ journey, renderMode: 'admin' }}>
          <ActionEditor url={url} />
        </JourneyProvider>
      </MockedProvider>
    )
    fireEvent.change(getByRole('textbox'), { target: { value: 'google.com' } })
    fireEvent.blur(getByRole('textbox'))
    await waitFor(() =>
      expect(queryByText('Invalid URL')).not.toBeInTheDocument()
    )
    await waitFor(() => expect(result1).toHaveBeenCalled())
    await waitFor(() => expect(result2).toHaveBeenCalled())
  })

  it('accept deep links as a URL', async () => {
    const { getByRole, queryByText } = render(
      <MockedProvider mocks={mocks}>
        <JourneyProvider value={{ journey, renderMode: 'admin' }}>
          <ActionEditor url={url} />
        </JourneyProvider>
      </MockedProvider>
    )
    fireEvent.change(getByRole('textbox'), {
      target: { value: 'messenger://' }
    })
    fireEvent.blur(getByRole('textbox'))
    await waitFor(() =>
      expect(queryByText('Invalid URL')).not.toBeInTheDocument()
    )
    await waitFor(() => expect(result1).toHaveBeenCalled())
    await waitFor(() => expect(result2).toHaveBeenCalled())
  })

  it('rejects mailto links as a URL', async () => {
    const { getByRole, queryByText } = render(
      <MockedProvider mocks={mocks}>
        <JourneyProvider value={{ journey, renderMode: 'admin' }}>
          <ActionEditor url={url} />
        </JourneyProvider>
      </MockedProvider>
    )
    fireEvent.change(getByRole('textbox'), {
      target: { value: 'mailto:test@test.com' }
    })
    fireEvent.blur(getByRole('textbox'))
    await waitFor(() =>
      expect(queryByText('Invalid URL')).not.toBeInTheDocument()
    )
    await waitFor(() => expect(result1).toHaveBeenCalled())
    await waitFor(() => expect(result2).toHaveBeenCalled())
  })

  it('should submit when enter is pressed', async () => {
    const { getByRole, queryByText } = render(
      <MockedProvider mocks={mocks}>
        <JourneyProvider value={{ journey, renderMode: 'admin' }}>
          <ActionEditor url="https://www.google.com/" />
        </JourneyProvider>
      </MockedProvider>
    )
    fireEvent.change(getByRole('textbox'), {
      target: { value: url }
    })
    fireEvent.submit(getByRole('textbox'), { target: { value: url } })
    await waitFor(() =>
      expect(queryByText('Invalid URL')).not.toBeInTheDocument()
    )
    await waitFor(() => expect(result1).toHaveBeenCalled())
    await waitFor(() => expect(result2).toHaveBeenCalled())
  })
})
