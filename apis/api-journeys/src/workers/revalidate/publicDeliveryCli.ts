import { prisma } from '@core/prisma/journeys/client'

import {
  dispatchPublicRevalidations,
  publicDeliveryKind,
  publicDeliveryPayload,
  retryPublicRevalidation
} from '../../lib/mcpPublicDelivery'

async function main(): Promise<void> {
  const [action, id] = process.argv.slice(2)
  if (!['status', 'retry'].includes(action) || !id)
    throw new Error('Usage: publicDeliveryCli.ts status|retry <intent-id>')
  const { queue } = await import(
    /* webpackChunkName: 'mcp-public-queue' */ './queue'
  )
  try {
    if (action === 'retry') {
      await retryPublicRevalidation(prisma, queue, id)
      await dispatchPublicRevalidations(prisma, queue)
    }
    const intent = await prisma.mcpEditEffect.findUnique({ where: { id } })
    if (!intent || intent.kind !== publicDeliveryKind)
      throw new Error('PUBLIC_DELIVERY_INTENT_MISSING')
    const { revision } = publicDeliveryPayload.parse(intent.payload)
    console.log(
      JSON.stringify({
        intentId: intent.id,
        savedRevision: revision,
        status: intent.status,
        completedAt: intent.completedAt
      })
    )
  } finally {
    await queue.close()
    await prisma.$disconnect()
  }
}
void main().catch(() => {
  console.error('PUBLIC_DELIVERY_OPERATOR_ACTION_FAILED')
  process.exitCode = 1
})
