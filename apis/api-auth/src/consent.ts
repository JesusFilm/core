import type OidcProvider from 'oidc-provider'
import { errors } from 'oidc-provider'
import { z } from 'zod'

import { IdentityIneligible } from './identity'

export type ConsentRecovery =
  | 'retry'
  | 'sign_in_required'
  | 'verification_required'
  | 'identity_refresh_required'
  | 'interaction_invalid'

export class ConsentFailure extends Error {
  constructor(
    readonly status: number,
    readonly recovery: ConsentRecovery = status === 401
      ? 'sign_in_required'
      : 'interaction_invalid'
  ) {
    super('Request denied')
  }
}

export function consentFailure(error: unknown): {
  status: number
  body: { error: string; recovery: ConsentRecovery }
} {
  let status = 503
  let recovery: ConsentRecovery = 'retry'
  if (error instanceof IdentityIneligible) {
    recovery = error.recovery
    status = recovery === 'verification_required' ? 403 : 401
  } else if (error instanceof errors.SessionNotFound) {
    status = 410
    recovery = 'interaction_invalid'
  } else if (error instanceof ConsentFailure) {
    status = error.status
    recovery = error.recovery
  } else if (error instanceof z.ZodError || error instanceof SyntaxError) {
    status = 400
    recovery = 'interaction_invalid'
  }
  return {
    status,
    body: {
      error: status === 409 ? 'review_again' : 'request_denied',
      recovery
    }
  }
}

export const durations = ['day', 'week', 'month', 'year'] as const
export type Duration = (typeof durations)[number]
export type AccessMode = 'view' | 'edit'

export const journeyScopes = ['journeys:read', 'journeys:edit'] as const
export const supportedScopes = ['openid', 'offline_access', ...journeyScopes]

export function requestedAccessMode(
  mode: AccessMode,
  scope: string
): AccessMode {
  return mode === 'edit' && scope.split(' ').includes('journeys:edit')
    ? 'edit'
    : 'view'
}

// Read the durable grant directly so explicit renewal also works after expiry.
// Encountered scopes include refusals, which must still satisfy provider consent.
export function agentGrantScope(payload: unknown, audience: string): string {
  const namespace = z.object({
    openid: z.object({ scope: z.string().optional() }).optional(),
    resources: z.record(z.string(), z.string()).optional()
  })
  const grant = namespace
    .extend({ rejected: namespace.optional() })
    .parse(payload)
  return [
    ...new Set(
      [
        grant.openid?.scope,
        grant.resources?.[audience],
        grant.rejected?.openid?.scope,
        grant.rejected?.resources?.[audience]
      ]
        .filter((scope): scope is string => Boolean(scope))
        .flatMap((scope) => scope.split(' '))
    )
  ].join(' ')
}

export async function createAgentGrant(
  provider: OidcProvider,
  audience: string,
  userId: string,
  clientId: string,
  mode: AccessMode,
  requestedScope: string
): Promise<string> {
  const requested = [...new Set(requestedScope.split(' ').filter(Boolean))]
  if (requested.some((scope) => !supportedScopes.includes(scope)))
    throw new Error('Unsupported scope')
  const grant = new provider.Grant({ accountId: userId, clientId })
  const approved = requested.filter(
    (scope) => mode === 'edit' || scope !== 'journeys:edit'
  )
  const resourceScope = approved
    .filter((scope) =>
      journeyScopes.some((journeyScope) => journeyScope === scope)
    )
    .join(' ')
  if (resourceScope) grant.addResourceScope(audience, resourceScope)
  if (approved.length) grant.addOIDCScope(approved.join(' '))
  const rejected = requested
    .filter((scope) => !approved.includes(scope))
    .join(' ')
  if (rejected) {
    grant.rejectResourceScope(audience, rejected)
    grant.rejectOIDCScope(rejected)
  }
  return grant.save()
}

export function calculateExpiry(start: Date, duration: string): Date {
  if (!durations.includes(duration as Duration)) {
    throw new Error('Unsupported duration')
  }
  const expiry = new Date(start)
  if (duration === 'day' || duration === 'week') {
    expiry.setUTCDate(expiry.getUTCDate() + (duration === 'day' ? 1 : 7))
    return expiry
  }
  const day = expiry.getUTCDate()
  expiry.setUTCDate(1)
  if (duration === 'month') expiry.setUTCMonth(expiry.getUTCMonth() + 1)
  else expiry.setUTCFullYear(expiry.getUTCFullYear() + 1)
  const lastDay = new Date(expiry)
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0)
  expiry.setUTCDate(Math.min(day, lastDay.getUTCDate()))
  return expiry
}
