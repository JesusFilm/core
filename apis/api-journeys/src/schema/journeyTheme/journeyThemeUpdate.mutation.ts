import { GraphQLError } from 'graphql'

import { prisma } from '@core/prisma/journeys/client'

import { saveAdminContent } from '../../lib/adminJourneySaves'
import { Action, ability, subject } from '../../lib/auth/ability'
import { builder } from '../builder'

import { JourneyThemeUpdateInput } from './inputs'
import { JourneyThemeRef } from './journeyTheme'

builder.mutationField('journeyThemeUpdate', (t) =>
  t
    .withAuth({ $any: { isAuthenticated: true, isAnonymous: true } })
    .prismaField({
      type: JourneyThemeRef,
      nullable: false,
      args: {
        id: t.arg({ type: 'ID', required: true }),
        input: t.arg({ type: JourneyThemeUpdateInput, required: true })
      },
      resolve: async (query, _parent, args, context) => {
        const { id, input } = args

        const journeyTheme = await prisma.journeyTheme.findUnique({
          where: { id: String(id) },
          include: {
            journey: {
              include: {
                userJourneys: true,
                team: { include: { userTeams: true } }
              }
            }
          }
        })

        if (journeyTheme == null)
          throw new GraphQLError('journey theme not found', {
            extensions: { code: 'NOT_FOUND' }
          })

        if (
          !ability(
            Action.Update,
            subject('Journey', journeyTheme.journey),
            context.user
          )
        )
          throw new GraphQLError(
            'user is not allowed to update journey theme',
            { extensions: { code: 'FORBIDDEN' } }
          )

        return prisma.$transaction(
          async (tx) =>
            await saveAdminContent(
              tx,
              {
                journeyId: journeyTheme.journey.id,
                entity: 'journeyTheme',
                id: String(id)
              },
              async () =>
                await tx.journeyTheme.update({
                  ...query,
                  where: { id: String(id) },
                  data: {
                    headerFont: input.headerFont ?? undefined,
                    bodyFont: input.bodyFont ?? undefined,
                    labelFont: input.labelFont ?? undefined
                  }
                })
            )
        )
      }
    })
)
