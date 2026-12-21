import {
  ACTION_BUTTON_HEIGHT,
  LINK_NODE_WIDTH_GAP_RIGHT,
  STEP_NODE_CARD_HEIGHT,
  STEP_NODE_CARD_WIDTH,
  STEP_NODE_HEIGHT_GAP,
  STEP_NODE_OFFSET,
  STEP_NODE_WIDTH_GAP
} from './stepNodeBounds'
import type { StepPosition } from './stepNodePlacement'

export interface FallbackStep {
  id: string
  nextBlockId: string | null
  actionTargets: string[]
  actionCount: number
}

/** Admin's fallback layout for Steps without saved coordinates. */
export function stepNodeFallbackPositions(
  steps: FallbackStep[]
): Map<string, StepPosition> {
  const positions = new Map<string, StepPosition>()
  const unvisited = new Map(steps.map((step) => [step.id, step]))
  const columns: FallbackStep[][] = []
  const visit = (id: string | undefined): FallbackStep | undefined => {
    if (id === undefined) return
    const step = unvisited.get(id)
    unvisited.delete(id)
    return step
  }
  const descendants = (step: FallbackStep): FallbackStep[] => {
    const index = steps.indexOf(step)
    const next = visit(step.nextBlockId ?? steps[index + 1]?.id)
    return [
      ...(next ? [next] : []),
      ...step.actionTargets.flatMap((id) => {
        const target = visit(id)
        return target ? [target] : []
      })
    ]
  }
  while (unvisited.size > 0) {
    let column = [visit(unvisited.keys().next().value!)!]
    while (column.length > 0) {
      columns.push(column)
      column = column.flatMap(descendants)
    }
  }
  const hasActionBlocks = steps.some((step) => step.actionCount > 0)
  let previousHasActions = false
  columns.forEach((column, index) => {
    const gap = hasActionBlocks
      ? previousHasActions
        ? LINK_NODE_WIDTH_GAP_RIGHT
        : LINK_NODE_WIDTH_GAP_RIGHT / 2
      : 0
    const x = index * (STEP_NODE_CARD_WIDTH + STEP_NODE_WIDTH_GAP + gap)
    let y = STEP_NODE_OFFSET
    for (const step of column) {
      positions.set(step.id, { x, y })
      y +=
        (step.actionCount + 1) * ACTION_BUTTON_HEIGHT +
        STEP_NODE_CARD_HEIGHT +
        STEP_NODE_HEIGHT_GAP
    }
    previousHasActions = column[column.length - 1].actionCount > 0
  })
  return positions
}
