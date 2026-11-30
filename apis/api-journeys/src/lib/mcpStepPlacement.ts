import {
  ACTION_BUTTON_HEIGHT,
  STEP_NODE_HEIGHT
} from '@core/yoga/mcp/stepNodeBounds'
import {
  findStepPosition,
  initializeMissingStepPositions
} from '@core/yoga/mcp/stepNodePlacement'

import {
  type BlockState,
  type StructureState,
  children,
  idOf,
  live,
  requiredString,
  siblingsFrom
} from './mcpStructureState'

type Position = { x: number; y: number }

/** Place only the new Step. Explicit axes stay fixed; a fully specified
 * overlapping position rejects rather than moving the caller's coordinates. */
export function placeNewStep(
  state: StructureState,
  step: BlockState,
  preferred: Position,
  fixed: { x: boolean; y: boolean },
  fallback: Map<string, Position>
): void {
  const obstacles = [...state.blocks.values()].flatMap((row) => {
    if (!live(row) || row.typename !== 'StepBlock' || row.id === step.id)
      return []
    const position = fallback.get(idOf(row))
    const x = typeof row.x === 'number' ? row.x : position?.x
    const y = typeof row.y === 'number' ? row.y : position?.y
    if (x === undefined || y === undefined) return []
    return [{ x, y, height: stepHeight(state, row) }]
  })
  Object.assign(
    step,
    findStepPosition(preferred, fixed, stepHeight(state, step), obstacles)
  )
}

export function stepActionRows(
  state: StructureState,
  stepId: string
): BlockState[] {
  const card = children(state, stepId).find(
    (row) => row.typename === 'CardBlock'
  )
  if (!card) return []
  return children(state, idOf(card))
    .flatMap((row) =>
      row.typename === 'RadioQuestionBlock' ? children(state, idOf(row)) : [row]
    )
    .filter(
      (row) =>
        row.id !== card.coverBlockId &&
        [
          'ButtonBlock',
          'RadioOptionBlock',
          'VideoBlock',
          'SignUpBlock'
        ].includes(requiredString(row.typename))
    )
}

function stepHeight(state: StructureState, step: BlockState): number {
  return (
    STEP_NODE_HEIGHT +
    stepActionRows(state, idOf(step)).length * ACTION_BUTTON_HEIGHT
  )
}

export function initializeStructurePositions(
  state: StructureState,
  fallback: Map<string, Position>
): Map<string, Position> {
  const steps = siblingsFrom(state.blocks, null).flatMap((id) => {
    const row = state.blocks.get(id)!
    if (row.typename !== 'StepBlock' || !fallback.has(id)) return []
    return [
      {
        id,
        x: typeof row.x === 'number' ? row.x : null,
        y: typeof row.y === 'number' ? row.y : null,
        height: stepHeight(state, row)
      }
    ]
  })
  const positions = new Map(fallback)
  for (const { id, x, y } of initializeMissingStepPositions(steps, fallback))
    positions.set(id, { x, y })
  return positions
}
