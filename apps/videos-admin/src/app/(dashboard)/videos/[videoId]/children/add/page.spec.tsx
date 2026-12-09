import { MockedProvider } from '@apollo/client/testing/react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SnackbarProvider } from 'notistack'
import { Suspense } from 'react'

import { graphql } from '@core/shared/gql'

import AddChildren from './page'

vi.mock('next/navigation', () => ({
  useParams: () => ({ videoId: 'parent' }),
  useRouter: () => ({ push: vi.fn() })
}))

vi.mock('../../../_VideoCreateForm', () => ({
  VideoCreateForm: ({
    onCreateSuccess
  }: {
    onCreateSuccess: (id: string) => Promise<void>
  }) => (
    <button
      onClick={() => void onCreateSuccess('child').catch(() => undefined)}
    >
      Create
    </button>
  )
}))

const GET_VIDEO_CHILDREN = graphql(`
  query GetVideoChildren($id: ID!) {
    adminVideo(id: $id) {
      id
      label
      children {
        id
      }
    }
  }
`)

const UPDATE_VIDEO_CHILDREN_ORDER = graphql(`
  mutation UpdateVideoChildrenOrder($input: VideoUpdateInput!) {
    videoUpdate(input: $input) {
      id
      children {
        id
      }
    }
  }
`)

describe('AddChildren', () => {
  it("shows the server's error message when adding a child fails", async () => {
    await act(async () => {
      render(
        <MockedProvider
          mocks={[
            {
              request: {
                query: GET_VIDEO_CHILDREN,
                variables: { id: 'parent' }
              },
              result: {
                data: {
                  adminVideo: { id: 'parent', label: 'series', children: [] }
                }
              }
            },
            {
              request: {
                query: UPDATE_VIDEO_CHILDREN_ORDER,
                variables: { input: { id: 'parent', childIds: ['child'] } }
              },
              result: {
                errors: [
                  {
                    message: 'server says no',
                    extensions: { code: 'BAD_USER_INPUT' }
                  }
                ]
              }
            }
          ]}
        >
          <SnackbarProvider>
            <Suspense>
              <AddChildren />
            </Suspense>
          </SnackbarProvider>
        </MockedProvider>
      )
    })

    await userEvent.click(await screen.findByRole('button', { name: 'Create' }))

    expect(await screen.findByText('server says no')).toBeInTheDocument()
  })
})
