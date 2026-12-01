import { GraphQLError } from 'graphql'
import { z } from 'zod'

import { prisma } from '@core/prisma/journeys/client'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import { listInput } from '@core/yoga/mcp/readContract'

import { discoverJourneys, discoveryCursor } from '../../lib/mcpDiscovery'
import { builder } from '../builder'

export const connectionMembershipCachePolicy = {
  'Query.agentEligibleJourneys': 0
} as const

const Member = builder.objectRef<{
  id: string
  teamId: string
  title: string
}>('AgentEligibleJourney')
Member.implement({
  fields: (t) => ({
    id: t.exposeID('id', { nullable: false }),
    teamId: t.exposeID('teamId', { nullable: false }),
    title: t.exposeString('title', { nullable: false })
  })
})
const Page = builder.objectRef<{
  journeys: Array<{ id: string; teamId: string; title: string }>
  snapshot: string
  nextCursor: string | null
}>('AgentEligibleJourneyPage')
Page.implement({
  fields: (t) => ({
    journeys: t.field({
      type: [Member],
      nullable: false,
      resolve: (page) => page.journeys
    }),
    snapshot: t.exposeString('snapshot', { nullable: false }),
    nextCursor: t.exposeString('nextCursor')
  })
})

builder.queryField('agentEligibleJourneys', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: Page,
    nullable: false,
    args: {
      connectionKey: t.arg.string({ required: true }),
      cursor: t.arg.string()
    },
    resolve: async (_parent, args, context) => {
      const connectionKey = z.string().length(64).parse(args.connectionKey)
      const secret = process.env.JOURNEYS_MCP_INTERNAL_SECRET
      if (!secret || secret.length < 32)
        throw new GraphQLError('Membership unavailable')
      return prisma.$transaction(
        async (tx) => {
          const profile = await tx.journeyProfile.findUnique({
            where: { userId: context.user.id }
          })
          if (!profile?.acceptedTermsAt) throw new GraphQLError('Access denied')
          // The key binds pagination only. Current human ACLs supply all authority;
          // connection ownership is checked by the personal auth route.
          const page = await discoverJourneys(
            tx,
            {
              tool: 'journeys_list',
              input: listInput.parse({
                cursor: args.cursor ?? undefined,
                limit: 50
              })
            },
            {
              ...dynamicPolicy,
              subject: context.user.id,
              clientId: 'personal-management',
              connectionId: connectionKey,
              grantVersion: 1,
              mode: 'view'
            },
            secret
          )
          if (page.restart)
            throw new GraphQLError(
              'Membership changed. Restart from the first page.',
              {
                extensions: { code: 'REVISION_CONFLICT' }
              }
            )
          return {
            journeys: page.journeys,
            snapshot: page.binding,
            nextCursor: page.hasMore
              ? discoveryCursor(
                  page.binding,
                  page.offset + page.journeys.length,
                  secret
                )
              : null
          }
        },
        { isolationLevel: 'RepeatableRead' }
      )
    }
  })
)
