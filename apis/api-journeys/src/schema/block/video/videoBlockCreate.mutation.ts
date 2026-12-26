import { GraphQLError } from 'graphql'
import omit from 'lodash/omit'

import { prisma } from '@core/prisma/journeys/client'

import { builder } from '../../builder'
import {
  authorizeBlockCreate,
  getSiblingsInternal,
  lockMediaBlockReferences,
  removeExistingCover,
  setJourneyUpdatedAt,
  validateParentBlock
} from '../service'

import { VideoBlockCreateInput } from './inputs'
import {
  fetchFieldsFromMux,
  fetchFieldsFromYouTube,
  videoBlockInternalSchema,
  videoBlockMuxSchema,
  videoBlockYouTubeSchema
} from './service'
import { VideoBlock } from './video'

builder.mutationField('videoBlockCreate', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: VideoBlock,
    nullable: false,
    args: {
      input: t.arg({ type: VideoBlockCreateInput, required: true })
    },
    resolve: async (_parent, args, context) => {
      const { input: initialInput } = args
      let input = { ...initialInput, source: initialInput.source ?? 'internal' }

      await authorizeBlockCreate(input.journeyId, context.user)
      const parentBlock = await validateParentBlock(
        input.parentBlockId,
        input.journeyId
      )
      const posterBlock =
        input.posterBlockId == null
          ? undefined
          : await validateParentBlock(input.posterBlockId, input.journeyId)

      switch (input.source) {
        case 'youTube':
          videoBlockYouTubeSchema.parse({ videoId: input.videoId })
          {
            const videoId = input.videoId as string
            input = {
              ...input,
              ...(await fetchFieldsFromYouTube(videoId)),
              objectFit: null
            }
          }
          break
        case 'mux':
          videoBlockMuxSchema.parse({ videoId: input.videoId })
          {
            const videoId = input.videoId as string
            input = {
              ...input,
              ...(await fetchFieldsFromMux(videoId)),
              objectFit: null
            }
          }
          break
        case 'internal':
          videoBlockInternalSchema.parse({ videoId: input.videoId })
          break
      }

      return await prisma.$transaction(async (tx) => {
        await lockMediaBlockReferences(
          tx,
          input.journeyId,
          input.parentBlockId,
          input.posterBlockId
        )
        if (input.isCover === true)
          await removeExistingCover(tx, input.parentBlockId, input.journeyId)

        const block = await tx.block.create({
          data: {
            ...omit(
              input,
              'parentBlockId',
              'journeyId',
              'posterBlockId',
              'isCover'
            ),
            id: input.id ?? undefined,
            typename: 'VideoBlock',
            journey: { connect: { id: input.journeyId } },
            parentBlock,
            posterBlock,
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
            coverBlockParent: input.isCover === true ? parentBlock : undefined
          },
          include: {
            action: true
          }
        })
        await setJourneyUpdatedAt(tx, block)

        // Duplicate guard: only one VideoBlock per parent
        const existingVideoOnParent = await tx.block.findFirst({
          where: {
            journeyId: input.journeyId,
            parentBlockId: input.parentBlockId,
            typename: 'VideoBlock',
            id: { not: block.id },
            deletedAt: null
          }
        })
        if (existingVideoOnParent != null) {
          throw new GraphQLError(
            'Parent block already has an existing video block',
            { extensions: { code: 'BAD_USER_INPUT' } }
          )
        }
        return block
      })
    }
  })
)
