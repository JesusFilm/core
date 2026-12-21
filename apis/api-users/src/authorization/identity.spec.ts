import type { AuthConfig } from './config'
import { consentFailure } from './consent'
import {
  IdentityIneligible,
  firebaseIdentity,
  gatewayEligibility,
  gatewayMembership
} from './identity'

const controlled = vi.hoisted(() => ({
  getUser: vi.fn(),
  verifyIdToken: vi.fn()
}))
vi.mock('firebase-admin/app', () => ({ cert: vi.fn(), initializeApp: vi.fn() }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => controlled }))

describe('fresh external account eligibility', () => {
  const evidence = {
    userId: 'alice',
    authTime: 100,
    createdAt: '1970-01-01T00:00:00.000Z'
  }
  const account = {
    uid: 'alice',
    disabled: false,
    email: 'synthetic@example.com',
    emailVerified: true,
    metadata: { creationTime: evidence.createdAt },
    tokensValidAfterTime: '1970-01-01T00:00:00.000Z'
  }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv(
      'GOOGLE_APPLICATION_JSON',
      JSON.stringify({
        project_id: 'controlled',
        client_email: 'local@example.com',
        private_key: 'controlled-key'
      })
    )
    controlled.getUser.mockResolvedValue(account)
  })

  afterEach(() => vi.unstubAllEnvs())

  it.each([
    { uid: 'another-user' },
    { disabled: true },
    { emailVerified: false },
    { email: undefined },
    { metadata: { creationTime: '2026-01-01T00:00:00.000Z' } },
    { tokensValidAfterTime: '1970-01-01T00:01:41.000Z' }
  ])(
    'denies new authority after external eligibility changes',
    async (changed) => {
      const identity = firebaseIdentity({
        AUTH_FIREBASE_PROJECT_ID: 'controlled'
      })
      await identity.check(evidence)
      controlled.getUser.mockResolvedValue({ ...account, ...changed })
      await expect(identity.check(evidence)).rejects.toThrow(IdentityIneligible)
      expect(controlled.getUser).toHaveBeenCalledTimes(2)
      expect(controlled.getUser).toHaveBeenLastCalledWith('alice')
    }
  )

  it('returns minimal targeting from the single verified Firebase lookup', async () => {
    const identity = firebaseIdentity({
      AUTH_FIREBASE_PROJECT_ID: 'controlled'
    })
    controlled.getUser.mockResolvedValue({
      ...account,
      displayName: 'Private Alice',
      photoURL: 'private-photo'
    })
    expect(await identity.check(evidence)).toEqual({
      key: 'alice',
      firstName: 'Private Alice',
      email: 'synthetic@example.com'
    })
    expect(controlled.getUser).toHaveBeenCalledExactlyOnceWith('alice')
    controlled.getUser.mockResolvedValue(account)
    expect(await identity.check(evidence)).toEqual({
      key: 'alice',
      email: 'synthetic@example.com'
    })
  })

  it('fails closed on unavailable Firebase without reusing a prior allow', async () => {
    const identity = firebaseIdentity({
      AUTH_FIREBASE_PROJECT_ID: 'controlled'
    })
    await identity.check(evidence)
    controlled.getUser.mockRejectedValue(
      new Error('controlled provider outage')
    )
    await expect(identity.check(evidence)).rejects.toThrow(
      'controlled provider outage'
    )
  })

  it('classifies a deleted Firebase user as known identity ineligibility', async () => {
    const identity = firebaseIdentity({
      AUTH_FIREBASE_PROJECT_ID: 'controlled'
    })
    controlled.getUser.mockRejectedValue(
      Object.assign(new Error('raw provider error'), {
        code: 'auth/user-not-found'
      })
    )
    await expect(identity.check(evidence)).rejects.toThrow(IdentityIneligible)
    await expect(identity.check(evidence)).rejects.toThrow(
      'Identity ineligible'
    )
  })

  it.each([
    { aud: 'another-project' },
    { firebase: { sign_in_provider: 'anonymous' } }
  ])(
    'rejects ineligible sign-in evidence before reading the account',
    async (changed) => {
      const identity = firebaseIdentity({
        AUTH_FIREBASE_PROJECT_ID: 'controlled'
      })
      controlled.verifyIdToken.mockResolvedValue({
        uid: 'alice',
        aud: 'controlled',
        email_verified: true,
        auth_time: 100,
        firebase: { sign_in_provider: 'password' },
        ...changed
      })
      await expect(identity.authenticate('controlled-token')).rejects.toThrow(
        IdentityIneligible
      )
      expect(controlled.getUser).not.toHaveBeenCalled()
    }
  )

  it('offers refresh only for stale verification evidence with a currently eligible account', async () => {
    const identity = firebaseIdentity({
      AUTH_FIREBASE_PROJECT_ID: 'controlled'
    })
    controlled.verifyIdToken.mockResolvedValue({
      uid: 'alice',
      aud: 'controlled',
      email_verified: false,
      auth_time: 100,
      firebase: { sign_in_provider: 'password' }
    })
    await expect(identity.authenticate('stale')).rejects.toMatchObject({
      recovery: 'identity_refresh_required'
    })
    controlled.getUser.mockResolvedValue({ ...account, emailVerified: false })
    await expect(identity.authenticate('unverified')).rejects.toMatchObject({
      recovery: 'verification_required'
    })
    controlled.getUser.mockResolvedValue({ ...account, disabled: true })
    await expect(identity.authenticate('disabled')).rejects.toMatchObject({
      recovery: 'sign_in_required'
    })
  })

  it.each([
    'auth/id-token-expired',
    'auth/id-token-revoked',
    'auth/invalid-id-token',
    'auth/user-disabled',
    'auth/user-not-found'
  ])(
    'requires sign-in for %s without making stale evidence eligible',
    async (code) => {
      const identity = firebaseIdentity({
        AUTH_FIREBASE_PROJECT_ID: 'controlled'
      })
      controlled.verifyIdToken.mockRejectedValue(
        Object.assign(new Error('private Firebase message'), { code })
      )
      await expect(identity.authenticate('invalid')).rejects.toMatchObject({
        recovery: 'sign_in_required',
        message: 'Identity ineligible'
      })
      expect(controlled.getUser).not.toHaveBeenCalled()
    }
  )

  it.each([
    { disabled: true },
    { tokensValidAfterTime: '1970-01-01T00:01:41.000Z' },
    { email: undefined }
  ])(
    'does not refresh stale claims when the current account is ineligible',
    async (changed) => {
      const identity = firebaseIdentity({
        AUTH_FIREBASE_PROJECT_ID: 'controlled'
      })
      controlled.verifyIdToken.mockResolvedValue({
        uid: 'alice',
        aud: 'controlled',
        email_verified: false,
        auth_time: 100,
        firebase: { sign_in_provider: 'password' }
      })
      controlled.getUser.mockResolvedValue({ ...account, ...changed })
      await expect(
        identity.authenticate('stale-ineligible')
      ).rejects.toMatchObject({ recovery: 'sign_in_required' })
    }
  )

  it('does not offer refresh when a stale token belongs to a deleted account or the provider is unavailable', async () => {
    const identity = firebaseIdentity({
      AUTH_FIREBASE_PROJECT_ID: 'controlled'
    })
    controlled.verifyIdToken.mockResolvedValue({
      uid: 'alice',
      aud: 'controlled',
      email_verified: false,
      auth_time: 100,
      firebase: { sign_in_provider: 'password' }
    })
    controlled.getUser.mockRejectedValue(
      Object.assign(new Error('raw deleted account'), {
        code: 'auth/user-not-found'
      })
    )
    await expect(identity.authenticate('deleted')).rejects.toMatchObject({
      recovery: 'sign_in_required'
    })
    controlled.getUser.mockRejectedValue(new Error('controlled outage'))
    await expect(identity.authenticate('unavailable')).rejects.toThrow(
      'controlled outage'
    )
  })

  it('binds authentication to verified non-anonymous sign-in and current revocation state', async () => {
    const identity = firebaseIdentity({
      AUTH_FIREBASE_PROJECT_ID: 'controlled'
    })
    controlled.verifyIdToken.mockResolvedValue({
      uid: 'alice',
      aud: 'controlled',
      email_verified: true,
      auth_time: 100,
      firebase: { sign_in_provider: 'password' }
    })
    expect(await identity.authenticate('controlled-token')).toEqual(evidence)
    expect(controlled.verifyIdToken).toHaveBeenCalledWith(
      'controlled-token',
      true
    )
    controlled.getUser.mockResolvedValue({
      ...account,
      tokensValidAfterTime: '1970-01-01T00:01:41.000Z'
    })
    await expect(identity.authenticate('controlled-token')).rejects.toThrow(
      'Identity ineligible'
    )
  })
})

describe('consent eligibility dependencies', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('checks the current profile for dynamic consent without enumerating journeys', async () => {
    const request = vi.fn(async (_url: string, _options: { body: string }) =>
      Response.json({
        data: {
          getJourneyProfile: { userId: 'alice', acceptedTermsAt: '2026-12-01' }
        }
      })
    )
    vi.stubGlobal('fetch', request)
    const eligibility = gatewayEligibility({
      AUTH_GATEWAY_URL: 'https://gateway.example/graphql'
    } as AuthConfig)
    expect(await eligibility('synthetic-token', 'alice', true)).toEqual([])
    expect(JSON.parse(request.mock.calls[0][1].body).query).not.toContain(
      'adminJourneys'
    )
  })

  it.each([
    { userId: 'bob', acceptedTermsAt: '2026-12-01' },
    { userId: 'alice', acceptedTermsAt: null },
    null
  ])(
    'denies dynamic consent with an ineligible current profile: %j',
    async (profile) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({ data: { getJourneyProfile: profile } })
        )
      )
      const eligibility = gatewayEligibility({
        AUTH_GATEWAY_URL: 'https://gateway.example/graphql'
      } as AuthConfig)
      await expect(
        eligibility('synthetic-token', 'alice', true)
      ).rejects.toThrow('Terms not accepted')
    }
  )

  it.each([
    'invalid json',
    JSON.stringify({ data: { adminJourneys: 'invalid' } })
  ])('keeps malformed upstream responses retryable', async (body) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body))
    )
    const eligibility = gatewayEligibility({
      AUTH_GATEWAY_URL: 'https://gateway.example/graphql'
    } as AuthConfig)
    const result = await eligibility('synthetic-token', 'alice').catch(
      consentFailure
    )
    expect(result).toEqual({
      status: 503,
      body: { error: 'request_denied', recovery: 'retry' }
    })
  })

  it('requests a bounded membership page with the verified human token and bound cursor', async () => {
    const page = {
      journeys: [{ id: 'enabled', teamId: 'team', title: 'Current title' }],
      nextCursor: 'signed-next',
      snapshot: 'a'.repeat(64)
    }
    const request = vi.fn(async () =>
      Response.json({ data: { agentEligibleJourneys: page } })
    )
    vi.stubGlobal('fetch', request)
    const read = gatewayMembership({
      AUTH_GATEWAY_URL: 'https://gateway.example/graphql'
    } as AuthConfig)
    expect(await read('human-token', 'b'.repeat(64), 'signed-current')).toEqual(
      page
    )
    expect(request).toHaveBeenCalledWith(
      'https://gateway.example/graphql',
      expect.objectContaining({
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'JWT human-token'
        },
        body: expect.stringContaining('signed-current')
      })
    )
  })

  it.each([
    {
      data: {
        agentEligibleJourneys: {
          journeys: [],
          snapshot: 'a'.repeat(64),
          nextCursor: null
        }
      },
      errors: [{ message: 'REVISION_CONFLICT' }]
    },
    { data: { agentEligibleJourneys: { journeys: [], nextCursor: null } } },
    {
      data: {
        agentEligibleJourneys: {
          journeys: Array.from({ length: 51 }, () => ({
            id: 'a',
            teamId: 'team',
            title: 'Private'
          })),
          snapshot: 'a'.repeat(64),
          nextCursor: null
        }
      }
    }
  ])(
    'rejects unavailable, changed or oversized membership pages',
    async (response) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json(response))
      )
      const read = gatewayMembership({
        AUTH_GATEWAY_URL: 'https://gateway.example/graphql'
      } as AuthConfig)
      await expect(read('human-token', 'b'.repeat(64))).rejects.toThrow()
    }
  )
})
