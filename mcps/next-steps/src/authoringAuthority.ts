import type { Logger } from 'pino'

import { isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import {
  authoringPlan,
  issueAuthoringDecision
} from '@core/yoga/mcp/authoringContract'
import {
  type ReadTrust,
  boundedJson,
  internalSignature,
  sameSecret,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import type { AuthoringFeatures } from './authoringFeatures'

export interface AuthoringConfig extends ReadTrust {
  internalSecret: string
  sdkKey?: string
  internalUrl?: string
}

/** Private owning-service route. Neither an OAuth token nor a caller UID works. */
export function createAuthoringAuthority(
  config: AuthoringConfig,
  features: AuthoringFeatures,
  logger?: Pick<Logger, 'info'>
) {
  return async (request: Request): Promise<Response> => {
    const startedAt = Date.now()
    let gatedPhase: 'planning' | 'commit' | undefined
    let outcome = 'denied'
    try {
      if (
        request.method !== 'POST' ||
        request.headers.has('authorization') ||
        request.headers.has('interop-token')
      )
        throw new Error('Access denied')
      const credential = request.headers.get('x-mcp-context') ?? ''
      const claims = verifyReadCredential(credential, config)
      const plan = authoringPlan.parse(
        await boundedJson(new Response(request.body), 4096)
      )
      gatedPhase = plan.phase
      if (
        !sameSecret(
          request.headers.get('x-mcp-signature') ?? '',
          internalSignature(
            credential,
            JSON.stringify(plan),
            config.internalSecret
          )
        ) ||
        plan.environment !== config.environment ||
        !isDynamicPolicy(claims) ||
        claims.mode !== 'edit' ||
        claims.scope !== 'journeys:edit' ||
        !claims.journeyIds.includes(plan.journeyId)
      )
        throw new Error('Access denied')
      const available = await features.evaluate(claims.subject)
      if (
        claims.expiresAt <= Date.now() ||
        plan.features.some((feature) => !available.includes(feature))
      )
        throw new Error('Access denied')
      const response = Response.json(
        issueAuthoringDecision(credential, plan, claims, config.internalSecret),
        { headers: { 'Cache-Control': 'no-store' } }
      )
      outcome = 'permitted'
      return response
    } catch {
      return Response.json(
        { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      )
    } finally {
      if (gatedPhase)
        logger?.info({
          event: 'authoring_gated_save',
          phase: gatedPhase,
          outcome,
          durationMs: Date.now() - startedAt
        })
    }
  }
}
