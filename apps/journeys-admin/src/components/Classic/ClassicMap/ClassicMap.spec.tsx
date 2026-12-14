import { fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement } from 'react'

import type { TreeBlock } from '@core/journeys/ui/block'
import {
  ActiveSlide,
  EditorProvider,
  useEditor
} from '@core/journeys/ui/EditorProvider'

import { BlockFields_StepBlock as StepBlock } from '../../../../__generated__/BlockFields'
import { ClassicMapButton } from '../ClassicMapButton'

import { ClassicMap } from './ClassicMap'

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

const steps = [createStep('step1'), createStep('step2')]

// stands in for the real map: step nodes carry React Flow's class and data-id,
// and a tap that reaches a node selects that step, as the map does
vi.mock('next/dynamic', () => ({
  default: () =>
    function JourneyFlow(): ReactElement {
      const {
        state: { steps },
        dispatch
      } = useEditor()
      return (
        <div data-testid="JourneyFlow">
          {steps?.map((step) => (
            <button
              key={step.id}
              type="button"
              className="react-flow__node react-flow__node-StepBlock"
              data-id={step.id}
              onClick={() =>
                dispatch({ type: 'SetSelectedStepAction', selectedStep: step })
              }
            >
              <span data-testid={`node-${step.id}`}>{step.id}</span>
              <span id="edit-step" data-testid={`edit-${step.id}`} />
            </button>
          ))}
        </div>
      )
    }
}))

function State(): ReactElement {
  const {
    state: { activeSlide, selectedStep }
  } = useEditor()
  return (
    <>
      <div data-testid="activeSlide">{activeSlide}</div>
      <div data-testid="selectedStep">{selectedStep?.id}</div>
    </>
  )
}

function renderMap(activeSlide = ActiveSlide.Content): void {
  render(
    <EditorProvider
      initialState={{ steps, selectedStep: steps[0], activeSlide }}
    >
      <State />
      <ClassicMapButton />
      <ClassicMap />
    </EditorProvider>
  )
}

describe('ClassicMap', () => {
  it('does not load the map until it is opened', () => {
    renderMap()

    expect(screen.queryByTestId('JourneyFlow')).not.toBeInTheDocument()
  })

  it('opens full screen under the top toolbar from the map button', () => {
    renderMap()

    fireEvent.click(screen.getByRole('button', { name: 'Open map' }))

    expect(screen.getByTestId('JourneyFlow')).toBeInTheDocument()
    expect(screen.queryByTestId('ClassicMapButton')).not.toBeInTheDocument()
    expect(screen.getByTestId('ClassicMap')).toHaveStyle({
      position: 'fixed',
      top: '56px',
      visibility: 'visible'
    })
    expect(screen.getByTestId('activeSlide')).toHaveTextContent(
      `${ActiveSlide.JourneyFlow}`
    )
  })

  it('selects a step on the first tap and opens its card on the second', () => {
    renderMap(ActiveSlide.JourneyFlow)

    fireEvent.click(screen.getByTestId('node-step2'))

    expect(screen.getByTestId('selectedStep')).toHaveTextContent('step2')
    expect(screen.getByTestId('activeSlide')).toHaveTextContent(
      `${ActiveSlide.JourneyFlow}`
    )

    fireEvent.click(screen.getByTestId('node-step2'))

    expect(screen.getByTestId('selectedStep')).toHaveTextContent('step2')
    expect(screen.getByTestId('activeSlide')).toHaveTextContent(
      `${ActiveSlide.Content}`
    )
  })

  it('opens the card the map was opened from with one tap', () => {
    renderMap(ActiveSlide.JourneyFlow)

    fireEvent.click(screen.getByTestId('node-step1'))

    expect(screen.getByTestId('activeSlide')).toHaveTextContent(
      `${ActiveSlide.Content}`
    )
  })

  it('leaves taps on a step menu to the map', () => {
    renderMap(ActiveSlide.JourneyFlow)

    fireEvent.click(screen.getByTestId('edit-step1'))

    expect(screen.getByTestId('activeSlide')).toHaveTextContent(
      `${ActiveSlide.JourneyFlow}`
    )
  })

  it('keeps the map mounted but hidden once the card is open', () => {
    renderMap(ActiveSlide.JourneyFlow)

    fireEvent.click(screen.getByTestId('node-step1'))

    expect(screen.getByTestId('JourneyFlow')).toBeInTheDocument()
    expect(screen.getByTestId('ClassicMap')).toHaveStyle({
      visibility: 'hidden'
    })
  })
})

describe('ClassicMapButton', () => {
  it('hides while a block is selected', () => {
    const block = {
      __typename: 'TypographyBlock',
      id: 'typography1',
      children: []
    } as unknown as TreeBlock
    render(
      <EditorProvider
        initialState={{ steps, selectedStep: steps[0], selectedBlock: block }}
      >
        <ClassicMapButton />
      </EditorProvider>
    )

    expect(screen.queryByTestId('ClassicMapButton')).not.toBeInTheDocument()
  })

  it('shows while the card is selected', () => {
    render(
      <EditorProvider
        initialState={{
          steps,
          selectedStep: steps[0],
          selectedBlock: steps[0]
        }}
      >
        <ClassicMapButton />
      </EditorProvider>
    )

    expect(screen.getByTestId('ClassicMapButton')).toBeInTheDocument()
  })
})
