import type { Queue } from 'bullmq'
import { z } from 'zod'

import type { Prisma, PrismaClient } from '@core/prisma/journeys/client'

export const publicDeliveryKind = 'public_revalidation'
export const publicDeliveryJob = 'mcp-public-revalidation'
export const publicDeliveryAttempts = 5
export const publicDeliveryPayload = z
  .object({
    version: z.literal('1'),
    revision: z.string().regex(/^\d+$/),
    paths: z
      .array(
        z
          .string()
          .regex(/^\/(?:home|[a-z0-9.-]+)\/(?:embed\/)?[^/?#]+(?:\/[^/?#]+)?$/)
      )
      .min(1)
  })
  .strict()

const jobId = (id: string) => `mcp-public-${id}`

/** Match the viewer's existing root, team-domain, embed and Step loaders.
 * Collection domains currently resolve all journeys in their owning team.
 * Include Step IDs and stored slugs even outside website mode to purge cached
 * redirects when website presentation changes. No public URL is fetched here.
 */
export async function publicJourneyPaths(
  tx: Prisma.TransactionClient,
  journey: { id: string; teamId: string | null; slug: string }
): Promise<string[]> {
  const domains = journey.teamId
    ? await tx.customDomain.findMany({
        where: {
          teamId: journey.teamId,
          campaignId: null,
          OR: [
            { routeAllTeamJourneys: true },
            { journeyCollectionId: { not: null } }
          ]
        },
        select: {
          name: true,
          teamId: true,
          campaignId: true,
          routeAllTeamJourneys: true,
          journeyCollectionId: true
        }
      })
    : []
  const hosts = [
    'home',
    ...domains
      .filter(
        (domain) =>
          domain.teamId === journey.teamId &&
          domain.campaignId === null &&
          (domain.routeAllTeamJourneys ||
            domain.journeyCollectionId !== null) &&
          /^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(domain.name)
      )
      .map(({ name }) => name)
  ]
  const steps = await tx.block.findMany({
    where: { journeyId: journey.id, typename: 'StepBlock', deletedAt: null },
    select: { id: true, slug: true }
  })
  const segment = (value: string) => {
    if (!value || value === '.' || value === '..')
      throw new Error('INVALID_PUBLIC_ROUTE')
    return encodeURIComponent(value)
  }
  const slug = segment(journey.slug)
  const stepKeys = [
    ...new Set(
      steps.flatMap((step) => (step.slug ? [step.id, step.slug] : [step.id]))
    )
  ].map(segment)
  return [
    ...new Set(
      hosts.flatMap((host) => [
        `/${host}/${slug}`,
        `/${host}/embed/${slug}`,
        ...stepKeys.map((step) => `/${host}/${slug}/${step}`)
      ])
    )
  ]
}

/** Deterministic queue identity recovers crash-before-dispatch, lost ack and a
 * lost Redis job. Exhausted jobs remain unresolved until explicit recovery.
 * This participant has no consent check: disabling AI cannot strand a save.
 */
export async function dispatchPublicRevalidations(
  db: PrismaClient,
  queue: Queue
): Promise<number> {
  let after: string | undefined
  let failed = 0
  while (true) {
    const intents = await db.mcpEditEffect.findMany({
      where: {
        kind: publicDeliveryKind,
        status: 'pending',
        ...(after ? { id: { gt: after } } : {})
      },
      orderBy: { id: 'asc' },
      take: 100
    })
    if (!intents.length) return failed
    after = intents[intents.length - 1].id
    for (const intent of intents) {
      try {
        publicDeliveryPayload.parse(intent.payload)
        const existing = await queue.getJob(jobId(intent.id))
        if (existing) {
          const state = await existing.getState()
          if (state === 'failed' || state === 'completed') {
            await db.mcpEditEffect.updateMany({
              where: {
                id: intent.id,
                kind: publicDeliveryKind,
                status: 'pending'
              },
              data: { status: 'failed' }
            })
            failed++
          }
          continue
        }
        await queue.add(
          publicDeliveryJob,
          { intentId: intent.id },
          {
            jobId: jobId(intent.id),
            attempts: publicDeliveryAttempts,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: true,
            removeOnFail: false
          }
        )
      } catch {
        failed++
      }
    }
  }
}

/** Operator-only recovery. Removes only this exhausted job, never repeats the
 * saved operation, and leaves a failed intent intact if Redis is unavailable.
 */
export async function retryPublicRevalidation(
  db: PrismaClient,
  queue: Queue,
  id: string
): Promise<void> {
  const intent = await db.mcpEditEffect.findUnique({ where: { id } })
  if (
    !intent ||
    intent.kind !== publicDeliveryKind ||
    intent.status !== 'failed'
  )
    throw new Error('PUBLIC_DELIVERY_NOT_RETRYABLE')
  publicDeliveryPayload.parse(intent.payload)
  const job = await queue.getJob(jobId(id))
  if (job) {
    if (!['failed', 'completed'].includes(await job.getState()))
      throw new Error('PUBLIC_DELIVERY_STILL_ACTIVE')
    await job.remove()
  }
  await db.mcpEditEffect.updateMany({
    where: { id, kind: publicDeliveryKind, status: 'failed' },
    data: { status: 'pending', completedAt: null }
  })
}
