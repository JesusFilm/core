import { NetworkStatus, OperationVariables } from '@apollo/client'
import { useMutation, useQuery } from '@apollo/client/react'
import { MockedProvider } from '@apollo/client/testing/react'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { SnackbarProvider } from 'notistack'
import { type MockedFunction } from 'vitest'

import ClientLayout from './layout'

// Mock useQuery and useMutation hooks
vi.mock('@apollo/client/react', async () => {
  const original = await vi.importActual('@apollo/client/react')
  return {
    ...original,
    useQuery: vi.fn(),
    useMutation: vi.fn()
  }
})

vi.mock('@mui/material/useMediaQuery', () => ({
  __esModule: true,
  default: () => false
}))

const mockPush = vi.fn()
const mockRefetch = vi.fn()
const mockUpdateVariant = vi.fn()
const mockEnqueueSnackbar = vi.fn()

// Mock next/navigation with a function to change pathname
let mockPathname = '/videos/video123/audio'
const mockUsePathname = vi.fn(() => mockPathname)

vi.mock('next/navigation', () => ({
  useParams: () => ({ videoId: 'video123' }),
  useRouter: () => ({
    push: mockPush
  }),
  usePathname: () => mockUsePathname()
}))

// Mock notistack
vi.mock('notistack', () => ({
  useSnackbar: () => ({
    enqueueSnackbar: mockEnqueueSnackbar
  }),
  SnackbarProvider: ({ children }: { children: React.ReactNode }) => children
}))

describe('ClientLayout', () => {
  const mockVideoVariants = [
    {
      id: 'variant1',
      published: true,
      language: {
        id: 'lang1',
        slug: 'english',
        name: [{ value: 'English' }]
      }
    },
    {
      id: 'variant2',
      published: false,
      language: {
        id: 'lang2',
        slug: 'spanish',
        name: [{ value: 'Spanish' }]
      }
    },
    {
      id: 'variant3',
      published: true,
      language: {
        id: 'lang3',
        slug: 'french',
        name: [{ value: 'French' }]
      }
    }
  ]

  beforeEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()

    // Default mock implementation for useQuery
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const mockedUseMutation = useMutation as MockedFunction<typeof useMutation>

    // Create a complete mock for the QueryResult
    const mockQueryResult: useQuery.Result<
      any,
      OperationVariables,
      'empty' | 'complete' | 'streaming',
      Partial<OperationVariables>
    > = {
      data: {
        adminVideo: {
          id: 'video123',
          slug: 'test-video',
          published: true,
          variants: mockVideoVariants
        }
      },
      loading: false,
      error: undefined,
      fetchMore: vi.fn(),
      refetch: mockRefetch,
      dataState: 'complete' as const,
      networkStatus: NetworkStatus.ready,
      client: {} as any,
      startPolling: vi.fn(),
      stopPolling: vi.fn(),
      subscribeToMore: vi.fn(),
      updateQuery: vi.fn(),
      observable: {} as any,
      variables: { id: 'video123' },
      previousData: undefined
    }

    mockedUseQuery.mockReturnValue(mockQueryResult)

    // Mock useMutation for video variant updates
    mockedUseMutation.mockReturnValue([
      mockUpdateVariant,
      {
        loading: false,
        error: undefined,
        data: undefined,
        called: false,
        client: {} as any,
        reset: vi.fn()
      }
    ])

    // Mock document.getElementById to return a fake element with getBoundingClientRect
    document.getElementById = vi.fn().mockImplementation(() => ({
      getBoundingClientRect: () => ({
        width: 800,
        height: 600
      })
    }))
  })

  it('should render variants', () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('queries and renders server-filtered incomplete uploads for the current video', () => {
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const uploadStartPolling = vi.fn()
    const uploadStopPolling = vi.fn()

    mockedUseQuery
      .mockReturnValueOnce({
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: { id: 'video123' },
        previousData: undefined
      })
      .mockReturnValueOnce({
        data: {
          videoVariantUploads: [
            {
              id: 'upload-old-failed',
              source: 'videos-admin',
              sourceKey: 'source-key-1',
              status: 'failed',
              videoId: 'video123',
              languageId: '184631',
              language: {
                id: '184631',
                name: [{ value: 'Upload English' }]
              },
              edition: 'base',
              originalFilename: 'test-video.mp4',
              contentType: 'video/mp4',
              contentLength: '12345',
              errorMessage: 'Mux video processing errored',
              r2AssetId: 'r2-id',
              muxVideoId: 'mux-id',
              videoVariantId: null,
              updatedAt: '2026-06-18T00:00:00.000Z',
              createdAt: '2026-06-18T00:00:00.000Z'
            }
          ]
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: uploadStartPolling,
        stopPolling: uploadStopPolling,
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: {
          input: {
            videoId: 'video123',
            statuses: [
              'created',
              'r2Prepared',
              'r2Uploaded',
              'muxCreated',
              'muxReady',
              'failed'
            ]
          },
          limit: 100,
          languageId: '529'
        },
        previousData: undefined
      })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(mockedUseQuery).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        variables: {
          input: {
            videoId: 'video123',
            statuses: [
              'created',
              'r2Prepared',
              'r2Uploaded',
              'muxCreated',
              'muxReady',
              'failed'
            ]
          },
          limit: 100,
          languageId: '529'
        }
      })
    )
    expect(screen.getByText('Upload English')).toBeTruthy()
    expect(screen.getByText(/184631/)).toBeTruthy()
    expect(screen.getByText('Mux video processing errored')).toBeTruthy()
    expect(screen.getByLabelText('view upload details')).toBeTruthy()
    expect(screen.getByLabelText('copy upload details')).toBeTruthy()
    expect(screen.queryByText(/Upload id:/)).toBeNull()
  })

  describe('demoting superseded variant upload attempts', () => {
    function buildAdminVideoResult() {
      return {
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: { id: 'video123' },
        previousData: undefined
      }
    }

    function buildUploadsResult(
      uploads: unknown[],
      overrides: { startPolling?: () => void; stopPolling?: () => void } = {}
    ) {
      return {
        data: { videoVariantUploads: uploads },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: vi.fn(),
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: overrides.startPolling ?? vi.fn(),
        stopPolling: overrides.stopPolling ?? vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: {},
        previousData: undefined
      }
    }

    function makeUpload(overrides: Record<string, unknown>) {
      return {
        id: 'upload-id',
        source: 'videos-admin',
        status: 'failed',
        videoId: 'video123',
        languageId: 'lang-a',
        edition: 'base',
        originalFilename: 'test-video.mp4',
        errorMessage: null,
        muxVideoId: null,
        videoVariantId: null,
        updatedAt: '2026-06-18T00:00:00.000Z',
        createdAt: '2026-06-18T00:00:00.000Z',
        ...overrides
      }
    }

    it('demotes an attempt into collapsed history when a later attempt for the same language and edition succeeded', () => {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>

      mockedUseQuery
        .mockReturnValueOnce(buildAdminVideoResult())
        .mockReturnValueOnce(
          buildUploadsResult([
            makeUpload({
              id: 'upload-failed-old',
              status: 'failed',
              errorMessage: 'boom',
              createdAt: '2026-06-01T00:00:00.000Z'
            }),
            makeUpload({
              id: 'upload-success',
              status: 'variantCreated',
              createdAt: '2026-06-02T00:00:00.000Z'
            })
          ])
        )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(screen.queryByText('Failed')).toBeNull()
      expect(screen.queryByText('boom')).toBeNull()
      expect(screen.getByText('1 previous attempt')).toBeTruthy()
      expect(screen.queryByText('Retry')).toBeNull()
      expect(screen.queryByText('Add again')).toBeNull()
    })

    it('fetches successful attempts separately so they cannot evict incomplete attempts from the 100-row budget', () => {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
      // 100 incomplete rows fill the incomplete query's whole budget, and the
      // successes live in their own query instead of sharing that budget.
      const incompleteRows = Array.from({ length: 100 }, (_, index) =>
        makeUpload({
          id: `upload-failed-${index}`,
          status: 'failed',
          languageId: `lang-${index}`,
          errorMessage: `error-${index}`,
          createdAt: '2026-06-01T00:00:00.000Z'
        })
      )

      mockedUseQuery.mockImplementation(((_query: unknown, options: any) => {
        const statuses: string[] | undefined =
          options?.variables?.input?.statuses
        if (statuses == null) return buildAdminVideoResult()
        if (statuses.includes('variantCreated')) {
          return buildUploadsResult([
            makeUpload({
              id: 'upload-success-0',
              status: 'variantCreated',
              languageId: 'lang-0',
              createdAt: '2026-06-02T00:00:00.000Z'
            })
          ])
        }
        return buildUploadsResult(incompleteRows)
      }) as any)

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      const requestedStatuses = mockedUseQuery.mock.calls.map(
        ([, options]) => (options as any)?.variables?.input?.statuses
      )
      expect(requestedStatuses).toContainEqual(
        expect.not.arrayContaining(['variantCreated'])
      )
      expect(requestedStatuses).toContainEqual(['variantCreated'])
      expect(screen.getByText('1 previous attempt')).toBeTruthy()
      expect(screen.queryByText('error-0')).toBeNull()
      expect(screen.getAllByText('Failed')).toHaveLength(99)
    })

    it('keeps an attempt outstanding when its only later success is for a different edition', () => {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>

      mockedUseQuery
        .mockReturnValueOnce(buildAdminVideoResult())
        .mockReturnValueOnce(
          buildUploadsResult([
            makeUpload({
              id: 'upload-failed-base',
              status: 'failed',
              edition: 'base',
              errorMessage: 'still broken',
              createdAt: '2026-06-01T00:00:00.000Z'
            }),
            makeUpload({
              id: 'upload-success-burned-in',
              status: 'variantCreated',
              edition: 'burnedIn',
              createdAt: '2026-06-02T00:00:00.000Z'
            })
          ])
        )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(screen.getByText('Failed')).toBeTruthy()
      expect(screen.getByText('still broken')).toBeTruthy()
      expect(screen.getByText('Retry')).toBeTruthy()
      expect(screen.queryByText(/previous attempt/)).toBeNull()
    })

    it('keeps an attempt outstanding when its only later success is for a different audio language', () => {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>

      mockedUseQuery
        .mockReturnValueOnce(buildAdminVideoResult())
        .mockReturnValueOnce(
          buildUploadsResult([
            makeUpload({
              id: 'upload-failed-lang-a',
              status: 'failed',
              languageId: 'lang-a',
              errorMessage: 'still broken',
              createdAt: '2026-06-01T00:00:00.000Z'
            }),
            makeUpload({
              id: 'upload-success-lang-b',
              status: 'variantCreated',
              languageId: 'lang-b',
              createdAt: '2026-06-02T00:00:00.000Z'
            })
          ])
        )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(screen.getByText('Failed')).toBeTruthy()
      expect(screen.getByText('still broken')).toBeTruthy()
      expect(screen.queryByText(/previous attempt/)).toBeNull()
    })

    it('keeps a failure that happened after the most recent success outstanding', () => {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>

      mockedUseQuery
        .mockReturnValueOnce(buildAdminVideoResult())
        .mockReturnValueOnce(
          buildUploadsResult([
            makeUpload({
              id: 'upload-success',
              status: 'variantCreated',
              createdAt: '2026-06-01T00:00:00.000Z'
            }),
            makeUpload({
              id: 'upload-failed-after-success',
              status: 'failed',
              errorMessage: 'newest failure',
              createdAt: '2026-06-02T00:00:00.000Z'
            })
          ])
        )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(screen.getByText('Failed')).toBeTruthy()
      expect(screen.getByText('newest failure')).toBeTruthy()
      expect(screen.queryByText(/previous attempt/)).toBeNull()
    })

    it('collapses several superseded attempts into one summary reporting the count, and reveals each attempt on expand', () => {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>

      mockedUseQuery
        .mockReturnValueOnce(buildAdminVideoResult())
        .mockReturnValueOnce(
          buildUploadsResult([
            makeUpload({
              id: 'attempt-1',
              status: 'failed',
              originalFilename: 'attempt-1.mp4',
              errorMessage: 'attempt 1 failed',
              createdAt: '2026-06-01T00:00:00.000Z'
            }),
            makeUpload({
              id: 'attempt-2',
              status: 'failed',
              originalFilename: 'attempt-2.mp4',
              errorMessage: 'attempt 2 failed',
              createdAt: '2026-06-02T00:00:00.000Z'
            }),
            makeUpload({
              id: 'attempt-3',
              status: 'failed',
              originalFilename: 'attempt-3.mp4',
              errorMessage: 'attempt 3 failed',
              createdAt: '2026-06-03T00:00:00.000Z'
            }),
            makeUpload({
              id: 'attempt-success',
              status: 'variantCreated',
              createdAt: '2026-06-04T00:00:00.000Z'
            })
          ])
        )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(screen.getByText('3 previous attempts')).toBeTruthy()
      expect(screen.queryByText('attempt-1.mp4')).toBeNull()

      fireEvent.click(
        screen.getByLabelText('Language lang-a previous attempts')
      )

      expect(screen.getByText('attempt-1.mp4')).toBeTruthy()
      expect(screen.getByText('attempt-2.mp4')).toBeTruthy()
      expect(screen.getByText('attempt-3.mp4')).toBeTruthy()
      expect(screen.getByText('attempt 1 failed')).toBeTruthy()
      expect(screen.queryByText('Retry')).toBeNull()
      expect(screen.queryByText('Add again')).toBeNull()
    })

    it('starts polling while an outstanding attempt exists and does not when only superseded attempts remain', () => {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
      const outstandingStartPolling = vi.fn()
      const outstandingStopPolling = vi.fn()

      mockedUseQuery
        .mockReturnValueOnce(buildAdminVideoResult())
        .mockReturnValueOnce(
          buildUploadsResult(
            [
              makeUpload({
                id: 'upload-outstanding',
                status: 'failed',
                createdAt: '2026-06-01T00:00:00.000Z'
              })
            ],
            {
              startPolling: outstandingStartPolling,
              stopPolling: outstandingStopPolling
            }
          )
        )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(outstandingStartPolling).toHaveBeenCalledWith(3000)

      const supersededStartPolling = vi.fn()
      const supersededStopPolling = vi.fn()

      mockedUseQuery
        .mockReturnValueOnce(buildAdminVideoResult())
        .mockReturnValueOnce(
          buildUploadsResult(
            [
              makeUpload({
                id: 'upload-outstanding',
                status: 'failed',
                createdAt: '2026-06-01T00:00:00.000Z'
              }),
              makeUpload({
                id: 'upload-success',
                status: 'variantCreated',
                createdAt: '2026-06-02T00:00:00.000Z'
              })
            ],
            {
              startPolling: supersededStartPolling,
              stopPolling: supersededStopPolling
            }
          )
        )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(supersededStartPolling).not.toHaveBeenCalled()
      expect(supersededStopPolling).toHaveBeenCalled()
    })
  })

  it('copies persisted upload debug details to the clipboard', async () => {
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    })

    mockedUseQuery
      .mockReturnValueOnce({
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: { id: 'video123' },
        previousData: undefined
      })
      .mockReturnValueOnce({
        data: {
          videoVariantUploads: [
            {
              id: 'upload-debug-id',
              source: 'qa-528-test-data',
              sourceKey: 'debug-source-key',
              status: 'muxCreated',
              videoId: 'video123',
              languageId: '10685',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              contentType: 'video/mp4',
              contentLength: '12345',
              errorMessage: null,
              r2AssetId: 'r2-debug-id',
              muxVideoId: 'mux-debug-id',
              muxNonStandardInputDetectedAt: null,
              videoVariantId: null,
              updatedAt: '2026-06-18T00:45:00.000Z',
              createdAt: '2026-06-18T00:30:00.000Z'
            }
          ]
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: {},
        previousData: undefined
      })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getByLabelText('copy upload details'))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        [
          'Upload ID: upload-debug-id',
          'Status: muxCreated',
          'Video ID: video123',
          'Language ID: 10685',
          'Edition: base',
          'Source: qa-528-test-data',
          'Source key: debug-source-key',
          'Original filename: test-video.mp4',
          'Content type: video/mp4',
          'Content length: 12345',
          'R2 asset ID: r2-debug-id',
          'Mux video ID: mux-debug-id',
          'Video variant ID: none',
          'Mux non-standard input detected at: none',
          'Created at: 2026-06-18T00:30:00.000Z',
          'Updated at: 2026-06-18T00:45:00.000Z',
          'Error message: none'
        ].join('\n')
      )
    })
    expect(mockEnqueueSnackbar).toHaveBeenCalledWith('Copied upload details', {
      variant: 'success'
    })
  })

  it('shows lifecycle-specific labels, messages, and actions for incomplete uploads', () => {
    const dateNowSpy = vi
      .spyOn(Date, 'now')
      .mockReturnValue(new Date('2026-06-18T01:00:00.000Z').getTime())
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>

    mockedUseQuery
      .mockReturnValueOnce({
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: { id: 'video123' },
        previousData: undefined
      })
      .mockReturnValueOnce({
        data: {
          videoVariantUploads: [
            {
              id: 'upload-created',
              source: 'videos-admin',
              status: 'created',
              videoId: 'video123',
              languageId: 'created-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: null,
              videoVariantId: null,
              updatedAt: '2026-06-18T00:59:00.000Z',
              createdAt: '2026-06-18T00:59:00.000Z'
            },
            {
              id: 'upload-r2-prepared',
              source: 'videos-admin',
              status: 'r2Prepared',
              videoId: 'video123',
              languageId: 'r2-prepared-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: null,
              videoVariantId: null,
              updatedAt: '2026-06-18T00:59:00.000Z',
              createdAt: '2026-06-18T00:59:00.000Z'
            },
            {
              id: 'upload-r2-uploaded',
              source: 'videos-admin',
              status: 'r2Uploaded',
              videoId: 'video123',
              languageId: 'r2-uploaded-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: null,
              videoVariantId: null,
              updatedAt: '2026-06-18T00:59:00.000Z',
              createdAt: '2026-06-18T00:59:00.000Z'
            },
            {
              id: 'upload-mux-created-fresh',
              source: 'videos-admin',
              status: 'muxCreated',
              videoId: 'video123',
              languageId: 'mux-fresh-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: 'mux-id',
              videoVariantId: null,
              updatedAt: '2026-06-18T00:45:00.000Z',
              createdAt: '2026-06-18T00:00:00.000Z'
            },
            {
              id: 'upload-mux-created-stale',
              source: 'videos-admin',
              status: 'muxCreated',
              videoId: 'video123',
              languageId: 'mux-stale-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: 'mux-stale-id',
              videoVariantId: null,
              updatedAt: '2026-06-18T00:29:59.000Z',
              createdAt: '2026-06-18T00:00:00.000Z'
            },
            {
              id: 'upload-mux-ready',
              source: 'videos-admin',
              status: 'muxReady',
              videoId: 'video123',
              languageId: 'mux-ready-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: 'mux-ready-id',
              videoVariantId: null,
              updatedAt: '2026-06-18T00:59:00.000Z',
              createdAt: '2026-06-18T00:59:00.000Z'
            },
            {
              id: 'upload-failed',
              source: 'videos-admin',
              status: 'failed',
              videoId: 'video123',
              languageId: 'failed-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: 'Mux video processing errored',
              muxVideoId: 'failed-mux-id',
              videoVariantId: null,
              updatedAt: '2026-06-18T00:59:00.000Z',
              createdAt: '2026-06-18T00:59:00.000Z'
            }
          ]
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: {},
        previousData: undefined
      })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )
    dateNowSpy.mockRestore()

    expect(screen.getAllByText('Upload not complete')).toHaveLength(2)
    expect(screen.getAllByText('Add again')).toHaveLength(2)
    expect(screen.getByText('Ready to process')).toBeTruthy()
    expect(screen.getByText('Start processing')).toBeTruthy()
    expect(screen.getByText('Processing')).toBeTruthy()
    expect(
      screen.getByText('Mux is processing this upload. No action needed.')
    ).toBeTruthy()
    expect(screen.getByText('Processing for 15 minutes')).toBeTruthy()
    expect(screen.getByText('Stale')).toBeTruthy()
    expect(
      screen.getByText(
        'Processing has not updated in over 30 minutes. Retry processing.'
      )
    ).toBeTruthy()
    expect(screen.getByText('Ready to finalize')).toBeTruthy()
    expect(screen.getByText('Finalize')).toBeTruthy()
    expect(screen.getByText('Failed')).toBeTruthy()
    expect(screen.getByText('Mux video processing errored')).toBeTruthy()
    expect(screen.queryByText('Resume')).toBeNull()
  })

  it('routes unresumable uploads to add again without calling resume', () => {
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const mockedUseMutation = useMutation as MockedFunction<typeof useMutation>
    const resumeMutation = vi.fn()

    mockedUseMutation.mockReturnValue([
      resumeMutation,
      {
        loading: false,
        error: undefined,
        data: undefined,
        called: false,
        client: {} as any,
        reset: vi.fn()
      }
    ])
    mockedUseQuery
      .mockReturnValueOnce({
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: []
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: { id: 'video123' },
        previousData: undefined
      })
      .mockReturnValueOnce({
        data: {
          videoVariantUploads: [
            {
              id: 'upload-created',
              source: 'videos-admin',
              status: 'created',
              videoId: 'video123',
              languageId: '184631',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: null,
              videoVariantId: null,
              updatedAt: '2026-06-18T00:00:00.000Z',
              createdAt: '2026-06-18T00:00:00.000Z'
            },
            {
              id: 'upload-r2-prepared',
              source: 'videos-admin',
              status: 'r2Prepared',
              videoId: 'video123',
              languageId: '14278',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: null,
              videoVariantId: null,
              updatedAt: '2026-06-18T00:00:00.000Z',
              createdAt: '2026-06-18T00:00:00.000Z'
            }
          ]
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: vi.fn(),
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: {},
        previousData: undefined
      })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getAllByText('Add again')[0])

    expect(mockPush).toHaveBeenCalledWith('/videos/video123/audio/add', {
      scroll: false
    })
    expect(resumeMutation).not.toHaveBeenCalled()
  })

  it('starts processing an R2-uploaded row through the resume mutation', async () => {
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const mockedUseMutation = useMutation as MockedFunction<typeof useMutation>
    const resumeMutation = vi.fn().mockResolvedValue({
      data: {
        videoVariantUploadResume: {
          id: 'upload-r2-uploaded',
          status: 'muxCreated',
          errorMessage: null,
          muxVideoId: 'mux-id',
          videoVariantId: null,
          updatedAt: '2026-06-18T00:00:00.000Z'
        }
      }
    })

    mockedUseMutation.mockReturnValue([
      resumeMutation,
      {
        loading: false,
        error: undefined,
        data: undefined,
        called: false,
        client: {} as any,
        reset: vi.fn()
      }
    ])
    mockedUseQuery.mockImplementation((_query, options?: any) => {
      if (
        options?.variables?.input?.statuses != null &&
        !options.variables.input.statuses.includes('variantCreated')
      ) {
        return {
          data: {
            videoVariantUploads: [
              {
                id: 'upload-r2-uploaded',
                source: 'videos-admin',
                status: 'r2Uploaded',
                videoId: 'video123',
                languageId: '184631',
                edition: 'base',
                originalFilename: 'test-video.mp4',
                errorMessage: null,
                muxVideoId: null,
                videoVariantId: null,
                updatedAt: '2026-06-18T00:00:00.000Z',
                createdAt: '2026-06-18T00:00:00.000Z'
              }
            ]
          },
          loading: false,
          error: undefined,
          fetchMore: vi.fn(),
          refetch: vi.fn(),
          dataState: 'complete' as const,
          networkStatus: NetworkStatus.ready,
          client: {} as any,
          startPolling: vi.fn(),
          stopPolling: vi.fn(),
          subscribeToMore: vi.fn(),
          updateQuery: vi.fn(),
          observable: {} as any,
          variables: options.variables,
          previousData: undefined
        } as useQuery.Result<
          any,
          OperationVariables,
          'empty' | 'complete' | 'streaming',
          Partial<OperationVariables>
        >
      }

      return {
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: options?.variables ?? {},
        previousData: undefined
      } as useQuery.Result<
        any,
        OperationVariables,
        'empty' | 'complete' | 'streaming',
        Partial<OperationVariables>
      >
    })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getByText('Start processing'))

    await waitFor(() => {
      expect(resumeMutation).toHaveBeenCalledWith({
        variables: {
          id: 'upload-r2-uploaded',
          downloadable: true,
          maxResolution: 'uhd'
        }
      })
    })
  })

  it('uses a two-hour stale threshold when Mux detects non-standard input', async () => {
    const dateNowSpy = vi
      .spyOn(Date, 'now')
      .mockReturnValue(new Date('2026-06-18T03:00:00.000Z').getTime())
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const mockedUseMutation = useMutation as MockedFunction<typeof useMutation>
    const resumeMutation = vi.fn()

    mockedUseMutation.mockReturnValue([
      resumeMutation,
      {
        loading: false,
        error: undefined,
        data: undefined,
        called: false,
        client: {} as any,
        reset: vi.fn()
      }
    ])
    mockedUseQuery
      .mockReturnValueOnce({
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: { id: 'video123' },
        previousData: undefined
      })
      .mockReturnValueOnce({
        data: {
          videoVariantUploads: [
            {
              id: 'upload-non-standard-fresh',
              source: 'qa-528-test-data',
              status: 'muxCreated',
              videoId: 'video123',
              languageId: 'fresh-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: 'mux-fresh-id',
              muxNonStandardInputDetectedAt: '2026-06-18T02:30:00.000Z',
              videoVariantId: null,
              updatedAt: '2026-06-18T02:29:00.000Z',
              createdAt: '2026-06-18T00:00:00.000Z'
            },
            {
              id: 'upload-non-standard-stale',
              source: 'qa-528-test-data',
              status: 'muxCreated',
              videoId: 'video123',
              languageId: 'stale-language',
              edition: 'base',
              originalFilename: 'test-video.mp4',
              errorMessage: null,
              muxVideoId: 'mux-stale-id',
              muxNonStandardInputDetectedAt: '2026-06-18T01:00:00.000Z',
              videoVariantId: null,
              updatedAt: '2026-06-18T00:59:00.000Z',
              createdAt: '2026-06-18T00:00:00.000Z'
            }
          ]
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: vi.fn(),
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: {},
        previousData: undefined
      })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )
    dateNowSpy.mockRestore()

    expect(screen.getByText('Language fresh-language')).toBeTruthy()
    expect(screen.getByText('Language stale-language')).toBeTruthy()
    expect(screen.getByText('Processing')).toBeTruthy()
    expect(screen.getByText('Processing for 31 minutes')).toBeTruthy()
    expect(screen.getByText('Stale')).toBeTruthy()
    expect(
      screen.getByText(
        'Processing has not updated in over 2 hours. Retry processing.'
      )
    ).toBeTruthy()
    expect(screen.getByText('Retry')).toBeTruthy()
    expect(resumeMutation).not.toHaveBeenCalled()
  })

  it('allows stale Mux processing rows to retry', async () => {
    const dateNowSpy = vi
      .spyOn(Date, 'now')
      .mockReturnValue(new Date('2026-06-18T01:00:00.000Z').getTime())
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const mockedUseMutation = useMutation as MockedFunction<typeof useMutation>
    const resumeMutation = vi.fn().mockResolvedValue({
      data: {
        videoVariantUploadResume: {
          id: 'upload-mux-stale',
          status: 'muxCreated',
          errorMessage: null,
          muxVideoId: 'mux-id',
          videoVariantId: null,
          updatedAt: '2026-06-18T01:00:00.000Z'
        }
      }
    })

    mockedUseMutation.mockReturnValue([
      resumeMutation,
      {
        loading: false,
        error: undefined,
        data: undefined,
        called: false,
        client: {} as any,
        reset: vi.fn()
      }
    ])
    mockedUseQuery.mockImplementation((_query, options?: any) => {
      if (
        options?.variables?.input?.statuses != null &&
        !options.variables.input.statuses.includes('variantCreated')
      ) {
        return {
          data: {
            videoVariantUploads: [
              {
                id: 'upload-mux-stale',
                source: 'videos-admin',
                status: 'muxCreated',
                videoId: 'video123',
                languageId: '184631',
                edition: 'base',
                originalFilename: 'test-video.mp4',
                errorMessage: null,
                muxVideoId: 'mux-id',
                videoVariantId: null,
                updatedAt: '2026-06-18T00:29:00.000Z',
                createdAt: '2026-06-18T00:00:00.000Z'
              }
            ]
          },
          loading: false,
          error: undefined,
          fetchMore: vi.fn(),
          refetch: vi.fn(),
          dataState: 'complete' as const,
          networkStatus: NetworkStatus.ready,
          client: {} as any,
          startPolling: vi.fn(),
          stopPolling: vi.fn(),
          subscribeToMore: vi.fn(),
          updateQuery: vi.fn(),
          observable: {} as any,
          variables: options.variables,
          previousData: undefined
        } as useQuery.Result<
          any,
          OperationVariables,
          'empty' | 'complete' | 'streaming',
          Partial<OperationVariables>
        >
      }

      return {
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: options?.variables ?? {},
        previousData: undefined
      } as useQuery.Result<
        any,
        OperationVariables,
        'empty' | 'complete' | 'streaming',
        Partial<OperationVariables>
      >
    })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )
    dateNowSpy.mockRestore()

    fireEvent.click(screen.getByText('Retry'))

    await waitFor(() => {
      expect(resumeMutation).toHaveBeenCalledWith({
        variables: {
          id: 'upload-mux-stale',
          downloadable: true,
          maxResolution: 'uhd'
        }
      })
    })
  })

  it('clears resume state when resume mutation returns a completed upload', async () => {
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const mockedUseMutation = useMutation as MockedFunction<typeof useMutation>
    const resumeMutation = vi.fn().mockResolvedValue({
      data: {
        videoVariantUploadResume: {
          id: 'upload-ready',
          status: 'variantCreated',
          errorMessage: null,
          muxVideoId: 'mux-id',
          videoVariantId: 'variant-id',
          updatedAt: '2026-06-18T00:00:00.000Z'
        }
      }
    })
    const uploadRefetch = vi.fn()

    mockedUseMutation.mockReturnValue([
      resumeMutation,
      {
        loading: false,
        error: undefined,
        data: undefined,
        called: false,
        client: {} as any,
        reset: vi.fn()
      }
    ])
    mockedUseQuery.mockImplementation((_query, options?: any) => {
      if (
        options?.variables?.input?.statuses != null &&
        !options.variables.input.statuses.includes('variantCreated')
      ) {
        return {
          data: {
            videoVariantUploads: [
              {
                id: 'upload-ready',
                source: 'videos-admin',
                status: 'muxReady',
                videoId: 'video123',
                languageId: '184631',
                edition: 'base',
                originalFilename: 'test-video.mp4',
                errorMessage: null,
                muxVideoId: 'mux-id',
                videoVariantId: null,
                updatedAt: '2026-06-18T00:00:00.000Z',
                createdAt: '2026-06-18T00:00:00.000Z'
              }
            ]
          },
          loading: false,
          error: undefined,
          fetchMore: vi.fn(),
          refetch: uploadRefetch,
          dataState: 'complete' as const,
          networkStatus: NetworkStatus.ready,
          client: {} as any,
          startPolling: vi.fn(),
          stopPolling: vi.fn(),
          subscribeToMore: vi.fn(),
          updateQuery: vi.fn(),
          observable: {} as any,
          variables: options.variables,
          previousData: undefined
        } as useQuery.Result<
          any,
          OperationVariables,
          'empty' | 'complete' | 'streaming',
          Partial<OperationVariables>
        >
      }

      return {
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: options?.variables ?? {},
        previousData: undefined
      } as useQuery.Result<
        any,
        OperationVariables,
        'empty' | 'complete' | 'streaming',
        Partial<OperationVariables>
      >
    })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getByText('Finalize'))

    await waitFor(() => {
      expect(resumeMutation).toHaveBeenCalledWith({
        variables: {
          id: 'upload-ready',
          downloadable: true,
          maxResolution: 'uhd'
        }
      })
      expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
        'Audio language restored',
        { variant: 'success' }
      )
      expect(mockRefetch).toHaveBeenCalled()
      expect(uploadRefetch).toHaveBeenCalled()
    })
    expect(mockEnqueueSnackbar).not.toHaveBeenCalledWith(
      'Mux video processing errored',
      { variant: 'error' }
    )
  })

  it('treats an active resumed upload disappearing from incomplete uploads as complete', async () => {
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const mockedUseMutation = useMutation as MockedFunction<typeof useMutation>
    const resumeMutation = vi.fn().mockResolvedValue({
      data: {
        videoVariantUploadResume: {
          id: 'upload-processing',
          status: 'muxCreated',
          errorMessage: null,
          muxVideoId: 'mux-id',
          videoVariantId: null,
          updatedAt: '2026-06-18T00:00:00.000Z'
        }
      }
    })
    let uploadRows = [
      {
        id: 'upload-processing',
        source: 'videos-admin',
        status: 'r2Uploaded',
        videoId: 'video123',
        languageId: '184631',
        edition: 'base',
        originalFilename: 'test-video.mp4',
        errorMessage: null,
        muxVideoId: null,
        videoVariantId: null,
        updatedAt: '2026-06-18T00:00:00.000Z',
        createdAt: '2026-06-18T00:00:00.000Z'
      }
    ]
    const uploadRefetch = vi.fn()

    mockedUseMutation.mockReturnValue([
      resumeMutation,
      {
        loading: false,
        error: undefined,
        data: undefined,
        called: false,
        client: {} as any,
        reset: vi.fn()
      }
    ])
    mockedUseQuery.mockImplementation((_query, options?: any) => {
      if (
        options?.variables?.input?.statuses != null &&
        !options.variables.input.statuses.includes('variantCreated')
      ) {
        return {
          data: { videoVariantUploads: uploadRows },
          loading: false,
          error: undefined,
          fetchMore: vi.fn(),
          refetch: uploadRefetch,
          dataState: 'complete' as const,
          networkStatus: NetworkStatus.ready,
          client: {} as any,
          startPolling: vi.fn(),
          stopPolling: vi.fn(),
          subscribeToMore: vi.fn(),
          updateQuery: vi.fn(),
          observable: {} as any,
          variables: options.variables,
          previousData: undefined
        } as useQuery.Result<
          any,
          OperationVariables,
          'empty' | 'complete' | 'streaming',
          Partial<OperationVariables>
        >
      }

      return {
        data: {
          adminVideo: {
            id: 'video123',
            slug: 'test-video',
            published: true,
            variants: mockVideoVariants
          }
        },
        loading: false,
        error: undefined,
        fetchMore: vi.fn(),
        refetch: mockRefetch,
        dataState: 'complete' as const,
        networkStatus: NetworkStatus.ready,
        client: {} as any,
        startPolling: vi.fn(),
        stopPolling: vi.fn(),
        subscribeToMore: vi.fn(),
        updateQuery: vi.fn(),
        observable: {} as any,
        variables: options?.variables ?? {},
        previousData: undefined
      } as useQuery.Result<
        any,
        OperationVariables,
        'empty' | 'complete' | 'streaming',
        Partial<OperationVariables>
      >
    })

    const { rerender } = render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getByText('Start processing'))

    await waitFor(() => expect(uploadRefetch).toHaveBeenCalled())

    uploadRows = []
    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    await waitFor(() => {
      expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
        'Audio language restored',
        { variant: 'success' }
      )
      expect(mockRefetch).toHaveBeenCalled()
    })
  })

  it('should render Audio Languages header', () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(screen.getByText('Audio Languages')).toBeInTheDocument()
  })

  it('should render Publish All button', () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(screen.getByText('Publish All')).toBeInTheDocument()
  })

  it('should render Add Audio Language button', () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(screen.getByText('Add Audio Language')).toBeInTheDocument()
  })

  it('should open variant modal when variant is clicked', async () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getAllByRole('listitem')[0])
    expect(mockPush).toHaveBeenCalledWith('/videos/video123/audio/variant1', {
      scroll: false
    })
  })

  it('should have correct id for the Section element so correct virtualization dimensions can be calculated', async () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    const section = document.getElementById('Audio Languages-section')
    expect(section).not.toBeNull()
  })

  it('should open delete confirmation dialog when delete button is clicked', async () => {
    render(
      <MockedProvider>
        <SnackbarProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </SnackbarProvider>
      </MockedProvider>
    )

    const deleteButtons = screen.getAllByLabelText('delete variant')
    fireEvent.click(deleteButtons[0])

    expect(mockPush).toHaveBeenCalledWith(
      '/videos/video123/audio/variant1/delete',
      { scroll: false }
    )
  })

  it('should navigate to add audio language page when clicking add audio language button', async () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getByText('Add Audio Language'))
    expect(mockPush).toHaveBeenCalledWith('/videos/video123/audio/add', {
      scroll: false
    })
  })

  it('should navigate to publish all dialog route when Publish All button is clicked', async () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getByText('Publish All'))

    expect(mockPush).toHaveBeenCalledWith('/videos/video123/audio/publishAll', {
      scroll: false
    })
  })

  it('should show info message when no draft variants exist (and not navigate)', async () => {
    // Mock data with all published variants
    const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
    const allPublishedVariants = [
      {
        id: 'variant1',
        published: true,
        language: {
          id: 'lang1',
          slug: 'english',
          name: [{ value: 'English' }]
        }
      },
      {
        id: 'variant2',
        published: true,
        language: {
          id: 'lang2',
          slug: 'spanish',
          name: [{ value: 'Spanish' }]
        }
      }
    ]

    mockedUseQuery.mockReturnValue({
      data: {
        adminVideo: {
          id: 'video123',
          slug: 'test-video',
          published: true,
          variants: allPublishedVariants
        }
      },
      loading: false,
      error: undefined,
      fetchMore: vi.fn(),
      refetch: mockRefetch,
      dataState: 'complete' as const,
      networkStatus: NetworkStatus.ready,
      client: {} as any,
      startPolling: vi.fn(),
      stopPolling: vi.fn(),
      subscribeToMore: vi.fn(),
      updateQuery: vi.fn(),
      observable: {} as any,
      variables: { id: 'video123' },
      previousData: undefined
    })

    render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    fireEvent.click(screen.getByText('Publish All'))

    expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
      'No draft audio languages to publish',
      { variant: 'info' }
    )
    expect(mockPush).not.toHaveBeenCalledWith(
      '/videos/video123/audio/publishAll',
      expect.anything()
    )
  })

  it('should render children', async () => {
    render(
      <MockedProvider>
        <ClientLayout>
          <div data-testid="child-content">Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(screen.getByTestId('child-content')).toBeInTheDocument()
  })

  it('should render preview buttons for published variants', async () => {
    render(
      <MockedProvider>
        <SnackbarProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </SnackbarProvider>
      </MockedProvider>
    )

    const previewButtons = screen.getAllByLabelText('preview variant')
    expect(previewButtons).toHaveLength(3) // All variants should have preview buttons

    // First and third variants are published and video is published, so they should be enabled
    expect(previewButtons[0]).not.toBeDisabled()
    expect(previewButtons[2]).not.toBeDisabled()

    // Second variant is unpublished, so it should be disabled
    expect(previewButtons[1]).toBeDisabled()
  })

  it('should open preview in new window when preview button is clicked for published variant', async () => {
    // Mock window.open
    const mockWindowOpen = vi.fn()
    Object.defineProperty(window, 'open', {
      value: mockWindowOpen,
      writable: true
    })

    // Mock environment variable
    process.env.NEXT_PUBLIC_WATCH_URL = 'https://watch.jesusfilm.org'

    render(
      <MockedProvider>
        <SnackbarProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </SnackbarProvider>
      </MockedProvider>
    )

    const previewButtons = screen.getAllByLabelText('preview variant')
    fireEvent.click(previewButtons[0]) // Click first (published) variant

    expect(mockWindowOpen).toHaveBeenCalledWith(
      'https://watch.jesusfilm.org/watch/test-video.html/english.html',
      '_blank',
      'noopener,noreferrer'
    )
  })

  it('should refetch when pathname includes "add"', async () => {
    // Start with a normal audio path
    mockPathname = '/videos/video123/audio'
    mockUsePathname.mockReturnValue('/videos/video123/audio')

    const { rerender } = render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    // Change to a path that should set reloadOnPathChange to true
    mockPathname = '/videos/video123/audio/add'
    mockUsePathname.mockReturnValue('/videos/video123/audio/add')

    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    // Clear any calls from the setup
    mockRefetch.mockClear()

    // Now change to another path - this should trigger refetch because reloadOnPathChange is true
    mockPathname = '/videos/video123/audio'
    mockUsePathname.mockReturnValue('/videos/video123/audio')

    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(mockRefetch).toHaveBeenCalled()
  })

  it('should refetch when pathname includes "delete"', async () => {
    // Start with a normal audio path
    mockPathname = '/videos/video123/audio'
    mockUsePathname.mockReturnValue('/videos/video123/audio')

    const { rerender } = render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    // Change to a path that should set reloadOnPathChange to true
    mockPathname = '/videos/video123/audio/variant1/delete'
    mockUsePathname.mockReturnValue('/videos/video123/audio/variant1/delete')

    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    // Clear any calls from the setup
    mockRefetch.mockClear()

    // Now change to another path - this should trigger refetch because reloadOnPathChange is true
    mockPathname = '/videos/video123/audio'
    mockUsePathname.mockReturnValue('/videos/video123/audio')

    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(mockRefetch).toHaveBeenCalled()
  })

  it('should refetch when pathname includes a variant pattern', async () => {
    // Start with a normal audio path
    mockPathname = '/videos/video123/audio'
    mockUsePathname.mockReturnValue('/videos/video123/audio')

    const { rerender } = render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    // Change to a path that should set reloadOnPathChange to true
    mockPathname = '/videos/video123/audio/variant1'
    mockUsePathname.mockReturnValue('/videos/video123/audio/variant1')

    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    // Clear any calls from the setup
    mockRefetch.mockClear()

    // Now change to another path - this should trigger refetch because reloadOnPathChange is true
    mockPathname = '/videos/video123/audio'
    mockUsePathname.mockReturnValue('/videos/video123/audio')

    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(mockRefetch).toHaveBeenCalled()
  })

  it('should not refetch for other paths', async () => {
    // Start with a normal audio path
    mockPathname = '/videos/video123/audio'
    mockUsePathname.mockReturnValue('/videos/video123/audio')

    const { rerender } = render(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    // Change to another normal path that should NOT set reloadOnPathChange to true
    // Using a path that doesn't match any of the patterns (add, delete, or variant)
    mockPathname = '/videos/video123/children'
    mockUsePathname.mockReturnValue('/videos/video123/children')

    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    // Clear any calls from the setup
    mockRefetch.mockClear()

    // Now change to another path - this should NOT trigger refetch because reloadOnPathChange is false
    mockPathname = '/videos/video123/audio'
    mockUsePathname.mockReturnValue('/videos/video123/audio')

    rerender(
      <MockedProvider>
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      </MockedProvider>
    )

    expect(mockRefetch).not.toHaveBeenCalled()
  })

  describe('a pending publish', () => {
    const pendingReconciliation = {
      id: 'status_variant2',
      status: 'processing',
      published: true,
      reason: 'video-variant-publication-change',
      retryAt: null,
      errorMessage: null,
      updatedAt: '2026-10-22T13:47:41.000Z'
    }

    function mockQueries(
      variants: unknown[],
      variantPolling: { start: () => void; stop: () => void }
    ): void {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
      mockedUseQuery.mockImplementation(((_query: unknown, options: any) => {
        const isVariantsQuery = options?.variables?.id != null
        return {
          data: isVariantsQuery
            ? {
                adminVideo: {
                  id: 'video123',
                  slug: 'test-video',
                  published: true,
                  variants
                }
              }
            : { videoVariantUploads: [] },
          loading: false,
          refetch: mockRefetch,
          startPolling: isVariantsQuery ? variantPolling.start : vi.fn(),
          stopPolling: isVariantsQuery ? variantPolling.stop : vi.fn()
        }
      }) as never)
    }

    it('shows Publishing... and polls the audio languages every 15 seconds', () => {
      const start = vi.fn()
      const stop = vi.fn()
      mockQueries(
        [
          mockVideoVariants[0],
          { ...mockVideoVariants[1], reconciliation: pendingReconciliation }
        ],
        { start, stop }
      )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(screen.getByText('Publishing...')).toBeInTheDocument()
      expect(
        screen.getByText('Finishing publish processing')
      ).toBeInTheDocument()
      expect(screen.getByText('Published')).toBeInTheDocument()
      expect(start).toHaveBeenCalledWith(15000)
    })

    it('stops polling once the publish has landed', () => {
      const start = vi.fn()
      const stop = vi.fn()
      mockQueries(
        [{ ...mockVideoVariants[1], reconciliation: pendingReconciliation }],
        { start, stop }
      )
      const { rerender } = render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )
      expect(start).toHaveBeenCalledWith(15000)
      // Nothing stops the poll while the publish is still waiting, so the
      // stop below can only come from the publish landing.
      expect(stop).not.toHaveBeenCalled()

      mockQueries(
        [
          {
            ...mockVideoVariants[1],
            published: true,
            reconciliation: { ...pendingReconciliation, status: 'complete' }
          }
        ],
        { start, stop }
      )
      rerender(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(stop).toHaveBeenCalled()
      expect(start).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Publishing...')).not.toBeInTheDocument()
      expect(screen.getByText('Published')).toBeInTheDocument()
    })

    it('polls a degraded publish that is still retrying', () => {
      const start = vi.fn()
      const stop = vi.fn()
      mockQueries(
        [
          {
            ...mockVideoVariants[1],
            reconciliation: {
              ...pendingReconciliation,
              status: 'degraded',
              retryAt: '2026-10-30T20:15:00.000Z'
            }
          }
        ],
        { start, stop }
      )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(screen.getByText('Publishing...')).toBeInTheDocument()
      expect(start).toHaveBeenCalledWith(15000)
    })

    it('shows Draft and does not poll once degraded retries are exhausted', () => {
      const start = vi.fn()
      const stop = vi.fn()
      mockQueries(
        [
          {
            ...mockVideoVariants[1],
            published: false,
            reconciliation: {
              ...pendingReconciliation,
              status: 'degraded',
              retryAt: null
            }
          }
        ],
        { start, stop }
      )

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(screen.getByText('Draft')).toBeInTheDocument()
      expect(screen.queryByText('Publishing...')).not.toBeInTheDocument()
      expect(start).not.toHaveBeenCalled()
    })

    it('does not poll when no publish is waiting', () => {
      const start = vi.fn()
      const stop = vi.fn()
      mockQueries(mockVideoVariants, { start, stop })

      render(
        <MockedProvider>
          <ClientLayout>
            <div>Child content</div>
          </ClientLayout>
        </MockedProvider>
      )

      expect(start).not.toHaveBeenCalled()
      expect(screen.queryByText('Publishing...')).not.toBeInTheDocument()
    })
  })

  describe('clearing an unfinished upload', () => {
    const PAST = '2026-06-18T00:00:00.000Z'
    const FUTURE = '2999-01-01T00:00:00.000Z'

    const clearMutation = vi.fn()

    function queryResult(data: unknown): any {
      return {
        data,
        loading: false,
        refetch: mockRefetch,
        startPolling: vi.fn(),
        stopPolling: vi.fn()
      }
    }

    function makeUpload(overrides: Record<string, unknown>) {
      return {
        id: 'upload-id',
        source: 'videos-admin',
        status: 'failed',
        videoId: 'video123',
        languageId: 'lang-a',
        language: { id: 'lang-a', name: [{ value: 'Upload English' }] },
        edition: 'base',
        originalFilename: 'wrong-file.mp4',
        errorMessage: null,
        muxVideoId: null,
        videoVariantId: null,
        updatedAt: PAST,
        createdAt: PAST,
        clearableAt: PAST,
        ...overrides
      }
    }

    function renderWithUploads(
      incomplete: unknown[],
      successful: unknown[] = []
    ) {
      const mockedUseQuery = useQuery as MockedFunction<typeof useQuery>
      mockedUseQuery.mockImplementation(((_document: unknown, options: any) => {
        const statuses: string[] | undefined = options.variables.input?.statuses
        if (statuses == null)
          return queryResult({
            adminVideo: { id: 'video123', slug: 'test-video', variants: [] }
          })

        return queryResult({
          videoVariantUploads: statuses.includes('variantCreated')
            ? successful
            : incomplete
        })
      }) as any)
      const mockedUseMutation = useMutation as MockedFunction<
        typeof useMutation
      >
      mockedUseMutation.mockImplementation(((document: any) => [
        document.definitions[0].name.value === 'ClearVideoVariantUpload'
          ? clearMutation
          : vi.fn(),
        { loading: false }
      ]) as any)

      render(
        <ClientLayout>
          <div>Child content</div>
        </ClientLayout>
      )
    }

    function confirmClear(): void {
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', {
          name: 'Clear'
        })
      )
    }

    beforeEach(() => {
      clearMutation.mockReset().mockResolvedValue({ data: {} })
    })

    it('clears a failed upload after confirmation and refreshes the list', async () => {
      renderWithUploads([makeUpload({})])

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      expect(screen.getByRole('dialog')).toHaveTextContent('wrong-file.mp4')
      expect(clearMutation).not.toHaveBeenCalled()

      confirmClear()

      await waitFor(() =>
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith('Upload cleared', {
          variant: 'success'
        })
      )
      expect(clearMutation).toHaveBeenCalledWith({
        variables: { id: 'upload-id', discardCompletedFile: false }
      })
      expect(mockRefetch).toHaveBeenCalled()
    })

    it('does nothing when the confirmation is cancelled', async () => {
      renderWithUploads([makeUpload({})])

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(clearMutation).not.toHaveBeenCalled()
    })

    it('waits until a browser can no longer be sending the file', () => {
      renderWithUploads([
        makeUpload({ status: 'r2Prepared', clearableAt: FUTURE })
      ])

      expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled()
      expect(screen.getByText(/Can be cleared after/)).toBeInTheDocument()
    })

    it('enables Clear once the wait is over, without new data', () => {
      vi.useFakeTimers()
      renderWithUploads([
        makeUpload({
          status: 'r2Prepared',
          clearableAt: new Date(Date.now() + 60_000).toISOString()
        })
      ])
      expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled()

      act(() => {
        vi.advanceTimersByTime(60_000)
      })

      expect(screen.getByRole('button', { name: 'Clear' })).toBeEnabled()
    })

    it('requires the acknowledgement for stale Mux processing', () => {
      renderWithUploads([makeUpload({ status: 'muxCreated' })])

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

      expect(
        within(screen.getByRole('dialog')).getByRole('checkbox')
      ).toBeInTheDocument()
    })

    it('offers no clear action while Mux is processing', () => {
      renderWithUploads([
        makeUpload({
          status: 'muxCreated',
          updatedAt: new Date().toISOString(),
          clearableAt: FUTURE
        })
      ])

      expect(screen.getByText('Processing')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
    })

    it('requires an extra acknowledgement to discard a finished file', async () => {
      renderWithUploads([makeUpload({ status: 'r2Uploaded' })])

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.getByRole('button', { name: 'Clear' })).toBeDisabled()

      fireEvent.click(dialog.getByRole('checkbox'))
      confirmClear()

      await waitFor(() =>
        expect(clearMutation).toHaveBeenCalledWith({
          variables: { id: 'upload-id', discardCompletedFile: true }
        })
      )
    })

    it('clears a superseded attempt', async () => {
      renderWithUploads(
        [makeUpload({ id: 'old-attempt' })],
        [
          makeUpload({
            id: 'success',
            status: 'variantCreated',
            createdAt: '2026-06-19T00:00:00.000Z',
            clearableAt: null
          })
        ]
      )

      fireEvent.click(
        screen.getByRole('button', {
          name: 'Upload English previous attempts'
        })
      )
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      confirmClear()

      await waitFor(() =>
        expect(clearMutation).toHaveBeenCalledWith({
          variables: { id: 'old-attempt', discardCompletedFile: false }
        })
      )
    })

    it('shows why the server refused to clear an upload', async () => {
      clearMutation.mockRejectedValue(
        new Error('This upload is still being processed.')
      )
      renderWithUploads([makeUpload({})])

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
      confirmClear()

      await waitFor(() =>
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
          'This upload is still being processed.',
          { variant: 'error' }
        )
      )
      expect(mockRefetch).toHaveBeenCalled()
    })
  })
})
