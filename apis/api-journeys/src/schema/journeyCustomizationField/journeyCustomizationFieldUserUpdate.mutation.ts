import { GraphQLError } from 'graphql'

import { prisma } from '@core/prisma/journeys/client'

import { Action, ability, subject } from '../../lib/auth/ability'
import { builder } from '../builder'

import { JourneyCustomizationFieldRef } from './journeyCustomizationField'
import { JourneyCustomizationFieldInput } from './journeyCustomizationFieldInput'

builder.mutationField('journeyCustomizationFieldUserUpdate', (t) =>
  t.withAuth({ $any: { isAuthenticated: true, isAnonymous: true } }).field({
    type: [JourneyCustomizationFieldRef],
    nullable: false,
    args: {
      journeyId: t.arg({ type: 'ID', required: true }),
      input: t.arg({ type: [JourneyCustomizationFieldInput], required: true })
    },
    resolve: async (_parent, args, context) => {
      const { journeyId, input } = args

      const journey = await prisma.journey.findUnique({
        where: { id: String(journeyId), deletedAt: null },
        include: {
          userJourneys: true,
          team: { include: { userTeams: true } },
          journeyCustomizationFields: { select: { id: true } }
        }
      })

      if (journey == null)
        throw new GraphQLError('journey not found', {
          extensions: { code: 'NOT_FOUND' }
        })

      const fieldIds = new Set(
        journey.journeyCustomizationFields.map(({ id }) => id)
      )
      if (
        !ability(Action.Manage, subject('Journey', journey), context.user) ||
        input.some(({ id }) => !fieldIds.has(String(id)))
      )
        throw new GraphQLError(
          'user is not allowed to update journey customization field',
          { extensions: { code: 'FORBIDDEN' } }
        )

      await prisma.$transaction(async (tx) => {
        await Promise.all(
          input.map((i) =>
            tx.journeyCustomizationField.update({
              where: { id: String(i.id), journeyId: journey.id },
              data: { value: i.value }
            })
          )
        )
      })

      return prisma.journeyCustomizationField.findMany({
        where: { journeyId: journey.id }
      })
    }
  })
)
