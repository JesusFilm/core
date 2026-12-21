import { CONNECTED_STEP_GAP, STEP_NODE_WIDTH } from './stepNodeBounds'

export type StepPosition = { x: number; y: number }
export type StepBounds = StepPosition & { height: number; width?: number }

export function findStepPosition(
  preferred: StepPosition,
  fixed: { x: boolean; y: boolean },
  height: number,
  occupied: StepBounds[],
  width = STEP_NODE_WIDTH
): StepPosition {
  const obstacles = [...occupied].sort(
    (a, b) => a.y - b.y || a.x - b.x || a.height - b.height
  )
  const clearance = fixed.x && fixed.y ? 0 : CONNECTED_STEP_GAP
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
        candidate.x < other.x + (other.width ?? STEP_NODE_WIDTH) + clearance &&
        candidate.x + width + clearance > other.x &&
        candidate.y < other.y + other.height + clearance &&
        candidate.y + height + clearance > other.y
    )
    if (!collision) return { x, y }
    if (fixed.x && fixed.y) throw new Error('VALIDATION_FAILED')
    if (fixed.y)
      x =
        collision.x + (collision.width ?? STEP_NODE_WIDTH) + CONNECTED_STEP_GAP
    else y = collision.y + collision.height + CONNECTED_STEP_GAP
  }
}

/** Reserve saved bounds before filling missing axes in sibling order. */
export function initializeMissingStepPositions(
  steps: Array<{
    id: string
    x: number | null
    y: number | null
    height: number
  }>,
  fallback: Map<string, StepPosition>
): Array<StepPosition & { id: string }> {
  const occupied = steps.flatMap(({ x, y, height }) =>
    x === null || y === null ? [] : [{ x, y, height }]
  )
  return steps.flatMap((step) => {
    if (step.x !== null && step.y !== null) return []
    const preferred = fallback.get(step.id)
    if (!preferred) return []
    const position = findStepPosition(
      { x: step.x ?? preferred.x, y: step.y ?? preferred.y },
      { x: step.x !== null, y: step.y !== null },
      step.height,
      occupied
    )
    occupied.push({ ...position, height: step.height })
    return [{ id: step.id, ...position }]
  })
}
