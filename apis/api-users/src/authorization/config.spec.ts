import { readConfig } from './config'

const base = {
  AUTH_ENVIRONMENT: 'local',
  AUTH_ISSUER: 'http://127.0.0.1:4011',
  AUTH_ADMIN_ORIGIN: 'http://127.0.0.1:4201',
  AUTH_AUDIENCE: 'http://127.0.0.1:4012/mcp',
  AUTH_GATEWAY_URL: 'http://127.0.0.1:4000/graphql',
  AUTH_FIREBASE_PROJECT_ID: 'controlled-permissions',
  AUTH_COOKIE_KEYS: 'controlled-cookie-key-with-at-least-32-characters',
  AUTH_JWKS: JSON.stringify({
    keys: [{ kty: 'RSA', d: 'fixture', kid: 'test' }]
  }),
  AUTH_INTROSPECTION_CLIENT_ID: 'permissions-client',
  AUTH_INTROSPECTION_CLIENT_SECRET:
    'controlled-introspection-secret-at-least-32',
  PG_DATABASE_URL_USERS_AUTH:
    'postgresql://controlled:controlled@127.0.0.1:5432/permissions'
}
const reads = {
  AUTH_EXCHANGE_CLIENT_SECRET: 'controlled-exchange-secret-at-least-32',
  AUTH_READ_OWNER_SECRET: 'controlled-read-owner-secret-at-least-32',
  AUTH_READ_GATEWAY_AUDIENCE: 'http://127.0.0.1:4000/mcp'
}
const permissions = {
  AUTH_PERMISSION_JOURNEYS_SECRET: 'controlled-journeys-secret-at-least-32',
  AUTH_PERMISSION_USERS_SECRET: 'controlled-users-secret-at-least-32'
}

describe('permission coordination configuration', () => {
  it('requires the dedicated Users credential and rejects migration authority', () => {
    expect(() =>
      readConfig({
        ...base,
        PG_DATABASE_URL_USERS_AUTH: undefined,
        PG_DATABASE_URL_AUTH: base.PG_DATABASE_URL_USERS_AUTH
      })
    ).toThrow()
    expect(() =>
      readConfig({
        ...base,
        PG_DATABASE_URL_USERS_AUTH_MIGRATION: base.PG_DATABASE_URL_USERS_AUTH
      })
    ).toThrow('Migration authority in runtime')
  })

  it('requires operator controls before enabling data access outside local development', () => {
    const stage = {
      ...base,
      ...reads,
      ...permissions,
      AUTH_ENVIRONMENT: 'stage',
      AUTH_ISSUER: 'https://auth.stage.example.invalid',
      AUTH_ADMIN_ORIGIN: 'https://admin.stage.example.invalid',
      AUTH_AUDIENCE: 'https://mcp.stage.example.invalid/mcp',
      AUTH_GATEWAY_URL: 'https://gateway.stage.example.invalid/graphql',
      AUTH_READ_GATEWAY_AUDIENCE:
        'https://gateway.stage.example.invalid/mcp/reads',
      PG_DATABASE_URL_USERS_AUTH:
        base.PG_DATABASE_URL_USERS_AUTH + '?sslmode=verify-full'
    }
    expect(() => readConfig(stage)).toThrow('Operational controls required')
    const mediaOnly = {
      ...stage,
      AUTH_EXCHANGE_CLIENT_SECRET: undefined,
      AUTH_READ_OWNER_SECRET: undefined,
      AUTH_READ_GATEWAY_AUDIENCE: undefined,
      AUTH_READ_MEDIA_SECRET: 'controlled-stage-media-at-least-32',
      AUTH_PERMISSION_MEDIA_SECRET:
        'controlled-stage-media-permission-at-least-32'
    }
    expect(() => readConfig(mediaOnly)).toThrow('Operational controls required')
    expect(
      readConfig({
        ...stage,
        AUTH_OPERATIONS_SECRET: 'controlled-stage-operator-at-least-32'
      }).AUTH_ENVIRONMENT
    ).toBe('stage')
  })

  it('keeps operator authority separate from every participant credential', () => {
    const configured = { ...base, ...reads, ...permissions }
    for (const secret of [
      ...Object.values(permissions),
      reads.AUTH_EXCHANGE_CLIENT_SECRET,
      reads.AUTH_READ_OWNER_SECRET,
      base.AUTH_INTROSPECTION_CLIENT_SECRET
    ])
      expect(() =>
        readConfig({ ...configured, AUTH_OPERATIONS_SECRET: secret })
      ).toThrow('Separate service credentials required')
    expect(() =>
      readConfig({ ...configured, AUTH_OPERATIONS_SECRET: 'short' })
    ).toThrow()
    expect(
      readConfig({
        ...configured,
        AUTH_OPERATIONS_SECRET: 'controlled-operator-secret-at-least-32'
      }).AUTH_OPERATIONS_SECRET
    ).toBe('controlled-operator-secret-at-least-32')
  })

  it('cannot enable granted reads without both permission owners', () => {
    expect(() => readConfig({ ...base, ...reads })).toThrow(
      'Permission participants required'
    )
    expect(() =>
      readConfig({
        ...base,
        ...reads,
        AUTH_PERMISSION_JOURNEYS_SECRET:
          permissions.AUTH_PERMISSION_JOURNEYS_SECRET
      })
    ).toThrow('Permission participants required')
    expect(readConfig({ ...base, ...reads, ...permissions })).toMatchObject(
      permissions
    )
  })

  it('uses in-process retirement without a Users participant credential when embedded', () => {
    const embedded = {
      ...base,
      ...reads,
      USERS_AUTHORIZATION_ENABLED: 'true',
      AUTH_PERMISSION_JOURNEYS_SECRET:
        permissions.AUTH_PERMISSION_JOURNEYS_SECRET
    }
    expect(readConfig(embedded).AUTH_PERMISSION_USERS_SECRET).toBeUndefined()
    expect(() =>
      readConfig({
        ...embedded,
        AUTH_PERMISSION_JOURNEYS_SECRET: undefined
      })
    ).toThrow('Permission participants required')
    expect(() =>
      readConfig({ ...embedded, USERS_AUTHORIZATION_ENABLED: 'false' })
    ).toThrow('Permission participants required')
    expect(() =>
      readConfig({
        ...embedded,
        AUTH_PERMISSION_USERS_SECRET: reads.AUTH_EXCHANGE_CLIENT_SECRET
      })
    ).toThrow('Separate service credentials required')
  })

  it.each([
    ['AUTH_PERMISSION_JOURNEYS_SECRET', 'AUTH_PERMISSION_USERS_SECRET'],
    ['AUTH_PERMISSION_JOURNEYS_SECRET', 'AUTH_READ_OWNER_SECRET'],
    ['AUTH_PERMISSION_USERS_SECRET', 'AUTH_EXCHANGE_CLIENT_SECRET'],
    ['AUTH_PERMISSION_USERS_SECRET', 'AUTH_INTROSPECTION_CLIENT_SECRET']
  ] as const)('separates %s from %s', (first, second) => {
    const configured = { ...base, ...reads, ...permissions }
    expect(() =>
      readConfig({ ...configured, [first]: configured[second] })
    ).toThrow('Separate service credentials required')
  })

  it('preserves disabled legacy operation but rejects a half-configured participant', () => {
    expect(readConfig(base).AUTH_PERMISSION_JOURNEYS_SECRET).toBeUndefined()
    expect(() =>
      readConfig({
        ...base,
        AUTH_PERMISSION_USERS_SECRET: permissions.AUTH_PERMISSION_USERS_SECRET
      })
    ).toThrow('Permission participants required')
  })
})
