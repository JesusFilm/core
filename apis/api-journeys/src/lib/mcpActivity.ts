import { randomUUID } from 'node:crypto'

import { z } from 'zod'

import type {
  McpJourneyActivity,
  Prisma,
  PrismaClient
} from '@core/prisma/journeys/client'
import type { OperationReceipt } from '@core/yoga/mcp/editContract'
import {
  type ReadCredential,
  activityInput,
  activityResult,
  fingerprint,
  postJson,
  serviceUrl
} from '@core/yoga/mcp/readContract'

import { Action, type Journey, journeyAcl } from '../schema/journey/journey.acl'

import { editDatabaseTime } from './mcpEditsStore'

const inactivityMs = 30 * 60 * 1000
export interface ActivityAuthority {
  authorityUrl: string
  authoritySecret: string
}

export function canSignalJourneyActivity(
  journey: Pick<
    Journey,
    | 'aiEditingEnabled'
    | 'template'
    | 'templateSite'
    | 'deletedAt'
    | 'archivedAt'
    | 'trashedAt'
    | 'status'
  > &
    Parameters<typeof journeyAcl>[1],
  userId: string
): boolean {
  return (
    journey.aiEditingEnabled === true &&
    !journey.template &&
    !journey.templateSite &&
    !journey.deletedAt &&
    !journey.archivedAt &&
    !journey.trashedAt &&
    ['draft', 'published'].includes(journey.status) &&
    journeyAcl(Action.Update, journey, { id: userId } as Parameters<
      typeof journeyAcl
    >[2])
  )
}

async function readActivityEligibility(
  db: PrismaClient,
  journeyId: string,
  activities: McpJourneyActivity[]
) {
  const actorIds = [...new Set(activities.map(({ actorId }) => actorId))]
  const [journey, profiles] = await Promise.all([
    db.journey.findUnique({
      where: {
        id: journeyId,
        deletedAt: null,
        archivedAt: null,
        trashedAt: null
      },
      select: {
        aiEditingEnabled: true,
        aiEditingGeneration: true,
        template: true,
        templateSite: true,
        deletedAt: true,
        archivedAt: true,
        trashedAt: true,
        status: true,
        teamId: true,
        userJourneys: {
          where: { userId: { in: actorIds } },
          select: { userId: true, role: true }
        },
        team: {
          select: {
            userTeams: {
              where: { userId: { in: actorIds } },
              select: { userId: true, role: true }
            }
          }
        }
      }
    }),
    db.journeyProfile.findMany({
      where: { userId: { in: actorIds } },
      select: { userId: true }
    })
  ])
  const eligible = activities.filter(
    (activity) =>
      journey &&
      activity.aiEditingGeneration === journey.aiEditingGeneration &&
      profiles.some(({ userId }) => userId === activity.actorId) &&
      canSignalJourneyActivity(journey, activity.actorId)
  )
  return { journey, eligible }
}

export function activityAuthorityEnvironment(): ActivityAuthority | undefined {
  if (
    process.env.MCP_READS_ENABLED !== 'true' ||
    process.env.MCP_EDITS_ENABLED !== 'true'
  )
    return
  return {
    authorityUrl: serviceUrl.parse(process.env.MCP_READ_AUTHORITY_URL),
    authoritySecret: z
      .string()
      .min(32)
      .parse(process.env.JOURNEYS_MCP_AUTHORITY_SECRET)
  }
}

function isActiveWork(
  current: McpJourneyActivity | null,
  claims: ReadCredential,
  generation: bigint,
  now: Date
): current is McpJourneyActivity {
  return Boolean(
    current &&
      !current.finishedAt &&
      current.expiresAt > now &&
      current.actorId === claims.subject &&
      current.clientId === claims.clientId &&
      current.grantVersion === claims.grantVersion &&
      current.aiEditingGeneration === generation
  )
}

function activeWorkData(
  journeyId: string,
  activityId: string,
  claims: ReadCredential,
  generation: bigint,
  expiresAt: Date
) {
  return {
    connectionId: claims.connectionId,
    journeyId,
    activityId,
    actorId: claims.subject,
    clientId: claims.clientId,
    grantVersion: claims.grantVersion,
    aiEditingGeneration: generation,
    expiresAt,
    finishedAt: null
  }
}

/** Caller holds namespace then journey locks and an accepted current permit. */
export async function signalJourneyActivity(
  tx: Prisma.TransactionClient,
  input: z.infer<typeof activityInput>,
  claims: ReadCredential,
  generation: bigint,
  write: boolean,
  clock?: () => Date
): Promise<z.infer<typeof activityResult>> {
  const key = {
    connectionId: claims.connectionId,
    idempotencyKey: input.idempotencyKey
  }
  const previous = await tx.mcpJourneyActivitySignal.findUnique({
    where: { connectionId_idempotencyKey: key }
  })
  const payloadHash = fingerprint(input)
  if (previous) {
    if (previous.payloadHash !== payloadHash)
      throw new Error('VALIDATION_FAILED')
    return activityResult.parse(previous.result)
  }
  if (!write) throw new Error('Access denied')
  const now = await editDatabaseTime(tx, clock)
  const where = {
    connectionId_journeyId: {
      connectionId: claims.connectionId,
      journeyId: input.journeyId
    }
  }
  const current = await tx.mcpJourneyActivity.findUnique({ where })
  const sameSession = current?.activityId === input.activityId
  const eligible = isActiveWork(current, claims, generation, now)
  let active = false
  let expiresAt: Date | null = null
  if (
    (input.action === 'start' && (!sameSession || eligible)) ||
    (input.action === 'renew' && sameSession && eligible)
  ) {
    active = true
    expiresAt = new Date(now.getTime() + inactivityMs)
    const data = activeWorkData(
      input.journeyId,
      input.activityId,
      claims,
      generation,
      expiresAt
    )
    await tx.mcpJourneyActivity.upsert({ where, create: data, update: data })
  } else if (input.action === 'finish' && sameSession) {
    await tx.mcpJourneyActivity.update({ where, data: { finishedAt: now } })
  }
  const result = activityResult.parse({
    contractVersion: '1',
    kind: 'journey_activity',
    journeyId: input.journeyId,
    activityId: input.activityId,
    active,
    expiresAt: expiresAt?.toISOString() ?? null
  })
  await tx.mcpJourneyActivitySignal.create({
    data: { ...key, payloadHash, result }
  })
  return result
}

/** Caller holds namespace then journey locks and an accepted current edit permit. */
export async function ensureJourneyActivityAfterEdit(
  tx: Prisma.TransactionClient,
  journeyId: string,
  claims: ReadCredential,
  generation: bigint,
  clock?: () => Date
): Promise<NonNullable<OperationReceipt['activity']>> {
  const now = await editDatabaseTime(tx, clock)
  const where = {
    connectionId_journeyId: { connectionId: claims.connectionId, journeyId }
  }
  const current = await tx.mcpJourneyActivity.findUnique({ where })
  const activityId = isActiveWork(current, claims, generation, now)
    ? current.activityId
    : randomUUID()
  const expiresAt = new Date(now.getTime() + inactivityMs)
  const data = activeWorkData(
    journeyId,
    activityId,
    claims,
    generation,
    expiresAt
  )
  await tx.mcpJourneyActivity.upsert({ where, create: data, update: data })
  return {
    activityId,
    expiresAt: expiresAt.toISOString(),
    observedAt: 'commit'
  }
}

/** Undo and redo extend only still-active work. */
export async function renewJourneyActivityAfterSave(
  tx: Prisma.TransactionClient,
  journeyId: string,
  claims: ReadCredential,
  generation: bigint,
  clock?: () => Date
): Promise<void> {
  const now = await editDatabaseTime(tx, clock)
  await tx.mcpJourneyActivity.updateMany({
    where: {
      connectionId: claims.connectionId,
      journeyId,
      actorId: claims.subject,
      clientId: claims.clientId,
      grantVersion: claims.grantVersion,
      aiEditingGeneration: generation,
      finishedAt: null,
      expiresAt: { gt: now }
    },
    data: { expiresAt: new Date(now.getTime() + inactivityMs) }
  })
}

export async function readJourneyActivity(
  db: PrismaClient,
  journeyId: string,
  config?: ActivityAuthority,
  clock?: () => Date
): Promise<boolean> {
  if (!config) return false
  try {
    return (
      (await readActivity(db, journeyId, config, false, clock)) ||
      (await readActivity(db, journeyId, config, true, clock))
    )
  } catch {
    return false
  }
}

async function readActivity(
  db: PrismaClient,
  journeyId: string,
  config: ActivityAuthority,
  operations: boolean,
  clock?: () => Date
): Promise<boolean> {
  const now = await editDatabaseTime(db, clock)
  let after: string | undefined
  while (true) {
    const activities: McpJourneyActivity[] = operations
      ? (
          (await db.mcpJourneyActivityOperation.findMany({
            where: {
              journeyId,
              expiresAt: { gt: now },
              ...(after ? { id: { gt: after } } : {})
            },
            orderBy: { id: 'asc' },
            take: 100
          })) ?? []
        ).map((row) => ({ ...row, activityId: row.id, finishedAt: null }))
      : await db.mcpJourneyActivity.findMany({
          where: {
            journeyId,
            finishedAt: null,
            expiresAt: { gt: now },
            ...(after ? { connectionId: { gt: after } } : {})
          },
          orderBy: { connectionId: 'asc' },
          take: 100
        })
    if (!activities.length) return false
    after = operations
      ? activities[activities.length - 1].activityId
      : activities[activities.length - 1].connectionId
    const { journey, eligible } = await readActivityEligibility(
      db,
      journeyId,
      activities
    )
    if (!journey) return false
    if (!eligible.length) continue
    try {
      const batches: McpJourneyActivity[][] = []
      for (const activity of eligible) {
        const batch = batches.find((candidates) =>
          candidates.every(
            (candidate) =>
              candidate.connectionId !== activity.connectionId ||
              (candidate.actorId === activity.actorId &&
                candidate.clientId === activity.clientId &&
                candidate.grantVersion === activity.grantVersion)
          )
        )
        if (batch) batch.push(activity)
        else batches.push([activity])
      }
      const authorized = (
        await Promise.all(
          batches.map(async (batch) => {
            const result = z
              .object({ connectionIds: z.array(z.string()) })
              .parse(
                await postJson(
                  new URL('/internal/reads/activity', config.authorityUrl).href,
                  {
                    journeyId,
                    teamId: journey.teamId,
                    connections: batch.map(
                      ({ connectionId, actorId, clientId, grantVersion }) => ({
                        connectionId,
                        actorId,
                        clientId,
                        grantVersion
                      })
                    )
                  },
                  `Bearer ${config.authoritySecret}`
                )
              )
            return batch.filter(({ connectionId }) =>
              result.connectionIds.includes(connectionId)
            )
          })
        )
      ).flat()
      if (!authorized.length) continue
      // Membership and AI eligibility may change while Users checks the grant.
      const currentEligibility = await readActivityEligibility(
        db,
        journeyId,
        authorized
      )
      if (currentEligibility.journey?.teamId !== journey.teamId) return false
      if (!currentEligibility.eligible.length) continue
      // Do not revive work that finished or expired while current authority
      // was being checked in the other service.
      const deliveryTime = await editDatabaseTime(db, clock)
      const current = operations
        ? await db.mcpJourneyActivityOperation.findFirst({
            where: {
              journeyId,
              expiresAt: { gt: deliveryTime },
              OR: currentEligibility.eligible.map(
                ({
                  activityId,
                  connectionId,
                  grantVersion,
                  aiEditingGeneration
                }) => ({
                  id: activityId,
                  connectionId,
                  grantVersion,
                  aiEditingGeneration
                })
              )
            },
            select: { id: true }
          })
        : await db.mcpJourneyActivity.findFirst({
            where: {
              journeyId,
              finishedAt: null,
              expiresAt: { gt: deliveryTime },
              OR: currentEligibility.eligible.map(
                ({
                  connectionId,
                  activityId,
                  grantVersion,
                  aiEditingGeneration
                }) => ({
                  connectionId,
                  activityId,
                  grantVersion,
                  aiEditingGeneration
                })
              )
            },
            select: { connectionId: true }
          })
      if (current) return true
    } catch {
      // Unavailable current authorization cannot display active work.
      return false
    }
  }
}
