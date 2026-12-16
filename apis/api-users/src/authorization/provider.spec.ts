import { generateKeyPairSync } from 'node:crypto'

import {
  type OAuthClientProvider,
  auth
} from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed } from '@modelcontextprotocol/sdk/shared/auth.js'
import OidcProvider, {
  type AllClientMetadata,
  type Configuration
} from 'oidc-provider'

import { readConfig } from './config'
import type { Identity } from './identity'
import { createProvider, validateClient } from './provider'
import type { Database } from './store'
import { databaseTime } from './store'

vi.mock('oidc-provider', async (importOriginal) => {
  const original = await importOriginal<typeof import('oidc-provider')>()
  return {
    ...original,
    default: vi.fn(function () {
      return { on: vi.fn() }
    })
  }
})
vi.mock('./store', () => ({ adapterFactory: vi.fn(), databaseTime: vi.fn() }))
vi.mock('./metadataFetch', () => ({
  createMetadataFetcher: () => ({ fetch: vi.fn(), close: vi.fn() })
}))

const config = readConfig({
  AUTH_ENVIRONMENT: 'local',
  AUTH_ISSUER: 'http://127.0.0.1:4011',
  AUTH_ADMIN_ORIGIN: 'http://127.0.0.1:4201',
  AUTH_AUDIENCE: 'http://127.0.0.1:4012/mcp',
  AUTH_GATEWAY_URL: 'http://127.0.0.1:4000/graphql',
  AUTH_FIREBASE_PROJECT_ID: 'issue-10794',
  AUTH_COOKIE_KEYS: 'controlled-cookie-key-with-at-least-32-characters',
  AUTH_JWKS: JSON.stringify({
    keys: [{ kty: 'RSA', d: 'fixture', kid: 'test' }]
  }),
  AUTH_INTROSPECTION_CLIENT_ID: 'introspection',
  AUTH_INTROSPECTION_CLIENT_SECRET:
    'controlled-introspection-secret-at-least-32',
  PG_DATABASE_URL_USERS_AUTH:
    'postgresql://controlled:controlled@127.0.0.1:5432/auth_issue_10794'
})
const metadata: AllClientMetadata = {
  client_name: 'Synthetic scope regression',
  redirect_uris: ['http://127.0.0.1:19994/callback'],
  token_endpoint_auth_method: 'none',
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code']
}

function settings(
  db = {} as Database,
  identity = {} as Identity,
  authConfig = config
): Configuration {
  createProvider(authConfig, db, identity)
  return vi.mocked(OidcProvider).mock.calls.at(-1)![1]!
}

describe('issuer scope and client policy', () => {
  it.each([
    undefined,
    'journeys:read',
    'journeys:read journeys:edit',
    'openid offline_access journeys:read journeys:edit'
  ])('accepts supported registration scope %s', (scope) => {
    expect(() => validateClient({ ...metadata, scope }, config)).not.toThrow()
  })

  it.each(['arbitrary', 'journeys:write', 'journeys:read arbitrary'])(
    'rejects unsupported registration scope %s',
    (scope) => {
      expect(() => validateClient({ ...metadata, scope }, config)).toThrow(
        'invalid_client_metadata'
      )
    }
  )

  it('advertises registration scopes that cover the protected resource', () => {
    const configuration = settings()
    expect(configuration.scopes).toEqual([
      'openid',
      'offline_access',
      'journeys:read',
      'journeys:edit'
    ])
    const resource =
      configuration.features!.resourceIndicators!.getResourceServerInfo!
    expect(
      resource({} as never, config.AUTH_AUDIENCE, {} as never)
    ).toMatchObject({
      scope: 'journeys:read journeys:edit',
      audience: config.AUTH_AUDIENCE
    })
    expect(() =>
      resource({} as never, 'http://127.0.0.1:4012/other', {} as never)
    ).toThrow('invalid_target')
  })

  it('keeps an exact registered callback and explicit audience', () => {
    const redirect = (settings().extraParams as Record<string, unknown>)
      .redirect_uri as (ctx: unknown, value: string, client: unknown) => void
    const client = { redirectUris: metadata.redirect_uris }
    const context = { oidc: { params: { resource: config.AUTH_AUDIENCE } } }
    expect(() =>
      redirect(context, metadata.redirect_uris![0], client)
    ).not.toThrow()
    for (const value of [
      'http://127.0.0.1:19995/callback',
      'http://127.0.0.1:19994/changed',
      'http://localhost:19994/callback'
    ])
      expect(() => redirect(context, value, client)).toThrow('invalid_request')
    for (const resource of [
      undefined,
      'https://other.example/mcp',
      config.AUTH_ISSUER
    ])
      expect(() =>
        redirect(
          { oidc: { params: { resource } } },
          metadata.redirect_uris![0],
          client
        )
      ).toThrow('invalid_target')
  })

  it('retains PKCE and rotating refresh tokens', () => {
    const configuration = settings()
    expect(configuration.rotateRefreshToken).toBe(true)
    expect(configuration.pkce!.required!({} as never, {} as never)).toBe(true)
    expect(configuration.ttl).toMatchObject({ AccessToken: 300 })
    expect(
      configuration.issueRefreshToken!(
        {} as never,
        { grantTypeAllowed: () => true } as never,
        {} as never
      )
    ).toBe(true)
    expect(
      configuration.issueRefreshToken!(
        {} as never,
        { grantTypeAllowed: () => false } as never,
        {} as never
      )
    ).toBe(false)
  })

  it.each(['view', 'edit'])(
    'keeps the %s connection and consent deadline on issuance and refresh',
    async (mode) => {
      const now = new Date('2026-12-01T00:00:00Z')
      const connection = {
        id: 'connection-a',
        environment: 'local',
        policy: 'eligible-journeys',
        policyVersion: 1,
        userId: 'alice',
        mode,
        version: 1,
        revokedAt: null as Date | null,
        expiresAt: new Date('2026-12-08T00:00:00Z'),
        firebaseAuthTime: 100,
        firebaseCreatedAt: '2026-01-01T00:00:00Z'
      }
      const snapshot = structuredClone(connection)
      const findUnique = vi.fn().mockResolvedValue(connection)
      const identity = { check: vi.fn().mockResolvedValue(undefined) }
      const claims = settings(
        { userAIAgent: { findUnique } } as unknown as Database,
        identity as unknown as Identity
      ).extraTokenClaims!
      vi.mocked(databaseTime).mockResolvedValue(now)
      // The same callback guards both initial and refreshed access tokens.
      for (const time of [
        now,
        new Date(now.getTime() + 301000),
        new Date(now.getTime() + 602000)
      ]) {
        vi.mocked(databaseTime).mockResolvedValue(time)
        await expect(
          claims({} as never, { grantId: 'grant-a' } as never)
        ).resolves.toMatchObject({
          connection_id: 'connection-a',
          mode,
          grant_version: 1,
          consent_expires_at: Math.floor(snapshot.expiresAt.getTime() / 1000)
        })
      }
      expect(findUnique).toHaveBeenCalledWith({ where: { grantId: 'grant-a' } })
      expect(connection).toEqual(snapshot)
      vi.mocked(databaseTime).mockResolvedValue(connection.expiresAt)
      await expect(
        claims({} as never, { grantId: 'grant-a' } as never)
      ).rejects.toMatchObject({ error: 'invalid_grant' })
      vi.mocked(databaseTime).mockResolvedValue(now)
      connection.revokedAt = now
      await expect(
        claims({} as never, { grantId: 'grant-a' } as never)
      ).rejects.toMatchObject({ error: 'invalid_grant' })
      expect(identity.check).toHaveBeenCalledTimes(3)
    }
  )

  it.each(['127.0.0.1', '[::1]', 'localhost'])(
    'accepts a public native stage callback on %s',
    (host) => {
      expect(() =>
        validateClient(
          {
            ...metadata,
            application_type: 'native',
            redirect_uris: [`http://${host}:23199/callback`]
          },
          { ...config, AUTH_ENVIRONMENT: 'stage' }
        )
      ).not.toThrow()
    }
  )

  it.each([
    'http://example.com:23199/callback',
    'http://127.1:23199/callback',
    'http://localhost.example:23199/callback',
    'http://127.0.0.1:0/callback',
    'http://user@127.0.0.1:23199/callback',
    'http://127.0.0.1:23199/callback#fragment',
    'com.example.app:/callback'
  ])('rejects unsafe native callback %s', (uri) => {
    expect(() =>
      validateClient(
        { ...metadata, application_type: 'native', redirect_uris: [uri] },
        { ...config, AUTH_ENVIRONMENT: 'stage' }
      )
    ).toThrow('invalid_client_metadata')
  })

  it.each([
    { redirect_uris: 'http://127.0.0.1/callback' },
    { redirect_uris: [null] },
    { scope: ['journeys:read'] },
    { grant_types: 'authorization_code' },
    { response_types: 'code' }
  ])('rejects malformed registration metadata %j', (invalid) => {
    expect(() =>
      validateClient(
        { ...metadata, ...invalid } as unknown as AllClientMetadata,
        config
      )
    ).toThrow('invalid_client_metadata')
  })

  it('rejects confidential native registration', () => {
    expect(() =>
      validateClient(
        {
          ...metadata,
          application_type: 'native',
          token_endpoint_auth_method: 'client_secret_basic'
        },
        { ...config, AUTH_ENVIRONMENT: 'stage' }
      )
    ).toThrow('invalid_client_metadata')
  })

  it('keeps plain HTTP stage callbacks unavailable to web clients', () => {
    expect(() =>
      validateClient(
        { ...metadata, application_type: 'web' },
        { ...config, AUTH_ENVIRONMENT: 'stage' }
      )
    ).toThrow('invalid_client_metadata')
  })

  it('enables CIMD only when origins are configured', () => {
    expect(settings().features!.clientIdMetadataDocument!.enabled).toBe(false)
    const enabled = settings(undefined, undefined, {
      ...config,
      AUTH_CIMD_ORIGINS: ['https://chatgpt.com', 'https://claude.ai']
    }).features!.clientIdMetadataDocument!
    expect(enabled.enabled).toBe(true)
    expect(
      enabled.allowFetch!(
        {} as never,
        'https://chatgpt.com/oauth/codex/client.json'
      )
    ).toBe(true)
    expect(
      enabled.allowFetch!({} as never, 'https://chatgpt.com.example/codex')
    ).toBe(false)
  })
})

describe('native callbacks with the real issuer client model', () => {
  const stageConfig = {
    ...config,
    AUTH_ENVIRONMENT: 'stage' as const,
    AUTH_ISSUER: 'https://issuer.example',
    AUTH_AUDIENCE: 'https://mcp.example/mcp',
    AUTH_CIMD_ORIGINS: ['https://chatgpt.com', 'https://claude.ai']
  }
  const key = generateKeyPairSync('rsa', {
    modulusLength: 2048
  }).privateKey.export({ format: 'jwk' })

  async function realIssuer(
    authConfig: typeof stageConfig,
    fetch: NonNullable<Configuration['fetch']>
  ) {
    const { default: Provider } =
      await vi.importActual<typeof import('oidc-provider')>('oidc-provider')
    const configuration = settings(undefined, undefined, authConfig)
    return {
      configuration,
      provider: new Provider(authConfig.AUTH_ISSUER, {
        ...configuration,
        adapter: undefined,
        jwks: { keys: [{ ...key, kid: 'test', use: 'sig' }] },
        fetch
      })
    }
  }

  it.each([
    [
      'https://chatgpt.com/oauth/codex/client.json',
      'native',
      '127.0.0.1',
      'localhost'
    ],
    [
      'https://chatgpt.com/oauth/codex/client.json',
      'native',
      '[::1]',
      'localhost'
    ],
    [
      'https://claude.ai/oauth/claude-code-client-metadata',
      undefined,
      'localhost',
      '127.0.0.1'
    ]
  ] as const)(
    'accepts a dynamic port for metadata client %s (%s, %s)',
    async (clientId, applicationType, host, differentHost) => {
      const fetch = vi.fn(async () =>
        Response.json({
          ...metadata,
          client_id: clientId,
          application_type: applicationType,
          redirect_uris: [`http://${host}/callback`]
        })
      )
      const { configuration, provider } = await realIssuer(stageConfig, fetch)
      const client = await provider.Client.find(clientId)
      expect(fetch).toHaveBeenCalledOnce()
      expect(client?.applicationType).toBe('native')
      const redirect = (configuration.extraParams as Record<string, unknown>)
        .redirect_uri as (ctx: unknown, value: string, client: unknown) => void
      const context = {
        oidc: { params: { resource: stageConfig.AUTH_AUDIENCE } }
      }
      expect(() =>
        redirect(context, `http://${host}:23199/callback`, client)
      ).not.toThrow()
      for (const value of [
        `http://${host}:23199/other`,
        `http://${host}:23199/callback?changed=1`,
        `http://${host}:0/callback`,
        `http://${differentHost}:23199/callback`
      ]) {
        expect(() => redirect(context, value, client)).toThrow(
          'invalid_request'
        )
      }
    }
  )

  it('does not fetch metadata when disabled or from an untrusted origin', async () => {
    const fetch = vi.fn()
    const disabled = await realIssuer(
      { ...stageConfig, AUTH_CIMD_ORIGINS: [] },
      fetch
    )
    await expect(
      disabled.provider.Client.find(
        'https://chatgpt.com/oauth/codex/client.json'
      )
    ).resolves.toBeUndefined()
    const enabled = await realIssuer(stageConfig, fetch)
    await expect(
      enabled.provider.Client.find('https://other.example/client.json')
    ).rejects.toMatchObject({ error: 'invalid_client' })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('standard SDK registration request', () => {
  it('keeps the resource scopes resolved by SDK 1.32.2', async () => {
    let registration: Record<string, unknown> | undefined
    let information: OAuthClientInformationMixed | undefined
    let authorization: URL | undefined
    let verifier: string | undefined
    const provider: OAuthClientProvider = {
      redirectUrl: metadata.redirect_uris![0],
      clientMetadata: {
        client_name: 'Synthetic scope regression',
        redirect_uris: ['http://127.0.0.1:19994/callback'],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none'
      },
      clientInformation: () => information,
      saveClientInformation: (value) => {
        information = value
      },
      tokens: () => undefined,
      saveTokens: vi.fn(),
      saveCodeVerifier: (value) => {
        verifier = value
      },
      codeVerifier: () => verifier!,
      redirectToAuthorization: (value) => {
        authorization = value
      }
    }
    const fetchFn = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.includes('oauth-protected-resource'))
          return Response.json({
            resource: config.AUTH_AUDIENCE,
            authorization_servers: [config.AUTH_ISSUER],
            scopes_supported: ['journeys:read', 'journeys:edit']
          })
        if (url.endsWith('/reg')) {
          registration = JSON.parse(init!.body as string) as Record<
            string,
            unknown
          >
          validateClient(registration, config)
          return Response.json(
            { ...registration, client_id: 'sdk-client' },
            { status: 201 }
          )
        }
        return Response.json({
          issuer: config.AUTH_ISSUER,
          authorization_endpoint: `${config.AUTH_ISSUER}/auth`,
          token_endpoint: `${config.AUTH_ISSUER}/token`,
          registration_endpoint: `${config.AUTH_ISSUER}/reg`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          token_endpoint_auth_methods_supported: ['none'],
          code_challenge_methods_supported: ['S256']
        })
      }
    )
    await expect(
      auth(provider, { serverUrl: config.AUTH_AUDIENCE, fetchFn })
    ).resolves.toBe('REDIRECT')
    expect(registration?.scope).toBe('journeys:read journeys:edit')
    expect(registration?.redirect_uris).toEqual([
      'http://127.0.0.1:19994/callback'
    ])
    expect(authorization!.searchParams.get('scope')).toBe(
      'journeys:read journeys:edit'
    )
    expect(authorization!.searchParams.get('code_challenge_method')).toBe(
      'S256'
    )
    expect(verifier!.length).toBeGreaterThanOrEqual(43)
  })
})
