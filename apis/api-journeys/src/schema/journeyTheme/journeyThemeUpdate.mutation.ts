import { GraphQLError } from 'graphql'

import { prisma } from '@core/prisma/journeys/client'

import { Action, ability, subject } from '../../lib/auth/ability'
import { builder } from '../builder'
import { assertFontFamily } from '../campaign/validation'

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

        return prisma.journeyTheme.update({
          ...query,
          where: { id: String(id) },
          data: {
            headerFont:
              assertFontFamily(input.headerFont ?? null, 'headerFont') ??
              undefined,
            bodyFont:
              assertFontFamily(input.bodyFont ?? null, 'bodyFont') ?? undefined,
            labelFont:
              assertFontFamily(input.labelFont ?? null, 'labelFont') ??
              undefined
          }
        })
      }
    })
)
