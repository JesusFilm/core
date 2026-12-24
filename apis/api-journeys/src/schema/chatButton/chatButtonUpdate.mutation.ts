import { prisma } from '@core/prisma/journeys/client'

import { recalculateJourneyCustomizable } from '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'
import { builder } from '../builder'

import { ChatButtonRef } from './chatButton'
import { ChatButtonUpdateInput } from './inputs'
import { requireChatButtonEditAccess } from './requireChatButtonEditAccess'

builder.mutationField('chatButtonUpdate', (t) =>
  t
    .withAuth({ $any: { isAuthenticated: true, isAnonymous: true } })
    .prismaField({
      type: ChatButtonRef,
      nullable: false,
      args: {
        id: t.arg({ type: 'ID', required: true }),
        journeyId: t.arg({ type: 'ID', required: true }),
        input: t.arg({ type: ChatButtonUpdateInput, required: true })
      },
      resolve: async (query, _parent, args, context) => {
        const { id, input } = args
        const journeyId = await requireChatButtonEditAccess(
          { chatButtonId: id, journeyId: args.journeyId },
          context.user
        )

        const result = await prisma.chatButton.update({
          ...query,
          where: { id, journeyId },
          data: input
        })

        await recalculateJourneyCustomizable(journeyId)

        return result
      }
    })
)
