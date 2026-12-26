import omit from 'lodash/omit'

import { prisma } from '@core/prisma/journeys/client'

import { builder } from '../../builder'
import {
  authorizeBlockCreate,
  getSiblingsInternal,
  setJourneyUpdatedAt,
  validateParentBlock
} from '../service'

import { MultiselectBlockCreateInput } from './inputs'
import { MultiselectBlock } from './multiselect'

builder.mutationField('multiselectBlockCreate', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: MultiselectBlock,
    nullable: false,
    args: {
      input: t.arg({ type: MultiselectBlockCreateInput, required: true })
    },
    resolve: async (_parent, args, context) => {
      const { input: initialInput } = args
      const input = { ...initialInput }

      await authorizeBlockCreate(input.journeyId, context.user)
      const parentBlock = await validateParentBlock(
        input.parentBlockId,
        input.journeyId
      )

      return await prisma.$transaction(async (tx) => {
        const block = await tx.block.create({
          data: {
            ...omit(
              input,
              'parentBlockId',
              'journeyId',
              'posterBlockId',
              'isCover'
            ),
            min: null,
            max: null,
            id: input.id ?? undefined,
            typename: 'MultiselectBlock',
            journey: { connect: { id: input.journeyId } },
            parentBlock,
            parentOrder: (
              await getSiblingsInternal(
                input.journeyId,
                input.parentBlockId,
                tx
              )
            ).length
          }
        })
        await setJourneyUpdatedAt(tx, block)

        return block
      })
    }
  })
)
