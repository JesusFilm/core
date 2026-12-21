import { z } from 'zod'

import { authoringFeatures } from './authoringFeature'
import {
  type ReadCredential,
  fingerprint,
  internalSignature,
  sameSecret
} from './readContract'

export { authoringFeature, type AuthoringFeature } from './authoringFeature'

export const authoringTargeting = z
  .object({
    key: z.string().min(1),
    firstName: z.string().optional(),
    email: z.string().optional()
  })
  .strict()
export type AuthoringTargeting = z.infer<typeof authoringTargeting>

export const authoringDecisionWindowMs = 2000
export const authoringPlan = z
  .object({
    contractVersion: z.literal('1'),
    environment: z.enum(['local', 'stage', 'production']),
    journeyId: z.string().min(1).max(200),
    expectedRevision: z.string().regex(/^(0|[1-9]\d{0,19})$/),
    planHash: z.string().length(64),
    features: authoringFeatures.min(1),
    phase: z.enum(['planning', 'commit'])
  })
  .strict()
export type AuthoringPlan = z.infer<typeof authoringPlan>
export const authoringDecision = z
  .object({
    contractVersion: z.literal('1'),
    binding: z.string().length(64),
    issuedAt: z.number().finite(),
    expiresAt: z.number().finite(),
    signature: z.string().length(64)
  })
  .strict()
export type AuthoringDecision = z.infer<typeof authoringDecision>

// The credential fingerprint binds actor, executor, connection, grant, request,
// payload, audience and expiry. Only the authenticated owner supplies the plan.
export function decisionBinding(credential: string, plan: AuthoringPlan) {
  return fingerprint([credential, plan])
}

export function issueAuthoringDecision(
  credential: string,
  plan: AuthoringPlan,
  claims: ReadCredential,
  secret: string
): AuthoringDecision {
  const issuedAt = Date.now()
  const decision = {
    contractVersion: '1' as const,
    binding: decisionBinding(credential, plan),
    issuedAt,
    expiresAt: Math.min(issuedAt + authoringDecisionWindowMs, claims.expiresAt)
  }
  return {
    ...decision,
    signature: internalSignature(credential, JSON.stringify(decision), secret)
  }
}

export function verifyAuthoringDecision(
  value: unknown,
  credential: string,
  plan: AuthoringPlan,
  secret: string
): AuthoringDecision {
  const decision = authoringDecision.parse(value)
  const { signature, ...unsigned } = decision
  const now = Date.now()
  if (
    decision.binding !== decisionBinding(credential, plan) ||
    decision.issuedAt > now ||
    decision.expiresAt <= now ||
    decision.expiresAt - decision.issuedAt > authoringDecisionWindowMs ||
    !sameSecret(
      signature,
      internalSignature(credential, JSON.stringify(unsigned), secret)
    )
  )
    throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  return decision
}
