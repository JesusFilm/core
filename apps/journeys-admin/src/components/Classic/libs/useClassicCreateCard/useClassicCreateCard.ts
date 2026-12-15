import { useQuery } from '@apollo/client/react'

import { useEditor } from '@core/journeys/ui/EditorProvider'
import { useJourney } from '@core/journeys/ui/JourneyProvider'

import {
  GetStepBlocksWithPosition,
  GetStepBlocksWithPositionVariables,
  GetStepBlocksWithPosition_blocks as PositionedBlock
} from '../../../../../__generated__/GetStepBlocksWithPosition'
import { GET_STEP_BLOCKS_WITH_POSITION } from '../../../Editor/Slider/JourneyFlow/JourneyFlow'
import {
  type CreateStepInput,
  useCreateStep
} from '../../../Editor/Slider/JourneyFlow/libs/useCreateStep'
import {
  STEP_NODE_HEIGHT,
  STEP_NODE_HEIGHT_GAP
} from '../../../Editor/Slider/JourneyFlow/nodes/StepBlockNode/libs/sizes'

/**
 * Where a new, unlinked card goes on the map: in the current card's column,
 * one row below the lowest card, so it never lands on top of another one. A
 * card with no position would make the map re-arrange the whole journey.
 */
export function getNewCardPosition(
  blocks: PositionedBlock[] | undefined,
  currentStepId: string | undefined
): CreateStepInput {
  const steps = (blocks ?? []).filter(
    (block) => block.__typename === 'StepBlock'
  )
  if (steps.length === 0) return { x: 0, y: 0 }

  const currentStep = steps.find(({ id }) => id === currentStepId)
  const lowestY = Math.max(...steps.map(({ y }) => y ?? 0))
  return {
    x: currentStep?.x ?? 0,
    y: lowestY + STEP_NODE_HEIGHT + STEP_NODE_HEIGHT_GAP
  }
}

/**
 * Creates a blank card that is not linked to anything, then shows it. Uses
 * the current editor's create-step command, so it is undoable and optimistic.
 */
export function useClassicCreateCard(): () => void {
  const { journey } = useJourney()
  const {
    state: { selectedStep }
  } = useEditor()
  const createStep = useCreateStep()
  const { data } = useQuery<
    GetStepBlocksWithPosition,
    GetStepBlocksWithPositionVariables
  >(GET_STEP_BLOCKS_WITH_POSITION, {
    variables: { journeyIds: journey?.id != null ? [journey.id] : undefined },
    skip: journey?.id == null
  })

  return function createCard(): void {
    createStep(getNewCardPosition(data?.blocks, selectedStep?.id))
  }
}
