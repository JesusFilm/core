import { type MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { type ReactNode } from 'react'

import { type TreeBlock } from '@core/journeys/ui/block'
import { CommandProvider, useCommand } from '@core/journeys/ui/CommandProvider'
import { EditorProvider } from '@core/journeys/ui/EditorProvider'

import { BlockFields_StepBlock as StepBlock } from '../../../../../__generated__/BlockFields'
import { BLOCK_ORDER_UPDATE } from '../../../../libs/useBlockOrderUpdateMutation/useBlockOrderUpdateMutation'

import { useClassicBlockReorder } from './useClassicBlockReorder'

function createBlock(
  __typename: string,
  id: string,
  parentOrder: number | null,
  parentBlockId = 'card.id',
  children: TreeBlock[] = []
): TreeBlock {
  return {
    __typename,
    id,
    parentBlockId,
    parentOrder,
    children
  } as unknown as TreeBlock
}

const typography = createBlock('TypographyBlock', 'typography.id', 0)
const option = createBlock('RadioOptionBlock', 'option.id', 0, 'poll.id')
const poll = createBlock('RadioQuestionBlock', 'poll.id', 1, 'card.id', [
  option
])
const button = createBlock('ButtonBlock', 'button.id', 2)
const cover = createBlock('ImageBlock', 'cover.id', null)
const card = createBlock('CardBlock', 'card.id', 0, 'step.id', [
  typography,
  poll,
  button,
  cover
])
const step = {
  __typename: 'StepBlock',
  id: 'step.id',
  parentBlockId: null,
  parentOrder: 0,
  children: [card]
} as unknown as TreeBlock<StepBlock>

function orderUpdateMock(
  id: string,
  parentOrder: number,
  order: string[]
): MockLink.MockedResponse & { result: ReturnType<typeof vi.fn> } {
  return {
    request: { query: BLOCK_ORDER_UPDATE, variables: { id, parentOrder } },
    result: vi.fn(() => ({
      data: {
        blockOrderUpdate: order.map((id, parentOrder) => ({
          __typename: 'TypographyBlock',
          id,
          parentOrder
        }))
      }
    }))
  }
}

describe('useClassicBlockReorder', () => {
  it("lists the card's reorderable blocks in order", () => {
    const { result } = renderHook(() => useClassicBlockReorder(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MockedProvider>
          <EditorProvider initialState={{ steps: [step], selectedStep: step }}>
            {children}
          </EditorProvider>
        </MockedProvider>
      )
    })

    // not the cover image (no place in the order) nor the poll's option
    expect(result.current.blockIds).toEqual([
      'typography.id',
      'poll.id',
      'button.id'
    ])
  })

  it('moves a block with one order update, which undo reverses', async () => {
    const moveDown = orderUpdateMock('typography.id', 2, [
      'poll.id',
      'button.id',
      'typography.id'
    ])
    const moveBack = orderUpdateMock('typography.id', 0, [
      'typography.id',
      'poll.id',
      'button.id'
    ])

    const { result } = renderHook(
      () => ({ reorder: useClassicBlockReorder(), command: useCommand() }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <MockedProvider mocks={[moveDown, moveBack]}>
            <EditorProvider
              initialState={{ steps: [step], selectedStep: step }}
            >
              <CommandProvider>{children}</CommandProvider>
            </EditorProvider>
          </MockedProvider>
        )
      }
    )

    act(() => result.current.reorder.moveBlock('typography.id', 2))
    await waitFor(() => expect(moveDown.result).toHaveBeenCalled())

    act(() => result.current.command.undo())
    await waitFor(() => expect(moveBack.result).toHaveBeenCalled())
  })

  it('does nothing for a block that has not moved or cannot be reordered', async () => {
    const mock = orderUpdateMock('typography.id', 0, [])
    const { result } = renderHook(() => useClassicBlockReorder(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MockedProvider mocks={[mock]}>
          <EditorProvider initialState={{ steps: [step], selectedStep: step }}>
            <CommandProvider>{children}</CommandProvider>
          </EditorProvider>
        </MockedProvider>
      )
    })

    act(() => {
      result.current.moveBlock('typography.id', 0)
      result.current.moveBlock('option.id', 1)
    })

    expect(mock.result).not.toHaveBeenCalled()
  })
})
