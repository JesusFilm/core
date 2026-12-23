import { NetworkStatus } from '@apollo/client'
import { useSuspenseQuery } from '@apollo/client/react'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FormattedExecutionResult } from 'graphql'
import { type MockedFunction } from 'vitest'

import { UPDATE_VIDEO_INFORMATION, VideoInformation } from './VideoInformation'
import { GET_KEYWORDS } from './VideoKeywords'

// Mock useSuspenseQuery hook
vi.mock('@apollo/client/react', async () => {
  const original = await vi.importActual('@apollo/client/react')
  return {
    ...original,
    useSuspenseQuery: vi.fn()
  }
})

// Mock notistack
const mockEnqueueSnackbar = vi.fn()
vi.mock('notistack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: mockEnqueueSnackbar })
}))

// Mock next/navigation
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn()
  })
}))

const mockVideoId = 'test-video-id'

const mockKeywordsData = {
  keywords: [
    { id: 'keyword-1', value: 'faith' },
    { id: 'keyword-2', value: 'hope' },
    { id: 'keyword-3', value: 'love' }
  ]
}

const keywordsMock: MockLink.MockedResponse = {
  request: {
    query: GET_KEYWORDS
  },
  result: {
    data: mockKeywordsData
  }
}

const mockVideoData = {
  adminVideo: {
    id: mockVideoId,
    label: 'featureFilm',
    published: false,
    publishedAt: null,
    slug: 'test-video',
    primaryLanguageId: '529',
    parents: [] as Array<{ id: string; label: string }>,
    children: [] as Array<{ id: string; label: string }>,
    keywords: [],
    title: [{ id: 'title-id', value: 'Test Video Title' }],
    snippet: [{ id: 'snippet-id', value: 'Test video snippet' }],
    description: [{ id: 'desc-id', value: 'Test video description' }],
    imageAlt: [{ id: 'alt-id', value: 'Test image alt text' }],
    images: [{ id: 'banner-image-id', aspectRatio: 'banner' }],
    variant: {
      id: 'variant-id',
      slug: 'test-video',
      hls: 'https://example.com/video.m3u8',
      dash: null,
      muxVideo: null,
      language: { id: '529', slug: 'en' }
    }
  }
}

describe('VideoInformation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Default mock implementation for useSuspenseQuery
    const mockedUseSuspenseQuery = useSuspenseQuery as MockedFunction<
      typeof useSuspenseQuery
    >
    mockedUseSuspenseQuery.mockReturnValue({
      data: mockVideoData,
      fetchMore: vi.fn(),
      subscribeToMore: vi.fn(),
      client: {} as any,
      error: undefined,
      dataState: 'complete' as const,
      networkStatus: NetworkStatus.ready,
      refetch: vi.fn().mockResolvedValue({ data: mockVideoData })
    })
  })

  it('should render video information form', async () => {
    render(
      <MockedProvider mocks={[keywordsMock]}>
        <VideoInformation videoId={mockVideoId} />
      </MockedProvider>
    )

    await waitFor(() => {
      expect(screen.getByLabelText('Title')).toBeInTheDocument()
      const videoUrlInput = screen.getByLabelText('Video URL')
      expect(videoUrlInput).toBeInTheDocument()
      expect(videoUrlInput).toBeEnabled()
      expect(screen.getByLabelText('Status')).toBeInTheDocument()
      expect(screen.getByLabelText('Label')).toBeInTheDocument()
    })

    // Check that form has the correct values
    expect(screen.getByDisplayValue('Test Video Title')).toBeInTheDocument()
    expect(screen.getByLabelText('Video URL')).toHaveValue('test-video')
    expect(screen.getByText('jesusfilm.org/watch/')).toBeInTheDocument()
    expect(
      screen.getByText('Changing the URL keeps the old one working.')
    ).toBeInTheDocument()
  })

  it('should show validation warnings for incomplete video when trying to publish', async () => {
    // Mock incomplete video data
    const incompleteVideoData = {
      adminVideo: {
        ...mockVideoData.adminVideo,
        snippet: [], // Missing snippet
        description: [], // Missing description
        imageAlt: [], // Missing image alt
        images: [], // Missing images
        variant: null // Missing variant
      }
    }

    const mockedUseSuspenseQuery = useSuspenseQuery as MockedFunction<
      typeof useSuspenseQuery
    >
    mockedUseSuspenseQuery.mockReturnValue({
      data: incompleteVideoData,
      fetchMore: vi.fn(),
      subscribeToMore: vi.fn(),
      client: {} as any,
      error: undefined,
      dataState: 'complete' as const,
      networkStatus: NetworkStatus.ready,
      refetch: vi.fn().mockResolvedValue({ data: incompleteVideoData })
    })

    render(
      <MockedProvider mocks={[keywordsMock]}>
        <VideoInformation videoId={mockVideoId} />
      </MockedProvider>
    )

    await waitFor(() => {
      expect(screen.getByLabelText('Status')).toBeInTheDocument()
    })

    // Change status to published to trigger validation
    const statusSelect = screen.getByLabelText('Status')
    fireEvent.mouseDown(statusSelect)

    await waitFor(() => {
      const publishedOption = screen.getByText('Published')
      fireEvent.click(publishedOption)
    })

    // Should show validation errors and revert status to draft
    await waitFor(() => {
      expect(
        screen.getByText('Cannot Publish - Missing Required Fields')
      ).toBeInTheDocument()
      expect(screen.getByText('Short Description')).toBeInTheDocument()
      expect(screen.getByText('Description')).toBeInTheDocument()
      expect(screen.getByText('Image Alt Text')).toBeInTheDocument()
      expect(screen.getByText('Banner Image')).toBeInTheDocument()
      expect(screen.getByText('Published Video Content')).toBeInTheDocument()

      // Status should have reverted to Draft
      expect(screen.getByDisplayValue('unpublished')).toBeInTheDocument()
    })

    // Should show Try Again button
    const tryAgainButton = screen.getByRole('button', { name: /try again/i })
    expect(tryAgainButton).toBeInTheDocument()
  })

  it('should not require video content for collection videos', async () => {
    // Mock collection video data
    const collectionVideoData = {
      adminVideo: {
        ...mockVideoData.adminVideo,
        label: 'collection',
        snippet: [], // Missing snippet
        description: [], // Missing description
        imageAlt: [], // Missing image alt
        images: [], // Missing images
        variant: null // Collections don't need variants
      }
    }

    const mockedUseSuspenseQuery = useSuspenseQuery as MockedFunction<
      typeof useSuspenseQuery
    >
    mockedUseSuspenseQuery.mockReturnValue({
      data: collectionVideoData,
      fetchMore: vi.fn(),
      subscribeToMore: vi.fn(),
      client: {} as any,
      error: undefined,
      dataState: 'complete' as const,
      networkStatus: NetworkStatus.ready,
      refetch: vi.fn().mockResolvedValue({ data: collectionVideoData })
    })

    render(
      <MockedProvider mocks={[keywordsMock]}>
        <VideoInformation videoId={mockVideoId} />
      </MockedProvider>
    )

    await waitFor(() => {
      expect(screen.getByLabelText('Status')).toBeInTheDocument()
    })

    // Change status to published
    const statusSelect = screen.getByLabelText('Status')
    fireEvent.mouseDown(statusSelect)

    await waitFor(() => {
      const publishedOption = screen.getByText('Published')
      fireEvent.click(publishedOption)
    })

    // Should show some validation errors but NOT video content, and revert status to draft
    await waitFor(() => {
      expect(
        screen.getByText('Cannot Publish - Missing Required Fields')
      ).toBeInTheDocument()
      // Should not show "Published Video Content" requirement for collections
      expect(
        screen.queryByText('Published Video Content')
      ).not.toBeInTheDocument()

      // Status should have reverted to Draft
      expect(screen.getByDisplayValue('unpublished')).toBeInTheDocument()
    })
  })

  it('should validate dynamically when title is entered and published state is selected', async () => {
    // Mock video data with missing title but other fields present
    const videoDataWithoutTitle = {
      adminVideo: {
        ...mockVideoData.adminVideo,
        title: [], // Missing title
        snippet: [{ value: 'Test snippet', primary: true }],
        description: [{ value: 'Test description', primary: true }],
        imageAlt: [{ value: 'Test alt text', primary: true }],
        images: [{ aspectRatio: 'banner' as const }],
        variant: {
          hls: 'test.m3u8',
          dash: null,
          muxVideo: null,
          language: { id: '529', slug: 'en' }
        }
      }
    }

    const mockedUseSuspenseQuery = useSuspenseQuery as MockedFunction<
      typeof useSuspenseQuery
    >

    // Create a mock refetch function that will initially return data without title
    // but later can return updated data with title for the "Try Again" functionality
    const mockRefetch = vi
      .fn()
      .mockResolvedValue({ data: videoDataWithoutTitle })

    mockedUseSuspenseQuery.mockReturnValue({
      data: videoDataWithoutTitle,
      fetchMore: vi.fn(),
      subscribeToMore: vi.fn(),
      client: {} as any,
      error: undefined,
      dataState: 'complete' as const,
      networkStatus: NetworkStatus.ready,
      refetch: mockRefetch
    })

    render(
      <MockedProvider mocks={[keywordsMock]}>
        <VideoInformation videoId={mockVideoId} />
      </MockedProvider>
    )

    await waitFor(() => {
      expect(screen.getByLabelText('Status')).toBeInTheDocument()
    })

    // Change status to published to trigger validation
    const statusSelect = screen.getByLabelText('Status')
    fireEvent.mouseDown(statusSelect)

    await waitFor(() => {
      const publishedOption = screen.getByText('Published')
      fireEvent.click(publishedOption)
    })

    // Should show validation error and revert status to draft
    await waitFor(() => {
      expect(
        screen.getByText('Cannot Publish - Missing Required Fields')
      ).toBeInTheDocument()
      // Check for the specific Title warning in the validation list
      const titleWarning = screen.getByText('Title', {
        selector: '.MuiListItemText-primary'
      })
      expect(titleWarning).toBeInTheDocument()

      // Status should have reverted to Draft
      expect(screen.getByDisplayValue('unpublished')).toBeInTheDocument()
    })

    // Should show Try Again button
    const tryAgainButton = screen.getByRole('button', { name: /try again/i })
    expect(tryAgainButton).toBeInTheDocument()

    // Enter a title in the form
    const titleInput = screen.getByLabelText('Title')
    fireEvent.change(titleInput, { target: { value: 'New Test Title' } })

    // Update the mock refetch to return complete data when called again
    const completeVideoData = {
      adminVideo: {
        ...videoDataWithoutTitle.adminVideo,
        title: [{ id: 'new-title-id', value: 'New Test Title' }],
        snippet: [{ id: 'snippet-id', value: 'Test snippet' }],
        description: [{ id: 'desc-id', value: 'Test description' }],
        imageAlt: [{ id: 'alt-id', value: 'Test alt text' }],
        images: [{ id: 'banner-id', aspectRatio: 'banner' as const }],
        variant: {
          id: 'variant-id',
          slug: 'test-video',
          hls: 'test.m3u8',
          dash: null,
          muxVideo: null,
          language: { id: '529', slug: 'en' }
        }
      }
    }
    mockRefetch.mockResolvedValueOnce({ data: completeVideoData })

    // Click Try Again button
    fireEvent.click(tryAgainButton)

    // Validation should now pass and status should be published
    await waitFor(() => {
      expect(
        screen.queryByText('Cannot Publish - Missing Required Fields')
      ).not.toBeInTheDocument()

      // Status should now be Published
      expect(screen.getByDisplayValue('published')).toBeInTheDocument()
    })

    // Save button should be enabled (not disabled due to validation)
    await waitFor(() => {
      const saveButton = screen.getByRole('button', { name: /save/i })
      expect(saveButton).not.toBeDisabled()
    })
  })

  it('should display character count for title field', async () => {
    render(
      <MockedProvider mocks={[keywordsMock]}>
        <VideoInformation videoId={mockVideoId} />
      </MockedProvider>
    )

    await waitFor(() => {
      expect(screen.getByLabelText('Title')).toBeInTheDocument()
    })

    // Initial title is 'Test Video Title' (16 chars)
    expect(screen.getByText('16/60')).toBeInTheDocument()

    // Type a new title and verify counter updates
    const titleInput = screen.getByLabelText('Title')
    fireEvent.change(titleInput, { target: { value: 'Short' } })

    await waitFor(() => {
      expect(screen.getByText('5/60')).toBeInTheDocument()
    })
  })

  it('should show validation error when title exceeds 60 characters', async () => {
    render(
      <MockedProvider mocks={[keywordsMock]}>
        <VideoInformation videoId={mockVideoId} />
      </MockedProvider>
    )

    await waitFor(() => {
      expect(screen.getByLabelText('Title')).toBeInTheDocument()
    })

    const titleInput = screen.getByLabelText('Title')
    const longTitle = 'A'.repeat(61)
    fireEvent.change(titleInput, { target: { value: longTitle } })
    fireEvent.blur(titleInput)

    await waitFor(() => {
      expect(
        screen.getByText('Title must be 60 characters or less')
      ).toBeInTheDocument()
      // Counter should NOT be shown when there is an error
      expect(screen.queryByText('61/60')).not.toBeInTheDocument()
    })
  })

  describe('label', () => {
    function mockVideo(overrides: Partial<typeof mockVideoData.adminVideo>) {
      const videoData = {
        adminVideo: { ...mockVideoData.adminVideo, ...overrides }
      }
      ;(
        useSuspenseQuery as MockedFunction<typeof useSuspenseQuery>
      ).mockReturnValue({
        data: videoData,
        fetchMore: vi.fn(),
        subscribeToMore: vi.fn(),
        client: {} as any,
        error: undefined,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        refetch: vi.fn().mockResolvedValue({ data: videoData })
      })
    }

    async function openLabelOptions(): Promise<string[]> {
      const user = userEvent.setup()
      await user.click(await screen.findByLabelText('Label'))
      return screen.getAllByRole('option').map((option) => option.textContent)
    }

    it('offers every label when the video has no parent', async () => {
      mockVideo({ parents: [] })
      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      expect(await openLabelOptions()).toHaveLength(8)
    })

    it('offers only the labels valid under the parent', async () => {
      mockVideo({
        label: 'episode',
        parents: [{ id: 'parent-id', label: 'series' }]
      })
      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      expect(await openLabelOptions()).toEqual([
        'Episode',
        'Trailer/Preview',
        'Behind The Scenes'
      ])
    })

    it('offers every label under a collection', async () => {
      mockVideo({
        label: 'episode',
        parents: [{ id: 'parent-id', label: 'collection' }]
      })
      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      expect(await openLabelOptions()).toHaveLength(8)
    })

    it('offers only labels valid under every parent', async () => {
      mockVideo({
        label: 'trailer',
        parents: [
          { id: 'film-id', label: 'featureFilm' },
          { id: 'series-id', label: 'series' }
        ]
      })
      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      expect(await openLabelOptions()).toEqual([
        'Trailer/Preview',
        'Behind The Scenes'
      ])
    })

    it('keeps a saved label that is not valid under the parent selectable', async () => {
      mockVideo({
        label: 'collection',
        parents: [{ id: 'parent-id', label: 'series' }]
      })
      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      expect(await openLabelOptions()).toEqual([
        'Collection',
        'Episode',
        'Trailer/Preview',
        'Behind The Scenes'
      ])
    })

    it('warns when relabelling a collection child to collection', async () => {
      mockVideo({
        label: 'episode',
        parents: [{ id: 'parent-id', label: 'collection' }]
      })
      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      expect(
        screen.queryByText(/Nested collections are not recommended/)
      ).not.toBeInTheDocument()
      const user = userEvent.setup()
      await user.click(await screen.findByLabelText('Label'))
      await user.click(screen.getByRole('option', { name: 'Collection' }))

      expect(
        screen.getByText(/Nested collections are not recommended/)
      ).toBeInTheDocument()
    })

    it('warns when relabelling a parent of a collection to collection', async () => {
      mockVideo({
        label: 'shortFilm',
        children: [{ id: 'child-id', label: 'collection' }]
      })
      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      expect(
        screen.queryByText(/Nested collections are not recommended/)
      ).not.toBeInTheDocument()
      const user = userEvent.setup()
      await user.click(await screen.findByLabelText('Label'))
      await user.click(screen.getByRole('option', { name: 'Collection' }))

      expect(
        screen.getByText(/Nested collections are not recommended/)
      ).toBeInTheDocument()
    })

    it('does not warn for a saved collection under a collection', async () => {
      mockVideo({
        label: 'collection',
        parents: [{ id: 'parent-id', label: 'collection' }]
      })
      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      await screen.findByLabelText('Label')
      expect(
        screen.queryByText(/Nested collections are not recommended/)
      ).not.toBeInTheDocument()
    })

    function updateMock(
      infoInput: Record<string, unknown>,
      result: () => FormattedExecutionResult
    ): MockLink.MockedResponse {
      return {
        request: {
          query: UPDATE_VIDEO_INFORMATION,
          variables: {
            infoInput,
            titleInput: { id: 'title-id', value: 'Renamed Title' }
          }
        },
        result
      }
    }

    it('does not send the label when saving an unrelated change', async () => {
      mockVideo({ label: 'series' })
      const result = vi.fn(() => ({
        data: {
          videoTitleUpdate: {
            __typename: 'VideoTitle',
            id: 'title-id',
            value: 'Renamed Title'
          },
          videoUpdate: {
            __typename: 'Video',
            id: mockVideoId,
            label: 'series',
            slug: 'test-video',
            published: false
          }
        }
      }))
      render(
        <MockedProvider
          mocks={[
            keywordsMock,
            updateMock(
              {
                id: mockVideoId,
                published: false,
                keywordIds: []
              },
              result
            )
          ]}
        >
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      const titleInput = await screen.findByLabelText('Title')
      fireEvent.change(titleInput, { target: { value: 'Renamed Title' } })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => expect(result).toHaveBeenCalled())
    })

    it('does not resend a stale label after a publish-triggered refetch changes it', async () => {
      // Simulates another editor changing the label while this form is
      // open: selecting "Published" triggers a refetch (to validate the
      // video is complete) that returns the other editor's new label,
      // without this form's own label value changing.
      let currentVideo = { ...mockVideoData.adminVideo, label: 'episode' }
      const refetch = vi.fn().mockImplementation(async () => {
        currentVideo = { ...currentVideo, label: 'featureFilm' }
        return { data: { adminVideo: currentVideo } }
      })
      ;(
        useSuspenseQuery as MockedFunction<typeof useSuspenseQuery>
      ).mockImplementation(() => ({
        data: { adminVideo: currentVideo },
        fetchMore: vi.fn(),
        subscribeToMore: vi.fn(),
        client: {} as any,
        error: undefined,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        refetch
      }))

      const result = vi.fn(() => ({
        data: {
          videoTitleUpdate: {
            __typename: 'VideoTitle',
            id: 'title-id',
            value: 'Renamed Title'
          },
          videoUpdate: {
            __typename: 'Video',
            id: mockVideoId,
            label: 'episode',
            slug: 'test-video',
            published: true
          }
        }
      }))

      render(
        <MockedProvider
          mocks={[
            keywordsMock,
            updateMock(
              {
                id: mockVideoId,
                published: true,
                keywordIds: []
              },
              result
            )
          ]}
        >
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      // Select "Published" to trigger the publish-validation refetch.
      fireEvent.mouseDown(await screen.findByLabelText('Status'))
      await waitFor(() => {
        fireEvent.click(screen.getByText('Published'))
      })
      await waitFor(() => expect(refetch).toHaveBeenCalled())

      // Save an unrelated change without touching the label field.
      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'Renamed Title' }
      })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      // The update only matches the mock (and succeeds) if `label` was
      // omitted, i.e. the untouched label was not resent as a stale value.
      await waitFor(() => expect(result).toHaveBeenCalled())
    })

    it('adopts the label retained by a concurrent edit after an unrelated save', async () => {
      // The form's label is untouched, so it was omitted from the mutation
      // and the server never saw it. Another editor's concurrent label
      // change is therefore still whatever the mutation response reports,
      // not the form's own (now stale) submitted value.
      mockVideo({ label: 'episode' })
      const result = vi.fn(() => ({
        data: {
          videoTitleUpdate: {
            __typename: 'VideoTitle',
            id: 'title-id',
            value: 'Renamed Title'
          },
          videoUpdate: {
            __typename: 'Video',
            id: mockVideoId,
            label: 'featureFilm',
            slug: 'test-video',
            published: false
          }
        }
      }))
      render(
        <MockedProvider
          mocks={[
            keywordsMock,
            updateMock(
              {
                id: mockVideoId,
                published: false,
                keywordIds: []
              },
              result
            )
          ]}
        >
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(await screen.findByLabelText('Title'), {
        target: { value: 'Renamed Title' }
      })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => expect(result).toHaveBeenCalled())
      await waitFor(() => {
        expect(
          screen.getByRole('combobox', { name: 'Label' })
        ).toHaveTextContent('Feature Film')
      })
    })

    it('keeps the untouched label selected after a publish-triggered refetch changes it', async () => {
      // Same scenario as above, but the video's own label ("featureFilm")
      // isn't itself valid under its parent, so it only appears in the
      // dropdown because it's pinned as the form's current value. Pinning
      // against the live query value instead of the form baseline would
      // drop it from the options as soon as the refetch returns a different
      // label, leaving the select with no matching option to display.
      let currentVideo = {
        ...mockVideoData.adminVideo,
        label: 'featureFilm',
        parents: [{ id: 'parent-id', label: 'series' }]
      }
      const refetch = vi.fn().mockImplementation(async () => {
        currentVideo = { ...currentVideo, label: 'episode' }
        return { data: { adminVideo: currentVideo } }
      })
      ;(
        useSuspenseQuery as MockedFunction<typeof useSuspenseQuery>
      ).mockImplementation(() => ({
        data: { adminVideo: currentVideo },
        fetchMore: vi.fn(),
        subscribeToMore: vi.fn(),
        client: {} as any,
        error: undefined,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        refetch
      }))

      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      // Select "Published" to trigger the publish-validation refetch.
      fireEvent.mouseDown(await screen.findByLabelText('Status'))
      await waitFor(() => {
        fireEvent.click(screen.getByText('Published'))
      })
      await waitFor(() => expect(refetch).toHaveBeenCalled())

      expect(screen.getByRole('combobox', { name: 'Label' })).toHaveTextContent(
        'Feature Film'
      )
      expect(await openLabelOptions()).toEqual([
        'Episode',
        'Feature Film',
        'Trailer/Preview',
        'Behind The Scenes'
      ])
    })

    it('keeps a newly picked, unsaved label selected after a publish-triggered refetch changes its parent', async () => {
      // The user picks a label that's currently valid but hasn't saved yet.
      // A publish-triggered refetch then changes the parent so that picked
      // label is no longer valid under it, and it isn't the baseline either.
      // Pinning only the baseline (not the live, dirty form value) would
      // drop the just-picked value from the options and render the select
      // blank.
      let currentVideo = {
        ...mockVideoData.adminVideo,
        label: 'trailer',
        parents: [{ id: 'parent-id', label: 'series' }]
      }
      const refetch = vi.fn().mockImplementation(async () => {
        currentVideo = {
          ...currentVideo,
          parents: [{ id: 'parent-id', label: 'featureFilm' }]
        }
        return { data: { adminVideo: currentVideo } }
      })
      ;(
        useSuspenseQuery as MockedFunction<typeof useSuspenseQuery>
      ).mockImplementation(() => ({
        data: { adminVideo: currentVideo },
        fetchMore: vi.fn(),
        subscribeToMore: vi.fn(),
        client: {} as any,
        error: undefined,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        refetch
      }))

      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      const user = userEvent.setup()
      await user.click(await screen.findByLabelText('Label'))
      await user.click(screen.getByRole('option', { name: 'Episode' }))

      // Select "Published" to trigger the publish-validation refetch.
      fireEvent.mouseDown(screen.getByLabelText('Status'))
      await waitFor(() => {
        fireEvent.click(screen.getByText('Published'))
      })
      await waitFor(() => expect(refetch).toHaveBeenCalled())

      expect(screen.getByRole('combobox', { name: 'Label' })).toHaveTextContent(
        'Episode'
      )
      expect(await openLabelOptions()).toEqual(
        expect.arrayContaining(['Episode'])
      )
    })

    it('validates against the fresh label when an unrelated editor changed it on the server', async () => {
      // The form's label is untouched ("series", a container type that
      // needs no published content), but another editor changed the saved
      // label to "episode" (a content type) before this publish attempt's
      // refetch. The missing-content check must use the fresh label, not
      // the form's stale, unchanged value, or it would wrongly let an
      // episode with no variant publish.
      let currentVideo = {
        ...mockVideoData.adminVideo,
        label: 'series',
        variant: null
      }
      const refetch = vi.fn().mockImplementation(async () => {
        currentVideo = { ...currentVideo, label: 'episode' }
        return { data: { adminVideo: currentVideo } }
      })
      ;(
        useSuspenseQuery as MockedFunction<typeof useSuspenseQuery>
      ).mockImplementation(() => ({
        data: { adminVideo: currentVideo },
        fetchMore: vi.fn(),
        subscribeToMore: vi.fn(),
        client: {} as any,
        error: undefined,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        refetch
      }))

      render(
        <MockedProvider mocks={[keywordsMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      // Select "Published" without touching the label field.
      fireEvent.mouseDown(await screen.findByLabelText('Status'))
      await waitFor(() => {
        fireEvent.click(screen.getByText('Published'))
      })

      await waitFor(() => {
        expect(
          screen.getByText('Cannot Publish - Missing Required Fields')
        ).toBeInTheDocument()
        expect(screen.getByText('Published Video Content')).toBeInTheDocument()
        expect(screen.getByDisplayValue('unpublished')).toBeInTheDocument()
      })

      // The explanation must match the error that actually fired (the
      // fresh "episode" label needs content), not the form's stale
      // "series" label, which would wrongly claim content isn't required.
      expect(
        screen.getByText(
          'At least one published video variant with streaming content is required'
        )
      ).toBeInTheDocument()
      expect(
        screen.queryByText('Not required for collections/series')
      ).not.toBeInTheDocument()
    })

    it('sends the label when the user changes it', async () => {
      mockVideo({ label: 'series' })
      const result = vi.fn(() => ({
        data: {
          videoTitleUpdate: {
            __typename: 'VideoTitle',
            id: 'title-id',
            value: 'Renamed Title'
          },
          videoUpdate: {
            __typename: 'Video',
            id: mockVideoId,
            label: 'episode',
            slug: 'test-video',
            published: false
          }
        }
      }))
      render(
        <MockedProvider
          mocks={[
            keywordsMock,
            updateMock(
              {
                id: mockVideoId,
                published: false,
                label: 'episode',
                keywordIds: []
              },
              result
            )
          ]}
        >
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      const user = userEvent.setup()
      await user.click(await screen.findByLabelText('Label'))
      await user.click(screen.getByRole('option', { name: 'Episode' }))
      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'Renamed Title' }
      })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => expect(result).toHaveBeenCalled())
    })
  })

  describe('Video URL', () => {
    const publishedVideoData = {
      adminVideo: {
        ...mockVideoData.adminVideo,
        published: true
      }
    }

    function mockVideo(data: typeof mockVideoData): void {
      const mockedUseSuspenseQuery = useSuspenseQuery as MockedFunction<
        typeof useSuspenseQuery
      >
      mockedUseSuspenseQuery.mockReturnValue({
        data,
        fetchMore: vi.fn(),
        subscribeToMore: vi.fn(),
        client: {} as any,
        error: undefined,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        refetch: vi.fn().mockResolvedValue({ data })
      })
    }

    function updateVideoInformationMock({
      slug,
      published,
      title = 'Test Video Title'
    }: {
      slug: string
      published: boolean
      title?: string
    }): MockLink.MockedResponse {
      return {
        request: {
          query: UPDATE_VIDEO_INFORMATION,
          variables: {
            // The form only sends the slug and label when the publisher
            // edited them, so an unedited field cannot undo a concurrent
            // change on the server.
            infoInput: {
              id: mockVideoId,
              ...(slug !== mockVideoData.adminVideo.slug ? { slug } : {}),
              published,
              keywordIds: []
            },
            titleInput: { id: 'title-id', value: title }
          }
        },
        result: vi.fn(() => ({
          data: {
            videoTitleUpdate: {
              __typename: 'VideoTitle',
              id: 'title-id',
              value: title
            },
            videoUpdate: {
              __typename: 'Video',
              id: mockVideoId,
              label: 'featureFilm',
              slug,
              published
            }
          }
        }))
      }
    }

    it('sends the edited slug without the URL prefix', async () => {
      const updateMock = updateVideoInformationMock({
        slug: 'new-slug',
        published: false
      })

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(screen.getByLabelText('Video URL'), {
        target: { value: 'new-slug' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(updateMock.result).toHaveBeenCalled())
      expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
        'Successfully updated video information',
        { variant: 'success' }
      )
    })

    it('strips a pasted URL prefix from the submitted slug', async () => {
      const updateMock = updateVideoInformationMock({
        slug: 'new-slug',
        published: false
      })

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(screen.getByLabelText('Video URL'), {
        target: { value: 'https://www.jesusfilm.org/watch/new-slug' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(updateMock.result).toHaveBeenCalled())
    })

    it('asks for confirmation before changing a published video URL', async () => {
      mockVideo(publishedVideoData)
      const updateMock = updateVideoInformationMock({
        slug: 'new-slug',
        published: true
      })

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(screen.getByLabelText('Video URL'), {
        target: { value: 'new-slug' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveTextContent('Change Video URL?')
      expect(dialog).toHaveTextContent(
        'from jesusfilm.org/watch/test-video to jesusfilm.org/watch/new-slug'
      )
      expect(updateMock.result).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: 'Change URL' }))

      await waitFor(() => expect(updateMock.result).toHaveBeenCalled())
    })

    it('does not change a published video URL when confirmation is cancelled', async () => {
      mockVideo(publishedVideoData)
      const updateMock = updateVideoInformationMock({
        slug: 'new-slug',
        published: true
      })

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(screen.getByLabelText('Video URL'), {
        target: { value: 'new-slug' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await screen.findByRole('dialog')
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      expect(updateMock.result).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Video URL')).toHaveValue('new-slug')
    })

    it('saves a published video without confirmation when the URL is unchanged', async () => {
      mockVideo(publishedVideoData)
      const updateMock = updateVideoInformationMock({
        slug: 'test-video',
        published: true,
        title: 'New Title'
      })

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'New Title' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(updateMock.result).toHaveBeenCalled())
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('does not rename the video back when the query reports a rename made elsewhere', async () => {
      mockVideo(publishedVideoData)
      const result = vi.fn(() => ({
        data: {
          videoTitleUpdate: {
            __typename: 'VideoTitle',
            id: 'title-id',
            value: 'Renamed Title'
          },
          videoUpdate: {
            __typename: 'Video',
            id: mockVideoId,
            label: 'featureFilm',
            slug: 'renamed-elsewhere',
            published: true
          }
        }
      }))
      const unrelatedSaveMock: MockLink.MockedResponse = {
        request: {
          query: UPDATE_VIDEO_INFORMATION,
          variables: {
            infoInput: { id: mockVideoId, published: true, keywordIds: [] },
            titleInput: { id: 'title-id', value: 'Renamed Title' }
          }
        },
        result
      }
      const { rerender } = render(
        <MockedProvider mocks={[keywordsMock, unrelatedSaveMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )
      expect(await screen.findByLabelText('Video URL')).toHaveValue(
        'test-video'
      )

      // Another publisher renames the video; the query now reports the new
      // slug while this form still holds the one it loaded with.
      mockVideo({
        adminVideo: {
          ...publishedVideoData.adminVideo,
          slug: 'renamed-elsewhere'
        }
      })
      rerender(
        <MockedProvider mocks={[keywordsMock, unrelatedSaveMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'Renamed Title' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(result).toHaveBeenCalled())
      expect(screen.queryByText('Change Video URL?')).not.toBeInTheDocument()
      await waitFor(() =>
        expect(screen.getByLabelText('Video URL')).toHaveValue(
          'renamed-elsewhere'
        )
      )
    })

    it('shows a slug format error on the URL field without saving', async () => {
      const updateMock = updateVideoInformationMock({
        slug: 'My_Video',
        published: false
      })

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      const urlInput = screen.getByLabelText('Video URL')
      fireEvent.change(urlInput, { target: { value: 'My_Video' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() =>
        expect(urlInput).toHaveAccessibleDescription(
          'Slug must be all lowercase'
        )
      )
      expect(urlInput).toHaveAttribute('aria-invalid', 'true')
      expect(updateMock.result).not.toHaveBeenCalled()
    })

    it('saves an unchanged legacy slug that is not public-style', async () => {
      mockVideo({
        adminVideo: { ...mockVideoData.adminVideo, slug: 'Legacy_Slug' }
      })
      const result = vi.fn(() => ({
        data: {
          videoTitleUpdate: {
            __typename: 'VideoTitle',
            id: 'title-id',
            value: 'New Title'
          },
          videoUpdate: {
            __typename: 'Video',
            id: mockVideoId,
            label: 'featureFilm',
            slug: 'Legacy_Slug',
            published: false
          }
        }
      }))
      const updateMock: MockLink.MockedResponse = {
        request: {
          query: UPDATE_VIDEO_INFORMATION,
          variables: {
            infoInput: { id: mockVideoId, published: false, keywordIds: [] },
            titleInput: { id: 'title-id', value: 'New Title' }
          }
        },
        result
      }

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'New Title' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(result).toHaveBeenCalled())
    })

    it('saves a video that has no slug without requiring a URL', async () => {
      mockVideo({
        adminVideo: { ...mockVideoData.adminVideo, slug: '' }
      })
      const result = vi.fn(() => ({
        data: {
          videoTitleUpdate: {
            __typename: 'VideoTitle',
            id: 'title-id',
            value: 'New Title'
          },
          videoUpdate: {
            __typename: 'Video',
            id: mockVideoId,
            label: 'featureFilm',
            slug: '',
            published: false
          }
        }
      }))
      const updateMock: MockLink.MockedResponse = {
        request: {
          query: UPDATE_VIDEO_INFORMATION,
          variables: {
            infoInput: { id: mockVideoId, published: false, keywordIds: [] },
            titleInput: { id: 'title-id', value: 'New Title' }
          }
        },
        result
      }

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'New Title' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(result).toHaveBeenCalled())
      expect(screen.queryByText('URL is required')).not.toBeInTheDocument()
    })

    it('still requires a URL when clearing an existing slug', async () => {
      const updateMock = updateVideoInformationMock({
        slug: '',
        published: false
      })

      render(
        <MockedProvider mocks={[keywordsMock, updateMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      const urlInput = screen.getByLabelText('Video URL')
      fireEvent.change(urlInput, { target: { value: '' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() =>
        expect(urlInput).toHaveAccessibleDescription('URL is required')
      )
      expect(updateMock.result).not.toHaveBeenCalled()
    })

    it('shows a slug collision error on the URL field', async () => {
      const slugTakenMock: MockLink.MockedResponse = {
        request: {
          query: UPDATE_VIDEO_INFORMATION,
          variables: {
            infoInput: {
              id: mockVideoId,
              slug: 'taken-slug',
              published: false,
              keywordIds: []
            },
            titleInput: { id: 'title-id', value: 'Test Video Title' }
          }
        },
        result: {
          errors: [
            {
              message: 'Video slug already exists',
              extensions: {
                code: 'NOT_UNIQUE_ERROR',
                location: [{ path: ['input', 'slug'], value: 'taken-slug' }]
              }
            }
          ]
        }
      }

      render(
        <MockedProvider mocks={[keywordsMock, slugTakenMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      const urlInput = screen.getByLabelText('Video URL')
      fireEvent.change(urlInput, { target: { value: 'taken-slug' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(
        await screen.findByText('Video slug already exists')
      ).toBeInTheDocument()
      expect(urlInput).toHaveAttribute('aria-invalid', 'true')
      expect(urlInput).toHaveAccessibleDescription('Video slug already exists')
      expect(mockEnqueueSnackbar).not.toHaveBeenCalledWith(
        'Failed to update video information',
        { variant: 'error' }
      )
    })

    describe('after a save', () => {
      // `useSuspenseQuery` keeps returning the load-time video here, as the
      // real cache does: the mutation response never updates `adminVideo`.
      async function saveUrl(url: string): Promise<void> {
        fireEvent.change(screen.getByLabelText('Video URL'), {
          target: { value: url }
        })
        const saveButton = screen.getByRole('button', { name: 'Save' })
        await waitFor(() => expect(saveButton).toBeEnabled())
        fireEvent.click(saveButton)
      }

      async function selectStatus(status: string): Promise<void> {
        fireEvent.mouseDown(screen.getByLabelText('Status'))
        fireEvent.click(await screen.findByRole('option', { name: status }))
        await waitFor(() =>
          expect(screen.getByLabelText('Status')).toHaveTextContent(status)
        )
      }

      async function expectSaved(times: number): Promise<void> {
        await waitFor(() =>
          expect(
            mockEnqueueSnackbar.mock.calls.filter(
              ([message]) =>
                message === 'Successfully updated video information'
            )
          ).toHaveLength(times)
        )
        await waitFor(() =>
          expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
        )
      }

      it('publish, then rename shows the confirmation dialog', async () => {
        const publishMock = updateVideoInformationMock({
          slug: 'test-video',
          published: true
        })
        const renameMock = updateVideoInformationMock({
          slug: 'new-slug',
          published: true
        })

        render(
          <MockedProvider mocks={[keywordsMock, publishMock, renameMock]}>
            <VideoInformation videoId={mockVideoId} />
          </MockedProvider>
        )

        await selectStatus('Published')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await expectSaved(1)

        await saveUrl('new-slug')

        expect(await screen.findByRole('dialog')).toHaveTextContent(
          'from jesusfilm.org/watch/test-video to jesusfilm.org/watch/new-slug'
        )
        expect(renameMock.result).not.toHaveBeenCalled()
      })

      it('unpublish, then rename saves without the confirmation dialog', async () => {
        mockVideo(publishedVideoData)
        const unpublishMock = updateVideoInformationMock({
          slug: 'test-video',
          published: false
        })
        const renameMock = updateVideoInformationMock({
          slug: 'new-slug',
          published: false
        })

        render(
          <MockedProvider mocks={[keywordsMock, unpublishMock, renameMock]}>
            <VideoInformation videoId={mockVideoId} />
          </MockedProvider>
        )

        await selectStatus('Draft')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await expectSaved(1)

        await saveUrl('new-slug')

        await waitFor(() => expect(renameMock.result).toHaveBeenCalled())
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })

      it("rename twice shows the saved slug as 'from' in the second dialog", async () => {
        mockVideo(publishedVideoData)
        const firstRenameMock = updateVideoInformationMock({
          slug: 'second-slug',
          published: true
        })

        render(
          <MockedProvider mocks={[keywordsMock, firstRenameMock]}>
            <VideoInformation videoId={mockVideoId} />
          </MockedProvider>
        )

        await saveUrl('second-slug')
        await screen.findByRole('dialog')
        fireEvent.click(screen.getByRole('button', { name: 'Change URL' }))
        await expectSaved(1)
        await waitFor(() =>
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        )

        await saveUrl('third-slug')

        expect(await screen.findByRole('dialog')).toHaveTextContent(
          'from jesusfilm.org/watch/second-slug to jesusfilm.org/watch/third-slug'
        )
      })

      it('links to the public page at the saved slug', async () => {
        const renameMock = updateVideoInformationMock({
          slug: 'new-slug',
          published: false
        })

        render(
          <MockedProvider mocks={[keywordsMock, renameMock]}>
            <VideoInformation videoId={mockVideoId} />
          </MockedProvider>
        )

        const publicPageLink = screen.getByRole('link', {
          name: 'View public watch page'
        })
        expect(publicPageLink).toHaveAttribute(
          'href',
          expect.stringContaining('/watch/test-video.html/en.html')
        )

        await saveUrl('new-slug')
        await expectSaved(1)

        expect(publicPageLink).toHaveAttribute(
          'href',
          expect.stringContaining('/watch/new-slug.html/en.html')
        )
      })

      it('enables the public page link once the video is published', async () => {
        const publishMock = updateVideoInformationMock({
          slug: 'test-video',
          published: true
        })

        render(
          <MockedProvider mocks={[keywordsMock, publishMock]}>
            <VideoInformation videoId={mockVideoId} />
          </MockedProvider>
        )

        const publicPageLink = screen.getByRole('link', {
          name: 'View public watch page'
        })
        expect(publicPageLink).toHaveAttribute('aria-disabled', 'true')

        await selectStatus('Published')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await expectSaved(1)

        expect(publicPageLink).not.toHaveAttribute('aria-disabled')
      })
    })

    it('asks for confirmation when a refetch shows the video was published elsewhere', async () => {
      // The form loads a draft, then another publisher publishes it. Picking
      // "Published" refetches the video, which now reports it as live.
      let currentData: typeof mockVideoData = mockVideoData
      const refetch = vi.fn().mockImplementation(async () => {
        currentData = publishedVideoData
        return { data: currentData }
      })
      ;(
        useSuspenseQuery as MockedFunction<typeof useSuspenseQuery>
      ).mockImplementation(() => ({
        data: currentData,
        fetchMore: vi.fn(),
        subscribeToMore: vi.fn(),
        client: {} as any,
        error: undefined,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        refetch
      }))
      const renameMock = updateVideoInformationMock({
        slug: 'new-slug',
        published: true
      })

      render(
        <MockedProvider mocks={[keywordsMock, renameMock]}>
          <VideoInformation videoId={mockVideoId} />
        </MockedProvider>
      )

      fireEvent.mouseDown(screen.getByLabelText('Status'))
      fireEvent.click(await screen.findByRole('option', { name: 'Published' }))
      await waitFor(() =>
        expect(screen.getByLabelText('Status')).toHaveTextContent('Published')
      )
      fireEvent.change(screen.getByLabelText('Video URL'), {
        target: { value: 'new-slug' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('dialog')).toHaveTextContent(
        'Change Video URL?'
      )
      expect(renameMock.result).not.toHaveBeenCalled()
    })

    describe('when the save fails', () => {
      function failedRenameMock(
        failure: Pick<MockLink.MockedResponse, 'result' | 'error'>,
        { slug = 'new-slug', published = false } = {}
      ): MockLink.MockedResponse {
        return {
          request: updateVideoInformationMock({ slug, published }).request,
          ...failure
        }
      }

      it.each([
        {
          name: 'a non-slug GraphQL error',
          failure: {
            result: {
              errors: [
                {
                  message: 'Something broke',
                  extensions: { code: 'INTERNAL_SERVER_ERROR' }
                }
              ]
            }
          }
        },
        {
          name: 'a network error',
          failure: { error: new Error('Failed to fetch') }
        }
      ])(
        'shows the failure snackbar and leaves the form dirty on $name',
        async ({ failure }) => {
          render(
            <MockedProvider mocks={[keywordsMock, failedRenameMock(failure)]}>
              <VideoInformation videoId={mockVideoId} />
            </MockedProvider>
          )

          const urlInput = screen.getByLabelText('Video URL')
          fireEvent.change(urlInput, { target: { value: 'new-slug' } })
          fireEvent.click(screen.getByRole('button', { name: 'Save' }))

          await waitFor(() =>
            expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
              'Failed to update video information',
              { variant: 'error' }
            )
          )
          expect(mockEnqueueSnackbar).not.toHaveBeenCalledWith(
            'Successfully updated video information',
            { variant: 'success' }
          )
          expect(urlInput).toHaveValue('new-slug')
          expect(urlInput).toHaveAttribute('aria-invalid', 'false')
          expect(
            screen.getByRole('button', { name: 'Cancel' })
          ).toBeInTheDocument()
          await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
          )
        }
      )

      it('sends a uniqueness error on another field to the snackbar', async () => {
        render(
          <MockedProvider
            mocks={[
              keywordsMock,
              failedRenameMock({
                result: {
                  errors: [
                    {
                      message: 'Keyword already exists',
                      extensions: {
                        code: 'NOT_UNIQUE_ERROR',
                        location: [
                          { path: ['input', 'keywordIds'], value: 'keyword-1' }
                        ]
                      }
                    }
                  ]
                }
              })
            ]}
          >
            <VideoInformation videoId={mockVideoId} />
          </MockedProvider>
        )

        const urlInput = screen.getByLabelText('Video URL')
        fireEvent.change(urlInput, { target: { value: 'new-slug' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() =>
          expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
            'Failed to update video information',
            { variant: 'error' }
          )
        )
        expect(urlInput).toHaveAttribute('aria-invalid', 'false')
        expect(
          screen.queryByText('Keyword already exists')
        ).not.toBeInTheDocument()
      })

      it('shows a collision after confirming on the URL field and lets the publisher save again', async () => {
        mockVideo(publishedVideoData)
        const retryMock = updateVideoInformationMock({
          slug: 'free-slug',
          published: true
        })

        render(
          <MockedProvider
            mocks={[
              keywordsMock,
              failedRenameMock(
                {
                  result: {
                    errors: [
                      {
                        message: 'Video slug already exists',
                        extensions: {
                          code: 'NOT_UNIQUE_ERROR',
                          location: [
                            { path: ['input', 'slug'], value: 'taken-slug' }
                          ]
                        }
                      }
                    ]
                  }
                },
                { slug: 'taken-slug', published: true }
              ),
              retryMock
            ]}
          >
            <VideoInformation videoId={mockVideoId} />
          </MockedProvider>
        )

        const urlInput = screen.getByLabelText('Video URL')
        fireEvent.change(urlInput, { target: { value: 'taken-slug' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await screen.findByRole('dialog')
        fireEvent.click(screen.getByRole('button', { name: 'Change URL' }))

        await waitFor(() =>
          expect(urlInput).toHaveAccessibleDescription(
            'Video slug already exists'
          )
        )
        expect(urlInput).toHaveAttribute('aria-invalid', 'true')
        await waitFor(() =>
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        )

        fireEvent.change(urlInput, { target: { value: 'free-slug' } })
        const saveButton = screen.getByRole('button', { name: 'Save' })
        await waitFor(() => expect(saveButton).toBeEnabled())
        fireEvent.click(saveButton)
        await screen.findByRole('dialog')
        fireEvent.click(screen.getByRole('button', { name: 'Change URL' }))

        await waitFor(() => expect(retryMock.result).toHaveBeenCalled())
        await waitFor(() => expect(urlInput).toHaveValue('free-slug'))
      })
    })
  })
})
