import { GraphQLError } from 'graphql'
import slugify from 'slugify'
import { v4 as uuidv4 } from 'uuid'
import { z } from 'zod'

import { journeyCreationDefaults } from '@core/journeys/ui/journeyCreationDefaults'
import { type Prisma } from '@core/prisma/journeys/client'

import { type Context } from '../schema/authScopes'
import { Action, type Journey, journeyAcl } from '../schema/journey/journey.acl'

import {
  assertJourneyAiEditingAccess,
  assertOrdinaryAiEditingJourney
} from './journeyAiEditing'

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
      title: journeyCreationDefaults.title,
      description: journeyCreationDefaults.description,
      languageId: journeyCreationDefaults.languageId,
      slug: `${slugify(journeyCreationDefaults.title, { lower: true, strict: true })}-${id}`,
      status: 'draft',
      themeMode: journeyCreationDefaults.themeMode,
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
  const imageId = uuidv4()
  await tx.block.createMany({
    data: [
      { id: stepId, journeyId: id, typename: 'StepBlock', parentOrder: 0 },
      {
        id: cardId,
        journeyId: id,
        typename: 'CardBlock',
        parentBlockId: stepId,
        parentOrder: 0,
        themeMode: journeyCreationDefaults.themeMode,
        coverBlockId: imageId
      },
      {
        id: imageId,
        journeyId: id,
        typename: 'ImageBlock',
        parentBlockId: cardId,
        parentOrder: null,
        ...journeyCreationDefaults.coverImage
      },
      {
        id: uuidv4(),
        journeyId: id,
        typename: 'TypographyBlock',
        parentBlockId: cardId,
        parentOrder: 0,
        ...journeyCreationDefaults.headline
      },
      {
        id: uuidv4(),
        journeyId: id,
        typename: 'TypographyBlock',
        parentBlockId: cardId,
        parentOrder: 1,
        ...journeyCreationDefaults.body
      },
      {
        id: uuidv4(),
        journeyId: id,
        typename: 'TypographyBlock',
        parentBlockId: cardId,
        parentOrder: 2,
        ...journeyCreationDefaults.caption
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
