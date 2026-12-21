import OidcProvider, {
  type AllClientMetadata,
  type Configuration,
  errors,
  interactionPolicy
} from 'oidc-provider'

import { isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import type { AuthConfig } from './config'
import { journeyScopes, supportedScopes } from './consent'
import type { Identity } from './identity'
import { createMetadataFetcher } from './metadataFetch'
import { type Database, adapterFactory, databaseTime } from './store'

const chatGptOrigin = 'https://chatgpt.com'
const chatGptClientId = `${chatGptOrigin}/oauth/client.json`
const chatGptJwks = `${chatGptOrigin}/oauth/jwks.json`
const chatGptCallback = `${chatGptOrigin}/connector_platform_oauth_redirect`
const hostedClientCallbacks = new Map([
  [chatGptClientId, chatGptCallback],
  [`${chatGptOrigin}/oauth/public-client.json`, chatGptCallback],
  [
    'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'https://claude.ai/api/mcp/auth_callback'
  ]
])
const jwtBearerGrant = 'urn:ietf:params:oauth:grant-type:jwt-bearer'

function isLoopbackCallback(redirect: string): boolean {
  if (typeof redirect !== 'string') return false
  const url = URL.parse(redirect)
  return (
    url != null &&
    /^http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost)(?::\d+)?(?:\/|$)/u.test(
      redirect
    ) &&
    url.port !== '0' &&
    !/[\s\\#]/u.test(redirect)
  )
}

function isTrustedMetadataClient(
  config: AuthConfig,
  clientId?: string
): boolean {
  const origin = clientId ? URL.parse(clientId)?.origin : undefined
  return origin !== undefined && config.AUTH_CIMD_ORIGINS.includes(origin)
}

export function validateClient(
  metadata: AllClientMetadata,
  config: AuthConfig
): void {
  if (
    metadata.client_id === config.AUTH_INTROSPECTION_CLIENT_ID &&
    metadata.client_secret === config.AUTH_INTROSPECTION_CLIENT_SECRET &&
    metadata.grant_types?.length === 0 &&
    metadata.redirect_uris?.length === 0
  )
    return
  const hostedCallback = hostedClientCallbacks.get(metadata.client_id ?? '')
  const hosted = hostedCallback !== undefined
  if (
    hosted &&
    (!isTrustedMetadataClient(config, metadata.client_id) ||
      metadata.redirect_uris?.length !== 1 ||
      metadata.redirect_uris[0] !== hostedCallback)
  )
    throw new errors.InvalidClientMetadata('Unsupported hosted client callback')

  const signedChatGpt =
    metadata.client_id === chatGptClientId &&
    metadata.token_endpoint_auth_method === 'private_key_jwt' &&
    metadata.token_endpoint_auth_signing_alg === 'RS256' &&
    metadata.jwks_uri === chatGptJwks
  const authMethods = metadata.token_endpoint_auth_methods_supported
  if (
    authMethods !== undefined &&
    (!Array.isArray(authMethods) ||
      !authMethods.length ||
      authMethods.some(
        (method) =>
          method !== 'none' && !(signedChatGpt && method === 'private_key_jwt')
      ) ||
      (signedChatGpt && !authMethods.includes('private_key_jwt')))
  )
    throw new errors.InvalidClientMetadata('Unsupported client authentication')

  // Hosted clients also publish grants for managed authorization. Only use
  // their authorization-code and refresh-token grants in NextSteps.
  if (hosted && Array.isArray(metadata.grant_types)) {
    metadata.grant_types = metadata.grant_types.filter(
      (grant) => grant !== jwtBearerGrant
    )
  }

  if (
    (metadata.scope !== undefined &&
      (typeof metadata.scope !== 'string' ||
        metadata.scope
          .split(' ')
          .some((scope) => !supportedScopes.includes(scope)))) ||
    (!signedChatGpt && metadata.token_endpoint_auth_method !== 'none') ||
    (metadata.grant_types !== undefined &&
      (!Array.isArray(metadata.grant_types) ||
        metadata.grant_types.some(
          (type) => !['authorization_code', 'refresh_token'].includes(type)
        ))) ||
    (metadata.response_types !== undefined &&
      (!Array.isArray(metadata.response_types) ||
        metadata.response_types.some((type) => type !== 'code'))) ||
    (!signedChatGpt && metadata.jwks_uri) ||
    metadata.jwks ||
    metadata.sector_identifier_uri ||
    metadata.request_uris ||
    !Array.isArray(metadata.redirect_uris) ||
    !metadata.redirect_uris.length ||
    metadata.redirect_uris.length > 5 ||
    (metadata.client_name?.length ?? 0) > 120
  )
    throw new errors.InvalidClientMetadata('Unsupported client metadata')
  // Some native CIMD clients omit application_type. Limit the inference to
  // trusted metadata documents whose registered callbacks are all loopback.
  const native =
    metadata.application_type === 'native' ||
    ((metadata.application_type === undefined ||
      metadata.application_type === 'web') &&
      isTrustedMetadataClient(config, metadata.client_id) &&
      metadata.redirect_uris.every(isLoopbackCallback))
  for (const redirect of metadata.redirect_uris) {
    const url = typeof redirect === 'string' ? URL.parse(redirect) : null
    if (
      url === null ||
      (url.protocol !== 'https:' &&
        !(
          (native || config.AUTH_ENVIRONMENT === 'local') &&
          isLoopbackCallback(redirect)
        )) ||
      url.username ||
      url.password ||
      redirect.includes('#') ||
      redirect.length > 2048
    ) {
      throw new errors.InvalidClientMetadata('Unsafe redirect')
    }
  }
  if (native) metadata.application_type = 'native'
}

export function createProvider(
  config: AuthConfig,
  db: Database,
  identity: Identity
): { provider: OidcProvider; close: () => Promise<void> } {
  const metadata = createMetadataFetcher()
  const policy = interactionPolicy.base()
  policy
    .get('consent')!
    .checks.add(
      new interactionPolicy.Check(
        'explicit_approval',
        'Explicit approval required',
        (ctx) => !ctx.oidc.result?.consent
      )
    )
  const settings: Configuration = {
    adapter: adapterFactory(db, config, async (evidence) => {
      await identity.check(evidence)
    }),
    jwks: config.AUTH_JWKS,
    cookies: {
      keys: config.AUTH_COOKIE_KEYS,
      short: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.AUTH_ENVIRONMENT !== 'local'
      },
      long: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.AUTH_ENVIRONMENT !== 'local'
      }
    },
    clients: [
      {
        client_id: config.AUTH_INTROSPECTION_CLIENT_ID,
        client_secret: config.AUTH_INTROSPECTION_CLIENT_SECRET,
        grant_types: [],
        response_types: [],
        redirect_uris: [],
        token_endpoint_auth_method: 'client_secret_basic'
      },
      ...config.AUTH_CLIENTS.map((client) => ({
        ...client,
        token_endpoint_auth_method: 'none' as const,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'] as const
      }))
    ],
    clientDefaults: {
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code']
    },
    clientAuthMethods: config.AUTH_CIMD_ORIGINS.includes(chatGptOrigin)
      ? ['none', 'private_key_jwt', 'client_secret_basic']
      : ['none', 'client_secret_basic'],
    extraClientMetadata: {
      properties: ['journeys_policy'],
      validator(_ctx, _key, _value, metadata) {
        validateClient(metadata, config)
      }
    },
    responseTypes: ['code'],
    scopes: supportedScopes,
    pkce: { required: () => true },
    interactions: {
      policy,
      url: (_ctx, interaction) => `/interaction/${interaction.uid}`
    },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      registration: { enabled: true, issueRegistrationAccessToken: false },
      registrationManagement: { enabled: false },
      introspection: {
        enabled: true,
        allowedPolicy: (ctx) =>
          ctx.oidc.client?.clientId === config.AUTH_INTROSPECTION_CLIENT_ID
      },
      clientIdMetadataDocument: {
        enabled: config.AUTH_CIMD_ORIGINS.length > 0,
        ack: 'draft-03',
        allowFetch: (_ctx, clientId) =>
          isTrustedMetadataClient(config, clientId),
        allowClient: (_ctx, client) =>
          isTrustedMetadataClient(config, client.clientId)
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => config.AUTH_AUDIENCE,
        useGrantedResource: () => true,
        getResourceServerInfo: (_ctx, resource) => {
          if (resource !== config.AUTH_AUDIENCE)
            throw new errors.InvalidTarget('Invalid resource')
          return {
            scope: journeyScopes.join(' '),
            audience: config.AUTH_AUDIENCE,
            accessTokenFormat: 'opaque',
            accessTokenTTL: 300
          }
        }
      }
    },
    extraParams: {
      redirect_uri(ctx, value, client) {
        if (
          !value ||
          (!client.redirectUris?.includes(value) &&
            !(
              client.applicationType === 'native' &&
              isLoopbackCallback(value) &&
              client.redirectUriAllowed(value)
            ))
        )
          throw new errors.InvalidRequest('Registered redirect required')
        if (ctx.oidc.params?.resource !== config.AUTH_AUDIENCE)
          throw new errors.InvalidTarget('Explicit resource required')
      }
    },
    ttl: {
      AccessToken: 300,
      AuthorizationCode: 60,
      Interaction: 600,
      Session: 600,
      Grant: 366 * 86400,
      RefreshToken: 366 * 86400
    },
    issueRefreshToken: (_ctx, client) =>
      client.grantTypeAllowed('refresh_token'),
    rotateRefreshToken: true,
    expiresWithSession: () => false,
    findAccount: (_ctx, accountId) => ({
      accountId,
      claims: () => ({ sub: accountId })
    }),
    loadExistingGrant: async (ctx) => {
      const grantId = ctx.oidc.result?.consent?.grantId
      return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined
    },
    async extraTokenClaims(_ctx, token) {
      const connection =
        'grantId' in token && token.grantId
          ? await db.userAIAgent.findUnique({
              where: { grantId: token.grantId }
            })
          : null
      if (
        !connection ||
        !isDynamicPolicy(connection) ||
        connection.revokedAt ||
        connection.expiresAt <= (await databaseTime(db))
      )
        throw new errors.InvalidGrant('Consent unavailable')
      await identity.check({
        userId: connection.userId,
        authTime: connection.firebaseAuthTime,
        createdAt: connection.firebaseCreatedAt
      })
      return {
        iss: config.AUTH_ISSUER,
        environment: connection.environment,
        connection_id: connection.id,
        grant_version: connection.version,
        consent_expires_at: Math.floor(connection.expiresAt.getTime() / 1000),
        policy: connection.policy,
        policy_version: connection.policyVersion,
        mode: connection.mode
      }
    },
    fetch: metadata.fetch,
    fetchResponseBodyLimits: {
      'client_id metadata document': 16384,
      jwks_uri: 8192,
      sector_identifier_uri: 8192
    },
    renderError(ctx, output) {
      ctx.type = 'application/json'
      ctx.body = { error: output.error }
    }
  }
  const provider = new OidcProvider(config.AUTH_ISSUER, settings)
  provider.silent = true
  provider.on('authorization.error', (ctx) => {
    ctx.state.authorizationDenied = true
  })
  provider.on('server_error', () => undefined)
  return { provider, close: metadata.close }
}
