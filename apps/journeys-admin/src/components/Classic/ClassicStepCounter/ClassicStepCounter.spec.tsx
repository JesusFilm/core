import { render, screen } from '@testing-library/react'

import { type TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider } from '@core/journeys/ui/EditorProvider'

import { BlockFields_StepBlock as StepBlock } from '../../../../__generated__/BlockFields'

import { ClassicStepCounter } from './ClassicStepCounter'

const steps = ['step1.id', 'step2.id', 'step3.id'].map(
  (id) =>
    ({
      __typename: 'StepBlock',
      id,
      parentBlockId: null,
      children: []
    }) as unknown as TreeBlock<StepBlock>
)

describe('ClassicStepCounter', () => {
  it('ends 16px before the left edge of the card, right aligned', () => {
    render(
      <EditorProvider initialState={{ steps, selectedStep: steps[1] }}>
        <ClassicStepCounter
          cardRect={{ left: 72, top: 16, right: 318, bottom: 528 }}
        />
      </EditorProvider>
    )

    const counter = screen.getByTestId('ClassicStepCounter')
    expect(counter).toHaveTextContent('2 / 3')
    expect(counter).toHaveStyle({
      left: '0px',
      width: '56px',
      top: '16px',
      textAlign: 'right'
    })
  })
})
