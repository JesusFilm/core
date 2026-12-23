import { MockedProvider } from '@apollo/client/testing/react'
import useScrollTrigger from '@mui/material/useScrollTrigger'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Mock } from 'vitest'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import { Header } from './Header'

vi.mock('@mui/material/useScrollTrigger', async () => ({
  __esModule: true,
  default: vi.fn()
}))

const useScrollTriggerMock = useScrollTrigger as Mock

describe('Header', () => {
  beforeEach(() => {
    useScrollTriggerMock.mockReset()
  })

  it('should open navigation panel on menu icon click', async () => {
    render(
      <MockedProvider>
        <Header />
      </MockedProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open header menu' }))
    expect(screen.getByRole('button', { name: 'Give' })).toBeInTheDocument()
  })

  it('should set menuOpen prop on LocalAppBar when menu is clicked', () => {
    render(
      <MockedProvider>
        <Header />
      </MockedProvider>
    )

    expect(
      screen.queryByRole('button', { name: 'Give' })
    ).not.toBeInTheDocument()
    const menuButton = screen.getByRole('button', { name: 'open header menu' })
    expect(menuButton).not.toHaveClass('expanded')
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(menuButton)
    expect(menuButton).toHaveClass('expanded')
    expect(menuButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Give' })).toBeInTheDocument()
  })

  it('should show bottom app bar when flags are on', () => {
    render(
      <MockedProvider>
        <FlagsProvider flags={{ strategies: true, journeys: true }}>
          <Header />
        </FlagsProvider>
      </MockedProvider>
    )
    expect(screen.getByTestId('HeaderBottomAppBar')).toBeInTheDocument()
  })

  it('should remove bottom app bar when hideTabButtons is true', () => {
    render(
      <MockedProvider>
        <FlagsProvider flags={{ strategies: true, journeys: true }}>
          <Header hideTabButtons />
        </FlagsProvider>
      </MockedProvider>
    )
    expect(screen.queryByTestId('HeaderBottomAppBar')).not.toBeInTheDocument()
  })

  it('should render the spacer with the bottom app bar', () => {
    render(
      <MockedProvider>
        <FlagsProvider flags={{ strategies: true, journeys: true }}>
          <Header />
        </FlagsProvider>
      </MockedProvider>
    )
    expect(screen.getByTestId('HeaderSpacer')).toBeInTheDocument()
  })

  it('should not render the spacer when hideTabButtons is true', () => {
    render(
      <MockedProvider>
        <FlagsProvider flags={{ strategies: true, journeys: true }}>
          <Header hideTabButtons />
        </FlagsProvider>
      </MockedProvider>
    )
    expect(screen.queryByTestId('HeaderSpacer')).not.toBeInTheDocument()
  })
})
