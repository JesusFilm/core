import { generateKeyPairSync } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { type IncomingMessage, Server, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { Readable } from 'node:stream'

import OidcProvider, {
  type Client,
  type RefreshToken,
  errors
} from 'oidc-provider'
import type { MockInstance } from 'vitest'

import type { UserAIAgent } from '@core/prisma/users/authorizationClient'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import { createAuthorization } from './authorization'
import { environmentBinding, readConfig } from './config'
import { createAgentGrant } from './consent'
import { IdentityIneligible } from './identity'
import { createMetadataFetcher } from './metadataFetch'
import { retireAccount } from './permissions'
import { requestGateSnapshots } from './store'
import { type Database, adapterFactory, digest } from './store'

vi.mock('./metadataFetch', { spy: true })
vi.mock('./permissions', { spy: true })

// Run the pinned provider's scope filter with controlled context and client data.
const scopeFilterPath = createRequire(import.meta.url).resolve(
  'oidc-provider/lib/actions/authorization/scopes.js'
)
const { checkScope } = (await import(
  /* webpackChunkName: "oidc-scope-filter" */ scopeFilterPath
)) as {
  checkScope: (ctx: unknown, next: () => Promise<void>) => Promise<void>
}
const requestParametersPath = createRequire(import.meta.url).resolve(
  'oidc-provider/lib/actions/authorization/request_parameters.js'
)
const { checkPrompt } = (await import(
  /* webpackChunkName: "oidc-request-parameters" */ requestParametersPath
)) as {
  checkPrompt: (ctx: unknown, next: () => Promise<void>) => Promise<void>
}
const refreshHandlerPath = createRequire(import.meta.url).resolve(
  'oidc-provider/lib/actions/grants/refresh_token.js'
)
const { handler: refreshTokenHandler } = (await import(
  /* webpackChunkName: "oidc-refresh-handler" */ refreshHandlerPath
)) as {
  handler: (
    provider: OidcProvider,
    helpers: Record<string, unknown>,
    ctx: unknown
  ) => Promise<void>
}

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
  PG_DATABASE_URL_USERS_AUTH: 'postgresql://unused:unused@127.0.0.1:5432/unused'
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
    $queryRaw: vi.fn().mockResolvedValue([
      {
        id: 'profile-alice',
        unsafe: false,
        allowed: true,
        time: now,
        generation: 0,
        open: true
      }
    ]),
    $transaction: vi.fn(),
    $disconnect: vi.fn(),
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
    oAuthArtifact: { ...cleanup(), findFirst: vi.fn(), upsert: vi.fn() },
    connectionChange: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null)
    },
    authorizationGate: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi
        .fn()
        .mockResolvedValue({ id: 'account:alice', generation: 0, open: true })
    },
    userAIAgent: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    }
  }
  db.$transaction.mockImplementation(
    async (callback: (transaction: Database) => Promise<unknown>) =>
      callback(db as unknown as Database) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  )
  return db
}

// Exercise the production middleware with controlled provider and storage boundaries.
// No listener, database, Firebase service or complete OAuth flow is started.
describe('consent HTTP handler units', () => {
  let db: ReturnType<typeof databaseFixture>
  let runtime: ReturnType<typeof createAuthorization>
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
    runtime = createAuthorization(config, {
      db: db as unknown as Database, // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      identity,
      eligibility
    })
    await runtime.start()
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
    await runtime.stop()
    vi.restoreAllMocks()
  })

  async function request(
    step = 'details',
    body: unknown = {},
    origin = config.AUTH_ADMIN_ORIGIN,
    path = `/interaction/interaction-a/${step}`,
    next: (ctx: Parameters<typeof handler>[0]) => Promise<void> = async () =>
      undefined
  ) {
    const headers: Record<string, string> = {
      Origin: origin,
      Authorization: 'Bearer synthetic-evidence'
    }
    const ctx = {
      path,
      method: 'POST',
      req: Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
        headers: { host: new URL(config.AUTH_ISSUER).host }
      }),
      res: {},
      cookies: { get: vi.fn(), set: vi.fn() },
      state: {},
      status: 200,
      body: undefined as unknown,
      get: (name: string) => headers[name] ?? '',
      set: vi.fn()
    }
    await handler(ctx as unknown as Parameters<typeof handler>[0], () =>
      next(ctx as unknown as Parameters<typeof handler>[0])
    )
    return ctx
  }

  it.each([true, false])(
    'returns the read-only active-edit response %s without a management cookie',
    async (active) => {
      db.userAIAgent.findMany.mockResolvedValue(
        active ? [{ id: 'edit-connection', journeyIds: [] }] : []
      )
      const result = await request(
        '',
        {},
        config.AUTH_ADMIN_ORIGIN,
        '/connections/active-edit'
      )
      expect(result.status).toBe(200)
      expect(result.body).toEqual({ hasActiveEditConnection: active })
      expect(result.cookies.set).not.toHaveBeenCalled()
      expect(db.authorizationGate.upsert).not.toHaveBeenCalled()
      expect(db.userAIAgent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: evidence.userId,
            environment: config.AUTH_ENVIRONMENT,
            firebaseCreatedAt: evidence.createdAt
          })
        })
      )
    }
  )

  it.each(['', 'https://untrusted.example'])(
    'denies active-edit requests with origin %j',
    async (origin) => {
      const result = await request('', {}, origin, '/connections/active-edit')
      expect(result.status).toBe(403)
      expect(db.userAIAgent.findMany).not.toHaveBeenCalled()
    }
  )

  it('denies invalid identity and an attempted account override for active-edit', async () => {
    identity.authenticate.mockRejectedValueOnce(
      new IdentityIneligible('invalid')
    )
    expect(
      (
        await request(
          '',
          {},
          config.AUTH_ADMIN_ORIGIN,
          '/connections/active-edit'
        )
      ).status
    ).not.toBe(200)
    expect(
      (
        await request(
          '',
          { userId: 'bob' },
          config.AUTH_ADMIN_ORIGIN,
          '/connections/active-edit'
        )
      ).status
    ).toBe(400)
    expect(db.userAIAgent.findMany).not.toHaveBeenCalled()
  })

  async function authorizationRequest(
    query: string,
    path = '/auth',
    method = 'GET'
  ) {
    const req = {
      url: `${path}?${query}`,
      method,
      headers: { host: new URL(config.AUTH_ISSUER).host },
      socket: {}
    } as IncomingMessage
    const ctx = runtime.provider.createContext(req, new ServerResponse(req))
    const next = vi.fn().mockResolvedValue(undefined)
    await handler(ctx, next)
    expect(next).toHaveBeenCalledOnce()
    return ctx
  }

  it.each([
    ['fresh', 'abandoned'],
    ['fresh', 'failed'],
    ['fresh', 'complete'],
    ['reconnect', 'abandoned'],
    ['reconnect', 'failed'],
    ['reconnect', 'complete']
  ] as const)(
    'keeps %s approval pending until successful credential issuance: %s',
    async (kind, completion) => {
      const csrf = 'synthetic-csrf-at-least-32-characters'
      const reviewToken = 'synthetic-review-at-least-32-characters'
      let connection: UserAIAgent = {
        ...dynamicPolicy,
        id: 'connection-a',
        grantId: 'previous-grant',
        profileId: 'profile-alice',
        userId: evidence.userId,
        clientId: 'client-a',
        environment: 'local',
        firebaseCreatedAt: evidence.createdAt,
        firebaseAuthTime: evidence.authTime,
        mode: 'edit',
        journeyIds: [],
        version: 1,
        historyGeneration: 0,
        displayName: null,
        approvedAt: now,
        expiresAt: new Date(now.getTime() + 604800000),
        revokedAt: null,
        credentialsPending: false
      }
      db.userAIAgent.create.mockImplementation(async ({ data }) => {
        connection = { ...connection, ...data }
        return { ...connection }
      })
      db.userAIAgent.update.mockImplementation(async ({ data }) => {
        Object.assign(connection, data)
        return { ...connection }
      })
      db.userAIAgent.updateMany.mockImplementation(async ({ where, data }) => {
        expect(where).toMatchObject({
          grantId: connection.grantId
        })
        Object.assign(connection, data)
        return { count: 1 }
      })
      db.userAIAgent.findUnique.mockImplementation(async () => ({
        ...connection
      }))
      db.userAIAgent.findUniqueOrThrow.mockImplementation(async () => ({
        ...connection
      }))
      db.userAIAgent.findMany.mockImplementation(async () =>
        connection.revokedAt ? [] : [{ ...connection }]
      )
      const review = {
        ...existing,
        ...dynamicPolicy,
        csrfHash: digest(csrf),
        reviewHash: digest(reviewToken),
        mode: 'edit',
        approvedAt: now,
        expiresAt: connection.expiresAt,
        connectionId: kind === 'reconnect' ? connection.id : null,
        connectionVersion: 1
      }
      db.consentReview.findUnique.mockResolvedValue(review)
      db.consentReview.updateMany.mockResolvedValue({ count: 1 })
      interaction.mockResolvedValue({
        uid: existing.interactionId,
        params: { client_id: 'client-a', scope: 'journeys:read journeys:edit' }
      } as never)
      vi.spyOn(runtime.provider.Grant.prototype, 'save').mockResolvedValue(
        'approved-grant'
      )
      vi.spyOn(runtime.provider, 'interactionResult').mockResolvedValue(
        `${config.AUTH_ISSUER}/auth/interaction-a`
      )
      expect(
        await request('decision', { csrf, reviewToken, decision: 'approve' })
      ).toMatchObject({ status: 200 })
      const list = () =>
        request('', {}, config.AUTH_ADMIN_ORIGIN, '/connections')
      expect((await list()).body).toMatchObject({
        connections: [
          {
            id: connection.id,
            status: 'pending',
            credentialsPending: true,
            mode: 'edit'
          }
        ]
      })
      if (completion !== 'abandoned') {
        db.oAuthArtifact.findFirst.mockResolvedValue({ consumedAt: now })
        const token = {
          grantId: connection.grantId,
          accountId: evidence.userId,
          clientId: connection.clientId,
          aud: config.AUTH_AUDIENCE,
          scope: 'journeys:read journeys:edit'
        }
        const tokenResponse = await request(
          '',
          {},
          '',
          '/token',
          async (ctx) => {
            await adapterFactory(
              db as unknown as Database,
              config,
              identity.check
            )('AccessToken').upsert('issued-access-token', token, 300)
            expect((await list()).body).toMatchObject({
              connections: [
                {
                  id: connection.id,
                  status: 'pending',
                  credentialsPending: true
                }
              ]
            })
            Object.defineProperty(ctx, 'oidc', {
              value: { entities: { AccessToken: token } }
            })
            if (completion === 'failed') {
              ctx.status = 500
              ctx.body = { error: 'server_error' }
              return
            }
            ctx.status = 200
            ctx.body = {
              access_token: 'issued-access-token',
              refresh_token: 'issued-refresh-token',
              token_type: 'Bearer'
            }
          }
        )
        expect(tokenResponse.status).toBe(completion === 'complete' ? 200 : 500)
        expect((await list()).body).toMatchObject({
          connections: [
            {
              id: connection.id,
              status: completion === 'complete' ? 'active' : 'pending',
              credentialsPending: completion !== 'complete',
              mode: 'edit'
            }
          ]
        })
      }
      db.$queryRaw.mockResolvedValue([
        { time: connection.expiresAt, generation: 0, open: true }
      ])
      expect((await list()).body).toMatchObject({
        connections: [
          {
            id: connection.id,
            status: 'expired',
            credentialsPending: completion !== 'complete'
          }
        ]
      })
      connection.revokedAt = connection.expiresAt
      expect((await list()).body).toMatchObject({ connections: [] })
    }
  )

  it.each([
    '/.well-known/oauth-authorization-server',
    '/.well-known/openid-configuration'
  ])('publishes the Admin browser entry point in %s', async (path) => {
    const req = {
      url: path,
      method: 'GET',
      headers: { host: new URL(config.AUTH_ISSUER).host },
      socket: {}
    } as IncomingMessage
    const ctx = runtime.provider.createContext(req, new ServerResponse(req))
    const metadata = {
      issuer: config.AUTH_ISSUER,
      authorization_endpoint: `${config.AUTH_ISSUER}/auth`,
      token_endpoint: `${config.AUTH_ISSUER}/token`,
      registration_endpoint: `${config.AUTH_ISSUER}/reg`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [
        'none',
        'private_key_jwt',
        'client_secret_basic'
      ]
    }
    await handler(ctx, async () => {
      ctx.body = metadata
    })
    expect(ctx.body).toEqual({
      ...metadata,
      authorization_endpoint: `${config.AUTH_ADMIN_ORIGIN}/api/agent-oauth/auth`,
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt']
    })
  })

  const offlineRequest = () =>
    new URLSearchParams({
      client_id: 'client-a',
      redirect_uri: 'https://client.example/callback',
      response_type: 'code',
      resource: config.AUTH_AUDIENCE,
      scope: 'openid offline_access journeys:read journeys:edit',
      code_challenge: 'synthetic-pkce-challenge',
      code_challenge_method: 'S256',
      state: 'preserve-this-state'
    })

  it.each([
    [undefined, 'consent'],
    ['consent', 'consent'],
    ['login', 'login consent'],
    ['login consent', 'login consent']
  ])(
    'retains offline scope before provider filtering for prompt %s',
    async (prompt, expected) => {
      const parameters = offlineRequest()
      if (prompt !== undefined) parameters.set('prompt', prompt)
      const ctx = await authorizationRequest(parameters.toString())
      const params = { ...ctx.query }
      Object.defineProperty(ctx, 'oidc', {
        value: {
          provider: runtime.provider,
          route: 'authorization',
          params,
          prompts: new Set(String(params.prompt).split(' ')),
          client: { grantTypeAllowed: () => true }
        }
      })
      await checkPrompt(ctx, async () => undefined)
      await checkScope(ctx, async () => undefined)
      expect(params.scope).toBe(parameters.get('scope'))
      expect(ctx.query).toEqual({
        ...Object.fromEntries(parameters),
        prompt: expected
      })
      expect(identity.authenticate).not.toHaveBeenCalled()
      expect(db.userAIAgent.create).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['prompt', 'none'],
    ['prompt', 'none login'],
    ['prompt', 'unsupported'],
    ['prompt', 'select_account'],
    ['prompt', 'login select_account'],
    ['prompt', ''],
    ['prompt', 'login\tselect_account'],
    ['prompt', 'login  select_account'],
    ['scope', 'openid journeys:read'],
    ['scope', 'offline_access\tjourneys:read'],
    ['scope', 'offline_access  journeys:read'],
    ['scope', 'offline_access journeys:"read'],
    ['resource', 'https://other.example/mcp'],
    ['resource', ''],
    ['response_type', 'token'],
    ['response_type', 'code id_token'],
    ['request', 'signed.request.object'],
    ['request', ''],
    ['request_uri', 'urn:ietf:params:oauth:request_uri:synthetic']
  ])('leaves provider validation unchanged for %s=%s', async (key, value) => {
    const parameters = offlineRequest()
    parameters.set(key, value)
    const query = parameters.toString()
    expect((await authorizationRequest(query)).querystring).toBe(query)
  })

  it.each([
    'prompt=login&prompt=consent',
    'scope=offline_access',
    'resource=' + encodeURIComponent(config.AUTH_AUDIENCE),
    'response_type=code',
    'client_id=client-a',
    'redirect_uri=https%3A%2F%2Fclient.example%2Fcallback',
    'state=duplicate',
    'code_challenge=duplicate',
    'extra=one&extra=two',
    'extra=%ZZ',
    'extra=%E0%A4',
    'pro%6Dpt=login&prompt=consent'
  ])(
    'passes repeated or malformed parameters through intact: %s',
    async (suffix) => {
      const query = `${offlineRequest()}&${suffix}`
      expect((await authorizationRequest(query)).querystring).toBe(query)
    }
  )

  it.each(['resource', 'response_type', 'scope'])(
    'leaves a request without %s to the provider',
    async (key) => {
      const parameters = offlineRequest()
      parameters.delete(key)
      const query = parameters.toString()
      expect((await authorizationRequest(query)).querystring).toBe(query)
    }
  )

  it.each(['/auth/', '/AUTH', '/AUTH/'])(
    'normalizes the provider authorization route alias %s',
    async (path) => {
      const ctx = await authorizationRequest(offlineRequest().toString(), path)
      expect(ctx.query.prompt).toBe('consent')
    }
  )

  it.each([
    ['/auth/interaction-a', 'GET'],
    ['/token', 'POST'],
    ['/auth', 'POST'],
    ['/auth', 'PUT'],
    ['/auth', 'HEAD']
  ])('does not normalize %s %s', async (path, method) => {
    const query = offlineRequest().toString()
    expect((await authorizationRequest(query, path, method)).querystring).toBe(
      query
    )
  })

  it.each(['view', 'edit'] as const)(
    'keeps approved %s scope through two provider refresh rotations',
    async (mode) => {
      const saveGrant = vi
        .spyOn(runtime.provider.Grant.prototype, 'save')
        .mockResolvedValue('offline-grant')
      await createAgentGrant(
        runtime.provider,
        config.AUTH_AUDIENCE,
        'alice',
        'client-a',
        mode,
        'openid offline_access journeys:read journeys:edit'
      )
      const grant = saveGrant.mock.instances[0]
      const scope =
        mode === 'view'
          ? 'journeys:read offline_access'
          : 'journeys:read journeys:edit offline_access'
      const client = { clientId: 'client-a' } as Client
      let token = new runtime.provider.RefreshToken({
        accountId: 'alice',
        client,
        gty: 'authorization_code',
        grantId: 'offline-grant',
        scope,
        resource: config.AUTH_AUDIENCE,
        rotations: 0
      })
      vi.spyOn(runtime.provider.RefreshToken, 'find').mockImplementation(
        async () => token
      )
      const consume = vi
        .spyOn(runtime.provider.RefreshToken.prototype, 'consume')
        .mockResolvedValue(undefined)
      const saveRefresh = vi
        .spyOn(runtime.provider.RefreshToken.prototype, 'save')
        .mockImplementation(async function (this: RefreshToken) {
          return `rotated-${this.rotations}`
        })
      const saveAccess = vi
        .spyOn(runtime.provider.AccessToken.prototype, 'save')
        .mockResolvedValue('controlled-access-token')
      const ctx = {
        oidc: {
          provider: runtime.provider,
          client,
          params: {
            refresh_token: 'saved-token',
            scope,
            resource: config.AUTH_AUDIENCE
          },
          requestParamScopes: new Set(scope.split(' ')),
          entity: vi.fn()
        },
        body: undefined
      }
      const helpers = {
        validateDpop: vi.fn(),
        checkDpopRequired: vi.fn(),
        checkDpopReplay: vi.fn(),
        validateGrant: vi.fn().mockResolvedValue(grant),
        applyAuthorizationDetails: vi.fn(),
        buildTokenResponse: (response: unknown) => response
      }
      for (const rotation of [1, 2]) {
        await refreshTokenHandler(runtime.provider, helpers, ctx)
        token = saveRefresh.mock.instances.at(-1) as RefreshToken
        expect(token).toMatchObject({
          scope,
          grantId: 'offline-grant',
          rotations: rotation
        })
        expect(ctx.body).toMatchObject({
          refreshToken: `rotated-${rotation}`,
          expiresIn: 300,
          scope:
            mode === 'view' ? 'journeys:read' : 'journeys:read journeys:edit'
        })
        expect(saveAccess.mock.instances.at(-1)).toMatchObject({
          grantId: 'offline-grant',
          aud: config.AUTH_AUDIENCE
        })
        ctx.oidc.params.refresh_token = `rotated-${rotation}`
      }
      expect(consume).toHaveBeenCalledTimes(2)
      expect(saveRefresh).toHaveBeenCalledTimes(2)
      ctx.oidc.params.scope = `${scope} arbitrary`
      ctx.oidc.requestParamScopes.add('arbitrary')
      await expect(
        refreshTokenHandler(runtime.provider, helpers, ctx)
      ).rejects.toMatchObject({ error: 'invalid_scope' })
      if (mode === 'view') {
        ctx.oidc.requestParamScopes.delete('arbitrary')
        ctx.oidc.requestParamScopes.add('journeys:edit')
        ctx.oidc.params.scope = `${scope} journeys:edit`
        await expect(
          refreshTokenHandler(runtime.provider, helpers, ctx)
        ).rejects.toMatchObject({ error: 'invalid_scope' })
      }
      // Saved pre-fix credentials remain scope-bound until explicit reapproval.
      token.scope = 'journeys:read'
      ctx.oidc.params.scope = 'journeys:read offline_access'
      ctx.oidc.requestParamScopes = new Set(['journeys:read', 'offline_access'])
      await expect(
        refreshTokenHandler(runtime.provider, helpers, ctx)
      ).rejects.toMatchObject({
        error: 'invalid_scope',
        scope: 'offline_access'
      })
      expect(saveRefresh).toHaveBeenCalledTimes(2)
      expect(saveAccess).toHaveBeenCalledTimes(2)
      expect(db.userAIAgent.create).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['/.well-known/openid-configuration', 'GET', '', ''],
    ['/auth', 'GET', '', ''],
    ['/reg', 'POST', '', ''],
    ['/token', 'POST', '', ''],
    ['/token/introspection', 'POST', '', ''],
    ['/token', 'POST', '16385', ''],
    ['/reg', 'POST', '', 'chunked']
  ])(
    'preserves provider routing and bounded bodies for %s %s %s %s',
    async (path, method, length, transfer) => {
      const next = vi.fn().mockResolvedValue(undefined)
      const headers: Record<string, string> = {
        'Content-Length': length,
        'Transfer-Encoding': transfer
      }
      const ctx = {
        path,
        method,
        req: { headers: { host: new URL(config.AUTH_ISSUER).host } },
        state: {},
        status: 200,
        body: undefined as unknown,
        set: vi.fn(),
        get: (name: string) => headers[name] ?? ''
      }
      await handler(ctx as unknown as Parameters<typeof handler>[0], next)
      if (length || transfer) {
        expect(ctx.status).toBe(413)
        expect(ctx.body).toEqual({ error: 'request_too_large' })
        expect(next).not.toHaveBeenCalled()
        return
      }
      expect(next).toHaveBeenCalledOnce()
      expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'no-store')
    }
  )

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
    expect(db.userAIAgent.create).not.toHaveBeenCalled()
  })

  it.each([
    ['view', 'journeys:read journeys:edit'],
    ['edit', 'journeys:read journeys:edit'],
    ['view', 'journeys:read'],
    ['view', 'openid offline_access journeys:read journeys:edit'],
    ['edit', 'openid offline_access journeys:read journeys:edit']
  ] as const)(
    'approves dynamic %s access within requested scope %s',
    async (mode, scope) => {
      const csrf = 'synthetic-csrf-10764-at-least-32-characters'
      const policy = { policy: 'eligible-journeys', policyVersion: 1 }
      interaction.mockResolvedValue({
        uid: 'interaction-a',
        params: {
          client_id: 'client-a',
          redirect_uri: 'https://client.example/callback',
          scope
        }
      } as never)
      const details = await request()
      expect(details.body).toMatchObject({
        canRequestEdit: scope.includes('journeys:edit'),
        ...policy
      })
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
      db.consentReview.findUnique.mockResolvedValue(currentReview)
      db.consentReview.findUniqueOrThrow.mockResolvedValue(currentReview)
      db.consentReview.updateMany.mockResolvedValue({ count: 1 })
      const reviewed = await request('review', {
        csrf,
        ...policy,
        mode,
        duration: 'week',
        journeyIds: []
      })
      expect(reviewed.status).toBe(200)
      expect(reviewed.body).toMatchObject({ mode, duration: 'week' })
      expect(db.consentReview.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ ...policy, mode, journeyIds: [] })
        })
      )
      const reviewToken = (reviewed.body as { reviewToken: string }).reviewToken
      db.consentReview.findUnique.mockResolvedValue({
        ...currentReview,
        reviewHash: digest(reviewToken)
      })
      vi.spyOn(runtime.provider.Grant.prototype, 'save').mockResolvedValue(
        'new-dynamic-grant'
      )
      const addScope = vi.spyOn(
        runtime.provider.Grant.prototype,
        'addOIDCScope'
      )
      const addResourceScope = vi.spyOn(
        runtime.provider.Grant.prototype,
        'addResourceScope'
      )
      const rejectScope = vi.spyOn(
        runtime.provider.Grant.prototype,
        'rejectOIDCScope'
      )
      const rejectResourceScope = vi.spyOn(
        runtime.provider.Grant.prototype,
        'rejectResourceScope'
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
      const approvedScope =
        mode === 'edit'
          ? scope
          : scope
              .split(' ')
              .filter((value) => value !== 'journeys:edit')
              .join(' ')
      expect(addScope).toHaveBeenCalledWith(approvedScope)
      expect(addResourceScope).toHaveBeenCalledWith(
        config.AUTH_AUDIENCE,
        mode === 'edit' ? 'journeys:read journeys:edit' : 'journeys:read'
      )
      if (mode === 'view' && scope.includes('journeys:edit')) {
        expect(rejectScope).toHaveBeenCalledWith('journeys:edit')
        expect(rejectResourceScope).toHaveBeenCalledWith(
          config.AUTH_AUDIENCE,
          'journeys:edit'
        )
      } else {
        expect(rejectScope).not.toHaveBeenCalled()
        expect(rejectResourceScope).not.toHaveBeenCalled()
      }
      expect(db.userAIAgent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          ...policy,
          mode,
          journeyIds: [],
          grantId: 'new-dynamic-grant',
          profileId: 'profile-alice',
          userId: 'alice',
          firebaseCreatedAt: evidence.createdAt,
          expiresAt: new Date(now.getTime() + 604800000)
        })
      })
      expect(eligibility).toHaveBeenCalledWith(
        'synthetic-evidence',
        'alice',
        true
      )
    }
  )

  it.each(['review', 'decision'])(
    'rejects edit at %s when the client requested read only',
    async (stage) => {
      const csrf = 'synthetic-csrf-10992-at-least-32-characters'
      const reviewToken = 'synthetic-review-token-10992-at-least-32-characters'
      interaction.mockResolvedValue({
        uid: existing.interactionId,
        params: { client_id: existing.clientId, scope: 'journeys:read' }
      } as never)
      db.consentReview.findUnique.mockResolvedValue({
        ...existing,
        csrfHash: digest(csrf),
        reviewHash: digest(reviewToken),
        policy: 'eligible-journeys',
        policyVersion: 1,
        mode: 'edit'
      })
      const save = vi.spyOn(runtime.provider.Grant.prototype, 'save')
      const response = await request(
        stage,
        stage === 'review'
          ? {
              csrf,
              policy: 'eligible-journeys',
              policyVersion: 1,
              mode: 'edit',
              duration: 'week',
              journeyIds: []
            }
          : { csrf, reviewToken, decision: 'approve' }
      )
      expect(response.status).toBe(403)
      expect(save).not.toHaveBeenCalled()
      expect(db.consentReview.updateMany).not.toHaveBeenCalled()
      expect(db.userAIAgent.create).not.toHaveBeenCalled()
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
    })
    const response = await request('review', {
      csrf,
      ...selection,
      mode: 'view',
      duration: 'week'
    })
    expect(response.status).toBe(400)
    expect(db.userAIAgent.create).not.toHaveBeenCalled()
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
      expect(db.userAIAgent.create).not.toHaveBeenCalled()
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

  it.each([
    '',
    'https://untrusted.example',
    config.AUTH_ADMIN_ORIGIN + '.untrusted.example'
  ])(
    'rejects disconnect with a missing or untrusted origin: %s',
    async (origin) => {
      expect(
        await request(
          'disconnect',
          {},
          origin,
          '/connections/connection/disconnect'
        )
      ).toMatchObject({ status: 403 })
      expect(identity.authenticate).not.toHaveBeenCalled()
    }
  )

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

  it.each([
    '',
    'https://untrusted.example',
    config.AUTH_ADMIN_ORIGIN + '.untrusted.example'
  ])(
    'rejects naming with a missing or untrusted origin: %s',
    async (origin) => {
      expect(
        await request('name', {}, origin, '/connections/connection/name')
      ).toMatchObject({ status: 403 })
      expect(identity.authenticate).not.toHaveBeenCalled()
    }
  )
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function responseFixture() {
  return Object.assign(new EventEmitter(), {
    writeHead: vi.fn(),
    end: vi.fn(),
    headersSent: false
  })
}

// All HTTP boundaries are invoked in memory. No port or external service is used.
describe('embeddable authorization lifecycle', () => {
  let db: ReturnType<typeof databaseFixture>
  let closeMetadata: ReturnType<typeof vi.fn<() => Promise<void>>>
  let authorization: ReturnType<typeof createAuthorization>

  beforeEach(() => {
    db = databaseFixture()
    closeMetadata = vi.fn().mockResolvedValue(undefined)
    vi.mocked(createMetadataFetcher).mockReturnValue({
      fetch: vi.fn(),
      close: closeMetadata
    })
  })

  afterEach(async () => {
    await authorization?.stop()
    vi.restoreAllMocks()
  })

  function construct(internalHost?: string) {
    authorization = createAuthorization(config, {
      db: db as unknown as Database, // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      identity,
      eligibility,
      internalHost
    })
    return authorization
  }

  it('imports and constructs without persistence access, listeners, signals or scheduled work', async () => {
    const listener = vi.spyOn(Server.prototype, 'listen')
    const interval = vi.spyOn(globalThis, 'setInterval')
    const timeout = vi.spyOn(globalThis, 'setTimeout')
    const signal = vi.spyOn(process, 'once')
    vi.resetModules()
    const { createAuthorization: imported } = await import(
      /* webpackChunkName: "agent-authorization" */ './authorization'
    )
    const instance = imported(config, {
      db: db as unknown as Database, // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      identity,
      eligibility
    })
    expect(db.$queryRaw).not.toHaveBeenCalled()
    expect(db.readPermit.deleteMany).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
    expect(interval).not.toHaveBeenCalled()
    expect(timeout).not.toHaveBeenCalled()
    expect(signal).not.toHaveBeenCalled()
    expect('server' in instance).toBe(false)
    await instance.stop()
  })

  it('initializes only on explicit start and shares concurrent startup and maintenance', async () => {
    construct()
    await expect(authorization.maintain()).rejects.toThrow('Unavailable')
    await Promise.all([authorization.start(), authorization.start()])
    expect(db.readPermit.deleteMany).toHaveBeenCalledTimes(1)
    const pending = deferred()
    db.readPermit.deleteMany.mockImplementationOnce(async () => {
      await pending.promise
      return { count: 0 }
    })
    const first = authorization.maintain()
    const second = authorization.maintain()
    expect(first).toBe(second)
    pending.resolve()
    await Promise.all([first, second])
    expect(db.readPermit.deleteMany).toHaveBeenCalledTimes(2)
    await authorization.maintain()
    expect(db.readPermit.deleteMany).toHaveBeenCalledTimes(3)
    await expect(authorization.stop()).resolves.toBe(true)
    await expect(authorization.stop()).resolves.toBe(true)
    expect(closeMetadata).toHaveBeenCalledTimes(1)
    await expect(authorization.start()).rejects.toThrow('stopped')
    await expect(authorization.maintain()).rejects.toThrow('Unavailable')
  })

  it('keeps internal routes on the private host and preserves credential denial', async () => {
    let middleware!: Parameters<OidcProvider['use']>[0]
    const capture = vi
      .spyOn(OidcProvider.prototype, 'use')
      .mockImplementation(function (this: OidcProvider, handler) {
        middleware = handler
        return this
      })
    construct('users.internal')
    capture.mockRestore()
    await authorization.start()
    for (const [host, path, expected] of [
      [
        new URL(config.AUTH_ISSUER).host,
        '/internal/permissions/retire-account',
        400
      ],
      ['users.internal', '/internal/permissions/retire-account', 403],
      [new URL(config.AUTH_ISSUER).host, '/token/introspection', 400]
    ] as const) {
      const ctx = {
        path,
        method: 'POST',
        req: { headers: { host } },
        status: 200,
        body: undefined as unknown,
        get: () => '',
        set: vi.fn()
      }
      await middleware(
        ctx as unknown as Parameters<typeof middleware>[0],
        vi.fn()
      )
      expect(ctx.status).toBe(expected)
    }
    const next = vi.fn().mockResolvedValue(undefined)
    const ctx = {
      path: '/token/introspection',
      method: 'POST',
      req: { headers: { host: 'users.internal' } },
      state: {},
      status: 200,
      get: () => '',
      set: vi.fn()
    }
    await middleware(ctx as unknown as Parameters<typeof middleware>[0], next)
    expect(next).toHaveBeenCalledOnce()
  })

  it('tracks trusted retirement in drain without HTTP and denies it before start or after stop', async () => {
    construct()
    await expect(authorization.retireAccount('alice')).rejects.toThrow(
      'Unavailable'
    )
    await authorization.start()
    const pending = deferred()
    const retire = vi.mocked(retireAccount).mockImplementationOnce(async () => {
      await pending.promise
      return { status: 'pending' }
    })
    const retirement = authorization.retireAccount('alice')
    expect(retire).toHaveBeenCalledWith(db, 'alice')
    const deadline = new AbortController()
    const stopping = authorization.stop(deadline.signal)
    deadline.abort()
    await expect(stopping).resolves.toBe(false)
    expect(closeMetadata).not.toHaveBeenCalled()
    pending.resolve()
    await expect(retirement).resolves.toEqual({ status: 'pending' })
    await authorization.stop()
    await expect(authorization.retireAccount('alice')).rejects.toThrow(
      'Unavailable'
    )
  })

  it('bounds active protocol work even after a transport closes', async () => {
    const pending = deferred()
    const callback = vi.fn().mockImplementation(async () => pending.promise)
    vi.spyOn(OidcProvider.prototype, 'callback').mockReturnValue(callback)
    construct()
    await authorization.start()
    for (let i = 0; i < 32; i++) {
      const res = responseFixture()
      authorization.handler(
        {} as IncomingMessage,
        res as unknown as ServerResponse
      )
      res.emit('close')
    }
    const rejected = responseFixture()
    authorization.handler(
      {} as IncomingMessage,
      rejected as unknown as ServerResponse
    )
    expect(rejected.writeHead).toHaveBeenCalledWith(503, expect.any(Object))
    expect(callback).toHaveBeenCalledTimes(32)
    await expect(authorization.retireAccount('alice')).rejects.toThrow(
      'Unavailable'
    )
    pending.resolve()
    await authorization.stop()
  })

  it.each(['role', 'environment', 'cleanup', 'reconciliation'])(
    'releases owned resources on %s startup failure without closing injected storage',
    async (step) => {
      construct()
      if (step === 'role')
        db.$queryRaw.mockRejectedValueOnce(new Error('failed'))
      if (step === 'environment')
        db.authEnvironment.findUniqueOrThrow.mockRejectedValueOnce(
          new Error('failed')
        )
      if (step === 'cleanup')
        db.readPermit.deleteMany.mockRejectedValueOnce(new Error('failed'))
      if (step === 'reconciliation')
        db.connectionChange.findMany.mockRejectedValueOnce(new Error('failed'))
      await expect(authorization.start()).rejects.toThrow('failed')
      await authorization.stop()
      await authorization.stop()
      expect(closeMetadata).toHaveBeenCalledTimes(1)
      expect(db.$disconnect).not.toHaveBeenCalled()
    }
  )

  it('stops during partial startup without becoming ready or leaking resources', async () => {
    construct()
    const pending = deferred()
    db.readPermit.deleteMany.mockImplementationOnce(async () => {
      await pending.promise
      return { count: 0 }
    })
    const starting = authorization.start()
    const stopping = authorization.stop()
    pending.resolve()
    await starting
    await expect(stopping).resolves.toBe(true)
    const res = responseFixture()
    authorization.handler(
      {} as IncomingMessage,
      res as unknown as ServerResponse
    )
    expect(res.writeHead).toHaveBeenCalledWith(503, expect.any(Object))
    expect(closeMetadata).toHaveBeenCalledTimes(1)
  })

  it('keeps accepted work pending after the host deadline and rejects new admission', async () => {
    const accepted = deferred()
    const entered = deferred()
    vi.spyOn(OidcProvider.prototype, 'callback').mockReturnValue(async () => {
      entered.resolve()
      await accepted.promise
    })
    construct()
    const res = responseFixture()
    authorization.handler(
      {} as IncomingMessage,
      res as unknown as ServerResponse
    )
    expect(res.writeHead).toHaveBeenCalledWith(503, expect.any(Object))
    await authorization.start()
    authorization.handler(
      {} as IncomingMessage,
      responseFixture() as unknown as ServerResponse
    )
    await entered.promise
    const deadline = new AbortController()
    const stopping = authorization.stop(deadline.signal)
    deadline.abort()
    await expect(stopping).resolves.toBe(false)
    expect(closeMetadata).not.toHaveBeenCalled()
    res.writeHead.mockClear()
    authorization.handler(
      {} as IncomingMessage,
      res as unknown as ServerResponse
    )
    expect(res.writeHead).toHaveBeenCalledWith(503, expect.any(Object))
    accepted.resolve()
    await expect(authorization.stop()).resolves.toBe(true)
    expect(closeMetadata).toHaveBeenCalledTimes(1)
  })

  it('waits for a running maintenance pass and recovers from a failed pass', async () => {
    construct()
    await authorization.start()
    db.readPermit.deleteMany.mockRejectedValueOnce(
      new Error('storage unavailable')
    )
    await expect(authorization.maintain()).rejects.toThrow(
      'storage unavailable'
    )
    const pending = deferred()
    db.readPermit.deleteMany.mockImplementationOnce(async () => {
      await pending.promise
      return { count: 0 }
    })
    const maintenance = authorization.maintain()
    const deadline = new AbortController()
    const stopping = authorization.stop(deadline.signal)
    deadline.abort()
    await expect(stopping).resolves.toBe(false)
    expect(closeMetadata).not.toHaveBeenCalled()
    pending.resolve()
    await maintenance
    await authorization.stop()
    expect(closeMetadata).toHaveBeenCalledTimes(1)
  })

  it('isolates request context and host shutdown while sharing injected storage', async () => {
    const contexts: unknown[] = []
    const callback = vi.fn(async () => {
      contexts.push(requestGateSnapshots.getStore())
    })
    vi.spyOn(OidcProvider.prototype, 'callback').mockReturnValue(callback)
    construct()
    const second = createAuthorization(config, {
      db: db as unknown as Database, // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      identity,
      eligibility
    })
    await Promise.all([authorization.start(), second.start()])
    authorization.handler(
      {} as IncomingMessage,
      responseFixture() as unknown as ServerResponse
    )
    expect(callback).toHaveBeenCalledOnce()
    await authorization.stop()
    second.handler(
      {} as IncomingMessage,
      responseFixture() as unknown as ServerResponse
    )
    await second.stop()
    expect(callback).toHaveBeenCalledTimes(2)
    expect(contexts[0]).toBeInstanceOf(Map)
    expect(contexts[1]).toBeInstanceOf(Map)
    expect(contexts[0]).not.toBe(contexts[1])
    expect(requestGateSnapshots.getStore()).toBeUndefined()
    expect(db.$disconnect).not.toHaveBeenCalled()
  })

  it('contains provider failures through the mounted handler', async () => {
    vi.spyOn(OidcProvider.prototype, 'callback').mockReturnValue(async () => {
      throw new Error('private failure')
    })
    construct()
    await authorization.start()
    const res = responseFixture()
    authorization.handler(
      {} as IncomingMessage,
      res as unknown as ServerResponse
    )
    await authorization.stop()
    expect(res.writeHead).toHaveBeenCalledWith(503, expect.any(Object))
    expect(res.end).toHaveBeenCalledWith('{"error":"unavailable"}')
  })
})
