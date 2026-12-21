import { cert, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { z } from 'zod'

import type { AuthoringTargeting } from '@core/yoga/mcp/authoringContract'

import type { AuthConfig } from './config'
import type { IdentityEvidence } from './store'

export class IdentityIneligible extends Error {
  constructor(
    message: string,
    readonly recovery:
      | 'sign_in_required'
      | 'verification_required'
      | 'identity_refresh_required' = 'sign_in_required'
  ) {
    super(message)
  }
}

export interface Identity {
  authenticate(token: string): Promise<IdentityEvidence>
  check(evidence: IdentityEvidence): Promise<AuthoringTargeting | void>
}

export function firebaseIdentity(
  config: Pick<AuthConfig, 'AUTH_FIREBASE_PROJECT_ID'>
): Identity {
  const credentials = z
    .object({
      project_id: z.string(),
      client_email: z.string(),
      private_key: z.string()
    })
    .parse(JSON.parse(process.env.GOOGLE_APPLICATION_JSON ?? 'null'))
  if (credentials.project_id !== config.AUTH_FIREBASE_PROJECT_ID)
    throw new Error('Firebase environment mismatch')
  const app = initializeApp(
    {
      credential: cert({
        projectId: credentials.project_id,
        clientEmail: credentials.client_email,
        privateKey: credentials.private_key
      })
    },
    'journeys-users-authorization'
  )
  const auth = getAuth(app)
  async function check(
    evidence: IdentityEvidence
  ): Promise<AuthoringTargeting> {
    const user = await auth.getUser(evidence.userId).catch((error: unknown) => {
      if (
        z.object({ code: z.literal('auth/user-not-found') }).safeParse(error)
          .success
      )
        throw new IdentityIneligible('Identity ineligible')
      throw error
    })
    const revokedAfter =
      Date.parse(user.tokensValidAfterTime ?? user.metadata.creationTime) / 1000
    if (
      user.uid !== evidence.userId ||
      user.disabled ||
      !user.email ||
      user.metadata.creationTime !== evidence.createdAt ||
      evidence.authTime < revokedAfter
    ) {
      throw new IdentityIneligible('Identity ineligible')
    }
    if (!user.emailVerified)
      throw new IdentityIneligible(
        'Identity ineligible',
        'verification_required'
      )
    return {
      key: user.uid,
      firstName: user.displayName,
      email: user.email
    }
  }
  return {
    async authenticate(token) {
      const decoded = await auth
        .verifyIdToken(token, true)
        .catch((error: unknown) => {
          const result = z.object({ code: z.string() }).safeParse(error)
          if (
            result.success &&
            [
              'auth/id-token-expired',
              'auth/id-token-revoked',
              'auth/invalid-id-token',
              'auth/argument-error',
              'auth/user-disabled',
              'auth/user-not-found'
            ].includes(result.data.code)
          )
            throw new IdentityIneligible('Identity ineligible')
          throw error
        })
      if (
        decoded.aud !== config.AUTH_FIREBASE_PROJECT_ID ||
        decoded.firebase.sign_in_provider === 'anonymous'
      )
        throw new IdentityIneligible('Identity ineligible')
      const user = await auth.getUser(decoded.uid).catch((error: unknown) => {
        if (
          z.object({ code: z.literal('auth/user-not-found') }).safeParse(error)
            .success
        )
          throw new IdentityIneligible('Identity ineligible')
        throw error
      })
      const evidence = {
        userId: decoded.uid,
        authTime: decoded.auth_time,
        createdAt: user.metadata.creationTime
      }
      await check(evidence)
      if (!decoded.email_verified)
        throw new IdentityIneligible(
          'Identity ineligible',
          'identity_refresh_required'
        )
      return evidence
    },
    check
  }
}

const responseSchema = z.object({
  errors: z.array(z.unknown()).optional(),
  data: z
    .object({
      getJourneyProfile: z
        .object({ userId: z.string(), acceptedTermsAt: z.string().nullable() })
        .nullable(),
      adminJourneys: z
        .array(
          z.object({
            id: z.string(),
            title: z.string(),
            status: z.enum(['draft', 'published']),
            deletedAt: z.string().nullable(),
            template: z.boolean().nullable(),
            team: z.object({ id: z.string() })
          })
        )
        .max(5000)
    })
    .optional()
})

const profileResponseSchema = responseSchema.extend({
  data: responseSchema.shape.data
    .unwrap()
    .omit({ adminJourneys: true })
    .optional()
})

export interface EligibleJourney {
  id: string
  teamId: string
  title: string
  canEdit: boolean
}
export type ReadEligibility = (
  token: string,
  userId: string,
  profileOnly?: boolean
) => Promise<EligibleJourney[]>

export const membershipPage = z.object({
  journeys: z
    .array(
      z.object({
        id: z.string(),
        teamId: z.string(),
        title: z.string()
      })
    )
    .max(50),
  snapshot: z.string().length(64),
  nextCursor: z.string().max(4096).nullable()
})
export type ReadMembership = (
  token: string,
  connectionKey: string,
  cursor?: string
) => Promise<z.infer<typeof membershipPage>>

export function gatewayMembership(config: AuthConfig): ReadMembership {
  return async (token, connectionKey, cursor) => {
    const result = z
      .object({
        errors: z.array(z.unknown()).optional(),
        data: z.object({ agentEligibleJourneys: membershipPage }).optional()
      })
      .parse(
        await gatewayJson(config, token, {
          query: `query AgentMembership($connectionKey: String!, $cursor: String) {
        agentEligibleJourneys(connectionKey: $connectionKey, cursor: $cursor) {
          journeys { id teamId title } snapshot nextCursor
        }
      }`,
          variables: { connectionKey, cursor }
        })
      )
    if (result.errors?.length || !result.data)
      throw new Error('Membership unavailable')
    return result.data.agentEligibleJourneys
  }
}

async function gatewayJson(
  config: AuthConfig,
  token: string,
  body: unknown
): Promise<unknown> {
  const response = await fetch(config.AUTH_GATEWAY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `JWT ${token}`
    },
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
    body: JSON.stringify(body)
  })
  if (!response.ok || !response.body) throw new Error('Eligibility unavailable')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 1048576) throw new Error('Eligibility exceeds limit')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new Error('Eligibility unavailable')
  }
}

export function gatewayEligibility(config: AuthConfig): ReadEligibility {
  return async (token, userId, profileOnly = false) => {
    const response = await gatewayJson(config, token, {
      query: profileOnly
        ? `query AgentConsentProfile { getJourneyProfile { userId acceptedTermsAt } }`
        : `query AgentConsentEligibility {
        getJourneyProfile { userId acceptedTermsAt }
        adminJourneys(allAccessible: true, template: false, status: [draft, published]) {
          id title status template deletedAt team { id }
        }
      }`
    })
    let result:
      | z.infer<typeof responseSchema>
      | z.infer<typeof profileResponseSchema>
    try {
      result = (profileOnly ? profileResponseSchema : responseSchema).parse(
        response
      )
    } catch {
      throw new Error('Eligibility unavailable')
    }
    if (
      result.errors?.length ||
      !result.data?.getJourneyProfile?.acceptedTermsAt ||
      result.data.getJourneyProfile.userId !== userId
    )
      throw new Error('Terms not accepted')
    if (profileOnly || !('adminJourneys' in result.data)) return []
    // For ordinary journeys the owning ACL gives the same roles Read and Update.
    // Current ordinary lifecycle eligibility is rechecked by the journey owner.
    return responseSchema.shape.data
      .unwrap()
      .shape.adminJourneys.parse(result.data.adminJourneys)
      .filter((journey) => !journey.deletedAt && !journey.template)
      .map((journey) => ({
        id: journey.id,
        teamId: journey.team.id,
        title: journey.title,
        canEdit: ['draft', 'published'].includes(journey.status)
      }))
  }
}
