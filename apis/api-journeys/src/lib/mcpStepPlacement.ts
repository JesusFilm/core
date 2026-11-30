import {
  ACTION_BUTTON_HEIGHT,
  CONNECTED_STEP_GAP,
  STEP_NODE_HEIGHT,
  STEP_NODE_WIDTH
} from '@core/yoga/mcp/stepNodeBounds'

import {
  type BlockState,
  type StructureState,
  children,
  idOf,
  live,
  requiredString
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
  const height = (row: BlockState): number => {
    const card = children(state, idOf(row)).find(
      (child) => child.typename === 'CardBlock'
    )
    const actions = card
      ? children(state, idOf(card))
          .flatMap((child) =>
            child.typename === 'RadioQuestionBlock'
              ? children(state, idOf(child))
              : [child]
          )
          .filter(
            (child) =>
              child.id !== card.coverBlockId &&
              [
                'ButtonBlock',
                'RadioOptionBlock',
                'VideoBlock',
                'SignUpBlock'
              ].includes(requiredString(child.typename))
          ).length
      : 0
    return STEP_NODE_HEIGHT + actions * ACTION_BUTTON_HEIGHT
  }
  const obstacles = [...state.blocks.values()].flatMap((row) => {
    if (!live(row) || row.typename !== 'StepBlock' || row.id === step.id)
      return []
    const position = fallback.get(idOf(row))
    const x = typeof row.x === 'number' ? row.x : position?.x
    const y = typeof row.y === 'number' ? row.y : position?.y
    if (x === undefined || y === undefined) return []
    return [{ x, y, height: height(row) }]
  })
  obstacles.sort((a, b) => a.y - b.y || a.x - b.x || a.height - b.height)
  const ownHeight = height(step)
  let { x, y } = preferred
  for (;;) {
    if (
      ![x, y].every(
        (value) =>
          Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
      )
    )
      throw new Error('VALIDATION_FAILED')
    const candidate = { x, y }
    const collision = obstacles.find(
      (other) =>
        candidate.x < other.x + STEP_NODE_WIDTH &&
        candidate.x + STEP_NODE_WIDTH > other.x &&
        candidate.y < other.y + other.height &&
        candidate.y + ownHeight > other.y
    )
    if (!collision) break
    if (fixed.x && fixed.y) throw new Error('VALIDATION_FAILED')
    if (fixed.y) x = collision.x + STEP_NODE_WIDTH + CONNECTED_STEP_GAP
    else y = collision.y + collision.height + CONNECTED_STEP_GAP
  }
  Object.assign(step, { x, y })
}
