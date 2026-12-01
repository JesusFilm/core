import OidcProvider, {
  type AllClientMetadata,
  type Configuration
} from 'oidc-provider'

import { readConfig } from './config'
import type { Identity } from './identity'
import { createProvider, validateClient } from './provider'
import type { Database } from './store'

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
  PG_DATABASE_URL_AUTH:
    'postgresql://controlled:controlled@127.0.0.1:5432/auth_issue_10794'
})
const metadata: AllClientMetadata = {
  client_name: 'Synthetic scope regression',
  redirect_uris: ['http://127.0.0.1:19994/callback'],
  token_endpoint_auth_method: 'none',
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code']
}

function settings(): Configuration {
  createProvider(config, {} as Database, {} as Identity)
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
  })
  it('refuses HTTP callbacks outside local development', () => {
    expect(() =>
      validateClient(metadata, { ...config, AUTH_ENVIRONMENT: 'stage' })
    ).toThrow('invalid_client_metadata')
  })
})

describe('standard SDK registration request', () => {
  it('keeps the resource scopes resolved by SDK 1.32.2', async () => {
    const { auth } = await import('@modelcontextprotocol/sdk/client/auth.js')
    let registration: Record<string, unknown> | undefined
    let information:
      | import('@modelcontextprotocol/sdk/shared/auth.js').OAuthClientInformationMixed
      | undefined
    let authorization: URL | undefined
    let verifier: string | undefined
    const provider: import('@modelcontextprotocol/sdk/client/auth.js').OAuthClientProvider =
      {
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
        const url = String(input)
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
          validateClient(registration as AllClientMetadata, config)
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
