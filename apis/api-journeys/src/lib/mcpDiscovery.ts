import { createHash, createHmac } from 'node:crypto'

import { z } from 'zod'

import type { Prisma } from '@core/prisma/journeys/client'
import { assertDynamicRead } from '@core/yoga/mcp/accessPolicy'
import {
  type ReadCredential,
  type ReadRequest,
  fingerprint,
  sameSecret
} from '@core/yoga/mcp/readContract'

import { journeyReadAccessWhere } from '../schema/journey/journey.acl'

export const dynamicJourneyWhere = (
  userId: string
): Prisma.JourneyWhereInput => ({
  aiEditingEnabled: true,
  deletedAt: null,
  archivedAt: null,
  trashedAt: null,
  status: { in: ['draft', 'published'] },
  AND: [
    { OR: [{ template: false }, { template: null }] },
    { OR: [{ templateSite: false }, { templateSite: null }] },
    journeyReadAccessWhere(userId, {})
  ]
})

const cursorSchema = z
  .object({
    binding: z.string().length(64),
    offset: z.number().int().nonnegative().max(100000)
  })
  .strict()

export function discoveryCursor(
  binding: string,
  offset: number,
  secret: string
): string {
  const payload = Buffer.from(JSON.stringify({ binding, offset })).toString(
    'base64url'
  )
  return `${payload}.${createHmac('sha256', secret).update(payload).digest('hex')}`
}

function readCursor(token: string | undefined, secret: string) {
  if (!token) return
  const [payload, signature, extra] = token.split('.')
  if (
    !payload ||
    !signature ||
    extra ||
    !sameSecret(
      signature,
      createHmac('sha256', secret).update(payload).digest('hex')
    )
  )
    throw new Error('VALIDATION_FAILED')
  return cursorSchema.parse(
    JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  )
}

/** Stream the owning eligibility snapshot in bounded batches. Only the requested
 * page is retained or admitted to the output protocol, never the full ID set.
 * Every page and output repeats this scan. A changed set requires a restart.
 */
export async function discoverJourneys(
  db: Prisma.TransactionClient,
  request: Extract<ReadRequest, { tool: 'journeys_list' }>,
  claims: Pick<
    ReadCredential,
    | 'subject'
    | 'clientId'
    | 'connectionId'
    | 'grantVersion'
    | 'policy'
    | 'policyVersion'
    | 'mode'
  >,
  secret: string
) {
  assertDynamicRead(claims, request.tool)
  const previous = readCursor(request.input.cursor, secret)
  const offset = previous?.offset ?? 0
  const snapshot = createHash('sha256')
  const page = []
  let after: string | undefined
  let count = 0
  while (true) {
    const batch = await db.journey.findMany({
      where: {
        ...dynamicJourneyWhere(claims.subject),
        ...(after ? { id: { gt: after } } : {}),
        ...(request.input.status ? { status: request.input.status } : {}),
        ...(request.input.query
          ? { title: { contains: request.input.query, mode: 'insensitive' } }
          : {})
      },
      select: {
        id: true,
        teamId: true,
        title: true,
        status: true,
        aiEditingGeneration: true,
        revision: { select: { revision: true } }
      },
      orderBy: { id: 'asc' },
      take: 100
    })
    for (const journey of batch) {
      if (count >= 100000) throw new Error('LIMIT_EXCEEDED')
      snapshot.update(
        JSON.stringify([
          journey.id,
          journey.teamId,
          journey.title,
          journey.status,
          journey.aiEditingGeneration.toString(),
          journey.revision?.revision.toString()
        ])
      )
      if (count >= offset && page.length < request.input.limit)
        page.push(journey)
      count++
    }
    if (batch.length < 100) break
    after = batch[batch.length - 1].id
  }
  const binding = fingerprint([
    claims.subject,
    claims.clientId,
    claims.connectionId,
    claims.grantVersion,
    claims.policy,
    claims.policyVersion,
    claims.mode,
    { ...request.input, cursor: undefined },
    snapshot.digest('hex')
  ])
  return {
    restart: Boolean(previous && previous.binding !== binding),
    journeys: page,
    binding,
    offset,
    hasMore: offset + page.length < count
  }
}
