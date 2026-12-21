import { MockedProvider } from '@apollo/client/testing/react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { SnackbarProvider } from 'notistack'
import { type ReactElement, useRef } from 'react'

import { type TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider, useEditor } from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { defaultJourney } from '@core/journeys/ui/TemplateView/data'

import {
  BlockFields_CardBlock as CardBlock,
  BlockFields_StepBlock as StepBlock
} from '../../../../__generated__/BlockFields'
import { ThemeProvider } from '../../ThemeProvider'
import { ClassicKeyboardProvider } from '../ClassicKeyboardProvider'
import {
  ClassicSelectionProvider,
  useClassicSelection
} from '../ClassicSelectionProvider'

import { ClassicBlockControls } from './ClassicBlockControls'

const moveBlock = vi.fn()

vi.mock('../libs/useClassicBlockReorder', () => ({
  useClassicBlockReorder: () => ({
    blockIds: ['typography.id', 'button.id', 'image.id'],
    moveBlock
  })
}))

function createBlock(
  __typename: string,
  id: string,
  parentOrder: number,
  parentBlockId = 'card.id'
): TreeBlock {
  return {
    __typename,
    id,
    parentBlockId,
    parentOrder,
    children: []
  } as unknown as TreeBlock
}

const typography = createBlock('TypographyBlock', 'typography.id', 0)
const button = createBlock('ButtonBlock', 'button.id', 1)
const image = createBlock('ImageBlock', 'image.id', 2)
const option = createBlock('RadioOptionBlock', 'option.id', 0, 'poll.id')

const card = {
  __typename: 'CardBlock',
  id: 'card.id',
  parentBlockId: 'step.id',
  parentOrder: 0,
  coverBlockId: null,
  children: [typography, button, image]
} as unknown as TreeBlock<CardBlock>

const step = {
  __typename: 'StepBlock',
  id: 'step.id',
  parentBlockId: null,
  parentOrder: 0,
  children: [card]
} as unknown as TreeBlock<StepBlock>

function rect(
  left: number,
  top: number,
  width: number,
  height: number
): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({})
  }
}

// The card area is 390 x 600 at the top left of the screen. The card's
// iframe is 324px wide, shown at half size 114px from the left, 100px down.
const AREA = rect(0, 0, 390, 600)
const FRAME = rect(114, 100, 162, 300)
// the blocks, in the iframe's own unscaled coordinates
const BLOCKS: Record<string, DOMRect> = {
  'typography.id': rect(24, 100, 276, 40),
  'button.id': rect(24, 160, 276, 40),
  'image.id': rect(24, 220, 276, 100)
}

function Harness(): ReactElement {
  const areaRef = useRef<HTMLDivElement>(null)
  const { dispatch } = useEditor()
  const { selectCard } = useClassicSelection()

  function select(selectedBlock: TreeBlock): void {
    dispatch({ type: 'SetSelectedBlockAction', selectedBlock })
  }

  return (
    <div ref={areaRef} data-testid="area">
      <iframe title="card" />
      <button onClick={() => select(typography)}>text block</button>
      <button onClick={() => select(button)}>button block</button>
      <button onClick={() => select(option)}>poll option</button>
      <button
        onClick={() => {
          selectCard()
          select(step)
        }}
      >
        card
      </button>
      <textarea data-testid="field" />
      <ClassicBlockControls areaRef={areaRef} />
    </div>
  )
}

function renderControls(): void {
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
                  <Harness />
                </ClassicKeyboardProvider>
              </ClassicSelectionProvider>
            </EditorProvider>
          </JourneyProvider>
        </ThemeProvider>
      </MockedProvider>
    </SnackbarProvider>
  )

  const area = screen.getByTestId('area')
  const frame = screen.getByTitle<HTMLIFrameElement>('card')
  area.getBoundingClientRect = () => AREA
  frame.getBoundingClientRect = () => FRAME
  Object.defineProperty(frame, 'offsetWidth', { value: 324 })

  const frameDocument = frame.contentDocument as Document
  Object.entries(BLOCKS).forEach(([id, blockRect]) => {
    const block = frameDocument.createElement('div')
    block.setAttribute('data-testid', `SelectableWrapper-${id}`)
    block.getBoundingClientRect = () => blockRect
    frameDocument.body.appendChild(block)
  })
}

function getBlock(id: string): HTMLElement {
  const frame = screen.getByTitle<HTMLIFrameElement>('card')
  return frame.contentDocument?.querySelector(
    `[data-testid="SelectableWrapper-${id}"]`
  ) as HTMLElement
}

function tap(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }))
  // the controls are placed on the next animation frame
  act(() => {
    vi.advanceTimersByTime(20)
  })
}

// jsdom's PointerEvent drops clientX and clientY, so pointer events are built
// from mouse events
function pointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  clientY: number
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: 80,
    clientY
  })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  fireEvent(screen.getByTestId('ClassicDragHandle'), event)
}

describe('ClassicBlockControls', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    moveBlock.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows nothing until something is selected', () => {
    renderControls()

    expect(screen.queryByTestId('ClassicBlockControls')).not.toBeInTheDocument()
  })

  it('shows duplicate card and delete card, and no drag handle, for a selected card', () => {
    renderControls()
    tap('card')

    expect(
      screen.getByRole('menuitem', { name: 'Duplicate Card' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Delete Block Actions' })
    ).toBeInTheDocument()
    expect(screen.queryByTestId('duplicate-block')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ClassicDragHandle')).not.toBeInTheDocument()
    // level with the top of the card, right of it
    expect(screen.getByTestId('ClassicQuickControls')).toHaveStyle({
      transform: 'translate(284px, 100px)',
      visibility: 'visible'
    })
  })

  it('shows the drag handle and only duplicate and delete for a selected block', () => {
    renderControls()
    tap('text block')

    expect(
      screen.getByRole('button', { name: 'Drag to reorder' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Duplicate Block Actions' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Delete Block Actions' })
    ).toBeInTheDocument()
    expect(screen.queryByTestId('move-block-up')).not.toBeInTheDocument()
    expect(screen.queryByTestId('move-block-down')).not.toBeInTheDocument()
    expect(
      screen.getByTestId('ClassicQuickControls').querySelectorAll('button')
    ).toHaveLength(2)
  })

  it('places the handle left of the card and the quick controls right of it, level with the block', () => {
    renderControls()
    tap('text block')

    // block middle on screen: 100 + (100 + 20) * 0.5 = 160
    expect(screen.getByTestId('ClassicDragHandle')).toHaveStyle({
      transform: 'translate(62px, 126px)',
      visibility: 'visible'
    })
    // jsdom gives the quick controls no height
    expect(screen.getByTestId('ClassicQuickControls')).toHaveStyle({
      transform: 'translate(284px, 160px)',
      visibility: 'visible'
    })
  })

  it('follows the block when it moves', () => {
    renderControls()
    tap('text block')

    getBlock('typography.id').getBoundingClientRect = () =>
      rect(24, 20, 276, 40)
    act(() => {
      vi.advanceTimersByTime(20)
    })

    expect(screen.getByTestId('ClassicDragHandle')).toHaveStyle({
      transform: 'translate(62px, 86px)'
    })
  })

  it('shows no drag handle for a block that cannot be reordered', () => {
    renderControls()
    tap('poll option')

    expect(screen.getByTestId('ClassicQuickControls')).toBeInTheDocument()
    expect(screen.queryByTestId('ClassicDragHandle')).not.toBeInTheDocument()
  })

  it('hides while the keyboard is open', () => {
    renderControls()
    tap('text block')
    expect(screen.getByTestId('ClassicBlockControls')).toBeInTheDocument()

    fireEvent.focus(screen.getByTestId('field'))

    expect(screen.queryByTestId('ClassicBlockControls')).not.toBeInTheDocument()
  })

  it('moves the block down when the handle is dragged past the next block', () => {
    renderControls()
    tap('text block')

    pointer('pointerdown', 160)
    // 40 screen pixels is 80 card pixels: past the middle of the button
    pointer('pointermove', 200)

    const block = getBlock('typography.id')
    expect(block.style.transform).toBe('translateY(80px)')
    // half way between the button (ends at 200) and the image (starts at
    // 220): 100 + 210 * 0.5 = 205, less half the line's height
    expect(screen.getByTestId('ClassicDropLine')).toHaveStyle({
      transform: 'translate(126px, 204px)',
      width: '138px',
      visibility: 'visible'
    })

    pointer('pointerup', 200)

    expect(moveBlock).toHaveBeenCalledWith('typography.id', 1)
    expect(block.style.transform).toBe('')
    expect(block.style.opacity).toBe('')
    expect(screen.getByTestId('ClassicDropLine')).toHaveStyle({
      visibility: 'hidden'
    })
  })

  it('moves the block up by as many places as it was dragged', () => {
    renderControls()
    tap('button block')

    pointer('pointerdown', 190)
    pointer('pointermove', 100)
    pointer('pointerup', 100)

    expect(moveBlock).toHaveBeenCalledWith('button.id', -1)
  })

  it('leaves the order alone for a short drag', () => {
    renderControls()
    tap('text block')

    pointer('pointerdown', 160)
    pointer('pointermove', 170)
    expect(screen.getByTestId('ClassicDropLine')).toHaveStyle({
      visibility: 'hidden'
    })
    pointer('pointerup', 170)

    expect(moveBlock).toHaveBeenCalledWith('typography.id', 0)
  })

  it('leaves the order alone when the drag is cancelled', () => {
    renderControls()
    tap('text block')

    pointer('pointerdown', 160)
    pointer('pointermove', 260)
    pointer('pointercancel', 260)

    expect(moveBlock).not.toHaveBeenCalled()
    expect(getBlock('typography.id').style.transform).toBe('')
  })

  it('moves the block one place with the arrow keys', () => {
    renderControls()
    tap('button block')
    const handle = screen.getByTestId('ClassicDragHandle')

    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(moveBlock).toHaveBeenLastCalledWith('button.id', -1)

    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(moveBlock).toHaveBeenLastCalledWith('button.id', 1)
  })
})
