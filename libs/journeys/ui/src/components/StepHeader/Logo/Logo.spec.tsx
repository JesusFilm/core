import Box from '@mui/material/Box'
import { getContrastRatio } from '@mui/material/styles'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextRouter, useRouter } from 'next/router'
import { type MockedFunction } from 'vitest'

import { JourneyProvider } from '../../../libs/JourneyProvider'
import { GetJourney_journey as Journey } from '../../../libs/useJourneyQuery/__generated__/GetJourney'

import { Logo } from '.'

vi.mock('next/router', () => ({
  __esModule: true,
  useRouter: vi.fn()
}))

vi.mock('next/legacy/image', () => ({
  __esModule: true,
  default: vi.fn(
    ({ priority, blurDataURL, objectFit, objectPosition, ...props }) => {
      return <img {...props} />
    }
  )
}))

const mockedUseRouter = useRouter as MockedFunction<typeof useRouter>

describe('Logo', () => {
  it.each(['#26262E', '#ffffff'])(
    'shows a contrasting keyboard focus ring on %s despite inherited Admin text color',
    async (background) => {
      const user = userEvent.setup()
      render(
        <Box sx={{ color: '#444451', background }}>
          <JourneyProvider
            value={{
              renderMode: 'preview',
              journey: {
                logoImageBlock: {
                  src: 'https://example.com/logo.png',
                  alt: 'Logo'
                }
              } as Journey
            }}
          >
            <Logo />
          </JourneyProvider>
        </Box>
      )

      await user.tab()
      const home = screen.getByRole('button', { name: 'Home' })
      expect(home).toHaveFocus()
      expect(home).toHaveClass('Mui-focusVisible')
      const style = getComputedStyle(home)
      expect(style.outline).toBe('2px solid #fff')
      expect(style.outlineOffset).toBe('2px')
      expect(style.boxShadow).toBe('0 0 0 4px #000')
      const outlineColor = style.outline.split(' ').at(-1) ?? ''
      const shadowColor = style.boxShadow.split(' ').at(-1) ?? ''
      expect(
        Math.max(
          getContrastRatio(outlineColor, background),
          getContrastRatio(shadowColor, background)
        )
      ).toBeGreaterThanOrEqual(3)
    }
  )

  it('should render logo', () => {
    const journey = {
      __typename: 'Journey',
      id: 'journeyId',
      logoImageBlock: {
        __typename: 'ImageBlock',
        src: 'https://example.com/logo.png',
        alt: 'Logo'
      }
    } as unknown as Journey

    render(
      <JourneyProvider value={{ journey }}>
        <Logo />
      </JourneyProvider>
    )

    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      'https://example.com/logo.png'
    )
  })

  it('should render a empty logo in journeys', () => {
    const journey = {
      __typename: 'Journey',
      id: 'journeyId',
      logoImageBlock: null
    } as unknown as Journey

    render(
      <JourneyProvider value={{ journey }}>
        <Logo />
      </JourneyProvider>
    )

    expect(screen.getByTestId('empty-logo')).toBeInTheDocument()
  })

  it('should render a placeholder logo in the editor', () => {
    const journey = {
      __typename: 'Journey',
      id: 'journeyId',
      logoImageBlock: null
    } as unknown as Journey

    render(
      <JourneyProvider value={{ journey, renderMode: 'admin' }}>
        <Logo />
      </JourneyProvider>
    )

    expect(screen.getByTestId('DiamondIcon')).toBeInTheDocument()
  })

  it('logo should navigate back to the start of the journey', () => {
    const mockClick = vi.fn()
    mockedUseRouter.mockReturnValue({
      query: { journeySlug: 'journeySlug' },
      push: mockClick
    } as unknown as NextRouter)

    const journey = {
      __typename: 'Journey',
      id: 'journeyId',
      logoImageBlock: {
        __typename: 'ImageBlock',
        src: 'https://example.com/logo.png',
        alt: 'Logo'
      }
    } as unknown as Journey

    render(
      <JourneyProvider value={{ journey }}>
        <Logo />
      </JourneyProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    expect(mockClick).toHaveBeenCalledWith('/journeySlug')
  })
})
