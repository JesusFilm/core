import OidcProvider, { errors } from 'oidc-provider'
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

export async function createAgentGrant(
  provider: OidcProvider,
  audience: string,
  userId: string,
  clientId: string,
  mode: AccessMode
): Promise<string> {
  const grant = new provider.Grant({ accountId: userId, clientId })
  grant.addResourceScope(
    audience,
    mode === 'edit' ? 'journeys:read journeys:edit' : 'journeys:read'
  )
  if (mode === 'view') grant.rejectResourceScope(audience, 'journeys:edit')
  grant.addOIDCScope('offline_access')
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
