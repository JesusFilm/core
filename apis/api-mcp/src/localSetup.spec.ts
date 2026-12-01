import { generateKeyPairSync } from 'node:crypto'

import {
  type LocalProfiles,
  preflight,
  validateLocalProfiles
} from '../../../tools/scripts/mcp-local'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048
})
const secret = (name: string) =>
  `controlled-${name}-secret-at-least-32-characters`
function fixture(): LocalProfiles {
  const issuer = 'http://127.0.0.1:4011'
  const audience = 'http://127.0.0.1:4000/mcp/reads'
  const db = (name: string) =>
    `postgresql://postgres:postgres@127.0.0.1:5432/${name}_issue_10795`
  const databases = {
    PG_DATABASE_URL_MEDIA: db('media'),
    PG_DATABASE_URL_JOURNEYS: db('journeys'),
    PG_DATABASE_URL_LANGUAGES: db('languages'),
    PG_DATABASE_URL_USERS: db('users')
  }
  const trust = {
    MCP_READ_ISSUER: issuer,
    MCP_READ_GATEWAY_AUDIENCE: audience,
    MCP_READ_ENVIRONMENT: 'local',
    MCP_READ_PUBLIC_KEY: JSON.stringify(publicKey.export({ format: 'jwk' }))
  }
  const workers = { REDIS_URL: '127.0.0.1', REDIS_PORT: '16379' }
  return {
    'api-auth': {
      AUTH_ENVIRONMENT: 'local',
      AUTH_ISSUER: issuer,
      AUTH_ADMIN_ORIGIN: 'http://127.0.0.1:4201',
      AUTH_AUDIENCE: 'http://127.0.0.1:4010/mcp',
      AUTH_GATEWAY_URL: 'http://127.0.0.1:4000',
      AUTH_FIREBASE_PROJECT_ID: 'synthetic',
      AUTH_COOKIE_KEYS: secret('cookie'),
      AUTH_JWKS: JSON.stringify({
        keys: [{ ...privateKey.export({ format: 'jwk' }), kid: 'synthetic' }]
      }),
      AUTH_INTROSPECTION_CLIENT_ID: 'local',
      AUTH_INTROSPECTION_CLIENT_SECRET: secret('introspection'),
      AUTH_EXCHANGE_CLIENT_SECRET: secret('exchange'),
      AUTH_READ_OWNER_SECRET: secret('owner'),
      AUTH_READ_GATEWAY_AUDIENCE: audience,
      AUTH_PERMISSION_JOURNEYS_SECRET: secret('journeys-permission'),
      AUTH_PERMISSION_USERS_SECRET: secret('users-permission'),
      AUTH_READ_MEDIA_SECRET: secret('media-read'),
      AUTH_PERMISSION_MEDIA_SECRET: secret('media-permission'),
      PG_DATABASE_URL_AUTH: db('auth')
    },
    'api-mcp': {
      MCP_AUTH_MODE: 'granted-reads',
      MCP_PUBLIC_URL: 'http://127.0.0.1:4010/mcp',
      MCP_ISSUER_URL: issuer,
      MCP_GATEWAY_URL: 'http://127.0.0.1:4000',
      MCP_EXCHANGE_CLIENT_SECRET: secret('exchange')
    },
    'api-gateway': {
      ...trust,
      MCP_READS_ENABLED: 'true',
      MCP_READ_OWNER_URL: 'http://127.0.0.1:4004/mcp/reads',
      GATEWAY_MCP_INTERNAL_SECRET: secret('gateway-owner')
    },
    'api-journeys': {
      ...trust,
      ...databases,
      ...workers,
      MCP_READS_ENABLED: 'true',
      MCP_READ_AUTHORITY_URL: issuer,
      MCP_MEDIA_ENABLED: 'true',
      MCP_MEDIA_OWNER_URL: 'http://127.0.0.1:4005/mcp/media-sources',
      MEDIA_MCP_INTERNAL_SECRET: secret('media-internal'),
      JOURNEYS_MCP_INTERNAL_SECRET: secret('gateway-owner'),
      JOURNEYS_MCP_AUTHORITY_SECRET: secret('owner'),
      MCP_PERMISSION_AUTHORITY_SECRET: secret('journeys-permission')
    },
    'api-media': {
      ...trust,
      ...databases,
      ...workers,
      MCP_MEDIA_ENABLED: 'true',
      MCP_READ_AUTHORITY_URL: issuer,
      MEDIA_MCP_INTERNAL_SECRET: secret('media-internal'),
      MEDIA_MCP_AUTHORITY_SECRET: secret('media-read'),
      MCP_PERMISSION_MEDIA_SECRET: secret('media-permission'),
      CLOUDFLARE_IMAGE_ACCOUNT: 'synthetic',
      UNSPLASH_ACCESS_KEY: secret('unsplash'),
      GOOGLE_APPLICATION_JSON: '{}',
      LAUNCH_DARKLY_SDK_KEY: secret('flags')
    },
    'api-users': {
      PG_DATABASE_URL_USERS: db('users'),
      MCP_READS_ENABLED: 'true',
      MCP_ACCOUNT_AUTHORITY_URL: issuer,
      MCP_ACCOUNT_AUTHORITY_SECRET: secret('users-permission')
    },
    'api-languages': { PG_DATABASE_URL_LANGUAGES: db('languages') }
  }
}

describe('local media preflight', () => {
  it('validates isolated matching participants without contacting a provider', async () => {
    const profiles = fixture()
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
    const probe = vi.fn().mockResolvedValue(undefined)
    const diagnostics = await preflight(profiles, probe)
    expect(probe).toHaveBeenCalledTimes(7)
    expect(
      diagnostics.filter((entry) => entry.state === 'reachable')
    ).toHaveLength(7)
    expect(diagnostics).toContainEqual({
      component: 'providers',
      category: 'live-verification',
      state: 'pending'
    })
    expect(JSON.stringify(diagnostics)).not.toContain(secret('unsplash'))
  })

  it('does not probe invalid remote, shared or incompatible configuration and redacts it', async () => {
    const profiles = fixture()
    profiles['api-media'].PG_DATABASE_URL_MEDIA =
      'postgresql://private:sentinel@production.invalid/media'
    profiles['api-media'].MCP_READ_ENVIRONMENT = 'stage'
    profiles['api-media'].MEDIA_MCP_AUTHORITY_SECRET = 'wrong'
    profiles['api-media'].UNSPLASH_ACCESS_KEY = ''
    const probe = vi.fn()
    const diagnostics = await preflight(profiles, probe)
    expect(probe).not.toHaveBeenCalled()
    expect(
      diagnostics
        .filter((entry) => entry.state === 'failed')
        .map((entry) => entry.category)
    ).toEqual(
      expect.arrayContaining([
        'local-databases',
        'issuer-binding',
        'credentials',
        'unsplash-provider-config'
      ])
    )
    expect(JSON.stringify(diagnostics)).not.toMatch(
      /sentinel|production.invalid|wrong/
    )
  })

  it('accepts intentional content-only mode and reports dependency loss without raw errors', async () => {
    const profiles = fixture()
    profiles['api-media'].MCP_MEDIA_ENABLED = 'false'
    profiles['api-journeys'].MCP_MEDIA_ENABLED = 'false'
    delete profiles['api-media'].UNSPLASH_ACCESS_KEY
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
    const diagnostics = await preflight(profiles, async (component) => {
      if (component === 'api-media')
        throw new Error('ECONNREFUSED private sentinel')
    })
    expect(diagnostics).toContainEqual({
      component: 'media',
      category: 'capabilities',
      state: 'disabled'
    })
    expect(diagnostics).toContainEqual({
      component: 'api-media',
      category: 'dependencies',
      state: 'failed'
    })
    expect(JSON.stringify(diagnostics)).not.toContain('sentinel')
  })
})
