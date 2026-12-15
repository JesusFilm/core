import { GraphQLError } from 'graphql'
import omit from 'lodash/omit'

import { prisma } from '@core/prisma/journeys/client'

import {
  Action,
  ability,
  subject as abilitySubject
} from '../../../lib/auth/ability'
import { fetchJourneyWithAclIncludes } from '../../../lib/auth/fetchJourneyWithAclIncludes'
import { countJourneySave } from '../../../lib/journeySaveCounts'
import { builder } from '../../builder'
import { getSiblingsInternal, setJourneyUpdatedAt } from '../service'

import { MultiselectOptionBlockCreateInput } from './inputs'
import { MultiselectOptionBlock } from './multiselectOption'

builder.mutationField('multiselectOptionBlockCreate', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: MultiselectOptionBlock,
    nullable: false,
    args: {
      input: t.arg({ type: MultiselectOptionBlockCreateInput, required: true })
    },
    resolve: async (_parent, args, context) => {
      const { input: initialInput } = args
      const input = { ...initialInput }

      // Check permissions using ACL
      const journey = await fetchJourneyWithAclIncludes(input.journeyId)
      if (
        !ability(
          Action.Update,
          abilitySubject('Journey', journey),
          context.user
        )
      ) {
        throw new GraphQLError('user is not allowed to create block', {
          extensions: { code: 'FORBIDDEN' }
        })
      }

      return await prisma.$transaction(async (tx) => {
        const block = await tx.block.create({
          data: {
            ...omit(input, 'parentBlockId', 'journeyId', 'isCover'),
            id: input.id ?? undefined,
            typename: 'MultiselectOptionBlock',
            journey: { connect: { id: input.journeyId } },
            parentBlock: { connect: { id: input.parentBlockId } },
            parentOrder: (
              await getSiblingsInternal(
                input.journeyId,
                input.parentBlockId,
                tx
              )
            ).length
          },
          include: {
            action: true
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
