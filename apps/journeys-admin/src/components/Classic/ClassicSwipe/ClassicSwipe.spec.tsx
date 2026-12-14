import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement } from 'react'

import type { TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider, useEditor } from '@core/journeys/ui/EditorProvider'

import { BlockFields_StepBlock as StepBlock } from '../../../../__generated__/BlockFields'

import { ClassicSwipe } from './ClassicSwipe'

function createStep(id: string): TreeBlock<StepBlock> {
  return {
    __typename: 'StepBlock',
    id,
    parentBlockId: null,
    parentOrder: 0,
    locked: false,
    nextBlockId: null,
    slug: null,
    x: null,
    y: null,
    children: []
  } as unknown as TreeBlock<StepBlock>
}

const steps = [createStep('step1'), createStep('step2'), createStep('step3')]

function Card(): ReactElement {
  const {
    state: { selectedStep, selectedBlock }
  } = useEditor()
  return (
    <>
      <div data-testid="card">{selectedStep?.id}</div>
      <div data-testid="selectedBlock">{selectedBlock?.id ?? 'none'}</div>
      <input data-testid="field" />
      <div data-testid="handle" data-classic-swipe="off" />
    </>
  )
}

function renderSwipe({
  selectedStep = steps[0],
  showAnalytics = false,
  onClick
}: {
  selectedStep?: TreeBlock<StepBlock>
  showAnalytics?: boolean
  onClick?: () => void
} = {}): void {
  render(
    <EditorProvider initialState={{ steps, selectedStep, showAnalytics }}>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div onClick={onClick}>
        <ClassicSwipe>
          <Card />
        </ClassicSwipe>
      </div>
    </EditorProvider>
  )
}

// jsdom's PointerEvent drops clientX and clientY, so pointer events are built
// from mouse events
function pointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  target: Element,
  { clientX = 0, clientY = 0 }: { clientX?: number; clientY?: number } = {}
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY
  })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  fireEvent(target, event)
}

interface Drag {
  from?: string
  deltaX: number
  deltaY?: number
  holdFor?: number
}

// jsdom reports a 1024px wide window, so the 20% threshold is about 205px
function drag({ from = 'card', deltaX, deltaY = 0, holdFor = 400 }: Drag): {
  release: () => void
} {
  const target = screen.getByTestId(from)
  pointer('pointerdown', target, { clientX: 500, clientY: 300 })
  pointer('pointermove', target, {
    clientX: 500 + deltaX / 2,
    clientY: 300 + deltaY / 2
  })
  pointer('pointermove', target, {
    clientX: 500 + deltaX,
    clientY: 300 + deltaY
  })
  act(() => {
    vi.advanceTimersByTime(holdFor)
  })
  return {
    release: () => {
      pointer('pointerup', target, {
        clientX: 500 + deltaX,
        clientY: 300 + deltaY
      })
    }
  }
}

function settle(): void {
  act(() => {
    vi.advanceTimersByTime(1000)
  })
}

describe('ClassicSwipe', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('moves to the next card when dragged left past the threshold', () => {
    renderSwipe()

    drag({ deltaX: -300 }).release()
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step2')
  })

  it('moves to the previous card when dragged right past the threshold', () => {
    renderSwipe({ selectedStep: steps[1] })

    drag({ deltaX: 300 }).release()
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step1')
  })

  it('loops from the last card to the first', () => {
    renderSwipe({ selectedStep: steps[2] })

    drag({ deltaX: -300 }).release()
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step1')
  })

  it('loops from the first card to the last', () => {
    renderSwipe()

    drag({ deltaX: 300 }).release()
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step3')
  })

  it('makes the card follow the finger', () => {
    renderSwipe()

    drag({ deltaX: -120 })

    expect(screen.getByTestId('ClassicSwipeLayer')).toHaveStyle({
      transform: 'translateX(-120px)'
    })
  })

  it('snaps back when released below the threshold', () => {
    renderSwipe()

    drag({ deltaX: -120 }).release()

    expect(screen.getByTestId('ClassicSwipeLayer')).toHaveStyle({
      transform: 'translateX(0px)'
    })
    settle()
    expect(screen.getByTestId('card')).toHaveTextContent('step1')
    expect(screen.getByTestId('ClassicSwipeLayer').style.transform).toBe('')
  })

  it('changes card on a short fast flick', () => {
    renderSwipe()

    drag({ deltaX: -60, holdFor: 100 }).release()
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step2')
  })

  it('selects nothing on the card it moves to', () => {
    renderSwipe()
    expect(screen.getByTestId('selectedBlock')).toHaveTextContent('step1')

    drag({ deltaX: -300 }).release()
    settle()

    expect(screen.getByTestId('selectedBlock')).toHaveTextContent('none')
  })

  it('leaves a vertical drag to the card', () => {
    renderSwipe()

    drag({ deltaX: -40, deltaY: 300 }).release()
    settle()

    expect(screen.getByTestId('ClassicSwipeLayer').style.transform).toBe('')
    expect(screen.getByTestId('card')).toHaveTextContent('step1')
  })

  it('snaps back when the browser cancels the gesture', () => {
    renderSwipe()

    drag({ deltaX: -300 })
    pointer('pointercancel', screen.getByTestId('card'))
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step1')
  })

  it('does not swipe while a text field has focus', () => {
    renderSwipe()
    screen.getByTestId('field').focus()

    drag({ deltaX: -300 }).release()
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step1')
  })

  it('does not swipe when the gesture starts on a drag handle', () => {
    renderSwipe()

    drag({ from: 'handle', deltaX: -300 }).release()
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step1')
  })

  it('does not swipe while analytics are showing', () => {
    renderSwipe({ showAnalytics: true })

    drag({ deltaX: -300 }).release()
    settle()

    expect(screen.getByTestId('card')).toHaveTextContent('step1')
  })

  it('lets a tap through as a click', () => {
    const onClick = vi.fn()
    renderSwipe({ onClick })
    const card = screen.getByTestId('card')

    pointer('pointerdown', card, { clientX: 500, clientY: 300 })
    pointer('pointerup', card, { clientX: 502, clientY: 300 })
    fireEvent.click(card)

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('swallows the click that follows a swipe', () => {
    const onClick = vi.fn()
    renderSwipe({ onClick })

    drag({ deltaX: -300 }).release()
    fireEvent.click(screen.getByTestId('card'))
    settle()

    expect(onClick).not.toHaveBeenCalled()
  })
})
