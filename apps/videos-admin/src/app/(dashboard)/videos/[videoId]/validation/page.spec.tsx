import Box from '@mui/material/Box'
import { render, screen } from '@testing-library/react'

import VideoValidationPage from './page'

const mockState = vi.hoisted(() => ({
  videoId: 'video123',
  mediaValidationError: null as Error | null
}))

vi.mock('next/navigation', () => ({
  useParams: () => ({ videoId: mockState.videoId })
}))

vi.mock('../_VideoMediaValidation', () => ({
  VideoMediaValidation: ({ videoId }: { videoId: string }) => {
    if (mockState.mediaValidationError != null) {
      throw mockState.mediaValidationError
    }

    return <Box data-testid="video-media-validation">{videoId}</Box>
  }
}))

describe('VideoValidationPage', () => {
  beforeEach(() => {
    mockState.videoId = 'video123'
    mockState.mediaValidationError = null
  })

  it('renders the media validation form for the route video', () => {
    render(<VideoValidationPage />)

    expect(screen.getByTestId('video-media-validation')).toHaveTextContent(
      'video123'
    )
  })

  it('shows a tab-scoped load error instead of video not found when the query fails', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    mockState.mediaValidationError = new Error(
      'Cannot query field "gospelPresentation" on type "Video".'
    )

    render(<VideoValidationPage />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Unable to load media validation'
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The video exists, but its media validation data could not be loaded.'
    )
    expect(screen.queryByText('Video not found')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('video-media-validation')
    ).not.toBeInTheDocument()

    consoleError.mockRestore()
  })

  it('clears the load error when the route moves to another video', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    mockState.mediaValidationError = new Error('boom')
    const { rerender } = render(<VideoValidationPage />)
    expect(screen.getByRole('alert')).toBeInTheDocument()

    mockState.mediaValidationError = null
    mockState.videoId = 'video456'
    rerender(<VideoValidationPage />)

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByTestId('video-media-validation')).toHaveTextContent(
      'video456'
    )

    consoleError.mockRestore()
  })
})
