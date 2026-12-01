import { GraphQLError } from 'graphql'

import { journeyTransactionScope, prisma } from '@core/prisma/journeys/client'

import {
  type JourneyAiEditingState,
  changeJourneyAiEditing,
  journeyAiEditingInput,
  readJourneyAiEditing
} from '../../lib/journeyAiEditing'
import { builder } from '../builder'

const Status = builder.enumType('JourneyAiEditingStatus', {
  values: ['ON', 'OFF', 'PENDING', 'CONFLICT'] as const
})
const State = builder.objectRef<JourneyAiEditingState>('JourneyAiEditingState')
State.implement({
  fields: (t) => ({
    journeyId: t.exposeID('journeyId', { nullable: false }),
    enabled: t.exposeBoolean('enabled', { nullable: false }),
    generation: t.exposeString('generation', { nullable: false }),
    revision: t.exposeString('revision', { nullable: false }),
    status: t.field({
      type: Status,
      nullable: false,
      resolve: (state) => state.status
    }),
    changeId: t.exposeString('changeId')
  })
})

builder.queryField('journeyAiEditing', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: State,
    nullable: false,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_parent, { id }, context) =>
      prisma.$transaction((tx) => readJourneyAiEditing(tx, id, context), {
        isolationLevel: 'RepeatableRead'
      })
  })
)

builder.mutationField('journeyAiEditingSet', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: State,
    nullable: false,
    args: {
      id: t.arg.id({ required: true }),
      enabled: t.arg.boolean({ required: true }),
      expectedRevision: t.arg.string({ required: true }),
      expectedGeneration: t.arg.string({ required: true }),
      requestId: t.arg.string({ required: true })
    },
    resolve: async (_parent, input, context) => {
      const args = journeyAiEditingInput.parse(input)
      const tx = journeyTransactionScope.getStore()
      if (!tx)
        throw new GraphQLError('AI editing authority is unavailable', {
          extensions: { code: 'PERMISSION_AUTHORITY_UNAVAILABLE' }
        })
      return changeJourneyAiEditing(tx, args, context)
    }
  })
)
