import { GraphQLError } from 'graphql'
import { z } from 'zod'

import { type Prisma, type PrismaClient } from '@core/prisma/journeys/client'

import type { AuthenticatedContext, Context } from '../schema/authScopes'
import { Action, type Journey, journeyAcl } from '../schema/journey/journey.acl'

import { readJourneyRevision } from './journeyRevision/journeyRevision'

type Database = PrismaClient | Prisma.TransactionClient
const version = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})$/)
  .refine((value) => BigInt(value) <= 9223372036854775807n)
export const journeyAiEditingInput = z
  .object({
    id: z.string().min(1).max(200),
    enabled: z.boolean(),
    expectedRevision: version,
    expectedGeneration: version,
    requestId: z.string().uuid()
  })
  .strict()

export const journeyAiEditingState = z.object({
  journeyId: z.string(),
  enabled: z.boolean(),
  generation: version,
  revision: version,
  status: z.enum(['ON', 'OFF', 'PENDING', 'CONFLICT']),
  changeId: z.string().nullable()
})
export type JourneyAiEditingState = z.infer<typeof journeyAiEditingState>

export function canReadJourneyAiEditing(
  journey: Journey | null,
  context: Context
): context is AuthenticatedContext {
  return (
    context.type === 'authenticated' &&
    Boolean(context.user.email) &&
    context.user.emailVerified &&
    journey != null &&
    journeyAcl(Action.Update, journey, context.user)
  )
}

export function assertJourneyAiEditingAccess(
  journey: Journey | null,
  context: Context
): asserts context is AuthenticatedContext {
  if (!canReadJourneyAiEditing(journey, context))
    throw new GraphQLError('AI editing setting is not authorized', {
      extensions: { code: 'FORBIDDEN' }
    })
}

export function assertOrdinaryAiEditingJourney(journey: Journey): void {
  if (
    !['draft', 'published'].includes(journey.status) ||
    journey.template === true ||
    journey.templateSite === true ||
    journey.archivedAt != null ||
    journey.trashedAt != null ||
    journey.deletedAt != null
  )
    throw new GraphQLError('AI editing requires an ordinary active journey', {
      extensions: { code: 'NOT_EDITABLE' }
    })
}

export async function readJourneyAiEditing(
  db: Database,
  id: string,
  context: Context
): Promise<JourneyAiEditingState> {
  const journey = await db.journey.findUnique({
    where: { id, deletedAt: null },
    include: { userJourneys: true, team: { include: { userTeams: true } } }
  })
  assertJourneyAiEditingAccess(journey, context)
  const pending = await db.mcpPermissionExecution.findFirst({
    where: {
      reportedAt: null,
      gateIds: {
        hasSome: [
          `journey:${id}`,
          `team:${journey!.teamId}`,
          `account:${context.user.id}`
        ]
      }
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  })
  return {
    journeyId: id,
    enabled: journey!.aiEditingEnabled,
    generation: journey!.aiEditingGeneration.toString(),
    revision: await readJourneyRevision(db, id),
    status: pending ? 'PENDING' : journey!.aiEditingEnabled ? 'ON' : 'OFF',
    changeId: pending?.id ?? null
  }
}

/** Called only inside the permission coordinator's drained, locked transaction. */
export async function changeJourneyAiEditing(
  tx: Prisma.TransactionClient,
  input: z.infer<typeof journeyAiEditingInput>,
  context: Context
): Promise<JourneyAiEditingState> {
  const args = journeyAiEditingInput.parse(input)
  const journey = await tx.journey.findUnique({
    where: { id: args.id, deletedAt: null },
    include: { userJourneys: true, team: { include: { userTeams: true } } }
  })
  assertJourneyAiEditingAccess(journey, context)
  assertOrdinaryAiEditingJourney(journey!) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  const revision = await readJourneyRevision(tx, args.id)
  if (
    revision !== args.expectedRevision ||
    journey!.aiEditingGeneration.toString() !== args.expectedGeneration
  )
    return {
      journeyId: args.id,
      enabled: journey!.aiEditingEnabled,
      generation: journey!.aiEditingGeneration.toString(),
      revision,
      status: 'CONFLICT',
      changeId: args.requestId
    }
  // Even a reaffirmed value must fence older queued intents. Exact retries
  // replay the coordinator receipt instead of incrementing this generation.
  const updated = await tx.journey.update({
    where: { id: args.id },
    data: {
      aiEditingEnabled: args.enabled,
      aiEditingGeneration: { increment: 1 }
    }
  })
  return {
    journeyId: args.id,
    enabled: updated.aiEditingEnabled,
    generation: updated.aiEditingGeneration.toString(),
    revision: await readJourneyRevision(tx, args.id),
    status: updated.aiEditingEnabled ? 'ON' : 'OFF',
    changeId: args.requestId
  }
}
