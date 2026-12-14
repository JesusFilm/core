import {
  type ReactElement,
  type ReactNode,
  createContext,
  useContext,
  useState
} from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'

export type ClassicSelection = 'none' | 'card' | 'block'

interface ClassicSelectionContext {
  selection: ClassicSelection
  /** Marks the current card as selected (tap on empty card space). */
  selectCard: () => void
  /** Clears the selection (tap on the grey area outside the card). */
  selectNone: () => void
  /** id of the selected block whose text is being edited, if any */
  editingBlockId?: string
  /** Puts a block into text editing (second tap on a selected block). */
  startEditing: (blockId: string) => void
}

const Context = createContext<ClassicSelectionContext>({
  selection: 'none',
  selectCard: () => undefined,
  selectNone: () => undefined,
  startEditing: () => undefined
})

export function useClassicSelection(): ClassicSelectionContext {
  return useContext(Context)
}

interface ClassicSelectionProviderProps {
  children: ReactNode
}

/**
 * The classic editor's three selection states: nothing, the card, or a block.
 *
 * The shared editor state cannot tell "nothing" from "card": it points
 * selectedBlock at the step whenever no block is selected (on load, on every
 * step change and after each journey refresh). So the card only counts as
 * selected once it has been tapped, and that is remembered here per step: it
 * resets by itself when another card is shown, and is dropped when a block is
 * selected.
 *
 * It also holds which block is in text editing. Selecting a block does not
 * edit it: a second tap on the selected block does, and editing ends when the
 * selection moves on.
 */
export function ClassicSelectionProvider({
  children
}: ClassicSelectionProviderProps): ReactElement {
  const {
    state: { selectedStep, selectedBlock },
    dispatch
  } = useEditor()
  const [cardSelectedStepId, setCardSelectedStepId] = useState<string>()
  const [editingId, setEditingId] = useState<string>()

  const blockSelected =
    selectedBlock != null &&
    selectedBlock.__typename !== 'StepBlock' &&
    selectedBlock.__typename !== 'CardBlock'

  if (blockSelected && cardSelectedStepId != null)
    setCardSelectedStepId(undefined)

  if (editingId != null && editingId !== selectedBlock?.id)
    setEditingId(undefined)
  const editingBlockId =
    editingId != null && editingId === selectedBlock?.id ? editingId : undefined

  const cardSelected =
    cardSelectedStepId != null && cardSelectedStepId === selectedStep?.id

  const selection: ClassicSelection = blockSelected
    ? 'block'
    : cardSelected
      ? 'card'
      : 'none'

  function selectCard(): void {
    setCardSelectedStepId(selectedStep?.id)
  }

  function selectNone(): void {
    setCardSelectedStepId(undefined)
    if (blockSelected)
      dispatch({ type: 'SetSelectedBlockAction', selectedBlock: selectedStep })
  }

  return (
    <Context.Provider
      value={{
        selection,
        selectCard,
        selectNone,
        editingBlockId,
        startEditing: setEditingId
      }}
    >
      {children}
    </Context.Provider>
  )
}
