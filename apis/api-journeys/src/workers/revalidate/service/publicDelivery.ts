import type { Job } from 'bullmq'
import fetch from 'node-fetch'

import { type PrismaClient, prisma } from '@core/prisma/journeys/client'

import { env } from '../../../env'
import {
  publicDeliveryKind,
  publicDeliveryPayload
} from '../../../lib/mcpPublicDelivery'

/** Resolve only the transaction's trusted intent, never paths from job input.
 * A delivery acknowledgment follows every successful Next revalidation response.
 * Duplicate deliveries only repeat cache invalidation, never content/history.
 */
export async function deliverPublicRevalidation(
  job: Job<{ intentId: string }>,
  db: PrismaClient = prisma
): Promise<void> {
  const intent = await db.mcpEditEffect.findUnique({
    where: { id: job.data.intentId }
  })
  if (!intent || intent.kind !== publicDeliveryKind)
    throw new Error('PUBLIC_DELIVERY_INTENT_MISSING')
  if (intent.status === 'delivered') return
  if (intent.status !== 'pending')
    throw new Error('PUBLIC_DELIVERY_NOT_PENDING')
  try {
    const payload = publicDeliveryPayload.parse(intent.payload)
    let failed = false
    for (const path of payload.paths) {
      try {
        const params = new URLSearchParams({
          accessToken: env.JOURNEYS_REVALIDATE_ACCESS_TOKEN,
          path
        })
        const response = await fetch(
          `${env.JOURNEYS_URL}/api/revalidate?${params}`,
          {
            redirect: 'error',
            timeout: 10000,
            size: 4096
          }
        )
        if (!response.ok || (await response.json())?.revalidated !== true)
          failed = true
      } catch {
        failed = true
      }
    }
    if (failed) throw new Error('PUBLIC_REVALIDATION_FAILED')
    await db.mcpEditEffect.updateMany({
      where: { id: intent.id, kind: publicDeliveryKind, status: 'pending' },
      data: { status: 'delivered', completedAt: new Date() }
    })
  } catch {
    if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1))
      await db.mcpEditEffect.updateMany({
        where: { id: intent.id, kind: publicDeliveryKind, status: 'pending' },
        data: { status: 'failed' }
      })
    // No path, query credential, private content or provider error enters logs.
    throw new Error('PUBLIC_REVALIDATION_FAILED')
  }
}
