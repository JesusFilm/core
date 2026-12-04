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
  const targets: string[] = []
  for (const command of commands) {
    if (
      command.type.endsWith('_remove') ||
      command.type.endsWith('_reorder') ||
      command.type === 'menu_create' ||
      command.type === 'graph_auto_arrange'
    )
      continue
    let target: string | undefined
    if (command.type === 'card_starter_apply') target = resolve(command.card)
    else if ('key' in command) target = idMap[command.key]
    else if ('blockId' in command) target = command.blockId
    else if ('block' in command) target = resolve(command.block)
    else if ('step' in command) target = resolve(command.step)
    else if ('card' in command) target = resolve(command.card)
    else if ('target' in command && 'owner' in command.target)
      target = resolve(command.target.owner)
    if (target) targets.push(target)
  }
  if (!targets.length) return null
  const blocks = await tx.block.findMany({
    where: { journeyId },
    select: { id: true, typename: true, parentBlockId: true, deletedAt: true }
  })
  const byId = new Map(blocks.map((block) => [block.id, block]))
  for (const target of targets.reverse()) {
    let block = byId.get(target)
    const visited = new Set<string>()
    while (block && !visited.has(block.id)) {
      visited.add(block.id)
      if (block.typename === 'CardBlock' && block.deletedAt !== null) break
      if (block.typename === 'StepBlock') {
        if (
          block.deletedAt === null &&
          blocks.some(
            (child) =>
              child.parentBlockId === block?.id &&
              child.typename === 'CardBlock' &&
              child.deletedAt === null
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
