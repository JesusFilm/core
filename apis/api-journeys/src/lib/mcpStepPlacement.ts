import {
  ACTION_BUTTON_HEIGHT,
  CONNECTED_STEP_GAP,
  LINK_NODE_HEIGHT,
  LINK_NODE_WIDTH,
  STEP_NODE_HEIGHT,
  STEP_NODE_WIDTH,
  actionNodePosition
} from '@core/yoga/mcp/stepNodeBounds'
import { stepNodeFallbackPositions } from '@core/yoga/mcp/stepNodeFallback'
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
  fallback: Map<string, Position>,
  measure: (step: BlockState) => { width: number; height: number } = (row) => ({
    width: STEP_NODE_WIDTH,
    height: stepHeight(state, row)
  }),
  pending: ReadonlySet<string> = new Set()
): void {
  const obstacles = [...state.blocks.values()].flatMap((row) => {
    if (
      !live(row) ||
      row.typename !== 'StepBlock' ||
      row.id === step.id ||
      pending.has(idOf(row))
    )
      return []
    const position = fallback.get(idOf(row))
    const x = typeof row.x === 'number' ? row.x : position?.x
    const y = typeof row.y === 'number' ? row.y : position?.y
    if (x === undefined || y === undefined) return []
    return [{ x, y, ...measure(row) }]
  })
  const { width, height } = measure(step)
  Object.assign(
    step,
    findStepPosition(preferred, fixed, height, obstacles, width)
  )
}

/** Pin only missing obstacle axes whose Admin reload would break copy clearance. */
export function preserveDuplicateClearance(
  state: StructureState,
  copies: BlockState[],
  fallback: Map<string, Position>
): void {
  if (copies.length === 0) return
  const steps = siblingsFrom(state.blocks, null).map(
    (id) => state.blocks.get(id)!
  )
  const reloadFallback = stepNodeFallbackPositions(
    steps.map((step) => {
      const rows = stepActionRows(state, idOf(step))
      return {
        id: idOf(step),
        nextBlockId:
          typeof step.nextBlockId === 'string' ? step.nextBlockId : null,
        actionCount: rows.length,
        actionTargets: rows.flatMap((row) => {
          const target = state.actions.get(idOf(row))?.blockId
          return typeof target === 'string' ? [target] : []
        })
      }
    })
  )
  for (;;) {
    const projected = initializeStructurePositions(state, reloadFallback)
    const colliding = steps.filter((step) => {
      if (typeof step.x === 'number' && typeof step.y === 'number') return false
      const position = projected.get(idOf(step))!
      const size = stepLayoutSize(state, step)
      return copies.some((copy) => {
        const copySize = stepLayoutSize(state, copy)
        return (
          position.x < Number(copy.x) + copySize.width + CONNECTED_STEP_GAP &&
          position.x + size.width + CONNECTED_STEP_GAP > Number(copy.x) &&
          position.y < Number(copy.y) + copySize.height + CONNECTED_STEP_GAP &&
          position.y + size.height + CONNECTED_STEP_GAP > Number(copy.y)
        )
      })
    })
    if (colliding.length === 0) return
    for (const step of colliding) {
      const position = fallback.get(idOf(step))!
      if (typeof step.x !== 'number') step.x = position.x
      if (typeof step.y !== 'number') step.y = position.y
    }
  }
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

export function stepHeight(state: StructureState, step: BlockState): number {
  return (
    STEP_NODE_HEIGHT +
    stepActionRows(state, idOf(step)).length * ACTION_BUTTON_HEIGHT
  )
}

export function stepLayoutSize(
  state: StructureState,
  step: BlockState
): { width: number; height: number } {
  let width = STEP_NODE_WIDTH
  let height = stepHeight(state, step)
  let actionIndex = 0
  stepActionRows(state, idOf(step)).forEach((row, blockIndex) => {
    const action = state.actions.get(idOf(row))
    if (
      !action ||
      ![action.url, action.email, action.phone, action.chatUrl].some(
        (value) => typeof value === 'string'
      )
    )
      return
    const position = actionNodePosition(blockIndex, actionIndex++)
    width = Math.max(width, position.x + LINK_NODE_WIDTH)
    height = Math.max(height, position.y + LINK_NODE_HEIGHT)
  })
  return { width, height }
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

export function stepRoutes(
  state: StructureState,
  id: string
): {
  continuation: string | undefined
  secondary: string[]
  targets: string[]
} {
  const steps = siblingsFrom(state.blocks, null)
  const step = state.blocks.get(id)!
  const actions = stepActionRows(state, id).flatMap((owner) => {
    const target = state.actions.get(idOf(owner))?.blockId
    return typeof target === 'string' && target !== id && steps.includes(target)
      ? [{ target, choice: owner.typename === 'RadioOptionBlock' }]
      : []
  })
  const targets = [...new Set(actions.map(({ target }) => target))]
  let continuation: string | undefined
  if (typeof step.nextBlockId === 'string') continuation = step.nextBlockId
  else if (targets.length === 0) continuation = steps[steps.indexOf(id) + 1]
  else if (targets.length === 1 && actions.every(({ choice }) => !choice))
    continuation = targets[0]
  return {
    continuation,
    targets,
    secondary: targets.filter((target) => target !== continuation)
  }
}
