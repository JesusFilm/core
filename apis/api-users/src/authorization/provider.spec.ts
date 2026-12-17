import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { type IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'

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
const chatGptClientId = 'https://chatgpt.com/oauth/client.json'
const chatGptCallback = 'https://chatgpt.com/connector_platform_oauth_redirect'
const claudeCallback = 'https://claude.ai/api/mcp/auth_callback'
const jwtBearerGrant = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const hostedGrants = ['authorization_code', 'refresh_token', jwtBearerGrant]
const chatGptMetadata = {
  ...metadata,
  client_id: chatGptClientId,
  redirect_uris: [chatGptCallback],
  grant_types: hostedGrants,
  token_endpoint_auth_method: 'private_key_jwt' as const,
  token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'] as const,
  token_endpoint_auth_signing_alg: 'RS256' as const,
  jwks_uri: 'https://chatgpt.com/oauth/jwks.json'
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

  it.each([
    { client_id: 'https://chatgpt.com/oauth/another-client.json' },
    { jwks_uri: 'https://chatgpt.com/oauth/other-keys.json' },
    { redirect_uris: ['https://chatgpt.com/other-callback'] },
    { token_endpoint_auth_signing_alg: 'RS512' as const },
    { token_endpoint_auth_method: 'none' as const }
  ])('rejects mismatched signed metadata %j', (change) => {
    expect(() =>
      validateClient(
        { ...chatGptMetadata, ...change },
        { ...config, AUTH_CIMD_ORIGINS: ['https://chatgpt.com'] }
      )
    ).toThrow('invalid_client_metadata')
  })

  it('keeps the additional JWT bearer grant unavailable to dynamic clients', () => {
    expect(() =>
      validateClient({ ...metadata, grant_types: hostedGrants }, config)
    ).toThrow('invalid_client_metadata')
  })
})

describe('connector OAuth with the real issuer', () => {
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
        fetch,
        extraTokenClaims: undefined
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

  it.each([
    ['https://chatgpt.com/oauth/public-client.json', chatGptCallback],
    ['https://claude.ai/oauth/mcp-oauth-client-metadata', claudeCallback]
  ])(
    'loads the hosted public client %s for user OAuth',
    async (id, callback) => {
      const { provider } = await realIssuer(
        stageConfig,
        vi.fn(async () =>
          Response.json({
            ...metadata,
            client_id: id,
            redirect_uris: [callback],
            grant_types: hostedGrants
          })
        )
      )
      const client = await provider.Client.find(id)
      expect(client?.redirectUriAllowed(callback)).toBe(true)
      expect(client?.grantTypeAllowed('authorization_code')).toBe(true)
      expect(client?.grantTypeAllowed('refresh_token')).toBe(true)
      expect(client?.grantTypeAllowed(jwtBearerGrant)).toBe(false)
    }
  )

  it('exchanges and refreshes ChatGPT tokens with a verified client assertion', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048
    })
    const fetchMetadata = vi.fn(async (url) => {
      if (String(url) === chatGptClientId) return Response.json(chatGptMetadata)
      if (String(url) === chatGptMetadata.jwks_uri)
        return Response.json({
          keys: [
            { ...publicKey.export({ format: 'jwk' }), kid: 'chatgpt-test' }
          ]
        })
      throw new Error('Unexpected metadata or signing-key URL')
    })
    const { provider } = await realIssuer(stageConfig, fetchMetadata)
    provider.proxy = true
    const grantError = vi.fn()
    provider.on('grant.error', grantError)
    const client = await provider.Client.find(chatGptClientId)
    if (!client) throw new Error('Missing ChatGPT client')
    expect(client.redirectUriAllowed(chatGptCallback)).toBe(true)
    expect(client.grantTypeAllowed(jwtBearerGrant)).toBe(false)

    const handleRequest = provider.callback()
    const verifier = 'a'.repeat(43)
    const grant = new provider.Grant({
      accountId: 'user',
      clientId: chatGptClientId
    })
    grant.addOIDCScope('openid offline_access')
    grant.addResourceScope(stageConfig.AUTH_AUDIENCE, 'journeys:read')
    const code = await new provider.AuthorizationCode({
      accountId: 'user',
      client,
      gty: 'authorization_code',
      grantId: await grant.save(),
      redirectUri: chatGptCallback,
      scope: 'openid offline_access journeys:read',
      resource: stageConfig.AUTH_AUDIENCE,
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      codeChallengeMethod: 'S256',
      expiresWithSession: false
    }).save()
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url')
    const assertion = () => {
      const unsigned = [
        encode({ alg: 'RS256', kid: 'chatgpt-test' }),
        encode({
          iss: chatGptClientId,
          sub: chatGptClientId,
          aud: `${stageConfig.AUTH_ISSUER}/token`,
          exp: Math.floor(Date.now() / 1000) + 60,
          jti: randomUUID()
        })
      ].join('.')
      return `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`
    }
    const tokenRequest = async (
      params: Record<string, string>,
      proof = assertion()
    ) => {
      const body = Buffer.from(
        new URLSearchParams({
          client_id: chatGptClientId,
          client_assertion_type:
            'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: proof,
          resource: stageConfig.AUTH_AUDIENCE,
          ...params
        }).toString()
      )
      // Exercise the provider with controlled transport and no listener.
      const request = Object.assign(Readable.from([body]), {
        url: '/token',
        method: 'POST',
        httpVersionMajor: 1,
        httpVersionMinor: 1,
        socket: {},
        headers: {
          host: new URL(stageConfig.AUTH_ISSUER).host,
          'x-forwarded-proto': 'https',
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(body.length)
        }
      }) as unknown as IncomingMessage
      const response = new ServerResponse(request)
      const end = vi.spyOn(response, 'end').mockReturnValue(response)
      await Promise.resolve(handleRequest(request, response))
      expect(end).toHaveBeenCalledOnce()
      const payload = end.mock.calls[0][0]
      expect(typeof payload).toBe('string')
      return new Response(String(payload), { status: response.statusCode })
    }

    const exchange = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: chatGptCallback,
      code_verifier: verifier
    }
    const [header, claims, signature] = assertion().split('.')
    const changedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`
    const rejected = await tokenRequest(
      exchange,
      [header, claims, changedSignature].join('.')
    )
    expect(await rejected.json()).toMatchObject({ error: 'invalid_client' })

    const response = await tokenRequest(exchange)
    const tokens = await response.json()
    if (!response.ok) {
      const error = grantError.mock.calls.at(-1)?.[1]
      throw new Error('The signed OAuth exchange failed', { cause: error })
    }
    expect(tokens).toMatchObject({
      access_token: expect.any(String),
      refresh_token: expect.any(String),
      scope: 'journeys:read'
    })
    const refreshed = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token
    })
    expect(await refreshed.json()).toMatchObject({
      access_token: expect.any(String),
      refresh_token: expect.any(String),
      scope: 'journeys:read'
    })
    expect(fetchMetadata.mock.calls.map(([url]) => String(url))).toContain(
      chatGptMetadata.jwks_uri
    )
  })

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
