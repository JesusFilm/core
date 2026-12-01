import { generateKeyPairSync } from 'node:crypto'
import { Readable } from 'node:stream'

import OidcProvider, { errors } from 'oidc-provider'
import type { MockInstance } from 'vitest'

import { environmentBinding, readConfig } from './config'
import { IdentityIneligible } from './identity'
import { createRuntime } from './runtime'
import { type Database, digest } from './store'

const now = new Date('2026-12-01T00:00:00.000Z')
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const config = readConfig({
  AUTH_ENVIRONMENT: 'local',
  AUTH_ISSUER: 'http://127.0.0.1:14861',
  AUTH_ADMIN_ORIGIN: 'http://127.0.0.1:14261',
  AUTH_AUDIENCE: 'http://127.0.0.1:14761/mcp',
  AUTH_GATEWAY_URL: 'http://127.0.0.1:14061/graphql',
  AUTH_FIREBASE_PROJECT_ID: 'synthetic-consent',
  AUTH_COOKIE_KEYS: 'synthetic-cookie-key-with-at-least-32-characters',
  AUTH_JWKS: JSON.stringify({
    keys: [{ ...privateKey.export({ format: 'jwk' }), kid: 'consent-unit' }]
  }),
  AUTH_INTROSPECTION_CLIENT_ID: 'synthetic-introspection',
  AUTH_INTROSPECTION_CLIENT_SECRET:
    'synthetic-introspection-secret-at-least-32',
  PG_DATABASE_URL_AUTH: 'postgresql://unused:unused@127.0.0.1:5432/unused'
})
const evidence = {
  userId: 'alice',
  authTime: 100,
  createdAt: '1970-01-01T00:00:00.000Z'
}
const identity = { authenticate: vi.fn(), check: vi.fn() }
const eligibility = vi.fn()
const existing = {
  interactionId: 'interaction-a',
  userId: 'alice',
  clientId: 'client-a',
  csrfHash: digest('synthetic-csrf'),
  consumedAt: null,
  generation: 0,
  journeyIds: [],
  validUntil: new Date(now.getTime() + 60000)
}
function databaseFixture() {
  const cleanup = () => ({
    deleteMany: vi.fn().mockResolvedValue({ count: 0 })
  })
  const db = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { unsafe: false, allowed: true, time: now, generation: 0, open: true }
      ]),
    $transaction: vi.fn(),
    authEnvironment: {
      upsert: vi.fn(),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ binding: environmentBinding(config) })
    },
    securityAudit: { ...cleanup(), create: vi.fn() },
    readPermit: cleanup(),
    consentReview: {
      ...cleanup(),
      findUnique: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn()
    },
    agentAccessReview: cleanup(),
    agentRenewalReview: cleanup(),
    oAuthArtifact: cleanup(),
    connectionChange: { findMany: vi.fn().mockResolvedValue([]) },
    authorizationGate: {
      upsert: vi
        .fn()
        .mockResolvedValue({ id: 'account:alice', generation: 0, open: true })
    },
    agentConnection: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn()
    }
  }
  db.$transaction.mockImplementation(
    async (callback: (transaction: Database) => Promise<unknown>) =>
      callback(db as unknown as Database)
  )
  return db
}

// Exercise the production middleware with controlled provider and storage boundaries.
// No listener, database, Firebase service or complete OAuth flow is started.
describe('consent HTTP handler units', () => {
  let db: ReturnType<typeof databaseFixture>
  let runtime: Awaited<ReturnType<typeof createRuntime>>
  let handler: Parameters<OidcProvider['use']>[0]
  let interaction: MockInstance<OidcProvider['interactionDetails']>

  beforeEach(async () => {
    db = databaseFixture()
    identity.authenticate.mockReset().mockResolvedValue(evidence)
    identity.check.mockReset().mockResolvedValue(undefined)
    eligibility
      .mockReset()
      .mockResolvedValue([
        { id: 'draft-a', title: 'Draft A', teamId: 'team-a', canEdit: true }
      ])
    const capture = vi
      .spyOn(OidcProvider.prototype, 'use')
      .mockImplementation(function (this: OidcProvider, middleware) {
        handler = middleware
        return this
      })
    runtime = await createRuntime(config, {
      db: db as unknown as Database,
      identity,
      eligibility
    })
    capture.mockRestore()
    interaction = vi.spyOn(runtime.provider, 'interactionDetails')
    interaction.mockResolvedValue({
      uid: 'interaction-a',
      params: {
        client_id: 'client-a',
        redirect_uri: 'https://client.example/callback'
      }
    } as unknown as Awaited<ReturnType<OidcProvider['interactionDetails']>>)
    vi.spyOn(runtime.provider.Client, 'find').mockResolvedValue({
      clientId: 'client-a',
      clientName: 'Synthetic client'
    } as Awaited<ReturnType<typeof runtime.provider.Client.find>>)
  })

  afterEach(async () => {
    await runtime.close()
    vi.restoreAllMocks()
  })

  async function request(
    step = 'details',
    body: unknown = {},
    origin = config.AUTH_ADMIN_ORIGIN
  ) {
    const headers: Record<string, string> = {
      Origin: origin,
      Authorization: 'Bearer synthetic-evidence'
    }
    const ctx = {
      path: `/interaction/interaction-a/${step}`,
      method: 'POST',
      req: Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
        headers: { host: new URL(config.AUTH_ISSUER).host }
      }),
      res: {},
      state: {},
      status: 200,
      body: undefined as unknown,
      get: (name: string) => headers[name] ?? '',
      set: vi.fn()
    }
    await handler(
      ctx as unknown as Parameters<typeof handler>[0],
      async () => undefined
    )
    return ctx
  }

  it('returns safe retry after a details dependency failure and fresh CSRF on a healthy retry', async () => {
    identity.check.mockRejectedValueOnce(
      new Error('raw provider failure with private data')
    )
    const failed = await request()
    expect(failed.status).toBe(503)
    expect(failed.body).toEqual({ error: 'request_denied', recovery: 'retry' })
    const healthy = await request()
    expect(healthy.status).toBe(200)
    expect(healthy.body).toMatchObject({
      clientId: 'client-a',
      csrf: expect.any(String),
      policy: 'eligible-journeys',
      policyVersion: 1,
      journeys: []
    })
    expect(db.agentConnection.create).not.toHaveBeenCalled()
  })

  it.each(['view', 'edit'])(
    'persists explicit dynamic %s policy with no fixed IDs at fresh approval',
    async (mode) => {
      const csrf = 'synthetic-csrf-10764-at-least-32-characters'
      const policy = { policy: 'eligible-journeys', policyVersion: 1 }
      interaction.mockResolvedValue({
        uid: 'interaction-a',
        params: {
          client_id: 'client-a',
          redirect_uri: 'https://client.example/callback',
          scope: 'journeys:read journeys:edit'
        }
      } as never)
      const currentReview = {
        ...existing,
        ...policy,
        csrfHash: digest(csrf),
        mode,
        duration: 'week',
        approvedAt: now,
        expiresAt: new Date(now.getTime() + 604800000),
        connectionId: null
      }
      db.consentReview.findUnique.mockResolvedValue(currentReview as never)
      db.consentReview.findUniqueOrThrow.mockResolvedValue(currentReview)
      db.consentReview.updateMany.mockResolvedValue({ count: 1 } as never)
      const reviewed = await request('review', {
        csrf,
        ...policy,
        mode,
        duration: 'week',
        journeyIds: []
      })
      expect(reviewed.status).toBe(200)
      expect(db.consentReview.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ ...policy, mode, journeyIds: [] })
        })
      )
      const reviewToken = (reviewed.body as { reviewToken: string }).reviewToken
      db.consentReview.findUnique.mockResolvedValue({
        ...currentReview,
        reviewHash: digest(reviewToken)
      } as never)
      vi.spyOn(runtime.provider.Grant.prototype, 'save').mockResolvedValue(
        'new-dynamic-grant'
      )
      vi.spyOn(runtime.provider, 'interactionResult').mockResolvedValue(
        `${config.AUTH_ISSUER}/auth/interaction-a`
      )
      const approved = await request('decision', {
        csrf,
        reviewToken,
        decision: 'approve'
      })
      expect(approved.status).toBe(200)
      expect(db.agentConnection.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          ...policy,
          mode,
          journeyIds: [],
          grantId: 'new-dynamic-grant'
        })
      })
      expect(eligibility).toHaveBeenCalledWith('synthetic-evidence', 'alice', true)
    }
  )

  it.each([
    { policy: 'fixed-journeys', policyVersion: 1, journeyIds: [] },
    { policy: 'eligible-journeys', policyVersion: 2, journeyIds: [] },
    { policy: 'eligible-journeys', policyVersion: 1, journeyIds: ['foreign'] }
  ])('rejects an incompatible or fixed selection: %j', async (selection) => {
    const csrf = 'synthetic-csrf-10764-at-least-32-characters'
    db.consentReview.findUnique.mockResolvedValue({
      ...existing,
      csrfHash: digest(csrf)
    } as never)
    const response = await request('review', {
      csrf,
      ...selection,
      mode: 'view',
      duration: 'week'
    })
    expect(response.status).toBe(400)
    expect(db.agentConnection.create).not.toHaveBeenCalled()
  })

  it.each([
    'identity_refresh_required',
    'sign_in_required',
    'verification_required'
  ] as const)(
    'returns %s without writing consent or granting access',
    async (recovery) => {
      identity.authenticate.mockRejectedValue(
        new IdentityIneligible('raw Firebase message', recovery)
      )
      const result = await request()
      expect(result.status).toBe(
        recovery === 'verification_required' ? 403 : 401
      )
      expect(result.body).toEqual({ error: 'request_denied', recovery })
      expect(db.consentReview.upsert).not.toHaveBeenCalled()
      expect(db.agentConnection.create).not.toHaveBeenCalled()
    }
  )

  it('requires a restart for an expired interaction', async () => {
    interaction.mockRejectedValue(
      new errors.SessionNotFound('raw cookie information')
    )
    expect(await request()).toMatchObject({
      status: 410,
      body: { recovery: 'interaction_invalid' }
    })
    expect(identity.authenticate).not.toHaveBeenCalled()
  })

  it.each([
    { consumedAt: now },
    { userId: 'bob' },
    { clientId: 'other-client' }
  ])('rejects consumed or mismatched review bindings', async (changed) => {
    db.consentReview.findUnique.mockResolvedValue({ ...existing, ...changed })
    expect(await request()).toMatchObject({
      status: 409,
      body: { recovery: 'interaction_invalid' }
    })
    expect(db.consentReview.upsert).not.toHaveBeenCalled()
  })

  it('preserves origin and CSRF rejection', async () => {
    expect(
      await request('details', {}, 'https://untrusted.example')
    ).toMatchObject({ status: 403, body: { error: 'invalid_origin' } })
    expect(identity.authenticate).not.toHaveBeenCalled()
    db.consentReview.findUnique.mockResolvedValue(existing)
    expect(await request('review', { csrf: 'altered' })).toMatchObject({
      status: 403,
      body: { recovery: 'interaction_invalid' }
    })
    expect(eligibility).not.toHaveBeenCalled()
  })
})
