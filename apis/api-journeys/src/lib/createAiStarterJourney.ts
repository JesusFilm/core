import { GraphQLError } from 'graphql'
import { v4 as uuidv4 } from 'uuid'
import { z } from 'zod'

import { type Prisma } from '@core/prisma/journeys/client'

import { type Context } from '../schema/authScopes'
import { Action, type Journey, journeyAcl } from '../schema/journey/journey.acl'

import {
  assertJourneyAiEditingAccess,
  assertOrdinaryAiEditingJourney
} from './journeyAiEditing'

const title = 'Finding hope in a difficult week'
const include = {
  userJourneys: true,
  team: { include: { userTeams: true } }
} as const

export async function createAiStarterJourney(
  tx: Prisma.TransactionClient,
  attemptId: string | null | undefined,
  teamId: string,
  context: Context
): Promise<Journey> {
  if (
    context.type !== 'authenticated' ||
    !context.user.email ||
    !context.user.emailVerified
  )
    throw new GraphQLError('Starter creation requires a verified account', {
      extensions: { code: 'FORBIDDEN' }
    })
  const attempt = z.string().uuid().safeParse(attemptId)
  if (!attempt.success)
    throw new GraphQLError('A stable starter attempt ID is required', {
      extensions: { code: 'BAD_USER_INPUT' }
    })
  const id = attempt.data
  // Serialize retries, including two requests whose first response was lost.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`
  const existing = await tx.journey.findUnique({
    where: { id, deletedAt: null },
    include
  })
  if (existing) {
    assertStarterAccess(existing, teamId, context)
    if (existing.status !== 'published' || !existing.aiEditingEnabled)
      throw new GraphQLError(
        'The starter is no longer published and AI editable',
        {
          extensions: { code: 'CONFLICT' }
        }
      )
    return existing
  }
  await tx.journey.create({
    data: {
      id,
      title,
      languageId: '529',
      slug: `finding-hope-in-a-difficult-week-${id}`,
      status: 'draft',
      themeMode: 'light',
      team: { connect: { id: teamId } },
      userJourneys: { create: { userId: context.user.id, role: 'owner' } }
    }
  })
  const journey = await tx.journey.findUniqueOrThrow({
    where: { id, deletedAt: null },
    include
  })
  assertStarterAccess(journey, teamId, context)
  const stepId = uuidv4()
  const cardId = uuidv4()
  await tx.block.createMany({
    data: [
      { id: stepId, journeyId: id, typename: 'StepBlock', parentOrder: 0 },
      {
        id: cardId,
        journeyId: id,
        typename: 'CardBlock',
        parentBlockId: stepId,
        parentOrder: 0,
        themeMode: 'light'
      },
      {
        id: uuidv4(),
        journeyId: id,
        typename: 'TypographyBlock',
        parentBlockId: cardId,
        parentOrder: 0,
        variant: 'h3',
        content: title
      },
      {
        id: uuidv4(),
        journeyId: id,
        typename: 'TypographyBlock',
        parentBlockId: cardId,
        parentOrder: 1,
        variant: 'body1',
        content:
          'A difficult week can leave us feeling alone. Take a quiet breath and remember that even a small moment of hope can help us keep going. What has brought you hope today? Reach out to someone you trust and share one thing you are carrying.'
      }
    ]
  })
  const now = new Date()
  return tx.journey.update({
    where: { id },
    data: {
      status: 'published',
      publishedAt: now,
      firstPublishedAt: now,
      aiEditingEnabled: true
    },
    include
  })
}

function assertStarterAccess(
  journey: Journey,
  teamId: string,
  context: Context
): void {
  assertJourneyAiEditingAccess(journey, context)
  assertOrdinaryAiEditingJourney(journey)
  if (
    journey.teamId !== teamId ||
    !journey.userJourneys.some(
      (membership) =>
        membership.userId === context.user.id && membership.role === 'owner'
    ) ||
    !journeyAcl(Action.Create, journey, context.user) ||
    !journeyAcl(Action.Manage, journey, context.user)
  )
    throw new GraphQLError(
      'Starter creation and publication are not authorized',
      {
        extensions: { code: 'FORBIDDEN' }
      }
    )
}
