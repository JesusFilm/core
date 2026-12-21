import { fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement } from 'react'

import { type TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider, useEditor } from '@core/journeys/ui/EditorProvider'

import { BlockFields_StepBlock as StepBlock } from '../../../../__generated__/BlockFields'

import { ClassicSelectableWrapper } from './ClassicSelectableWrapper'

function createBlock(
  __typename: string,
  id: string,
  parentBlockId: string,
  children: TreeBlock[] = []
): TreeBlock {
  return {
    __typename,
    id,
    parentBlockId,
    parentOrder: 0,
    children
  } as unknown as TreeBlock
}

const typography = createBlock('TypographyBlock', 'typography.id', 'card.id')
const option = createBlock('RadioOptionBlock', 'option.id', 'poll.id')
const poll = createBlock('RadioQuestionBlock', 'poll.id', 'card.id', [option])
const card = createBlock('CardBlock', 'card.id', 'step.id', [typography, poll])
const step = {
  __typename: 'StepBlock',
  id: 'step.id',
  parentBlockId: null,
  parentOrder: 0,
  children: [card]
} as unknown as TreeBlock<StepBlock>

function Selected(): ReactElement {
  const {
    state: { selectedBlock }
  } = useEditor()
  return <div data-testid="selected">{selectedBlock?.id ?? 'none'}</div>
}

function renderBlocks(onCardClick?: () => void): void {
  render(
    <EditorProvider initialState={{ steps: [step], selectedStep: step }}>
      <div onClick={onCardClick}>
        <ClassicSelectableWrapper block={card}>
          <div>
            <ClassicSelectableWrapper block={typography}>
              <p>Text</p>
            </ClassicSelectableWrapper>
            <ClassicSelectableWrapper block={poll}>
              <ClassicSelectableWrapper block={option}>
                <p>Option</p>
              </ClassicSelectableWrapper>
            </ClassicSelectableWrapper>
          </div>
        </ClassicSelectableWrapper>
      </div>
      <Selected />
    </EditorProvider>
  )
}

describe('ClassicSelectableWrapper', () => {
  it('selects a block when it is tapped, without the tap reaching the card', () => {
    const handleCardClick = vi.fn()
    renderBlocks(handleCardClick)
    expect(screen.getByTestId('selected')).toHaveTextContent('step.id')

    fireEvent.click(screen.getByText('Text'))

    expect(screen.getByTestId('selected')).toHaveTextContent('typography.id')
    expect(handleCardClick).not.toHaveBeenCalled()
    expect(screen.getByTestId('SelectableWrapper-typography.id')).toHaveStyle({
      outlineColor: '#C52D3A'
    })
  })

  it('selects the poll on the first tap on an option, then the option', () => {
    renderBlocks()

    fireEvent.click(screen.getByText('Option'))
    expect(screen.getByTestId('selected')).toHaveTextContent('poll.id')

    fireEvent.click(screen.getByText('Option'))
    expect(screen.getByTestId('selected')).toHaveTextContent('option.id')
  })

  it('does not wrap the card itself', () => {
    renderBlocks()

    expect(
      screen.queryByTestId('SelectableWrapper-card.id')
    ).not.toBeInTheDocument()
  })

  it('draws no quick controls inside the card', () => {
    renderBlocks()
    fireEvent.click(screen.getByText('Text'))

    expect(screen.queryByTestId('QuickControls')).not.toBeInTheDocument()
    expect(screen.queryByTestId('duplicate-block')).not.toBeInTheDocument()
  })
})
