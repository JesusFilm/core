import { useCommand } from '@core/journeys/ui/CommandProvider'
import { useEditor } from '@core/journeys/ui/EditorProvider'
import { searchBlocks } from '@core/journeys/ui/searchBlocks'

import {
  getNewParentOrder,
  useBlockOrderUpdateMutation
} from '../../../../libs/useBlockOrderUpdateMutation'

interface ClassicBlockReorder {
  /** ids of the current card's blocks that can be reordered, in order */
  blockIds: string[]
  /** Moves a block by a number of places: negative is up, positive is down. */
  moveBlock: (blockId: string, move: number) => void
}

/**
 * Reordering of the blocks of the card being shown, for the classic editor's
 * drag handle, which sits outside the card and so cannot use the current
 * editor's DragDropWrapper. The list of blocks and the change it makes are
 * the same as there: one blockOrderUpdate, drawn straight away and undoable.
 */
export function useClassicBlockReorder(): ClassicBlockReorder {
  const [blockOrderUpdate] = useBlockOrderUpdateMutation()
  const {
    state: { selectedStep }
  } = useEditor()
  const { add } = useCommand()

  const blocks =
    selectedStep?.children[0]?.children.filter(
      (block) =>
        block != null &&
        block.__typename !== 'StepBlock' &&
        block.__typename !== 'CardBlock' &&
        block.__typename !== 'IconBlock' &&
        block.__typename !== 'RadioOptionBlock' &&
        block.parentOrder !== null
    ) ?? []

  function moveBlock(blockId: string, move: number): void {
    const block = blocks.find(({ id }) => id === blockId)
    if (move === 0 || block?.parentOrder == null || selectedStep == null) return

    const parentBlock =
      block.parentBlockId != null
        ? searchBlocks(selectedStep.children, block.parentBlockId)
        : selectedStep
    if (parentBlock == null) return

    add({
      parameters: {
        execute: { parentOrder: block.parentOrder + move },
        undo: { parentOrder: block.parentOrder }
      },
      execute({ parentOrder }) {
        void blockOrderUpdate({
          variables: { id: block.id, parentOrder },
          optimisticResponse: {
            blockOrderUpdate: getNewParentOrder(
              [parentBlock],
              block,
              parentOrder
            )
          }
        })
      }
    })
  }

  return { blockIds: blocks.map(({ id }) => id), moveBlock }
}
