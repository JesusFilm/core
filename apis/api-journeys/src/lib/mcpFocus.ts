import type { Prisma } from '@core/prisma/journeys/client'
import type { EditInput, OperationReceipt } from '@core/yoga/mcp/editContract'
import type { BlockReference } from '@core/yoga/mcp/structureContract'

/** Follow only authored targets, in command order, through the committed graph. */
export async function mcpFocusStep(
  tx: Prisma.TransactionClient,
  journeyId: string,
  commands: EditInput['commands'],
  idMap: OperationReceipt['idMap']
): Promise<string | null> {
  const resolve = (reference: BlockReference): string | undefined =>
    'id' in reference ? reference.id : idMap[reference.local]
  const targets: Array<{ id: string; removed: boolean }> = []
  for (const command of commands) {
    if (
      (command.type.endsWith('_remove') && !('block' in command)) ||
      command.type === 'steps_reorder' ||
      command.type === 'menu_create' ||
      command.type === 'graph_auto_arrange'
    )
      continue
    let target: string | undefined
    if (command.type === 'card_starter_apply') target = resolve(command.card)
    else if ('key' in command) target = idMap[command.key]
    else if ('blockId' in command)
      target = command.blockId.startsWith('$')
        ? idMap[command.blockId.slice(1)]
        : command.blockId
    else if ('block' in command) target = resolve(command.block)
    else if ('step' in command) target = resolve(command.step)
    else if ('card' in command) target = resolve(command.card)
    else if ('question' in command) target = resolve(command.question)
    else if ('target' in command && 'owner' in command.target)
      target = resolve(command.target.owner)
    if (target)
      targets.push({ id: target, removed: command.type.endsWith('_remove') })
  }
  if (!targets.length) return null
  const removedIds = targets
    .filter((target) => target.removed)
    .map((target) => target.id)
  const removedBlocks = removedIds.length
    ? await tx.block.findMany({
        where: { journeyId, id: { in: removedIds } },
        select: { id: true, parentBlockId: true }
      })
    : []
  const removedParents = new Map(
    removedBlocks.map((block) => [block.id, block.parentBlockId])
  )
  const blocks = await tx.block.findMany({
    where: { journeyId, deletedAt: null },
    select: { id: true, typename: true, parentBlockId: true }
  })
  const byId = new Map(blocks.map((block) => [block.id, block]))
  for (const target of targets.reverse()) {
    const targetId = target.removed ? removedParents.get(target.id) : target.id
    let block = targetId ? byId.get(targetId) : undefined
    const visited = new Set<string>()
    while (block && !visited.has(block.id)) {
      visited.add(block.id)
      if (block.typename === 'StepBlock') {
        const stepId = block.id
        if (
          blocks.some(
            (child) =>
              child.parentBlockId === stepId && child.typename === 'CardBlock'
          )
        )
          return block.id
        break
      }
      block = block.parentBlockId ? byId.get(block.parentBlockId) : undefined
    }
  }
  return null
}
