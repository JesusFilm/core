import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSnackbar as notistackModule_useSnackbar } from 'notistack'
import { type Mock } from 'vitest'

import {
  CREATE_EDITION,
  CREATE_VIDEO,
  GET_PARENT_VIDEO_LABEL,
  GET_VIDEO_ORIGINS,
  VideoCreateForm
} from './VideoCreateForm'

// Mock router push function
const mockRouterPush = vi.fn()

// Mock next/navigation
vi.mock('next/navigation', () => ({
  useRouter: vi.fn(() => ({
    push: mockRouterPush
  })),
  usePathname: vi.fn(() => '/videos')
}))

// Mock notistack
vi.mock('notistack', () => ({
  useSnackbar: vi.fn(() => ({
    enqueueSnackbar: vi.fn()
  }))
}))

describe('VideoCreateForm', () => {
  const mockOnCreateSuccess = vi.fn()
  const mockParentId = 'parent-123'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  // Mock data for queries and mutations
  const getVideoOriginsMock = {
    request: {
      query: GET_VIDEO_ORIGINS,
      variables: {}
    },
    result: {
      data: {
        videoOrigins: [
          {
            id: 'origin-1',
            name: 'Jesus Film Project',
            description: 'Official Jesus Film Project content',
            __typename: 'VideoOrigin'
          },
          {
            id: 'origin-2',
            name: 'Partner Content',
            description: 'Content from partner organizations',
            __typename: 'VideoOrigin'
          }
        ]
      }
    }
  }

  const createVideoMock = {
    request: {
      query: CREATE_VIDEO,
      variables: {
        input: {
          id: 'test-id',
          slug: 'test-slug',
          label: 'episode',
          originId: 'origin-1',
          primaryLanguageId: '529',
          noIndex: false,
          published: false,
          childIds: []
        }
      }
    },
    result: {
      data: {
        videoCreate: {
          id: 'test-id'
        }
      }
    }
  }

  const createEditionMock = {
    request: {
      query: CREATE_EDITION,
      variables: {
        input: {
          videoId: 'test-id',
          name: 'base'
        }
      }
    },
    result: {
      data: {
        videoEditionCreate: {
          id: 'edition-123'
        }
      }
    }
  }

  const getParentVideoLabelMock = {
    request: {
      query: GET_PARENT_VIDEO_LABEL,
      variables: {
        videoId: mockParentId
      }
    },
    result: {
      data: {
        adminVideo: {
          id: mockParentId,
          label: 'series',
          origin: {
            id: 'origin-1'
          }
        }
      }
    }
  }

  describe('without a parent video', () => {
    beforeEach(() => {
      render(
        <MockedProvider
          mocks={[createVideoMock, createEditionMock, getVideoOriginsMock]}
        >
          <VideoCreateForm onCreateSuccess={mockOnCreateSuccess} />
        </MockedProvider>
      )
    })

    it('renders the form with the correct fields', async () => {
      expect(screen.getByTestId('VideoCreateForm')).toBeInTheDocument()

      // Wait for origins to load first since it's now the first field
      await waitFor(() => {
        expect(screen.getByLabelText(/Origin/i)).toBeInTheDocument()
      })

      expect(screen.getByLabelText(/ID/i)).toBeInTheDocument()
      expect(screen.getByLabelText(/Slug/i)).toBeInTheDocument()
      expect(screen.getByLabelText(/Label/i)).toBeInTheDocument()
    })

    it('displays validation errors when submitting empty form', async () => {
      fireEvent.click(screen.getByText('Create'))

      await waitFor(() => {
        expect(screen.getByText('ID is required')).toBeInTheDocument()
        expect(screen.getByText('Slug is required')).toBeInTheDocument()
        expect(screen.getByText('Label is required')).toBeInTheDocument()
        expect(screen.getByText('Origin is required')).toBeInTheDocument()
      })
    })

    it('warns when slug contains uppercase letters', async () => {
      const user = userEvent.setup()
      await user.type(screen.getByLabelText(/Slug/i), 'Jesus-walks')
      fireEvent.click(screen.getByText('Create'))

      await waitFor(() => {
        expect(
          screen.getByText('Slug must be all lowercase')
        ).toBeInTheDocument()
      })
    })

    it('warns when slug contains spaces', async () => {
      const user = userEvent.setup()
      await user.type(screen.getByLabelText(/Slug/i), 'jesus walks')
      fireEvent.click(screen.getByText('Create'))

      await waitFor(() => {
        expect(
          screen.getByText('Slug cannot contain spaces')
        ).toBeInTheDocument()
      })
    })

    it('warns when slug contains both uppercase letters and spaces', async () => {
      const user = userEvent.setup()
      await user.type(screen.getByLabelText(/Slug/i), 'Jesus Walks')
      fireEvent.click(screen.getByText('Create'))

      await waitFor(() => {
        expect(
          screen.getByText(
            'Slug must be all lowercase and cannot contain spaces'
          )
        ).toBeInTheDocument()
      })
    })

    it('warns when slug contains underscores', async () => {
      const user = userEvent.setup()
      await user.type(screen.getByLabelText(/Slug/i), 'jesus_walks')
      fireEvent.click(screen.getByText('Create'))

      await waitFor(() => {
        expect(
          screen.getByText(
            'Slug can only contain lowercase letters, numbers and hyphens'
          )
        ).toBeInTheDocument()
      })
    })

    it('warns when slug has a leading, trailing or repeated hyphen', async () => {
      const user = userEvent.setup()
      await user.type(screen.getByLabelText(/Slug/i), '-know-god')
      fireEvent.click(screen.getByText('Create'))

      await waitFor(() => {
        expect(
          screen.getByText(
            'Slug cannot start or end with a hyphen, or contain repeated hyphens'
          )
        ).toBeInTheDocument()
      })
    })

    it('accepts slugs with unicode letters', async () => {
      const user = userEvent.setup()
      await user.type(screen.getByLabelText(/Slug/i), 'café-con-leche')
      fireEvent.click(screen.getByText('Create'))

      await waitFor(() => {
        expect(
          screen.queryByText(
            'Slug can only contain lowercase letters, numbers and hyphens'
          )
        ).not.toBeInTheDocument()
      })
    })

    it('starts with no label selected and no container warning', async () => {
      await waitFor(() => {
        expect(screen.getByLabelText(/Origin/i)).toBeInTheDocument()
      })

      expect(screen.queryByDisplayValue('series')).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it.each(['Series', 'Collection'])(
      'warns that a %s will have no children',
      async (optionName) => {
        const user = userEvent.setup()
        await user.click(screen.getByLabelText(/Label/i))
        await user.click(screen.getByRole('option', { name: optionName }))

        expect(await screen.findByRole('alert')).toHaveTextContent(
          /no children/i
        )
      }
    )

    it('lists every non-container label as an alternative when there is no parent', async () => {
      const user = userEvent.setup()
      await user.click(screen.getByLabelText(/Label/i))
      await user.click(screen.getByRole('option', { name: 'Series' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Episode, Feature Film, Clip, Short Film, Trailer/Preview or Behind The Scenes'
      )
    })

    it('does not warn when a non-container label is chosen', async () => {
      const user = userEvent.setup()
      await user.click(screen.getByLabelText(/Label/i))
      await user.click(screen.getByRole('option', { name: 'Episode' }))

      await waitFor(() => {
        expect(screen.getByDisplayValue('episode')).toBeInTheDocument()
      })
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('navigates to videos list when Cancel button is clicked', () => {
      fireEvent.click(screen.getByText('Cancel'))
      expect(mockRouterPush).toHaveBeenCalledWith('/videos')
    })
  })

  describe('with a parent video', () => {
    beforeEach(() => {
      render(
        <MockedProvider
          mocks={[
            createVideoMock,
            createEditionMock,
            getParentVideoLabelMock,
            getVideoOriginsMock
          ]}
        >
          <VideoCreateForm
            parentId={mockParentId}
            onCreateSuccess={mockOnCreateSuccess}
          />
        </MockedProvider>
      )
    })

    it('renders the form with parent information', async () => {
      await waitFor(() => {
        expect(
          screen.getByText(
            /This video will be added as a child to video with ID: parent-123/
          )
        ).toBeInTheDocument()
      })
    })

    it('pre-selects episode label for series parent', async () => {
      await waitFor(() => {
        // Check that "Episode" is displayed in the label select field
        expect(screen.getByText('Episode')).toBeInTheDocument()

        // Also verify the hidden input has the correct value
        const hiddenInput = screen.getByDisplayValue('episode')
        expect(hiddenInput).toBeInTheDocument()
      })
    })

    it('navigates to parent video when Cancel button is clicked', () => {
      fireEvent.click(screen.getByText('Cancel'))
      expect(mockRouterPush).toHaveBeenCalledWith(`/videos/${mockParentId}`)
    })
  })

  describe('child label options', () => {
    function parentVideoLabelMock(parentLabel: string) {
      return {
        request: {
          query: GET_PARENT_VIDEO_LABEL,
          variables: { videoId: mockParentId }
        },
        result: {
          data: {
            adminVideo: {
              id: mockParentId,
              label: parentLabel,
              origin: { id: 'origin-1' }
            }
          }
        }
      }
    }

    async function renderWithParent(parentLabel: string) {
      const user = userEvent.setup()

      render(
        <MockedProvider
          mocks={[parentVideoLabelMock(parentLabel), getVideoOriginsMock]}
        >
          <VideoCreateForm parentId={mockParentId} />
        </MockedProvider>
      )

      await waitFor(() => {
        expect(screen.getByLabelText(/Origin/i)).toBeInTheDocument()
      })

      await user.click(screen.getByLabelText(/Label/i))

      return screen.getAllByRole('option').map((option) => option.textContent)
    }

    it('offers every label except behind the scenes under a collection', async () => {
      expect(await renderWithParent('collection')).toEqual([
        'Collection',
        'Episode',
        'Feature Film',
        'Clip',
        'Series',
        'Short Film',
        'Trailer/Preview'
      ])
    })

    it('offers only clips, trailers and behind the scenes under a feature film', async () => {
      expect(await renderWithParent('featureFilm')).toEqual([
        'Clip',
        'Trailer/Preview',
        'Behind The Scenes'
      ])
    })

    it('offers only episodes, trailers and behind the scenes under a series', async () => {
      expect(await renderWithParent('series')).toEqual([
        'Episode',
        'Trailer/Preview',
        'Behind The Scenes'
      ])
    })

    it('offers only clips, trailers and behind the scenes under an episode', async () => {
      expect(await renderWithParent('episode')).toEqual([
        'Clip',
        'Trailer/Preview',
        'Behind The Scenes'
      ])
    })

    it('offers every label under a parent with no child restrictions', async () => {
      expect(await renderWithParent('segment')).toHaveLength(8)
    })

    it('warns when choosing a container label under a parent', async () => {
      const user = userEvent.setup()
      await renderWithParent('collection')

      await user.click(screen.getByRole('option', { name: 'Series' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(/no children/i)
    })

    it('only suggests labels selectable under this parent, omitting Behind The Scenes under a collection', async () => {
      const user = userEvent.setup()
      await renderWithParent('collection')

      await user.click(screen.getByRole('option', { name: 'Series' }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(
        'Episode, Feature Film, Clip, Short Film or Trailer/Preview'
      )
      expect(alert).not.toHaveTextContent('Behind The Scenes')
    })

    it('pre-selects clip for a feature film parent', async () => {
      render(
        <MockedProvider
          mocks={[parentVideoLabelMock('featureFilm'), getVideoOriginsMock]}
        >
          <VideoCreateForm parentId={mockParentId} />
        </MockedProvider>
      )

      await waitFor(() => {
        expect(screen.getByDisplayValue('segment')).toBeInTheDocument()
      })
    })
  })

  describe('form submission', () => {
    it('successfully submits the form with valid data', async () => {
      const user = userEvent.setup()

      render(
        <MockedProvider
          mocks={[createVideoMock, createEditionMock, getVideoOriginsMock]}
        >
          <VideoCreateForm onCreateSuccess={mockOnCreateSuccess} />
        </MockedProvider>
      )

      // Wait for origins to load
      await waitFor(() => {
        expect(screen.getByLabelText(/Origin/i)).toBeInTheDocument()
      })

      // Fill out the form
      await user.type(screen.getByLabelText(/ID/i), 'test-id')
      await user.type(screen.getByLabelText(/Slug/i), 'test-slug')

      // Select a label option
      const labelSelect = screen.getByLabelText(/Label/i)
      await user.click(labelSelect)
      await user.click(screen.getByText('Episode'))

      // Select an origin option
      const originSelect = screen.getByLabelText(/Origin/i)
      await user.click(originSelect)
      await user.click(screen.getByText('origin-1 - Jesus Film Project'))

      // Submit the form
      await user.click(screen.getByText('Create'))

      // Wait for the success callback
      await waitFor(() => {
        expect(mockOnCreateSuccess).toHaveBeenCalledWith('test-id')
      })
    })

    it('navigates to the new video page when successful without onCreateSuccess', async () => {
      const user = userEvent.setup()

      render(
        <MockedProvider
          mocks={[createVideoMock, createEditionMock, getVideoOriginsMock]}
        >
          <VideoCreateForm />
        </MockedProvider>
      )

      // Wait for origins to load
      await waitFor(() => {
        expect(screen.getByLabelText(/Origin/i)).toBeInTheDocument()
      })

      // Fill out the form
      await user.type(screen.getByLabelText(/ID/i), 'test-id')
      await user.type(screen.getByLabelText(/Slug/i), 'test-slug')

      // Select a label option
      const labelSelect = screen.getByLabelText(/Label/i)
      await user.click(labelSelect)
      await user.click(screen.getByText('Episode'))

      // Select an origin option
      const originSelect = screen.getByLabelText(/Origin/i)
      await user.click(originSelect)
      await user.click(screen.getByText('origin-1 - Jesus Film Project'))

      // Submit the form
      await user.click(screen.getByText('Create'))

      // Check router was called with correct path
      await waitFor(() => {
        expect(mockRouterPush).toHaveBeenCalledWith('/videos/test-id')
      })
    })
  })

  describe('error handling', () => {
    const duplicateIdErrorMock = {
      request: {
        query: CREATE_VIDEO,
        variables: {
          input: {
            id: 'duplicate-id',
            slug: 'test-slug',
            label: 'episode',
            originId: 'origin-1',
            primaryLanguageId: '529',
            noIndex: false,
            published: false,
            childIds: []
          }
        }
      },
      result: {
        errors: [
          {
            message: 'Video ID already exists',
            extensions: {
              code: 'NOT_UNIQUE_ERROR',
              location: [
                {
                  path: ['input', 'id'],
                  value: 'duplicate-id'
                }
              ]
            }
          }
        ]
      }
    }

    const duplicateSlugErrorMock = {
      request: {
        query: CREATE_VIDEO,
        variables: {
          input: {
            id: 'test-id',
            slug: 'duplicate-slug',
            label: 'episode',
            originId: 'origin-1',
            primaryLanguageId: '529',
            noIndex: false,
            published: false,
            childIds: []
          }
        }
      },
      result: {
        errors: [
          {
            message: 'Video slug already exists',
            extensions: {
              code: 'NOT_UNIQUE_ERROR',
              location: [
                {
                  path: ['input', 'slug'],
                  value: 'duplicate-slug'
                }
              ]
            }
          }
        ]
      }
    }

    it('displays specific error message for duplicate ID', async () => {
      const mockEnqueueSnackbar = vi.fn()

      // Mock notistack for this test
      const useSnackbar = vi.mocked(
        notistackModule_useSnackbar as unknown as Mock
      )
      useSnackbar.mockReturnValue({
        enqueueSnackbar: mockEnqueueSnackbar
      })

      const user = userEvent.setup()

      render(
        <MockedProvider mocks={[duplicateIdErrorMock, getVideoOriginsMock]}>
          <VideoCreateForm />
        </MockedProvider>
      )

      // Wait for origins to load
      await waitFor(() => {
        expect(screen.getByLabelText(/Origin/i)).toBeInTheDocument()
      })

      // Fill out the form with duplicate ID
      await user.type(screen.getByLabelText(/ID/i), 'duplicate-id')
      await user.type(screen.getByLabelText(/Slug/i), 'test-slug')

      // Select a label option
      const labelSelect = screen.getByLabelText(/Label/i)
      await user.click(labelSelect)
      await user.click(screen.getByText('Episode'))

      // Select an origin option
      const originSelect = screen.getByLabelText(/Origin/i)
      await user.click(originSelect)
      await user.click(screen.getByText('origin-1 - Jesus Film Project'))

      // Submit the form
      await user.click(screen.getByText('Create'))

      // Wait for error message
      await waitFor(() => {
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
          'This ID is already in use. Please choose a different ID.',
          { variant: 'error' }
        )
      })
    })

    it('displays specific error message for duplicate slug', async () => {
      const mockEnqueueSnackbar = vi.fn()

      // Mock notistack for this test
      const useSnackbar = vi.mocked(
        notistackModule_useSnackbar as unknown as Mock
      )
      useSnackbar.mockReturnValue({
        enqueueSnackbar: mockEnqueueSnackbar
      })

      const user = userEvent.setup()

      render(
        <MockedProvider mocks={[duplicateSlugErrorMock, getVideoOriginsMock]}>
          <VideoCreateForm />
        </MockedProvider>
      )

      // Wait for origins to load
      await waitFor(() => {
        expect(screen.getByLabelText(/Origin/i)).toBeInTheDocument()
      })

      // Fill out the form with duplicate slug
      await user.type(screen.getByLabelText(/ID/i), 'test-id')
      await user.type(screen.getByLabelText(/Slug/i), 'duplicate-slug')

      // Select a label option
      const labelSelect = screen.getByLabelText(/Label/i)
      await user.click(labelSelect)
      await user.click(screen.getByText('Episode'))

      // Select an origin option
      const originSelect = screen.getByLabelText(/Origin/i)
      await user.click(originSelect)
      await user.click(screen.getByText('origin-1 - Jesus Film Project'))

      // Submit the form
      await user.click(screen.getByText('Create'))

      // Wait for error message
      await waitFor(() => {
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
          'This slug is already in use. Please choose a different slug.',
          { variant: 'error' }
        )
      })
    })
  })
})
