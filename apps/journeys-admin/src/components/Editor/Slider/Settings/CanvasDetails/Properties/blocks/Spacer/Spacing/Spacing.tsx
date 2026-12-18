import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'
import Slider from '@mui/material/Slider'
import Stack from '@mui/material/Stack'
import {
  Dispatch,
  ReactElement,
  SetStateAction,
  useEffect,
  useState
} from 'react'

import type { TreeBlock } from '@core/journeys/ui/block'
import { useCommand } from '@core/journeys/ui/CommandProvider'
import { useEditor } from '@core/journeys/ui/EditorProvider'

import { BlockFields_SpacerBlock as SpacerBlock } from '../../../../../../../../../../__generated__/BlockFields'
import {
  SpacerSpacingUpdate,
  SpacerSpacingUpdateVariables
} from '../../../../../../../../../../__generated__/SpacerSpacingUpdate'
import { useEditorSnapshotGeneration } from '../../../../../../../../../libs/useAdminJourneyQuery/editorSnapshot'
import { useSliderCancellation } from '../../../../../../../../../libs/useSliderCancellation'

export const SPACER_SPACING_UPDATE = gql`
  mutation SpacerSpacingUpdate($id: ID!, $spacing: Int!) {
    spacerBlockUpdate(id: $id, input: { spacing: $spacing }) {
      id
      spacing
    }
  }
`

interface SpacingProps {
  value: number
  setValue: Dispatch<SetStateAction<number>>
}

export function Spacing({ value, setValue }: SpacingProps): ReactElement {
  const [spacerSpacingUpdate] = useMutation<
    SpacerSpacingUpdate,
    SpacerSpacingUpdateVariables
  >(SPACER_SPACING_UPDATE)
  const { state } = useEditor()
  const { add } = useCommand()
  const snapshotGeneration = useEditorSnapshotGeneration()
  const [pendingGesture, setPendingGesture] = useState(false)

  const selectedBlock = state.selectedBlock as
    | TreeBlock<SpacerBlock>
    | undefined

  useEffect(() => {
    setPendingGesture(false)
  }, [selectedBlock?.id, snapshotGeneration])

  const { gestureGeneration, handleGestureCancel } = useSliderCancellation(
    () => {
      setValue(selectedBlock?.spacing ?? 100)
      setPendingGesture(false)
    }
  )

  function handleChange(_event: Event, spacing: number): void {
    setPendingGesture(true)
    setValue(spacing)
  }

  function handleSpacingChange(_event: Event, spacing: number): void {
    if (selectedBlock == null) {
      setPendingGesture(false)
      return
    }
    add({
      parameters: {
        execute: { spacing },
        undo: { spacing: selectedBlock?.spacing }
      },
      execute({ spacing }, actionContext?: Record<string, unknown>) {
        void spacerSpacingUpdate({
          variables: {
            id: selectedBlock.id,
            spacing
          },
          optimisticResponse: {
            spacerBlockUpdate: {
              id: selectedBlock.id,
              spacing,
              __typename: 'SpacerBlock'
            }
          },
          context: actionContext
        }).then(() => {
          setValue(spacing)
        })
      }
    })
    setPendingGesture(false)
  }
  return (
    <Stack
      sx={{ p: 4, pt: 0 }}
      data-testid="Label"
      data-editor-dirty={pendingGesture}
    >
      <Slider
        key={`${selectedBlock?.id}:${snapshotGeneration}:${gestureGeneration}`}
        sx={{ width: '100%' }}
        min={20}
        max={400}
        step={10}
        value={value}
        onTouchCancel={handleGestureCancel}
        onPointerCancel={handleGestureCancel}
        onChange={handleChange}
        onChangeCommitted={handleSpacingChange}
      />
    </Stack>
  )
}
