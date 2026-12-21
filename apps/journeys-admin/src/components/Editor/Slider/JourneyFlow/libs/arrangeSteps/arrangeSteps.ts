import { XYPosition } from '@xyflow/react'

import { TreeBlock } from '@core/journeys/ui/block'
import { filterActionBlocks } from '@core/journeys/ui/filterActionBlocks'
import { STEP_NODE_HEIGHT } from '@core/yoga/mcp/stepNodeBounds'
import { stepNodeFallbackPositions } from '@core/yoga/mcp/stepNodeFallback'
import { initializeMissingStepPositions } from '@core/yoga/mcp/stepNodePlacement'

import { BlockFields_StepBlock as StepBlock } from '../../../../../../../__generated__/BlockFields'
import { ACTION_BUTTON_HEIGHT } from '../../nodes/StepBlockNode/libs/sizes'

export interface PositionMap {
  [id: string]: XYPosition
}

type TreeStepBlock = TreeBlock<StepBlock>

export function initializeStepPositions(
  steps: TreeStepBlock[],
  savedPositions: Array<{ id: string; x: number | null; y: number | null }>
): Array<{ id: string; x: number; y: number }> {
  const fallback = arrangeSteps(steps)
  const heights = new Map(
    steps.map((step) => [
      step.id,
      STEP_NODE_HEIGHT + filterActionBlocks(step).length * ACTION_BUTTON_HEIGHT
    ])
  )
  const savedById = new Map(savedPositions.map((step) => [step.id, step]))
  return initializeMissingStepPositions(
    steps.flatMap(({ id }) => {
      const step = savedById.get(id)
      const height = heights.get(id)
      return step == null || height == null ? [] : [{ ...step, height }]
    }),
    new Map(Object.entries(fallback))
  )
}

export function arrangeSteps(steps: TreeStepBlock[]): PositionMap {
  return Object.fromEntries(
    stepNodeFallbackPositions(
      steps.map((step) => {
        const rows = filterActionBlocks(step)
        return {
          id: step.id,
          nextBlockId: step.nextBlockId,
          actionCount: rows.length,
          actionTargets: rows.flatMap((row) =>
            row.action?.__typename === 'NavigateToBlockAction'
              ? [row.action.blockId]
              : []
          )
        }
      })
    )
  )
}
