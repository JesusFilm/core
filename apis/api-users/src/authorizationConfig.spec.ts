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
