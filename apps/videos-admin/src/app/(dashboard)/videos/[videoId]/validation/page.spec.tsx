import Box from '@mui/material/Box'
import { render, screen } from '@testing-library/react'

import VideoValidationPage from './page'

vi.mock('next/navigation', () => ({
  useParams: () => ({ videoId: 'video123' })
}))

vi.mock('../_VideoMediaValidation', () => ({
  VideoMediaValidation: ({ videoId }: { videoId: string }) => (
    <Box data-testid="video-media-validation">{videoId}</Box>
  )
}))

describe('VideoValidationPage', () => {
  it('renders the media validation form for the route video', () => {
    render(<VideoValidationPage />)

    expect(screen.getByTestId('video-media-validation')).toHaveTextContent(
      'video123'
    )
  })
})
