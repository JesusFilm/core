import { serverHost } from '@core/yoga/serverHost'

import {
  readUsersAuthorizationConfig,
  usersAuthorizationEnabled
} from './authorizationConfig'

const enabled = {
  USERS_AUTHORIZATION_ENABLED: 'true',
  USERS_AUTHORIZATION_PRIVATE_ORIGIN: 'http://127.0.0.1:4002',
  AUTH_ENVIRONMENT: 'local',
  AUTH_ISSUER: 'http://localhost:4002',
  AUTH_ADMIN_ORIGIN: 'http://localhost:4201',
  AUTH_AUDIENCE: 'http://localhost:4012/mcp',
  AUTH_GATEWAY_URL: 'http://localhost:4000/graphql',
  AUTH_FIREBASE_PROJECT_ID: 'synthetic-users',
  AUTH_COOKIE_KEYS: 'synthetic-cookie-key-at-least-32-characters',
  AUTH_JWKS: JSON.stringify({
    keys: [{ kty: 'RSA', d: 'fixture', kid: 'test' }]
  }),
  AUTH_INTROSPECTION_CLIENT_ID: 'introspection',
  AUTH_INTROSPECTION_CLIENT_SECRET:
    'synthetic-introspection-secret-at-least-32',
  PG_DATABASE_URL_USERS:
    'postgresql://profiles:unused@localhost:5432/users_issue_10779',
  PG_DATABASE_URL_USERS_AUTH:
    'postgresql://authority:unused@localhost:5432/users_issue_10779'
}

describe('Users authorization configuration', () => {
  it('binds normal local API listeners to loopback and keeps explicit deployment binds', () => {
    expect(serverHost({})).toBe('127.0.0.1')
    expect(serverHost({ NODE_ENV: 'development' })).toBe('127.0.0.1')
    expect(serverHost({ NODE_ENV: 'production' })).toBe('0.0.0.0')
    expect(serverHost({ API_HOST: '::1' })).toBe('::1')
  })

  it('disables authorization without requiring issuer secrets', () => {
    expect(usersAuthorizationEnabled({})).toBe(false)
    expect(readUsersAuthorizationConfig({})).toBeUndefined()
    expect(
      readUsersAuthorizationConfig({ USERS_AUTHORIZATION_ENABLED: 'false' })
    ).toBeUndefined()
  })

  it.each(['TRUE', '1', ''])('rejects ambiguous enable flag %j', (value) => {
    expect(() =>
      readUsersAuthorizationConfig({ USERS_AUTHORIZATION_ENABLED: value })
    ).toThrow()
  })

  it('uses the existing provider configuration and a separate credential for the same database', () => {
    expect(readUsersAuthorizationConfig(enabled)).toMatchObject({
      publicHost: 'localhost:4002',
      privateHost: '127.0.0.1:4002',
      config: { AUTH_FIREBASE_PROJECT_ID: 'synthetic-users' }
    })
  })

  it('configures the staging public port and exact Gateway Host explicitly', () => {
    expect(
      readUsersAuthorizationConfig({
        ...enabled,
        USERS_AUTHORIZATION_PUBLIC_PORT: '8080',
        USERS_AUTHORIZATION_GATEWAY_HOST: 'api-users.stage.internal:4002'
      })
    ).toMatchObject({
      publicPort: 8080,
      gatewayHost: 'api-users.stage.internal:4002'
    })
  })

  it.each(['', '0', '-1', '65536', '4002', '8080.5', '8e3', ' 8080 '])(
    'rejects an invalid or colliding public port %j',
    (publicPort) => {
      expect(() =>
        readUsersAuthorizationConfig({
          ...enabled,
          USERS_AUTHORIZATION_PUBLIC_PORT: publicPort,
          USERS_AUTHORIZATION_GATEWAY_HOST: 'api-users.stage.internal:4002'
        })
      ).toThrow()
    }
  )

  it.each([
    undefined,
    '',
    'http://gateway:4002',
    'gateway:4002/path',
    'user@gateway:4002',
    'gateway:4002?query',
    'gateway:4002#fragment',
    'gateway:4002 ',
    'Gateway:4002',
    enabled.AUTH_ISSUER.slice('http://'.length),
    '127.0.0.1:4002'
  ])(
    'requires a separate exact Gateway Host for two listeners: %j',
    (gatewayHost) => {
      expect(() =>
        readUsersAuthorizationConfig({
          ...enabled,
          USERS_AUTHORIZATION_PUBLIC_PORT: '8080',
          USERS_AUTHORIZATION_GATEWAY_HOST: gatewayHost
        })
      ).toThrow()
    }
  )

  it('ignores listener settings when authorization is disabled', () => {
    expect(
      readUsersAuthorizationConfig({
        USERS_AUTHORIZATION_PUBLIC_PORT: 'invalid',
        USERS_AUTHORIZATION_GATEWAY_HOST: 'invalid'
      })
    ).toBeUndefined()
    expect(readUsersAuthorizationConfig(enabled)?.publicPort).toBeUndefined()
  })

  it.each([
    { USERS_AUTHORIZATION_PRIVATE_ORIGIN: undefined },
    { USERS_AUTHORIZATION_PRIVATE_ORIGIN: enabled.AUTH_ISSUER },
    {
      USERS_AUTHORIZATION_PRIVATE_ORIGIN: 'http://user:password@private.example'
    },
    { USERS_AUTHORIZATION_PRIVATE_ORIGIN: 'http://private.example/path' },
    { PG_DATABASE_URL_USERS_AUTH: enabled.PG_DATABASE_URL_USERS },
    {
      PG_DATABASE_URL_USERS_AUTH:
        'postgresql://authority:unused@localhost:5432/auth'
    },
    {
      PG_DATABASE_URL_USERS_AUTH:
        'postgresql://authority:unused@elsewhere:5432/users_issue_10779'
    },
    {
      PG_DATABASE_URL_USERS_AUTH:
        'postgresql://authority:unused@localhost:5432/users_issue_10779?schema=other'
    },
    {
      PG_DATABASE_URL_USERS_AUTH_MIGRATION:
        'postgresql://migrator:unused@localhost/users_issue_10779'
    },
    { AUTH_JWKS: undefined }
  ])('rejects invalid embedded configuration %j', (changed) => {
    expect(() =>
      readUsersAuthorizationConfig({ ...enabled, ...changed })
    ).toThrow()
  })
})
