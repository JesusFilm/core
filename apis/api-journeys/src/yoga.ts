// eslint-disable-next-line import/order -- Must be imported first
import { tracingPlugin } from '@core/yoga/tracer'

import {
  useForwardedJWT,
  useHmacSignatureValidation
} from '@graphql-hive/gateway'
import {
  createInMemoryCache,
  useResponseCache
} from '@graphql-yoga/plugin-response-cache'
import { initContextCache } from '@pothos/core'
import { type Plugin, createYoga, useReadinessCheck } from 'graphql-yoga'
import get from 'lodash/get'

import { prisma } from '@core/prisma/journeys/client'
import { getUserFromPayload } from '@core/yoga/firebaseClient'
import { getInteropContext } from '@core/yoga/interop'

import { env } from './env'
import { logger } from './logger'
import { schema } from './schema'
import { Context } from './schema/authScopes'

export const cache = createInMemoryCache()

const cacheSessions = new WeakMap<object, string | null>()

/**
 * Resolves who is asking before the response cache looks for an answer. The
 * lookup runs before the context is built, so the caller has to come from the
 * params the gateway forwards. The signature covers the query and variables
 * only, so the caller is trusted as far as the gateway is. Mirrors the context types: one session per user, one
 * for interop, and null (shared) for signed-out callers only.
 *
 * Must be listed after the HMAC validation and before the response cache.
 */
const cacheSessionPlugin: Plugin = {
  onParams({ params, request, context }) {
    const user = getUserFromPayload(get(params, 'extensions.jwt.payload'))
    if (user != null) {
      cacheSessions.set(context, `user:${user.id}`)
      return
    }
    const interopContext = getInteropContext({
      interopToken: request.headers.get('interop-token'),
      ipAddress: request.headers.get('x-forwarded-for')
    })
    cacheSessions.set(context, interopContext != null ? 'interop' : null)
  }
}

function getCacheSession(context: object): string | null {
  const session = cacheSessions.get(context)
  if (session === undefined)
    throw new Error('Response cache session was not resolved')
  return session
}

export const yoga = createYoga<
  Record<string, unknown>,
  Context & ReturnType<typeof initContextCache>
>({
  schema,
  logging: logger,
  maskedErrors: process.env.NODE_ENV === 'test' ? false : undefined,
  context: async ({ request, params }) => {
    const payload = get(params, 'extensions.jwt.payload')
    const user = getUserFromPayload(payload, logger)

    if (user != null) {
      const currentRoles =
        (
          await prisma.userRole.findUnique({
            where: { userId: user?.id }
          })
        )?.roles ?? []

      return {
        ...initContextCache(),
        type: 'authenticated',
        user: { ...user, roles: currentRoles },
        currentRoles
      }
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
          secret: env.GATEWAY_HMAC_SECRET
        })
      : {},
    useReadinessCheck({
      endpoint: '/.well-known/apollo/server-health',
      check: async () => {
        await prisma.$queryRaw`SELECT 1`
      }
    }),
    process.env.NODE_ENV !== 'test' ? cacheSessionPlugin : {},
    process.env.NODE_ENV !== 'test'
      ? useResponseCache({
          // Entries are only shared between signed-out callers. Queries that
          // need sign-in also get a TTL below, because a cache hit skips the
          // resolver and with it the access check: a user who loses access
          // would otherwise keep their old answer. yoga.spec.ts fails for a
          // query without one.
          session: (_request, context) => getCacheSession(context),
          cache,
          ttlPerSchemaCoordinate: {
            'Journey.blockTypenames': 0,
            'Query.adminJourney': 0,
            'Query.adminJourneys': 0,
            'Query.customDomain': 0,
            'Query.customDomains': 0,
            // Private per-user data. TTL 0 disables caching entirely for this
            // field: a stale profile caused the terms-and-conditions redirect
            // to be skipped for new users.
            'Query.getJourneyProfile': 0,
            'Query.getUserRole': 0,
            'Query.googleSheetsSyncs': 0,
            // Team-scoped admin reads. The default TTL of Infinity caches the
            // first response indefinitely, keyed on (query, teamId, user). When
            // a fresh user's first read returns an empty list, the cached
            // entry has no TemplateGalleryPage entity IDs in it — so
            // mutation-based invalidation cannot match it, and subsequent
            // creates appear to "disappear" until the cache is manually
            // flushed (NES-1648).
            'Query.templateGalleryPage': 0,
            'Query.templateGalleryPageEmbedPreview': 0,
            'Query.templateGalleryPages': 0,
            // Public renderer. TTL 0 because the response embeds journey-side
            // data (the `templates` list) whose underlying mutations live in
            // the separate api-journeys service. Yoga's entity-ID auto-
            // invalidation only runs for mutations that flow through this
            // server, so journey-side actions (trash, edit, soft-delete)
            // would otherwise leave a stale cached page for up to the TTL.
            // Cached null entries also can't be reached by entity-ID
            // invalidation (no entity to track), which previously made
            // unpublish→republish cycles serve a stale 404. One indexed
            // slug lookup per request is trivial.
            'Query.templateGalleryPageBySlug': 0,
            // Per-user / ACL-scoped reads overridden from api-journeys. These
            // share two hazards under the default Infinity TTL:
            //   1. Stale empty/null lists. When a read returns [] or null, the
            //      cached entry carries no entity IDs, so mutation-based
            //      invalidation can never match it — a subsequent create appears
            //      to "disappear" until the cache is flushed (same class as
            //      NES-1648 above; surfaced for userInvites: inviting an editor
            //      did not show until a full refresh).
            //   2. Skipped access checks. A hit returns before the resolver
            //      runs, so a result would outlive the caller's access to it.
            //      TTL 0 disables caching for these private reads entirely,
            //      which is the only safe option here.
            'Query._entities': 0,
            'Query.adminJourneysReport': 0,
            'Query.block': 0,
            'Query.blocks': 0,
            // Campaign reads. `campaigns` and `campaign` are team-ACL'd and
            // would otherwise cache a fresh team's first empty list forever
            // (hazard 1 above: no entity IDs to invalidate on). `campaignPublic`
            // caches a null for an unknown or unpublished slug that a later
            // publish cannot invalidate; the journeys app's ISR layer already
            // caches the rendered page. `campaignTranslations` is per-team.
            // `campaignStats` gates a draft campaign on the caller, and a cache
            // hit returns before the resolver runs, so a member's read would
            // outlive their access and never refresh; its Redis stats cache
            // already shares the Plausible reads across callers.
            'Query.campaign': 0,
            // The shared-link token that opens a Campaign Report: whatever
            // query carries it, it comes from the resolver's campaign Read.
            'Campaign.plausibleToken': 0,
            'Query.campaignPublic': 0,
            'Query.campaignStats': 0,
            'Query.campaignTranslations': 0,
            'Query.campaigns': 0,
            'Query.hosts': 0,
            'Query.integrationGooglePickerToken': 0,
            'Query.integrations': 0,
            'Query.journey': 0,
            'Query.journeyCollection': 0,
            'Query.journeyCollections': 0,
            'Query.journeyEventsConnection': 0,
            'Query.journeyEventsCount': 0,
            // Returns a Json scalar, so neither this read nor
            // journeySimpleUpdate carries entity IDs that mutation-based
            // invalidation could match: a cached entry would never refresh.
            'Query.journeySimpleGet': 0,
            'Query.journeyTemplateLanguageIds': 0,
            'Query.journeyTheme': 0,
            'Query.journeyVisitorCount': 0,
            'Query.journeyVisitorExport': 0,
            'Query.journeyVisitorsConnection': 0,
            'Query.journeys': 0,
            // Publisher-only read. On a cache hit the response cache returns
            // before execution, so scope auth never runs and a former
            // publisher would keep their result.
            'Query.journeysByVideo': 0,
            'Query.journeysEmailPreference': 0,
            'Query.node': 0,
            'Query.nodes': 0,
            'Query.qrCode': 0,
            'Query.qrCodes': 0,
            'Query.team': 0,
            'Query.teams': 0,
            'Query.userInvites': 0,
            'Query.userTeam': 0,
            'Query.userTeamInvites': 0,
            'Query.userTeams': 0,
            'Query.visitor': 0,
            'Query.visitorsConnection': 0,
            'Query.journeysPlausibleStatsAggregate': 5000,
            'Query.journeysPlausibleStatsBreakdown': 5000,
            'Query.journeysPlausibleStatsRealtimeVisitors': 5000,
            'Query.journeysPlausibleStatsTimeseries': 5000,
            'Query.templateFamilyStatsAggregate': 5000,
            'Query.templateFamilyStatsBreakdown': 5000
          }
        })
      : {}
  ]
})
