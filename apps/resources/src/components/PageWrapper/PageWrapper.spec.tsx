import { MockedProvider } from '@apollo/client/testing/react'
import Box from '@mui/material/Box'
import { render, screen } from '@testing-library/react'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import { PageWrapper } from '.'

describe('PageWrapper', () => {
  it('should render header and footer', () => {
    const { getByRole } = render(
      <MockedProvider>
        <PageWrapper />
      </MockedProvider>
    )
    expect(getByRole('banner')).toBeInTheDocument()
    expect(
      getByRole('button', { name: 'open header menu' })
    ).toBeInTheDocument()
    expect(getByRole('contentinfo')).toBeInTheDocument()
  })

  it('should render children', () => {
    const { getByTestId } = render(
      <MockedProvider>
        <PageWrapper>
          <Box data-testid="content" />
        </PageWrapper>
      </MockedProvider>
    )
    expect(getByTestId('content')).toBeInTheDocument()
  })

  it('should render the header tab buttons', () => {
    render(
      <MockedProvider>
        <FlagsProvider flags={{ strategies: true, journeys: true }}>
          <PageWrapper />
        </FlagsProvider>
      </MockedProvider>
    )
    expect(screen.getByTestId('HeaderBottomAppBar')).toBeInTheDocument()
  })

  it('should not render the header tab buttons when hideHeaderTabButtons is true', () => {
    render(
      <MockedProvider>
        <FlagsProvider flags={{ strategies: true, journeys: true }}>
          <PageWrapper hideHeaderTabButtons />
        </FlagsProvider>
      </MockedProvider>
    )
    expect(screen.queryByTestId('HeaderBottomAppBar')).not.toBeInTheDocument()
  })
})
