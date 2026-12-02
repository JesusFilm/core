import omit from 'lodash/omit'

import { prisma } from '@core/prisma/journeys/client'

import { countJourneySave } from '../../../lib/journeySaveCounts'
import { builder } from '../../builder'
import {
  authorizeBlockCreate,
  getSiblingsInternal,
  setJourneyUpdatedAt,
  validateParentBlock
} from '../service'

import { SignUpBlockCreateInput } from './inputs'
import { SignUpBlock } from './signUp'

builder.mutationField('signUpBlockCreate', (t) =>
  t.withAuth({ $any: { isAuthenticated: true, isAnonymous: true } }).field({
    type: SignUpBlock,
    nullable: false,
    args: {
      input: t.arg({ type: SignUpBlockCreateInput, required: true })
    },
    resolve: async (_parent, args, context) => {
      const { input: initialInput } = args
      const input = { ...initialInput }

      await authorizeBlockCreate(input.journeyId, context.user)
      await validateParentBlock(input.parentBlockId, input.journeyId)

      return await prisma.$transaction(async (tx) => {
        const block = await tx.block.create({
          data: {
            ...omit(input, 'parentBlockId', 'journeyId'),
            id: input.id ?? undefined,
            typename: 'SignUpBlock',
            journey: { connect: { id: input.journeyId } },
            parentBlock: { connect: { id: input.parentBlockId } },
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
        await countJourneySave(tx, {
          journeyId: block.journeyId,
          source: 'admin',
          contentChanged: true
        })
        return block
      })
    }
  })
)
