import { MockedProvider } from '@apollo/client/testing/react'
import { render, waitFor } from '@testing-library/react'

import { GET_VISITOR_FOR_DETAILS } from './VisitorDetails'

import { VisitorDetails } from '.'

describe('VisitorDetails', () => {
  it('should show last chat started at', async () => {
    const result = vi.fn(() => ({
      data: {
        visitor: {
          __typename: 'Visitor',
          id: 'visitor.id',
          lastChatStartedAt: new Date(2023, 4, 5, 2, 1, 4, 825).toISOString(),
          countryCode: null,
          userAgent: null
        }
      }
    }))

    const { getByText } = render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: GET_VISITOR_FOR_DETAILS,
              variables: {
                id: 'visitor.id'
              }
            },
            result
          }
        ]}
      >
        <VisitorDetails id="visitor.id" />
      </MockedProvider>
    )
    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(getByText('May 5, 2:01 AM')).toBeInTheDocument()
  })

  it('should show country code', async () => {
    const result = vi.fn(() => ({
      data: {
        visitor: {
          __typename: 'Visitor',
          id: 'visitor.id',
          lastChatStartedAt: null,
          countryCode: 'New Zealand',
          userAgent: null
        }
      }
    }))

    const { getByText } = render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: GET_VISITOR_FOR_DETAILS,
              variables: {
                id: 'visitor.id'
              }
            },
            result
          }
        ]}
      >
        <VisitorDetails id="visitor.id" />
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(getByText('New Zealand')).toBeInTheDocument()
  })

  it('should show user device', async () => {
    const result = vi.fn(() => ({
      data: {
        visitor: {
          __typename: 'Visitor',
          id: 'visitor.id',
          lastChatStartedAt: null,
          countryCode: null,
          userAgent: {
            os: {
              name: 'Android'
            }
          }
        }
      }
    }))

    const { getByText } = render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: GET_VISITOR_FOR_DETAILS,
              variables: {
                id: 'visitor.id'
              }
            },
            result
          }
        ]}
      >
        <VisitorDetails id="visitor.id" />
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(getByText('Android')).toBeInTheDocument()
  })

  it('should show visitor id', async () => {
    const result = vi.fn(() => ({
      data: {
        visitor: {
          __typename: 'Visitor',
          id: 'visitor.id',
          lastChatStartedAt: null,
          countryCode: null,
          userAgent: null
        }
      }
    }))

    const { getByText } = render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: GET_VISITOR_FOR_DETAILS,
              variables: {
                id: 'visitor.id'
              }
            },
            result
          }
        ]}
      >
        <VisitorDetails id="visitor.id" />
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(getByText('#visitor.id')).toBeInTheDocument()
  })
})
