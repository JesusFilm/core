import { prisma } from '@core/prisma/journeys/client'

import { recalculateJourneyCustomizable } from '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'
import { builder } from '../builder'

import { ChatButtonRef } from './chatButton'
import { requireChatButtonEditAccess } from './requireChatButtonEditAccess'

builder.mutationField('chatButtonRemove', (t) =>
  t
    .withAuth({ $any: { isAuthenticated: true, isAnonymous: true } })
    .prismaField({
      type: ChatButtonRef,
      nullable: false,
      args: {
        id: t.arg({ type: 'ID', required: true })
      },
      resolve: async (query, _parent, args, context) => {
        const { id } = args
        const journeyId = await requireChatButtonEditAccess(
          { chatButtonId: id },
          context.user
        )

        const result = await prisma.chatButton.delete({
          ...query,
          where: { id, journeyId }
        })

        await recalculateJourneyCustomizable(journeyId)

        return result
      }
    })
)
