import { upsertAdminAction } from '../../../lib/adminJourneySaves'
import { GraphQLError } from 'graphql'

import { prisma } from '@core/prisma/journeys/client'

import { Action, ability, subject } from '../../../lib/auth/ability'
import { recalculateJourneyCustomizable } from '../../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'
import { builder } from '../../builder'
import { ACTION_UPDATE_RESET } from '../blockUpdateAction.mutation'
import { canBlockHaveAction } from '../canBlockHaveAction'

import { ChatActionRef } from './chatAction'
import { ChatActionInput } from './inputs'

builder.mutationField('blockUpdateChatAction', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: ChatActionRef,
    args: {
      id: t.arg.id({ required: true }),
      input: t.arg({ type: ChatActionInput, required: true }),
      journeyId: t.arg.id({ required: false })
    },
    nullable: false,
    resolve: async (_parent, args, context) => {
      const { id, input } = args
      const user = context.user

      // Get the block with its journey for authorization
      const block = await prisma.block.findUnique({
        where: { id },
        include: {
          action: true,
          journey: {
            include: {
              userJourneys: true,
              team: { include: { userTeams: true } }
            }
          }
        }
      })

      if (!block) {
        throw new GraphQLError('block not found', {
          extensions: { code: 'NOT_FOUND' }
        })
      }

      // Check authorization
      if (!ability(Action.Update, subject('Journey', block.journey), user)) {
        throw new GraphQLError('user is not allowed to update block', {
          extensions: { code: 'FORBIDDEN' }
        })
      }

      if (!canBlockHaveAction(block)) {
        throw new GraphQLError('This block does not support chat actions', {
          extensions: { code: 'BAD_USER_INPUT' }
        })
      }

      // Create or update the action
      const action = await prisma.$transaction(
        async (tx) =>
          await upsertAdminAction(tx, block.journeyId, {
            where: { parentBlockId: id },
            create: {
              ...input,
              parentBlock: { connect: { id: block.id } }
            },
            update: {
              ...ACTION_UPDATE_RESET,
              ...input
            }
          })
      )

      await recalculateJourneyCustomizable(block.journeyId)

      return action
    }
  })
)
