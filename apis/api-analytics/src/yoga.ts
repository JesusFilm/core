// eslint-disable-next-line import/order -- Must be imported first
import { tracingPlugin } from '@core/yoga/tracer'

import { useHmacSignatureValidation } from '@graphql-hive/gateway'
import { initContextCache } from '@pothos/core'
import { createYoga, useReadinessCheck } from 'graphql-yoga'

import { prisma } from '@core/prisma/analytics/client'

import { getApiKeyOwner } from './lib/auth'
import { logger } from './logger'
import { schema } from './schema'
import { Context } from './schema/builder'

export const yoga = createYoga<Record<string, unknown>, Context>({
  schema,
  logging: logger,
  context: async ({ request }) => {
    const apiKey = request.headers
      .get('authorization')
      ?.replace(/^Bearer\s/, '')

    const owner = await getApiKeyOwner(apiKey)

    return {
      ...initContextCache(),
      currentUser: owner?.user,
      apiKeyTeamId: owner?.teamId,
      apiKey
    }
  },
  plugins: [
    tracingPlugin,
    process.env.NODE_ENV !== 'test'
      ? useHmacSignatureValidation({
          secret: process.env.GATEWAY_HMAC_SECRET ?? ''
        })
      : {},
    useReadinessCheck({
      endpoint: '/.well-known/apollo/server-health',
      check: async () => {
        // if resolves, respond with 200 OK
        // if throw, respond with 503 Service Unavailable
        await prisma.$queryRaw`SELECT 1`
      }
    })
  ]
})
