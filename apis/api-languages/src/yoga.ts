// eslint-disable-next-line import/order -- Must be imported first
import { tracingPlugin } from '@core/yoga/tracer'

import {
  useForwardedJWT,
  useHmacSignatureValidation
} from '@graphql-hive/gateway'
import {
  type Cache,
  createInMemoryCache,
  useResponseCache
} from '@graphql-yoga/plugin-response-cache'
import { initContextCache } from '@pothos/core'
import { createYoga, useReadinessCheck } from 'graphql-yoga'
import get from 'lodash/get'

import { prisma } from '@core/prisma/languages/client'
import { getUserFromPayload } from '@core/yoga/firebaseClient'
import { getInteropContext } from '@core/yoga/interop'

import {
  DEFAULT_RESPONSE_CACHE_TTL_MS,
  createRedisResponseCache,
  createResponseCacheRedis
} from './lib/responseCache'
import { logger } from './logger'
import { schema } from './schema'
import type { Context } from './schema/builder'

// Redis, so cached responses survive task replacements and deploys and are
// shared across tasks. Tests stay in memory and never touch Redis.
export const cache: Cache =
  process.env.NODE_ENV === 'test'
    ? createInMemoryCache()
    : createRedisResponseCache({
        redis: createResponseCacheRedis(logger),
        logger
      })

export const yoga = createYoga<
  Record<string, unknown>,
  Context & ReturnType<typeof initContextCache>
>({
  schema,
  logging: logger,
  context: async ({ request, params }) => {
    const payload = get(params, 'extensions.jwt.payload')
    const authHeader = request.headers.get('authorization')

    // Only attempt to get user if there's actual auth data
    const user =
      payload != null || authHeader != null
        ? getUserFromPayload(payload, logger)
        : null

    if (user != null)
      return {
        ...initContextCache(),
        type: 'authenticated',
        user,
        currentRoles: await prisma.userLanguageRole
          .findUnique({
            where: { userId: user.id }
          })
          .then((data) => data?.roles ?? [])
          .catch((error) => {
            logger.error('Error fetching user roles', { error })
            return []
          })
      }

    const interopToken = request.headers.get('interop-token')
    const ipAddress = request.headers.get('x-forwarded-for')
    const interopContext = getInteropContext({ interopToken, ipAddress })
    if (interopContext != null)
      return {
        ...initContextCache(),
        type: 'interop',
        ...interopContext
      }

    return {
      ...initContextCache(),
      type: 'public'
    }
  },
  plugins: [
    tracingPlugin,
    useForwardedJWT({}),
    process.env.NODE_ENV !== 'test'
      ? useHmacSignatureValidation({
          secret: process.env.GATEWAY_HMAC_SECRET ?? ''
        })
      : {},
    useReadinessCheck({
      endpoint: '/.well-known/apollo/server-health',
      check: async () => {
        await prisma.$queryRaw`SELECT 1`
      }
    }),
    process.env.NODE_ENV !== 'test'
      ? useResponseCache({
          session: (request) =>
            get(request, '_json.extensions.jwt.payload.user_id') ??
            request.headers.get('interop-token') ??
            null,
          cache,
          // Bounds staleness from writes that bypass this API's mutations
          // (api-media setting hasVideos, the WESS import), which never
          // invalidate. The in-memory cache had no TTL and only emptied when
          // the task restarted.
          ttl: DEFAULT_RESPONSE_CACHE_TTL_MS,
          scopePerSchemaCoordinate: {
            User: 'PRIVATE'
          },
          ttlPerSchemaCoordinate: {
            'Query.getMyLanguage': 0,
            'Query.getLanguage': 0
          },
          ttlPerType: {
            User: 1000
          }
        })
      : {}
  ]
})
