import { MockedProvider } from '@apollo/client/testing/react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { SnackbarProvider } from 'notistack'
import { type ReactElement } from 'react'

import { type TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider, useEditor } from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { defaultJourney } from '@core/journeys/ui/TemplateView/data'

import {
  BlockFields_ButtonBlock as ButtonBlock,
  BlockFields_CardBlock as CardBlock,
  BlockFields_StepBlock as StepBlock,
  BlockFields_TypographyBlock as TypographyBlock
} from '../../../../__generated__/BlockFields'
import { ThemeProvider } from '../../ThemeProvider'
import {
  CLASSIC_KEYBOARD_BLUR_DELAY,
  ClassicKeyboardProvider
} from '../ClassicKeyboardProvider/ClassicKeyboardProvider'
import {
  ClassicSelectionProvider,
  useClassicSelection
} from '../ClassicSelectionProvider'

import { ClassicBottomToolbar } from './ClassicBottomToolbar'

const createCard = vi.fn()

vi.mock('../libs/useClassicCreateCard', () => ({
  useClassicCreateCard: () => createCard
}))

const typography = {
  __typename: 'TypographyBlock',
  id: 'typography.id',
  parentBlockId: 'card.id',
  parentOrder: 0,
  children: []
} as unknown as TreeBlock<TypographyBlock>

const button = {
  __typename: 'ButtonBlock',
  id: 'button.id',
  parentBlockId: 'card.id',
  parentOrder: 1,
  children: []
} as unknown as TreeBlock<ButtonBlock>

const spacer = {
  __typename: 'SpacerBlock',
  id: 'spacer.id',
  parentBlockId: 'card.id',
  parentOrder: 2,
  children: []
} as unknown as TreeBlock

const card = {
  __typename: 'CardBlock',
  id: 'card.id',
  parentBlockId: 'step.id',
  parentOrder: 0,
  coverBlockId: null,
  children: [typography, button, spacer]
} as unknown as TreeBlock<CardBlock>

const step = {
  __typename: 'StepBlock',
  id: 'step.id',
  parentBlockId: null,
  parentOrder: 0,
  children: [card]
} as unknown as TreeBlock<StepBlock>

// stands in for the card canvas: taps that change the selection
function Canvas(): ReactElement {
  const { dispatch } = useEditor()
  const { selectCard, selectNone } = useClassicSelection()

  function selectBlock(selectedBlock: TreeBlock): void {
    dispatch({ type: 'SetSelectedBlockAction', selectedBlock })
  }

  return (
    <>
      <button onClick={selectNone}>grey area</button>
      <button
        onClick={() => {
          selectCard()
          selectBlock(step)
        }}
      >
        card
      </button>
      <button onClick={() => selectBlock(typography)}>text block</button>
      <button onClick={() => selectBlock(button)}>button block</button>
      <button onClick={() => selectBlock(spacer)}>spacer block</button>
      <textarea data-testid="field" />
    </>
  )
}

function renderToolbar(): void {
  render(
    <SnackbarProvider>
      <MockedProvider>
        <ThemeProvider>
          <JourneyProvider
            value={{ journey: defaultJourney, renderMode: 'admin' }}
          >
            <EditorProvider
              initialState={{ steps: [step], selectedStep: step }}
            >
              <ClassicSelectionProvider>
                <ClassicKeyboardProvider>
                  <Canvas />
                  <ClassicBottomToolbar />
                </ClassicKeyboardProvider>
              </ClassicSelectionProvider>
            </EditorProvider>
          </JourneyProvider>
        </ThemeProvider>
      </MockedProvider>
    </SnackbarProvider>
  )
}

function tap(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }))
}

describe('ClassicBottomToolbar', () => {
  beforeEach(() => {
    createCard.mockClear()
  })

  it('shows new card and the add-block items when nothing is selected', () => {
    renderToolbar()

    expect(screen.getByTestId('ClassicBottomToolbar-none')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Card' })).toBeInTheDocument()
    for (const label of [
      'Text',
      'Image',
      'Video',
      'Poll',
      'Multiselect',
      'Response Field',
      'Button',
      'Spacer'
    ])
      expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('adds a card from +', () => {
    renderToolbar()

    tap('New Card')

    expect(createCard).toHaveBeenCalledTimes(1)
  })

  it('shows the card sections, without duplicate and delete, when the card is selected', () => {
    renderToolbar()

    tap('card')

    expect(screen.getByTestId('ClassicBottomToolbar-card')).toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Duplicate Card' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Delete Card' })
    ).not.toBeInTheDocument()
    for (const label of ['Background', 'Filter', 'Style', 'Layout'])
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    expect(screen.queryByText('Spacer')).not.toBeInTheDocument()
  })

  it('shows the selected block sections', () => {
    renderToolbar()

    tap('text block')

    expect(screen.getByTestId('ClassicBottomToolbar-block')).toBeInTheDocument()
    for (const label of ['Variant', 'Color', 'Alignment'])
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
  })

  it('gives every section item the same width', () => {
    renderToolbar()

    tap('text block')
    const textWidths = ['Variant', 'Color', 'Alignment'].map(
      (name) => getComputedStyle(screen.getByRole('button', { name })).width
    )
    tap('card')
    const cardWidth = getComputedStyle(
      screen.getByRole('button', { name: 'Background' })
    ).width

    expect(new Set([...textWidths, cardWidth])).toEqual(new Set(['72px']))
  })

  it('goes back to the default items when the grey area is tapped', () => {
    renderToolbar()

    tap('text block')
    tap('grey area')

    expect(screen.getByTestId('ClassicBottomToolbar-none')).toBeInTheDocument()
  })

  it('opens the secondary toolbar from a property item and names it', () => {
    renderToolbar()
    tap('card')
    expect(
      screen.queryByTestId('ClassicSecondaryToolbar')
    ).not.toBeInTheDocument()

    tap('Filter')

    expect(screen.getByTestId('ClassicSecondaryToolbar')).toHaveTextContent(
      'Filter'
    )
    expect(screen.getByRole('button', { name: 'Filter' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('closes the secondary toolbar from the same item or its close button', () => {
    renderToolbar()
    tap('card')

    tap('Filter')
    tap('Filter')
    expect(
      screen.queryByTestId('ClassicSecondaryToolbar')
    ).not.toBeInTheDocument()

    tap('Style')
    tap('Close')
    expect(
      screen.queryByTestId('ClassicSecondaryToolbar')
    ).not.toBeInTheDocument()
  })

  it('closes the secondary toolbar when the selection changes', () => {
    renderToolbar()
    tap('text block')
    tap('Color')
    expect(screen.getByTestId('ClassicSecondaryToolbar')).toBeInTheDocument()

    // another block with a section of the same name
    tap('button block')

    expect(
      screen.queryByTestId('ClassicSecondaryToolbar')
    ).not.toBeInTheDocument()

    // and it stays closed when coming back to the first block
    tap('text block')
    expect(
      screen.queryByTestId('ClassicSecondaryToolbar')
    ).not.toBeInTheDocument()
  })

  it('opens the only section of a single-property block when it is selected', () => {
    renderToolbar()

    tap('spacer block')

    const toolbar = screen.getByTestId('ClassicBottomToolbar-block')
    expect(within(toolbar).getAllByRole('button')).toHaveLength(1)
    expect(screen.getByTestId('ClassicSecondaryToolbar')).toBeInTheDocument()

    // closing it holds until the block is selected again
    tap('Close')
    expect(
      screen.queryByTestId('ClassicSecondaryToolbar')
    ).not.toBeInTheDocument()
    tap('text block')
    expect(
      screen.queryByTestId('ClassicSecondaryToolbar')
    ).not.toBeInTheDocument()
    tap('spacer block')
    expect(screen.getByTestId('ClassicSecondaryToolbar')).toBeInTheDocument()
  })

  it('hides both rows while the keyboard is open', () => {
    vi.useFakeTimers()
    renderToolbar()
    tap('text block')
    tap('Color')

    fireEvent.focus(screen.getByTestId('field'))

    expect(screen.queryByTestId('ClassicBottomToolbar')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('ClassicSecondaryToolbar')
    ).not.toBeInTheDocument()

    fireEvent.blur(screen.getByTestId('field'))
    act(() => {
      vi.advanceTimersByTime(CLASSIC_KEYBOARD_BLUR_DELAY)
    })

    expect(screen.getByTestId('ClassicBottomToolbar')).toBeInTheDocument()
    vi.useRealTimers()
  })
})
