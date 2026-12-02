'use client'

import Alert from '@mui/material/Alert'
import AlertTitle from '@mui/material/AlertTitle'
import Typography from '@mui/material/Typography'
import { useParams } from 'next/navigation'
import { Component, ReactElement, ReactNode } from 'react'

import { VideoMediaValidation } from '../_VideoMediaValidation'

interface ValidationErrorBoundaryProps {
  children: ReactNode
  resetKey: string
}

interface ValidationErrorBoundaryState {
  error?: Error
}

// Without this boundary a query error reaches [videoId]/error.tsx, which
// wrongly tells the user the whole video was not found.
class ValidationErrorBoundary extends Component<
  ValidationErrorBoundaryProps,
  ValidationErrorBoundaryState
> {
  state: ValidationErrorBoundaryState = {}

  static getDerivedStateFromError(error: Error): ValidationErrorBoundaryState {
    return { error }
  }

  componentDidUpdate(prevProps: ValidationErrorBoundaryProps): void {
    if (
      prevProps.resetKey !== this.props.resetKey &&
      this.state.error != null
    ) {
      this.setState({ error: undefined })
    }
  }

  render(): ReactNode {
    if (this.state.error != null) {
      return <ValidationLoadError error={this.state.error} />
    }

    return this.props.children
  }
}

function ValidationLoadError({ error }: { error: Error }): ReactElement {
  return (
    <Alert severity="error" variant="outlined">
      <AlertTitle>Unable to load media validation</AlertTitle>
      <Typography variant="body2">
        The video exists, but its media validation data could not be loaded.
        Try refreshing, or contact support if this continues.
      </Typography>
      {process.env.NODE_ENV !== 'production' && error.message !== '' ? (
        <Typography sx={{ mt: 1 }} variant="caption" component="p">
          Error details: {error.message}
        </Typography>
      ) : null}
    </Alert>
  )
}

export default function VideoValidationPage(): ReactElement {
  const { videoId } = useParams<{ videoId: string }>()

  return (
    <ValidationErrorBoundary resetKey={videoId}>
      <VideoMediaValidation videoId={videoId} />
    </ValidationErrorBoundary>
  )
}
