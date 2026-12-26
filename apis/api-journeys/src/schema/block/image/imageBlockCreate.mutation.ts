import { GraphQLError } from 'graphql'
import omit from 'lodash/omit'

import { prisma } from '@core/prisma/journeys/client'

import { recalculateJourneyCustomizable } from '../../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'
import { builder } from '../../builder'
import {
  authorizeBlockCreate,
  getSiblingsInternal,
  removeExistingCover,
  setJourneyUpdatedAt,
  validateParentBlock
} from '../service'

import { ImageBlock } from './image'
import { ImageBlockCreateInput } from './inputs'
import { transformInput } from './transformInput'

builder.mutationField('imageBlockCreate', (t) =>
  t.withAuth({ $any: { isAuthenticated: true, isAnonymous: true } }).field({
    type: ImageBlock,
    nullable: false,
    args: {
      input: t.arg({ type: ImageBlockCreateInput, required: true })
    },
    resolve: async (_parent, args, context) => {
      const { journeyId, parentBlockId, isCover } = args.input
      await authorizeBlockCreate(journeyId, context.user)
      if (parentBlockId != null)
        await validateParentBlock(parentBlockId, journeyId)
      else if (isCover === true)
        throw new GraphQLError('parent block id is required for cover blocks', {
          extensions: { code: 'BAD_USER_INPUT' }
        })

      const input = await transformInput({ ...args.input })
      const block = await prisma.$transaction(async (tx) => {
        if (isCover === true && parentBlockId != null)
          await removeExistingCover(tx, parentBlockId, journeyId)

        const created = await tx.block.create({
          data: {
            ...omit(input, 'parentBlockId', 'journeyId', 'isCover'),
            id: input.id ?? undefined,
            typename: 'ImageBlock',
            journey: { connect: { id: input.journeyId } },
            parentBlock:
              input.parentBlockId != null
                ? { connect: { id: input.parentBlockId } }
                : undefined,
            parentOrder:
              input.isCover === true
                ? null
                : (
                    await getSiblingsInternal(
                      input.journeyId,
                      input.parentBlockId,
                      tx
                    )
                  ).length,
            coverBlockParent:
              input.isCover === true && input.parentBlockId != null
                ? { connect: { id: input.parentBlockId } }
                : undefined
          }
        })
        await setJourneyUpdatedAt(tx, created)
        return created
      })
      if (input.customizable != null) {
        await recalculateJourneyCustomizable(input.journeyId)
      }
      return block
    }
  })
)
