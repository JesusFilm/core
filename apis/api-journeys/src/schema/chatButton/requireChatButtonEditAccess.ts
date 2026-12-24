import { GraphQLError } from 'graphql'

import { prisma } from '@core/prisma/journeys/client'
import type { User } from '@core/yoga/firebaseClient'

import { Action, journeyAcl } from '../journey/journey.acl'

export async function requireChatButtonEditAccess(
  target: { journeyId: string } | { chatButtonId: string; journeyId?: string },
  user: User
): Promise<string> {
  const journeyFilter =
    'chatButtonId' in target
      ? { chatButtons: { some: { id: target.chatButtonId } } }
      : { id: target.journeyId }
  const journey = await prisma.journey.findFirst({
    where: { ...journeyFilter, deletedAt: null },
    select: {
      id: true,
      template: true,
      userJourneys: { where: { userId: user.id } },
      team: { include: { userTeams: { where: { userId: user.id } } } }
    }
  })

  if (journey == null)
    throw new GraphQLError('journey not found', {
      extensions: { code: 'NOT_FOUND' }
    })

  if (
    (target.journeyId != null && journey.id !== target.journeyId) ||
    !journeyAcl(Action.Update, journey, user)
  )
    throw new GraphQLError('user is not allowed to edit chat buttons', {
      extensions: { code: 'FORBIDDEN' }
    })

  return journey.id
}
