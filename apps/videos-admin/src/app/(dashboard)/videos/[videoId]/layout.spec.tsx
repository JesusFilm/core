import { useSuspenseQuery as apolloClient_useSuspenseQuery } from '@apollo/client/react'
import Box from '@mui/material/Box'
import { render, screen } from '@testing-library/react'
import { type Mock } from 'vitest'

import VideoViewLayout from './layout'

const mockPush = vi.fn()
const mockSegment = vi.fn()
const mockVideoInformation = vi.fn(() => (
  <Box data-testid="video-information" />
))

vi.mock('next/navigation', () => ({
  useParams: () => ({ videoId: 'video123' }),
  useRouter: () => ({ push: mockPush }),
  useSelectedLayoutSegment: () => mockSegment()
}))

vi.mock('@apollo/client/react', async () => {
  const original = await vi.importActual('@apollo/client/react')
  return {
    ...original,
    useSuspenseQuery: vi.fn()
  }
})

vi.mock('./_VideoInformation', () => ({
  VideoInformation: () => mockVideoInformation()
}))

vi.mock('./_VideoImages', () => ({
  VideoImages: () => <Box data-testid="video-images" />
}))

vi.mock('./_VideoImageAlt', () => ({
  VideoImageAlt: () => <Box data-testid="video-image-alt" />
}))

vi.mock('./_VideoSnippet', () => ({
  VideoSnippet: () => <Box data-testid="video-snippet" />
}))

vi.mock('./_VideoDescription', () => ({
  VideoDescription: () => <Box data-testid="video-description" />
}))

vi.mock('./_VideoBibleCitation', () => ({
  VideoBibleCitation: () => <Box data-testid="video-bible-citation" />
}))

vi.mock('./_VideoMediaValidation', () => ({
  VideoMediaValidation: () => <Box data-testid="video-media-validation" />
}))

vi.mock('./_VideoTabs', () => ({
  VideoTabView: ({ currentTab }: { currentTab: string }) => (
    <Box data-testid="current-tab">{currentTab}</Box>
  )
}))

describe('VideoViewLayout', () => {
  const useSuspenseQuery = vi.mocked(
    apolloClient_useSuspenseQuery as unknown as Mock
  )

  beforeEach(() => {
    vi.clearAllMocks()
    mockSegment.mockReturnValue('metadata')
    useSuspenseQuery.mockReturnValue({
      data: {
        adminVideo: {
          id: 'video123',
          locked: false,
          published: true,
          publishedAt: '2026-01-01T00:00:00.000Z',
          label: 'series',
          title: [{ id: 'title1', value: 'Series Title' }]
        }
      }
    })
  })

  it('uses the children tab behind the publish all dialog without rendering metadata queries', () => {
    mockSegment.mockReturnValue('publishAll')

    render(
      <VideoViewLayout studyQuestions={<Box>Study questions</Box>}>
        <Box data-testid="publish-all-dialog">Publish all dialog</Box>
      </VideoViewLayout>
    )

    expect(screen.getByTestId('current-tab')).toHaveTextContent('children')
    expect(screen.getByTestId('publish-all-dialog')).toBeInTheDocument()
    expect(mockVideoInformation).not.toHaveBeenCalled()
  })

  it('uses the restrictions tab for the restrictions route without rendering metadata queries', () => {
    mockSegment.mockReturnValue('restrictions')

    render(
      <VideoViewLayout studyQuestions={<Box>Study questions</Box>}>
        <Box data-testid="restrictions-page">Restrictions page</Box>
      </VideoViewLayout>
    )

    expect(screen.getByTestId('current-tab')).toHaveTextContent('restrictions')
    expect(screen.getByTestId('restrictions-page')).toBeInTheDocument()
    expect(mockVideoInformation).not.toHaveBeenCalled()
  })

  it('uses the validation tab for the validation route without rendering metadata', () => {
    mockSegment.mockReturnValue('validation')

    render(
      <VideoViewLayout studyQuestions={<Box>Study questions</Box>}>
        <Box data-testid="validation-page">Validation page</Box>
      </VideoViewLayout>
    )

    expect(screen.getByTestId('current-tab')).toHaveTextContent('validation')
    expect(screen.getByTestId('validation-page')).toBeInTheDocument()
    expect(screen.queryByTestId('VideoMetadata')).not.toBeInTheDocument()
    expect(mockVideoInformation).not.toHaveBeenCalled()
  })

  it('does not render the media validation form on the metadata tab', () => {
    render(
      <VideoViewLayout studyQuestions={<Box>Study questions</Box>}>
        <Box />
      </VideoViewLayout>
    )

    expect(screen.getByTestId('VideoMetadata')).toBeInTheDocument()
    expect(
      screen.queryByTestId('video-media-validation')
    ).not.toBeInTheDocument()
  })

  it('does not render restriction sections on the metadata tab', () => {
    render(
      <VideoViewLayout studyQuestions={<Box>Study questions</Box>}>
        <Box />
      </VideoViewLayout>
    )

    expect(screen.getByTestId('VideoMetadata')).toBeInTheDocument()
    expect(screen.queryByText('Restricted Downloads')).not.toBeInTheDocument()
    expect(screen.queryByText('Restricted Views')).not.toBeInTheDocument()
  })
})
