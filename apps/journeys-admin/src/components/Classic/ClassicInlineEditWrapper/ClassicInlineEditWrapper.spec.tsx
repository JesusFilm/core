import { fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement } from 'react'

import { type TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider, useEditor } from '@core/journeys/ui/EditorProvider'

import {
  BlockFields_ButtonBlock as ButtonBlock,
  BlockFields_RadioQuestionBlock as RadioQuestionBlock,
  BlockFields_StepBlock as StepBlock
} from '../../../../__generated__/BlockFields'
import {
  ClassicSelectionProvider,
  useClassicSelection
} from '../ClassicSelectionProvider'

import { ClassicInlineEditWrapper } from './ClassicInlineEditWrapper'

vi.mock('../../Editor/Slider/Content/Canvas/InlineEditWrapper', () => ({
  InlineEditWrapper: ({ block }: { block: TreeBlock }) => (
    <div data-testid={`edit-wrapper-${block.id}`} />
  )
}))

const button = {
  __typename: 'ButtonBlock',
  id: 'button.id',
  parentBlockId: 'card.id',
  children: []
} as unknown as TreeBlock<ButtonBlock>

const poll = {
  __typename: 'RadioQuestionBlock',
  id: 'poll.id',
  parentBlockId: 'card.id',
  children: []
} as unknown as TreeBlock<RadioQuestionBlock>

const step = {
  __typename: 'StepBlock',
  id: 'step.id',
  parentBlockId: null,
  children: []
} as unknown as TreeBlock<StepBlock>

const mockButton = vi.fn()
function MockButton(props: { editableLabel?: ReactElement }): ReactElement {
  mockButton(props)
  return <div data-testid="plain-button" />
}

function Controls(): ReactElement {
  const { dispatch } = useEditor()
  const { editingBlockId, startEditing } = useClassicSelection()

  function select(selectedBlock: TreeBlock): void {
    dispatch({ type: 'SetSelectedBlockAction', selectedBlock })
  }

  return (
    <>
      <button onClick={() => select(button)}>select button</button>
      <button onClick={() => select(poll)}>select poll</button>
      <button onClick={() => select(step)}>select card</button>
      <button onClick={() => startEditing(button.id)}>edit button</button>
      <button
        onClick={() => {
          // a tap on the poll while the button is being edited
          startEditing(poll.id)
          select(poll)
        }}
      >
        move editing to poll
      </button>
      <div data-testid="editing">{editingBlockId}</div>
    </>
  )
}

function renderWrappers(): void {
  render(
    <EditorProvider initialState={{ steps: [step], selectedStep: step }}>
      <ClassicSelectionProvider>
        <Controls />
        <ClassicInlineEditWrapper block={button}>
          <MockButton />
        </ClassicInlineEditWrapper>
        <ClassicInlineEditWrapper block={poll}>
          <div data-testid="plain-poll" />
        </ClassicInlineEditWrapper>
      </ClassicSelectionProvider>
    </EditorProvider>
  )
}

function tap(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }))
}

describe('ClassicInlineEditWrapper', () => {
  it('shows a selected block as it is until it is put into editing', () => {
    renderWrappers()

    tap('select button')
    expect(screen.getByTestId('plain-button')).toBeInTheDocument()
    expect(screen.queryByTestId('edit-wrapper-button.id')).toBeNull()
    // the button is given a plain label so it draws its selection outline
    expect(mockButton).toHaveBeenLastCalledWith(
      expect.objectContaining({ editableLabel: expect.anything() })
    )

    tap('edit button')
    expect(screen.getByTestId('edit-wrapper-button.id')).toBeInTheDocument()
    expect(screen.queryByTestId('plain-button')).toBeNull()
  })

  it('ends editing when the selection moves on', () => {
    renderWrappers()

    tap('select button')
    tap('edit button')
    tap('select card')
    tap('select button')

    expect(screen.getByTestId('plain-button')).toBeInTheDocument()
  })

  it('hands polls straight to the current editor wrapper when selected', () => {
    renderWrappers()

    tap('select poll')

    expect(screen.getByTestId('edit-wrapper-poll.id')).toBeInTheDocument()
  })

  it('moves editing to another block when it is selected in the same tap', () => {
    renderWrappers()

    tap('select button')
    tap('edit button')
    expect(screen.getByTestId('editing')).toHaveTextContent('button.id')

    tap('move editing to poll')

    expect(screen.getByTestId('editing')).toHaveTextContent('poll.id')
  })
})
