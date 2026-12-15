import { fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement } from 'react'

import { type TreeBlock } from '@core/journeys/ui/block'
import {
  ActiveSlide,
  EditorProvider,
  useEditor
} from '@core/journeys/ui/EditorProvider'

import { BlockFields_StepBlock as StepBlock } from '../../../../__generated__/BlockFields'

import { ClassicCardViewGuard, useClassicOpenMap } from './ClassicCardViewGuard'

const [step1, step2, step3] = ['step1.id', 'step2.id', 'step3.id'].map(
  (id, parentOrder) =>
    ({
      __typename: 'StepBlock',
      id,
      parentBlockId: null,
      parentOrder,
      children: []
    }) as unknown as TreeBlock<StepBlock>
)

function Screen(): ReactElement {
  const {
    state: { activeSlide, selectedStep },
    dispatch
  } = useEditor()
  const openMap = useClassicOpenMap()

  return (
    <>
      <div data-testid="view">
        {activeSlide === ActiveSlide.JourneyFlow ? 'map' : 'card'}
      </div>
      <div data-testid="shown">{selectedStep?.id}</div>
      <button onClick={openMap}>map button</button>
      <button
        onClick={() =>
          dispatch({
            type: 'SetEditorFocusAction',
            selectedStepId: step3.id,
            activeSlide: ActiveSlide.JourneyFlow
          })
        }
      >
        shared card command
      </button>
      <button
        onClick={() => {
          // what the shared delete command does to the card on show
          dispatch({
            type: 'SetEditorFocusAction',
            selectedStep: step3,
            activeSlide: ActiveSlide.JourneyFlow
          })
          dispatch({ type: 'SetStepsAction', steps: [step1, step3] })
        }}
      >
        delete card 2
      </button>
    </>
  )
}

function renderScreen(): void {
  render(
    <EditorProvider
      initialState={{
        steps: [step1, step2, step3],
        selectedStep: step2,
        activeSlide: ActiveSlide.Content
      }}
    >
      <ClassicCardViewGuard>
        <Screen />
      </ClassicCardViewGuard>
    </EditorProvider>
  )
}

function tap(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }))
}

describe('ClassicCardViewGuard', () => {
  it('stays on the card view when a shared card command focuses the map', () => {
    renderScreen()

    tap('shared card command')

    expect(screen.getByTestId('view')).toHaveTextContent('card')
    expect(screen.getByTestId('shown')).toHaveTextContent('step3.id')
  })

  it('opens the map when asked through the map button', () => {
    renderScreen()

    tap('map button')

    expect(screen.getByTestId('view')).toHaveTextContent('map')
  })

  it('shows the card before a deleted one', () => {
    renderScreen()

    tap('delete card 2')

    expect(screen.getByTestId('view')).toHaveTextContent('card')
    expect(screen.getByTestId('shown')).toHaveTextContent('step1.id')
  })
})
