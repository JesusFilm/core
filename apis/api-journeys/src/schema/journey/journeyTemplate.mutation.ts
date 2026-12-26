import { GraphQLError } from 'graphql'

import { Prisma, prisma } from '@core/prisma/journeys/client'

import { recalculateJourneyCustomizable } from '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'
import { queue as plausibleQueue } from '../../workers/plausible/queue'
import { builder } from '../builder'

import { JourneyTemplateInput } from './inputs'
import { JourneyRef } from './journey'
import { Action, canManageTemplateField, journeyAcl } from './journey.acl'

builder.mutationField('journeyTemplate', (t) =>
  t
    .withAuth({ $any: { isAuthenticated: true, isAnonymous: true } })
    .prismaField({
      type: JourneyRef,
      nullable: false,
      args: {
        id: t.arg({ type: 'ID', required: true }),
        input: t.arg({ type: JourneyTemplateInput, required: true })
      },
      resolve: async (query, _parent, args, context) => {
        const journeyId = String(args.id)

        const journey = await prisma.journey.findUnique({
          where: { id: journeyId, deletedAt: null },
          include: {
            userJourneys: true,
            team: { include: { userTeams: true } }
          }
        })
        if (journey == null)
          throw new GraphQLError('journey not found', {
            extensions: { code: 'NOT_FOUND' }
          })

        const isLocalPromotion =
          journey.teamId !== 'jfp-team' &&
          journey.template !== true &&
          args.input.template === true
        const canChangeTemplate =
          canManageTemplateField(journey, context.user) ||
          (isLocalPromotion && journeyAcl(Action.Manage, journey, context.user))
        if (!canChangeTemplate)
          throw new GraphQLError(
            'user is not allowed to change journey to or from a template',
            { extensions: { code: 'FORBIDDEN' } }
          )

        const updatedJourney = await prisma.journey
          .update({
            ...query,
            where: {
              id: journeyId,
              teamId: journey.teamId,
              template: journey.template,
              deletedAt: null
            },
            data: {
              template: args.input.template ?? undefined
            }
          })
          .catch((error: unknown) => {
            if (
              error instanceof Prisma.PrismaClientKnownRequestError &&
              error.code === 'P2025'
            )
              throw new GraphQLError(
                'Journey changed. Reload the journey and try again.',
                {
                  extensions: { code: 'CONFLICT' }
                }
              )
            throw error
          })

        if (args.input.template === true) {
          const FIVE_DAYS = 5 * 24 * 60 * 60
          void plausibleQueue.add(
            'create-template-site',
            {
              __typename: 'plausibleCreateTemplateSite',
              templateId: journeyId
            },
            {
              removeOnComplete: true,
              removeOnFail: { age: FIVE_DAYS, count: 50 }
            }
          )
        }

        await recalculateJourneyCustomizable(journeyId)
        return updatedJourney
      }
    })
)
