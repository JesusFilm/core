import { generateKeyPairSync } from 'node:crypto'

import {
  type LocalProfiles,
  preflight,
  validateLocalProfiles
} from './mcp-local'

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
  const gatewaySigning = { GATEWAY_HMAC_SECRET: secret('gateway-signing') }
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
      PG_DATABASE_URL_USERS_AUTH: db('users').replace(
        'postgres:postgres@',
        'authority:fixture@'
      )
    },
    'api-mcp': {
      MCP_AUTH_MODE: 'granted-reads',
      MCP_PUBLIC_URL: 'http://127.0.0.1:4010/mcp',
      MCP_ISSUER_URL: issuer,
      MCP_GATEWAY_URL: 'http://127.0.0.1:4000',
      MCP_EXCHANGE_CLIENT_SECRET: secret('exchange')
    },
    'api-gateway': {
      ...gatewaySigning,
      ...trust,
      MCP_READS_ENABLED: 'true',
      MCP_READ_OWNER_URL: 'http://127.0.0.1:4004/mcp/reads',
      GATEWAY_MCP_INTERNAL_SECRET: secret('gateway-owner')
    },
    'api-journeys': {
      ...gatewaySigning,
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
      ...gatewaySigning,
      ...trust,
      ...databases,
      ...workers,
      MCP_MEDIA_ENABLED: 'true',
      MCP_READ_AUTHORITY_URL: issuer,
      MEDIA_MCP_INTERNAL_SECRET: secret('media-internal'),
      MEDIA_MCP_AUTHORITY_SECRET: secret('media-read'),
      MCP_PERMISSION_MEDIA_SECRET: secret('media-permission'),
      CLOUDFLARE_IMAGE_ACCOUNT: 'synthetic',
      CLOUDFLARE_ACCOUNT_ID: 'synthetic',
      CLOUDFLARE_IMAGES_TOKEN: secret('cloudflare'),
      UNSPLASH_ACCESS_KEY: secret('unsplash'),
      GOOGLE_APPLICATION_JSON: '{}',
      LAUNCH_DARKLY_SDK_KEY: secret('flags')
    },
    'api-users': {
      ...gatewaySigning,
      PG_DATABASE_URL_USERS: db('users'),
      MCP_READS_ENABLED: 'true',
      MCP_ACCOUNT_AUTHORITY_URL: issuer,
      MCP_ACCOUNT_AUTHORITY_SECRET: secret('users-permission')
    },
    'api-languages': {
      ...gatewaySigning,
      PG_DATABASE_URL_LANGUAGES: db('languages')
    }
  }
}

describe('local media preflight', () => {
  it('requires authority and profiles in the same Users logical database with separate credentials', () => {
    const profiles = fixture()
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
    profiles['api-auth'].PG_DATABASE_URL_USERS_AUTH =
      'postgresql://authority:fixture@127.0.0.1:5432/auth_issue_10795'
    expect(validateLocalProfiles(profiles)).toContainEqual({
      component: 'participants',
      category: 'database-consistency',
      state: 'failed'
    })
  })
  it('rejects reuse of the ordinary profile credential for authorization', () => {
    const profiles = fixture()
    profiles['api-auth'].PG_DATABASE_URL_USERS_AUTH =
      profiles['api-users'].PG_DATABASE_URL_USERS
    expect(validateLocalProfiles(profiles)).toContainEqual({
      component: 'participants',
      category: 'database-consistency',
      state: 'failed'
    })
  })

  it.each([
    'api-gateway',
    'api-journeys',
    'api-media',
    'api-users',
    'api-languages'
  ] as const)(
    'rejects missing or mismatched Gateway signing credentials in %s before probing',
    async (participant) => {
      for (const value of [secret('wrong-signing'), undefined, '', '   ']) {
        const profiles = fixture()
        profiles[participant].GATEWAY_HMAC_SECRET = value
        const probe = vi.fn().mockResolvedValue(undefined)
        const diagnostics = await preflight(profiles, probe)
        expect(diagnostics.filter((entry) => entry.state === 'failed')).toEqual(
          [
            {
              component: 'participants',
              category: 'credentials',
              state: 'failed'
            }
          ]
        )
        expect(probe).not.toHaveBeenCalled()
        expect(JSON.stringify(diagnostics)).not.toMatch(
          /controlled-|GATEWAY_HMAC_SECRET/
        )
      }
    }
  )

  it.each([undefined, '', '   ', ` ${secret('gateway-signing')} `])(
    'rejects an absent, blank or padded signing secret even when all profiles agree: %j',
    (value) => {
      const profiles = fixture()
      for (const env of Object.values(profiles)) env.GATEWAY_HMAC_SECRET = value
      expect(validateLocalProfiles(profiles)).toContainEqual({
        component: 'participants',
        category: 'credentials',
        state: 'failed'
      })
    }
  )

  it('requires Media GraphQL signing credentials in content-only MCP mode', async () => {
    const profiles = fixture()
    profiles['api-media'].MCP_MEDIA_ENABLED = 'false'
    profiles['api-journeys'].MCP_MEDIA_ENABLED = 'false'
    profiles['api-media'].GATEWAY_HMAC_SECRET = secret('wrong-signing')
    const probe = vi.fn().mockResolvedValue(undefined)
    expect(await preflight(profiles, probe)).toContainEqual({
      component: 'participants',
      category: 'credentials',
      state: 'failed'
    })
    expect(probe).not.toHaveBeenCalled()
  })

  it('checks enabled MCP authoring binding, credential and authority routing', () => {
    const profiles = fixture()
    Object.assign(profiles['api-mcp'], {
      MCP_AUTHORING_ENABLED: 'true',
      MCP_AUTHORING_INTERNAL_URL:
        'http://127.0.0.1:4010/internal/authoring/decision',
      MCP_AUTHORING_INTERNAL_SECRET: secret('wrong-authoring'),
      MCP_LAUNCH_DARKLY_SDK_KEY: secret('flags'),
      GOOGLE_APPLICATION_JSON: '{}',
      MCP_READ_ISSUER: profiles['api-journeys'].MCP_READ_ISSUER,
      MCP_READ_GATEWAY_AUDIENCE:
        profiles['api-journeys'].MCP_READ_GATEWAY_AUDIENCE,
      MCP_READ_ENVIRONMENT: 'stage',
      MCP_READ_PUBLIC_KEY: profiles['api-journeys'].MCP_READ_PUBLIC_KEY
    })
    expect(
      validateLocalProfiles(profiles)
        .filter((entry) => entry.state === 'failed')
        .map((entry) => entry.category)
    ).toEqual(
      expect.arrayContaining([
        'issuer-binding',
        'credentials',
        'authoring-participant'
      ])
    )
    profiles['api-mcp'].MCP_READ_ENVIRONMENT = 'local'
    profiles['api-mcp'].MCP_AUTHORING_INTERNAL_SECRET =
      profiles['api-journeys'].JOURNEYS_MCP_INTERNAL_SECRET
    profiles['api-journeys'].MCP_AUTHORING_AUTHORITY_URL =
      profiles['api-mcp'].MCP_AUTHORING_INTERNAL_URL
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
  })
  it('rejects driver query overrides that could redirect a loopback URL to shared state', () => {
    for (const query of [
      'host=remote.invalid',
      'database=journeys',
      'dbname=journeys',
      'hostaddr=192.0.2.1',
      'port=5433'
    ]) {
      const profiles = fixture()
      profiles['api-media'].PG_DATABASE_URL_MEDIA += `?${query}`
      expect(validateLocalProfiles(profiles)).toContainEqual({
        component: 'api-media',
        category: 'local-databases',
        state: 'failed'
      })
    }
  })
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
