import { MockedProvider } from '@apollo/client/testing/react'
import { render, screen, within } from '@testing-library/react'
import { SnackbarProvider } from 'notistack'

import { blocks, defaultJourney } from '@core/journeys/ui/TemplateView/data'

import { ThemeProvider } from '../../ThemeProvider'

import { ClassicEditor } from './ClassicEditor'

vi.mock('../../Editor/Toolbar', () => ({
  Toolbar: () => <div data-testid="Toolbar" />
}))

describe('ClassicEditor', () => {
  const clientHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'clientHeight'
  )
  const clientWidth = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'clientWidth'
  )

  beforeAll(() => {
    // jsdom does no layout: give the card area a phone-sized box to scale to
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      value: 644
    })
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      value: 390
    })
  })

  afterAll(() => {
    if (clientHeight != null)
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeight)
    if (clientWidth != null)
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidth)
  })

  function renderEditor(): void {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <ClassicEditor journey={{ ...defaultJourney, blocks }} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
  }

  it('lays out the short toolbar, one card and the bottom toolbar space', () => {
    renderEditor()

    expect(screen.getByTestId('ClassicToolbar')).toHaveStyle({
      height: '48px'
    })
    expect(screen.getByTestId('Toolbar')).toBeInTheDocument()
    expect(screen.getAllByTestId('ClassicCardFrame')).toHaveLength(1)
    expect(
      within(screen.getByTestId('ClassicBottomToolbarSpace')).getByTestId(
        'ClassicBottomToolbar'
      )
    ).toHaveStyle({ height: '136px' })
  })

  it('scales the card to the space left beside the map button', () => {
    renderEditor()

    expect(screen.getByTestId('ClassicCardFrame')).toHaveStyle({
      transform: `scale(${(390 - 144) / 324})`
    })
  })

  it('does not render the old three-panel slider', () => {
    renderEditor()

    expect(screen.queryByTestId('Slider')).not.toBeInTheDocument()
    expect(screen.queryByTestId('JourneyFlow')).not.toBeInTheDocument()
  })
})
