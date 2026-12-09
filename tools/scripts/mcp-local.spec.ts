import { generateKeyPairSync } from 'node:crypto'
import { type ChildProcess, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createConnection, type Socket } from 'node:net'

import { PrismaPg } from '@prisma/adapter-pg'

import {
  environmentBinding,
  readConfig as authConfig
} from '../../apis/api-users/src/authorization/config'
import { readConfig as mcpConfig } from '../../mcps/next-steps/src/config'
import { configuredMedia } from '../../libs/yoga/src/mcp/mediaAvailability'

import {
  type LocalProfiles,
  applyLocalProfileDefaults,
  checkAuthorityTopology,
  checkStartPorts,
  preflight,
  localParticipants,
  localMain,
  superviseLocalProcess,
  validateLocalProfiles
} from './mcp-local'

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: vi.fn()
}))
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  readFile: vi.fn()
}))
vi.mock('node:net', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:net')>()),
  createConnection: vi.fn()
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048
})
const secret = (name: string) =>
  `controlled-${name}-secret-at-least-32-characters`
function fixture(): LocalProfiles {
  const issuer = 'http://localhost:14879'
  const privateOrigin = 'http://127.0.0.1:4002'
  const audience = 'http://127.0.0.1:4000/mcp/reads'
  const db = (name: string) =>
    `postgresql://postgres:postgres@127.0.0.1:5432/${name}_issue_10780`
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
  const authority = {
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
    AUTH_READ_MEDIA_SECRET: secret('media-read'),
    AUTH_PERMISSION_MEDIA_SECRET: secret('media-permission'),
    PG_DATABASE_URL_USERS_AUTH: db('users').replace(
      'postgres:postgres@',
      'authority:fixture@'
    )
  }
  return {
    'mcp-next-steps': {
      MCP_AUTH_MODE: 'granted-reads',
      MCP_AUTHORING_ENABLED: 'false',
      MCP_PUBLIC_URL: 'http://127.0.0.1:4010/mcp',
      MCP_ISSUER_URL: issuer,
      MCP_AUTHORITY_URL: privateOrigin,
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
      JOURNEYS_ADMIN_URL: 'http://127.0.0.1:4201',
      MCP_READS_ENABLED: 'true',
      MCP_READ_AUTHORITY_URL: privateOrigin,
      MCP_EDITS_ENABLED: 'false',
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
      JOURNEYS_ADMIN_URL: 'http://127.0.0.1:4201',
      MCP_MEDIA_ENABLED: 'true',
      MCP_READ_AUTHORITY_URL: privateOrigin,
      MEDIA_MCP_INTERNAL_SECRET: secret('media-internal'),
      MEDIA_MCP_AUTHORITY_SECRET: secret('media-read'),
      MCP_PERMISSION_MEDIA_SECRET: secret('media-permission'),
      MCP_IMAGE_UPLOADS_ENABLED: 'false',
      CLOUDFLARE_IMAGE_ACCOUNT: 'synthetic',
      CLOUDFLARE_ACCOUNT_ID: 'synthetic',
      CLOUDFLARE_IMAGES_TOKEN: secret('cloudflare'),
      UNSPLASH_ACCESS_KEY: secret('unsplash'),
      GOOGLE_APPLICATION_JSON: '{}',
      LAUNCH_DARKLY_SDK_KEY: secret('flags')
    },
    'api-users': {
      ...gatewaySigning,
      ...authority,
      ...workers,
      USERS_AUTHORIZATION_ENABLED: 'true',
      USERS_AUTHORIZATION_PRIVATE_ORIGIN: privateOrigin,
      GOOGLE_APPLICATION_JSON: JSON.stringify({ project_id: 'synthetic' }),
      PG_DATABASE_URL_USERS: db('users'),
      MCP_READS_ENABLED: 'true'
    },
    'api-analytics': {
      ...gatewaySigning,
      PG_DATABASE_URL_ANALYTICS: db('analytics')
    },
    'journeys-admin': { MCP_ISSUER_URL: issuer },
    'api-languages': {
      ...gatewaySigning,
      ...workers,
      PG_DATABASE_URL_LANGUAGES: db('languages')
    }
  }
}

// Project-scoped removal inventory from #10943, including runtime-owned defaults.
const removedSettings = {
  'api-users': [
    'AUTH_AUDIENCE',
    'AUTH_ENVIRONMENT',
    'AUTH_GATEWAY_URL',
    'AUTH_INTROSPECTION_CLIENT_ID',
    'AUTH_ISSUER',
    'AUTH_READ_GATEWAY_AUDIENCE',
    'USERS_AUTHORIZATION_ENABLED',
    'USERS_AUTHORIZATION_PRIVATE_ORIGIN'
  ],
  'api-gateway': [
    'MCP_READS_ENABLED',
    'MCP_READ_ENVIRONMENT',
    'MCP_READ_GATEWAY_AUDIENCE',
    'MCP_READ_ISSUER',
    'MCP_READ_OWNER_URL'
  ],
  'api-journeys': [
    'MCP_AUTHORING_AUTHORITY_URL',
    'MCP_EDITS_ENABLED',
    'MCP_IMAGE_GENERATION_ENABLED',
    'MCP_IMAGE_UPLOADS_ENABLED',
    'MCP_MEDIA_ENABLED',
    'MCP_MEDIA_OWNER_URL',
    'MCP_READS_ENABLED',
    'MCP_READ_AUTHORITY_URL',
    'MCP_READ_ENVIRONMENT',
    'MCP_READ_GATEWAY_AUDIENCE',
    'MCP_READ_ISSUER',
    'MCP_VIDEO_UPLOADS_ENABLED'
  ],
  'api-media': [
    'MCP_GENERATION_OBSERVATION_MS',
    'MCP_GENERATION_POLL_INTERVAL_MS',
    'MCP_IMAGE_GENERATION_ENABLED',
    'MCP_IMAGE_UPLOADS_ENABLED',
    'MCP_MEDIA_ENABLED',
    'MCP_MEDIA_UPLOAD_LIMIT',
    'MCP_READ_AUTHORITY_URL',
    'MCP_READ_ENVIRONMENT',
    'MCP_READ_GATEWAY_AUDIENCE',
    'MCP_READ_ISSUER',
    'MCP_VIDEO_UPLOADS_ENABLED'
  ],
  'mcp-next-steps': [
    'MCP_ADMISSION_ENABLED',
    'MCP_AUTHORING_ENABLED',
    'MCP_AUTHORING_INTERNAL_URL',
    'MCP_AUTHORITY_URL',
    'MCP_AUTH_MODE',
    'MCP_DRAIN_DEADLINE_MS',
    'MCP_GATEWAY_URL',
    'MCP_HOST',
    'MCP_MAX_CONCURRENT_REQUESTS',
    'MCP_MAX_REQUEST_BYTES',
    'MCP_MAX_RESPONSE_BYTES',
    'MCP_PORT',
    'MCP_READ_ENVIRONMENT',
    'MCP_READ_GATEWAY_AUDIENCE',
    'MCP_READ_ISSUER',
    'MCP_REQUEST_DEADLINE_MS'
  ]
} satisfies Partial<Record<keyof LocalProfiles, string[]>>

function cleanedFixture(): LocalProfiles {
  const profiles = fixture()
  Object.assign(profiles['mcp-next-steps'], {
    MCP_READ_PUBLIC_KEY: profiles['api-journeys'].MCP_READ_PUBLIC_KEY,
    MCP_AUTHORING_INTERNAL_SECRET: secret('gateway-owner'),
    MCP_LAUNCH_DARKLY_SDK_KEY: secret('flags'),
    GOOGLE_APPLICATION_JSON: JSON.stringify({ project_id: 'synthetic' })
  })
  Object.assign(profiles['api-media'], {
    MUX_UGC_ACCESS_TOKEN_ID: 'synthetic-token-id',
    MUX_UGC_SECRET_KEY: secret('mux'),
    MCP_MEDIA_INGRESS_URL: 'http://127.0.0.1:4201'
  })
  profiles['journeys-admin'].MCP_MEDIA_INGRESS_URL = 'http://127.0.0.1:4201'
  profiles['api-users'].AUTH_CLIENTS = JSON.stringify([
    {
      client_id: 'existing-client',
      client_name: 'Existing client',
      redirect_uris: ['http://127.0.0.1:14900/callback']
    }
  ])
  for (const [participant, names] of Object.entries(removedSettings))
    for (const name of names)
      delete profiles[participant as keyof LocalProfiles][name]
  return profiles
}

function mockProfileFiles(profiles: LocalProfiles) {
  vi.mocked(readFile).mockImplementation(async (path) => {
    const participant = String(path).split('/').at(-1)!.replace('.env', '')
    return Object.entries(profiles[participant as keyof LocalProfiles])
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => `${name}=${value}`)
      .join('\n')
  })
}

describe('local profile defaults after Doppler cleanup', () => {
  it('resolves the 52 absent settings without restoring unused credentials or runtime defaults', () => {
    const profiles = cleanedFixture()
    expect(Object.values(removedSettings).flat()).toHaveLength(52)
    for (const [participant, names] of Object.entries(removedSettings))
      for (const name of names)
        expect(
          profiles[participant as keyof LocalProfiles][name]
        ).toBeUndefined()
    applyLocalProfileDefaults(profiles)
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
    expect(profiles['api-users']).toMatchObject({
      AUTH_ISSUER: profiles['mcp-next-steps'].MCP_ISSUER_URL,
      AUTH_AUDIENCE: profiles['mcp-next-steps'].MCP_PUBLIC_URL,
      AUTH_ADMIN_ORIGIN: profiles['api-journeys'].JOURNEYS_ADMIN_URL,
      AUTH_GATEWAY_URL: 'http://127.0.0.1:4000',
      AUTH_READ_GATEWAY_AUDIENCE: 'http://127.0.0.1:4000/mcp/reads',
      AUTH_ENVIRONMENT: 'local',
      AUTH_INTROSPECTION_CLIENT_ID: 'local'
    })
    expect(profiles['mcp-next-steps']).toMatchObject({
      MCP_AUTHORITY_URL: 'http://127.0.0.1:4002',
      MCP_AUTHORING_INTERNAL_URL:
        'http://127.0.0.1:4010/internal/authoring/decision',
      MCP_AUTH_MODE: 'granted-reads',
      MCP_AUTHORING_ENABLED: 'true'
    })
    expect(profiles['api-gateway'].MCP_READ_OWNER_URL).toBe(
      'http://127.0.0.1:4004/mcp/reads'
    )
    expect(profiles['api-journeys'].MCP_MEDIA_OWNER_URL).toBe(
      'http://127.0.0.1:4005/mcp/media-sources'
    )
    for (const participant of ['api-media', 'api-journeys'] as const)
      expect(profiles[participant]).toMatchObject({
        MCP_MEDIA_ENABLED: 'true',
        MCP_IMAGE_UPLOADS_ENABLED: 'true',
        MCP_VIDEO_UPLOADS_ENABLED: 'true',
        MCP_IMAGE_GENERATION_ENABLED: 'false'
      })
    const runtime = mcpConfig(profiles['mcp-next-steps'])
    expect(runtime).toMatchObject({
      host: '127.0.0.1',
      port: 4010,
      admissionEnabled: true
    })
    for (const name of removedSettings['mcp-next-steps'].filter((name) =>
      /HOST|PORT|ADMISSION|DEADLINE|BYTES|CONCURRENT/.test(name)
    ))
      expect(profiles['mcp-next-steps'][name]).toBeUndefined()
    for (const name of [
      'MCP_MEDIA_UPLOAD_LIMIT',
      'MCP_GENERATION_POLL_INTERVAL_MS',
      'MCP_GENERATION_OBSERVATION_MS'
    ])
      expect(profiles['api-media'][name]).toBeUndefined()
    expect(profiles['api-users'].AUTH_PERMISSION_USERS_SECRET).toBeUndefined()
    expect(profiles['mcp-next-steps'].MUX_UGC_ACCESS_TOKEN_ID).toBeUndefined()
    expect(profiles['mcp-next-steps'].MUX_UGC_SECRET_KEY).toBeUndefined()
    expect(authConfig(profiles['api-users']).AUTH_CLIENTS[0].client_id).toBe(
      'existing-client'
    )
  })

  it('follows listener and local URL overrides while preserving approval and verification bindings', async () => {
    const profiles = cleanedFixture()
    profiles['mcp-next-steps'].MCP_PORT = '15410'
    profiles['mcp-next-steps'].MCP_GATEWAY_URL = 'http://localhost:4000/'
    profiles['api-users'].USERS_AUTHORIZATION_PRIVATE_ORIGIN =
      'http://localhost:4002'
    profiles['api-gateway'].MCP_READ_OWNER_URL =
      'http://localhost:4004/mcp/reads'
    profiles['api-journeys'].MCP_MEDIA_OWNER_URL =
      'http://localhost:4005/mcp/media-sources'
    const before = structuredClone(profiles)
    applyLocalProfileDefaults(profiles)
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
    expect(environmentBinding(authConfig(profiles['api-users']))).toBe(
      environmentBinding(authConfig(fixture()['api-users']))
    )
    for (const participant of [
      'mcp-next-steps',
      'api-gateway',
      'api-journeys',
      'api-media'
    ] as const) {
      expect(profiles[participant].MCP_READ_PUBLIC_KEY).toBe(
        before[participant].MCP_READ_PUBLIC_KEY
      )
      expect(profiles[participant].MCP_READ_GATEWAY_AUDIENCE).toBe(
        'http://localhost:4000/mcp/reads'
      )
      expect(profiles[participant].MCP_READ_ISSUER).toBe(
        before['mcp-next-steps'].MCP_ISSUER_URL
      )
    }
    expect(profiles['mcp-next-steps'].MCP_PUBLIC_URL).toBe(
      before['mcp-next-steps'].MCP_PUBLIC_URL
    )
    expect(profiles['api-journeys'].MCP_AUTHORING_AUTHORITY_URL).toBe(
      'http://127.0.0.1:15410/internal/authoring/decision'
    )
    expect(profiles['mcp-next-steps'].MCP_AUTHORITY_URL).toBe(
      'http://localhost:4002'
    )
    const listening = vi.fn().mockRejectedValue(new Error('refused'))
    await checkStartPorts(mcpConfig(profiles['mcp-next-steps']).port, listening)
    expect(listening).toHaveBeenCalledWith('127.0.0.1', 15410)
    expect(listening).not.toHaveBeenCalledWith('127.0.0.1', 4010)
  })

  it('preserves explicit opt-outs, source selection and opt-in generation', () => {
    for (const settings of [
      { MCP_MEDIA_ENABLED: 'false' },
      { MCP_IMAGE_UPLOADS_ENABLED: 'false' },
      { MCP_VIDEO_UPLOADS_ENABLED: 'false' },
      { MCP_IMAGE_GENERATION_ENABLED: 'true' }
    ]) {
      const profiles = cleanedFixture()
      profiles['api-journeys'].MCP_EDITS_ENABLED = 'false'
      Object.assign(profiles['api-media'], settings)
      applyLocalProfileDefaults(profiles)
      expect(profiles['mcp-next-steps'].MCP_AUTHORING_ENABLED).toBe('false')
      expect(
        validateLocalProfiles(profiles).filter(
          (entry) => entry.state === 'failed'
        )
      ).toEqual([])
      for (const [name, value] of Object.entries(settings))
        expect(profiles['api-media'][name]).toBe(value)
      if (settings.MCP_MEDIA_ENABLED !== 'false')
        expect(profiles['api-journeys'].MCP_MEDIA_ENABLED).toBe('true')
    }
  })

  it('defaults edits off when MCP authoring is explicitly disabled', () => {
    const profiles = cleanedFixture()
    profiles['mcp-next-steps'].MCP_AUTHORING_ENABLED = 'false'
    applyLocalProfileDefaults(profiles)
    expect(profiles['api-journeys'].MCP_EDITS_ENABLED).toBe('false')
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
  })

  it.each([
    [
      'api-media',
      { MCP_IMAGE_UPLOADS_ENABLED: 'false', MCP_VIDEO_UPLOADS_ENABLED: 'true' }
    ],
    [
      'api-media',
      { MCP_MEDIA_ENABLED: 'false', MCP_IMAGE_GENERATION_ENABLED: 'true' }
    ],
    [
      'api-media',
      {
        MCP_IMAGE_UPLOADS_ENABLED: 'false',
        MCP_IMAGE_GENERATION_ENABLED: 'true'
      }
    ],
    ['api-journeys', { MCP_IMAGE_UPLOADS_ENABLED: 'false' }],
    ['mcp-next-steps', { MCP_AUTHORING_ENABLED: 'false' }]
  ] as const)(
    'does not overwrite conflicting feature settings in %s: %j',
    (participant, settings) => {
      const profiles = cleanedFixture()
      // An explicit Media value must not be overwritten by a Journeys value.
      profiles['api-media'].MCP_IMAGE_UPLOADS_ENABLED = 'true'
      profiles['api-journeys'].MCP_EDITS_ENABLED = 'true'
      Object.assign(profiles[participant], settings)
      applyLocalProfileDefaults(profiles)
      expect(profiles[participant]).toMatchObject(settings)
      expect(
        validateLocalProfiles(profiles).some(
          (entry) => entry.state === 'failed'
        )
      ).toBe(true)
    }
  )

  it.each([
    ['api-users', 'AUTH_INTROSPECTION_CLIENT_SECRET', undefined, 'runtime'],
    ['api-users', 'AUTH_INTROSPECTION_CLIENT_ID', '', 'runtime'],
    ['api-users', 'AUTH_CLIENTS', '', 'runtime'],
    ['api-users', 'AUTH_EXCHANGE_CLIENT_SECRET', undefined, 'credentials'],
    ['api-users', 'AUTH_JWKS', undefined, 'runtime'],
    [
      'api-users',
      'GOOGLE_APPLICATION_JSON',
      '{"project_id":"wrong-identity"}',
      'runtime'
    ],
    ['api-users', 'AUTH_ADMIN_ORIGIN', '', 'runtime'],
    ['mcp-next-steps', 'MCP_PORT', '', 'runtime'],
    ['mcp-next-steps', 'MCP_HOST', '', 'runtime'],
    ['mcp-next-steps', 'MCP_AUTH_MODE', '', 'runtime'],
    ['mcp-next-steps', 'MCP_PUBLIC_URL', '', 'runtime'],
    [
      'mcp-next-steps',
      'MCP_ISSUER_URL',
      'https://production.invalid',
      'local-endpoints'
    ],
    ['mcp-next-steps', 'NODE_ENV', 'production', 'local-runtime'],
    [
      'api-journeys',
      'MCP_READ_ISSUER',
      'http://localhost:9999',
      'issuer-binding'
    ],
    ['api-journeys', 'MCP_READ_ENVIRONMENT', 'production', 'issuer-binding'],
    ['api-journeys', 'MCP_READ_PUBLIC_KEY', '', 'issuer-binding'],
    ['api-journeys', 'MCP_MEDIA_OWNER_URL', '', 'local-endpoints'],
    ['api-journeys', 'MCP_EDITS_ENABLED', '', 'runtime'],
    ['api-media', 'MCP_IMAGE_GENERATION_ENABLED', '', 'participant'],
    ['api-media', 'MUX_UGC_SECRET_KEY', undefined, 'video-provider-config'],
    [
      'api-media',
      'PG_DATABASE_URL_MEDIA',
      'postgresql://sentinel:secret@localhost:5432/media',
      'local-databases'
    ],
    ['api-media', 'REDIS_PORT', '6379', 'isolated-redis'],
    [
      'api-gateway',
      'MCP_READ_OWNER_URL',
      'http://remote.invalid/mcp/reads',
      'local-endpoints'
    ],
    [
      'api-users',
      'AUTH_GATEWAY_URL',
      'http://127.0.0.1:4000/graphql',
      'owner-routing'
    ]
  ] as const)(
    'rejects %s %s without replacing it or exposing values',
    async (participant, name, value, category) => {
      const profiles = cleanedFixture()
      profiles[participant][name] = value
      applyLocalProfileDefaults(profiles)
      expect(profiles[participant][name]).toBe(value)
      const probe = vi.fn()
      const diagnostics = await preflight(profiles, probe)
      expect(probe).not.toHaveBeenCalled()
      expect(diagnostics).toContainEqual(
        expect.objectContaining({ category, state: 'failed' })
      )
      expect(JSON.stringify(diagnostics)).not.toMatch(
        /controlled-|sentinel|production.invalid|wrong-identity|remote.invalid/
      )
    }
  )

  it('does not apply local fallbacks to deployable runtime configuration', () => {
    const profiles = cleanedFixture()
    expect(() =>
      mcpConfig({ ...profiles['mcp-next-steps'], NODE_ENV: 'development' })
    ).toThrow()
    expect(() =>
      authConfig({ ...profiles['api-users'], NODE_ENV: 'development' })
    ).toThrow()
  })
})

describe('resolved profiles at local command boundaries', () => {
  const directory = '/controlled/profiles'
  let previousExitCode: typeof process.exitCode

  beforeEach(() => {
    previousExitCode = process.exitCode
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' })
    })
    vi.mocked(spawn)
      .mockReset()
      .mockImplementation(() => {
        const child = Object.assign(new EventEmitter(), {
          pid: 10958
        }) as ChildProcess
        queueMicrotask(() => {
          child.emit('exit', 0)
          child.emit('close', 0)
        })
        return child
      })
  })
  afterEach(() => {
    process.exitCode = previousExitCode
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it.each(['validate', 'preflight', 'start'] as const)(
    'uses resolved profiles for %s before probes or processes',
    async (command) => {
      const profiles = cleanedFixture()
      profiles['mcp-next-steps'].MCP_PORT = '15410'
      mockProfileFiles(profiles)
      const query = vi
        .fn()
        .mockResolvedValue({ rows: [{ relation: 'present' }] })
      vi.mocked(PrismaPg).mockImplementation(function () {
        return {
          connect: async () => ({
            underlyingDriver: () => ({ query }),
            dispose: async () => {}
          })
        } as unknown as PrismaPg
      })
      vi.mocked(createConnection)
        .mockReset()
        .mockImplementation(((options: { port: number }) => {
          const socket = Object.assign(new EventEmitter(), {
            setTimeout: vi.fn(),
            destroy: vi.fn()
          })
          queueMicrotask(() =>
            socket.emit(
              options.port === 4011 ||
                (command === 'start' && options.port !== 16379)
                ? 'error'
                : 'connect',
              new Error('controlled connection refusal')
            )
          )
          return socket as unknown as Socket
        }) as typeof createConnection)
      const resolved = structuredClone(profiles)
      applyLocalProfileDefaults(resolved)
      const request = vi
        .fn<typeof fetch>()
        .mockImplementation(async (input) => {
          const url = new URL(String(input))
          if (url.pathname === '/.well-known/oauth-authorization-server')
            return Response.json({
              issuer: profiles['mcp-next-steps'].MCP_ISSUER_URL
            })
          if (url.pathname === '/mcp/media-capabilities')
            return Response.json(configuredMedia(resolved['api-media']))
          return new Response(null, {
            status:
              url.pathname === '/.well-known/apollo/server-health' ? 200 : 404
          })
        })
      vi.stubGlobal('fetch', request)
      await localMain([command, directory])
      expect(process.exitCode).not.toBe(1)
      const diagnostics = vi
        .mocked(process.stdout.write)
        .mock.calls.map(
          ([value]) =>
            JSON.parse(String(value)) as { state: string; category: string }
        )
      expect(diagnostics.some((entry) => entry.state === 'failed')).toBe(false)
      expect(diagnostics).toContainEqual({
        component: 'api-users',
        category: 'runtime',
        state: 'configured'
      })
      if (command === 'validate') {
        expect(query).not.toHaveBeenCalled()
        expect(createConnection).not.toHaveBeenCalled()
        expect(request).not.toHaveBeenCalled()
      } else expect(query).toHaveBeenCalled()
      if (command === 'preflight') {
        expect(request).toHaveBeenCalledWith(
          new URL('http://127.0.0.1:4002/.well-known/apollo/server-health'),
          expect.any(Object)
        )
        expect(request).toHaveBeenCalledWith(
          new URL('http://127.0.0.1:4005/mcp/media-capabilities'),
          expect.any(Object)
        )
        expect(createConnection).toHaveBeenCalledWith({
          host: '127.0.0.1',
          port: 15410
        })
      }
      if (command !== 'start') {
        expect(spawn).not.toHaveBeenCalled()
        return
      }
      expect(createConnection).toHaveBeenCalledWith({
        host: '127.0.0.1',
        port: 15410
      })
      expect(createConnection).not.toHaveBeenCalledWith({
        host: '127.0.0.1',
        port: 4010
      })
      expect(spawn).toHaveBeenCalledWith(
        'pnpm',
        [
          'exec',
          'nf',
          '--procfile',
          'Procfile.mcp-local',
          '--env',
          '/dev/null',
          'start'
        ],
        expect.objectContaining({
          env: expect.objectContaining({ MCP_LOCAL_ENV_DIR: directory })
        })
      )
      // Model Foreman's wrappers. Every service, watcher and its workers inherits
      // the same resolved participant environment after reloading the raw files.
      vi.stubEnv('MCP_LOCAL_ENV_DIR', directory)
      for (const participant of [...localParticipants, 'gateway-watcher']) {
        await localMain(['service', directory, participant])
        const profile =
          participant === 'gateway-watcher'
            ? 'api-gateway'
            : (participant as keyof LocalProfiles)
        expect(vi.mocked(spawn).mock.lastCall?.[2]).toMatchObject({
          detached: false,
          env: {
            ...resolved[profile],
            NX_LOAD_DOT_ENV_FILES: 'false',
            NX_DAEMON: 'false'
          }
        })
      }
    }
  )

  it.each([...localParticipants, 'journeys-admin', 'gateway-watcher'])(
    'passes resolved profiles to direct service %s',
    async (participant) => {
      const profiles = cleanedFixture()
      mockProfileFiles(profiles)
      vi.stubEnv('MCP_LOCAL_ENV_DIR', undefined)
      await localMain(['service', directory, participant])
      const resolved = structuredClone(profiles)
      applyLocalProfileDefaults(resolved)
      const profile =
        participant === 'gateway-watcher'
          ? 'api-gateway'
          : (participant as keyof LocalProfiles)
      expect(vi.mocked(spawn).mock.lastCall?.[2]).toMatchObject({
        detached: true,
        env: {
          ...resolved[profile],
          NX_LOAD_DOT_ENV_FILES: 'false',
          NX_DAEMON: 'false'
        }
      })
    }
  )
})

describe('local media preflight', () => {
  it('accepts generation with the inherited Editor settings and no additional credential', () => {
    const profiles = fixture()
    const media = profiles['api-media']
    Object.assign(media, {
      MCP_IMAGE_UPLOADS_ENABLED: 'true',
      MCP_IMAGE_GENERATION_ENABLED: 'true',
      MCP_MEDIA_INGRESS_URL: media.JOURNEYS_ADMIN_URL
    })
    profiles['journeys-admin'].MCP_MEDIA_INGRESS_URL =
      media.MCP_MEDIA_INGRESS_URL
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
    expect(validateLocalProfiles(profiles)).toContainEqual({
      component: 'api-media',
      category: 'generation-provider-config',
      state: 'configured'
    })
  })

  it.each(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_IMAGES_TOKEN'] as const)(
    'rejects enabled generation with missing Editor setting %s',
    (key) => {
      const profiles = fixture()
      Object.assign(profiles['api-media'], {
        MCP_IMAGE_UPLOADS_ENABLED: 'true',
        MCP_IMAGE_GENERATION_ENABLED: 'true',
        [key]: undefined
      })
      expect(validateLocalProfiles(profiles)).toContainEqual({
        component: 'api-media',
        category: 'generation-provider-config',
        state: 'failed'
      })
    }
  )

  it('defaults editing, authoring, media and uploads on, and validates their wiring', () => {
    const profiles = fixture()
    const journeys = profiles['api-journeys']
    const media = profiles['api-media']
    const mcp = profiles['mcp-next-steps']
    delete journeys.MCP_EDITS_ENABLED
    delete journeys.MCP_MEDIA_ENABLED
    delete media.MCP_MEDIA_ENABLED
    delete media.MCP_IMAGE_UPLOADS_ENABLED
    delete mcp.MCP_AUTHORING_ENABLED

    applyLocalProfileDefaults(profiles)

    expect(journeys).toMatchObject({
      MCP_EDITS_ENABLED: 'true',
      MCP_MEDIA_ENABLED: 'true'
    })
    expect(mcp.MCP_AUTHORING_ENABLED).toBe('true')
    expect(media).toMatchObject({
      MCP_MEDIA_ENABLED: 'true',
      MCP_IMAGE_UPLOADS_ENABLED: 'true',
      MCP_VIDEO_UPLOADS_ENABLED: 'true'
    })
    expect(validateLocalProfiles(profiles)).toEqual(
      expect.arrayContaining([
        {
          component: 'mcp-next-steps',
          category: 'authoring-participant',
          state: 'failed'
        },
        {
          component: 'api-media',
          category: 'direct-upload-config',
          state: 'failed'
        },
        {
          component: 'api-media',
          category: 'video-provider-config',
          state: 'failed'
        }
      ])
    )
  })

  it('accepts video uploads with the existing Admin Mux credentials', () => {
    const profiles = fixture()
    const media = profiles['api-media']
    Object.assign(media, {
      MCP_IMAGE_UPLOADS_ENABLED: 'true',
      MCP_VIDEO_UPLOADS_ENABLED: 'true',
      MCP_MEDIA_INGRESS_URL: media.JOURNEYS_ADMIN_URL,
      MUX_UGC_ACCESS_TOKEN_ID: 'synthetic-token-id',
      MUX_UGC_SECRET_KEY: secret('mux')
    })
    profiles['journeys-admin'].MCP_MEDIA_INGRESS_URL =
      media.MCP_MEDIA_INGRESS_URL

    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])

    delete media.MUX_UGC_SECRET_KEY
    expect(validateLocalProfiles(profiles)).toContainEqual({
      component: 'api-media',
      category: 'video-provider-config',
      state: 'failed'
    })
  })

  it('propagates explicit editing and media opt-outs to dependent capabilities', () => {
    const profiles = fixture()
    const journeys = profiles['api-journeys']
    const media = profiles['api-media']
    const mcp = profiles['mcp-next-steps']
    journeys.MCP_EDITS_ENABLED = 'false'
    journeys.MCP_MEDIA_ENABLED = 'false'
    delete media.MCP_MEDIA_ENABLED
    delete media.MCP_IMAGE_UPLOADS_ENABLED
    delete mcp.MCP_AUTHORING_ENABLED

    applyLocalProfileDefaults(profiles)

    expect(mcp.MCP_AUTHORING_ENABLED).toBe('false')
    expect(media).toMatchObject({
      MCP_MEDIA_ENABLED: 'false',
      MCP_IMAGE_UPLOADS_ENABLED: 'false',
      MCP_VIDEO_UPLOADS_ENABLED: 'false'
    })
  })

  it('composes all normal APIs and the watcher with one Users host and no standalone wrapper', () => {
    const normal = readFileSync('Procfile', 'utf8').trim().split('\n')
    const mcp = readFileSync('Procfile.mcp', 'utf8').trim().split('\n')
    const isolated = readFileSync('Procfile.mcp-local', 'utf8')
      .trim()
      .split('\n')
    expect(isolated.map((line) => line.split(':')[0]).sort()).toEqual(
      [...normal, ...mcp].map((line) => line.split(':')[0]).sort()
    )
    expect(localParticipants).not.toContain('api-auth')
    expect(isolated.filter((line) => line.endsWith('api-users'))).toHaveLength(
      1
    )
    expect(mcp).toEqual(['mcp: pnpm exec nx serve mcp-next-steps'])
  })

  it.each(['mcp-next-steps', 'api-journeys', 'api-media'] as const)(
    'rejects public-issuer transport fallback in %s before any probe',
    async (participant) => {
      const profiles = fixture()
      profiles[participant][
        participant === 'mcp-next-steps'
          ? 'MCP_AUTHORITY_URL'
          : 'MCP_READ_AUTHORITY_URL'
      ] = profiles['api-users'].AUTH_ISSUER
      const probe = vi.fn()
      expect(await preflight(profiles, probe)).toContainEqual({
        component: 'participants',
        category: 'owner-routing',
        state: 'failed'
      })
      expect(probe).not.toHaveBeenCalled()
    }
  )

  it.each(['api-gateway', 'api-journeys', 'api-media'] as const)(
    'rejects mixed issuer, environment, audience and keys in %s',
    (participant) => {
      for (const [name, value] of Object.entries({
        MCP_READ_ISSUER: 'http://127.0.0.1:4011',
        MCP_READ_ENVIRONMENT: 'stage',
        MCP_READ_GATEWAY_AUDIENCE: 'http://127.0.0.1:4999/mcp/reads',
        MCP_READ_PUBLIC_KEY: JSON.stringify(
          privateKey.export({ format: 'jwk' })
        )
      })) {
        const profiles = fixture()
        profiles[participant][name] = value
        expect(validateLocalProfiles(profiles)).toContainEqual({
          component: 'participants',
          category: 'issuer-binding',
          state: 'failed'
        })
      }
    }
  )

  it('rejects disabled Users, old retirement callbacks, shared signing material and migration credentials', () => {
    for (const changed of [
      { USERS_AUTHORIZATION_ENABLED: 'false' },
      { MCP_ACCOUNT_AUTHORITY_URL: 'http://127.0.0.1:4011' },
      { GOOGLE_APPLICATION_JSON: JSON.stringify({ project_id: 'other' }) },
      { PG_DATABASE_URL_USERS_AUTH_MIGRATION: 'sentinel' },
      { PG_DATABASE_URL_AUTH: 'sentinel' }
    ]) {
      const profiles = fixture()
      Object.assign(profiles['api-users'], changed)
      expect(
        validateLocalProfiles(profiles).some(
          (entry) => entry.state === 'failed'
        )
      ).toBe(true)
    }
    const profiles = fixture()
    profiles['mcp-next-steps'].AUTH_JWKS = profiles['api-users'].AUTH_JWKS
    expect(validateLocalProfiles(profiles)).toContainEqual({
      component: 'mcp-next-steps',
      category: 'local-runtime',
      state: 'failed'
    })
  })

  it('rejects private consent URLs and stale browser issuers', () => {
    const profiles = fixture()
    profiles['journeys-admin'].MCP_ISSUER_URL =
      profiles['api-users'].USERS_AUTHORIZATION_PRIVATE_ORIGIN
    expect(validateLocalProfiles(profiles)).toContainEqual({
      component: 'journeys-admin',
      category: 'browser-binding',
      state: 'failed'
    })
  })

  it('requires authority and profiles in the same Users logical database with separate credentials', () => {
    const profiles = fixture()
    expect(
      validateLocalProfiles(profiles).filter(
        (entry) => entry.state === 'failed'
      )
    ).toEqual([])
    profiles['api-users'].PG_DATABASE_URL_USERS_AUTH =
      'postgresql://authority:fixture@127.0.0.1:5432/auth_issue_10780'
    expect(validateLocalProfiles(profiles)).toContainEqual({
      component: 'participants',
      category: 'database-consistency',
      state: 'failed'
    })
  })
  it('rejects reuse of the ordinary profile credential for authorization', () => {
    const profiles = fixture()
    profiles['api-users'].PG_DATABASE_URL_USERS_AUTH =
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
    'api-languages',
    'api-analytics'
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
    profiles['api-journeys'].MCP_EDITS_ENABLED = 'true'
    Object.assign(profiles['mcp-next-steps'], {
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
    profiles['mcp-next-steps'].MCP_READ_ENVIRONMENT = 'local'
    profiles['mcp-next-steps'].MCP_AUTHORING_INTERNAL_SECRET =
      profiles['api-journeys'].JOURNEYS_MCP_INTERNAL_SECRET
    profiles['api-journeys'].MCP_AUTHORING_AUTHORITY_URL =
      profiles['mcp-next-steps'].MCP_AUTHORING_INTERNAL_URL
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

describe('bounded local process ownership', () => {
  function serviceProcess(profiles = fixture()) {
    vi.mocked(readFile).mockImplementation(async (path) => {
      const participant = String(path).split('/').at(-1)!.replace('.env', '')
      return Object.entries(profiles[participant as keyof LocalProfiles])
        .map(([name, value]) => `${name}=${value}`)
        .join('\n')
    })
    const worker = Object.assign(new EventEmitter(), {
      pid: 10781
    }) as ChildProcess
    vi.mocked(spawn).mockReset().mockReturnValue(worker)
    return worker
  }

  function processGroup() {
    const child = Object.assign(new EventEmitter(), {
      pid: 10780
    }) as ChildProcess
    const signals = new EventEmitter()
    const group = { alive: true, survivesKill: false }
    const kill = vi.fn<typeof process.kill>((pid, signal) => {
      expect(pid).toBe(-10780)
      if (!group.alive)
        throw Object.assign(new Error('gone'), { code: 'ESRCH' })
      if (signal === 'SIGKILL' && !group.survivesKill) group.alive = false
      return true
    })
    return { child, signals, group, kill }
  }

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it.each([
    'http://127.0.0.1:4010/mcp',
    'http://localhost:15410/mcp',
    'http://127.0.0.1:15410/mcp'
  ])(
    'passes the MCP profile endpoint %s to the Admin process independently of its issuer',
    async (endpoint) => {
      const profiles = fixture()
      profiles['mcp-next-steps'].MCP_PUBLIC_URL = endpoint
      profiles['api-users'].AUTH_AUDIENCE = endpoint
      profiles['journeys-admin'].MCP_PUBLIC_URL = 'https://stale.example/mcp'
      const worker = serviceProcess(profiles)
      vi.stubEnv('MCP_LOCAL_ENV_DIR', '/controlled/profiles')
      const previousExitCode = process.exitCode
      try {
        const service = localMain([
          'service',
          '/controlled/profiles',
          'journeys-admin'
        ])
        await vi.advanceTimersByTimeAsync(0)
        expect(spawn).toHaveBeenCalledWith(
          'pnpm',
          ['exec', 'nx', 'serve', 'journeys-admin'],
          expect.objectContaining({
            env: expect.objectContaining({
              MCP_PUBLIC_URL: endpoint,
              MCP_ISSUER_URL: profiles['api-users'].AUTH_ISSUER,
              NX_LOAD_DOT_ENV_FILES: 'false'
            })
          })
        )
        worker.emit('close', 0)
        await service
      } finally {
        worker.emit('close', 0)
        vi.unstubAllEnvs()
        process.exitCode = previousExitCode
      }
    }
  )

  it.each(['api-users', 'mcp-next-steps', 'gateway-watcher'])(
    'kills composed %s within the outer deadline even when its wrapper receives SIGTERM late',
    async (participant) => {
      const worker = serviceProcess()
      vi.stubEnv('MCP_LOCAL_ENV_DIR', '/controlled/profiles')
      const wrapperSignals = new EventEmitter()
      const originalOnce = process.once.bind(process)
      const originalOff = process.off.bind(process)
      vi.spyOn(process, 'once').mockImplementation((event, listener) => {
        if (event === 'SIGINT' || event === 'SIGTERM') {
          wrapperSignals.once(event, listener)
          return process
        }
        return originalOnce(event, listener)
      })
      vi.spyOn(process, 'off').mockImplementation((event, listener) => {
        if (event === 'SIGINT' || event === 'SIGTERM') {
          wrapperSignals.off(event, listener)
          return process
        }
        return originalOff(event, listener)
      })
      let workerAlive = true
      let wrapperAlive = true
      let workerDetached = true
      const kill = vi
        .spyOn(process, 'kill')
        .mockImplementation((pid, signal) => {
          const ownsWorker =
            pid === -10781 || (pid === -10780 && !workerDetached)
          const exists =
            (pid === -10780 && wrapperAlive) || (ownsWorker && workerAlive)
          if (!exists) throw Object.assign(new Error('gone'), { code: 'ESRCH' })
          if (signal === 'SIGKILL') {
            if (pid === -10780) wrapperAlive = false
            if (ownsWorker) {
              workerAlive = false
              worker.emit('exit', null)
              worker.emit('close', null)
            }
          }
          return true
        })
      const previousExitCode = process.exitCode
      try {
        const service = localMain([
          'service',
          '/controlled/profiles',
          participant
        ])
        await vi.advanceTimersByTimeAsync(0)
        workerDetached = vi.mocked(spawn).mock.calls[0][2]!.detached === true
        const outer = Object.assign(new EventEmitter(), {
          pid: 10780
        }) as ChildProcess
        const signals = new EventEmitter()
        const completion = superviseLocalProcess(outer, signals, kill)
        signals.emit('SIGTERM')
        outer.emit('exit', 0)
        outer.emit('close', 0)
        await vi.advanceTimersByTimeAsync(5000)
        wrapperSignals.emit('SIGTERM')
        await vi.advanceTimersByTimeAsync(24999)
        expect(workerAlive).toBe(true)
        await vi.advanceTimersByTimeAsync(1)
        expect(await completion).toBe(0)
        expect(workerAlive).toBe(false)
        expect(workerDetached).toBe(false)
        await service
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        vi.clearAllTimers()
        vi.restoreAllMocks()
        vi.unstubAllEnvs()
        process.exitCode = previousExitCode
      }
    }
  )

  it('keeps a standalone Admin service in its own supervised group', async () => {
    const worker = serviceProcess()
    vi.stubEnv('MCP_LOCAL_ENV_DIR', undefined)
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' })
    })
    const previousExitCode = process.exitCode
    try {
      const service = localMain([
        'service',
        '/controlled/profiles',
        'journeys-admin'
      ])
      await vi.advanceTimersByTimeAsync(0)
      expect(spawn).toHaveBeenCalledWith(
        'pnpm',
        ['exec', 'nx', 'serve', 'journeys-admin'],
        expect.objectContaining({ detached: true })
      )
      worker.emit('exit', 7)
      worker.emit('close', 7)
      await service
      expect(process.exitCode).toBe(7)
      expect(kill).toHaveBeenCalledWith(-10781, 'SIGTERM')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      process.exitCode = previousExitCode
    }
  })

  it('forwards stop to only its owned group and escalates after 30 seconds', async () => {
    const { child, signals, kill } = processGroup()
    const completion = superviseLocalProcess(child, signals, kill)
    signals.emit('SIGINT')
    expect(kill).toHaveBeenCalledWith(-10780, 'SIGTERM')
    await vi.advanceTimersByTimeAsync(29999)
    expect(kill).not.toHaveBeenCalledWith(-10780, 'SIGKILL')
    child.emit('exit', null)
    child.emit('close', null)
    await vi.advanceTimersByTimeAsync(1)
    expect(kill).toHaveBeenCalledWith(-10780, 'SIGKILL')
    expect(await completion).toBe(1)
    expect(signals.listenerCount('SIGTERM')).toBe(0)
    expect(signals.listenerCount('SIGINT')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps shutdown pending and escalation armed when the child closes before its worker', async () => {
    const { child, signals, kill } = processGroup()
    const finished = vi.fn()
    const completion = superviseLocalProcess(child, signals, kill).then(
      (code) => {
        finished(code)
        return code
      }
    )
    signals.emit('SIGTERM')
    child.emit('exit', 0)
    child.emit('close', 0)
    await vi.advanceTimersByTimeAsync(29999)
    expect(finished).not.toHaveBeenCalled()
    expect(kill).not.toHaveBeenCalledWith(-10780, 'SIGKILL')
    await vi.advanceTimersByTimeAsync(1)
    expect(kill).toHaveBeenCalledWith(-10780, 'SIGKILL')
    expect(await completion).toBe(0)
    expect(signals.listenerCount('SIGTERM')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves a nonzero exit status once the group disappears without escalation', async () => {
    const { child, signals, group, kill } = processGroup()
    const finished = vi.fn()
    const completion = superviseLocalProcess(child, signals, kill).then(
      (code) => {
        finished(code)
        return code
      }
    )
    child.emit('exit', 7)
    child.emit('close', 7)
    await vi.advanceTimersByTimeAsync(1000)
    expect(finished).not.toHaveBeenCalled()
    group.alive = false
    await vi.advanceTimersByTimeAsync(100)
    expect(await completion).toBe(7)
    expect(kill.mock.calls.filter(([, signal]) => signal !== 0)).toEqual([
      [-10780, 'SIGTERM']
    ])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('finishes immediately when the child and its group have already exited', async () => {
    const { child, signals, group, kill } = processGroup()
    const completion = superviseLocalProcess(child, signals, kill)
    group.alive = false
    child.emit('exit', 0)
    child.emit('close', 0)
    expect(await completion).toBe(0)
    expect(kill).toHaveBeenCalledWith(-10780, 0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('fails within the bound if the group remains after SIGKILL', async () => {
    const { child, signals, group, kill } = processGroup()
    group.survivesKill = true
    const completion = superviseLocalProcess(child, signals, kill)
    const failure = expect(completion).rejects.toThrow(
      'Local process group shutdown failed'
    )
    child.emit('exit', 0)
    child.emit('close', 0)
    await vi.advanceTimersByTimeAsync(30000)
    await failure
    expect(kill).toHaveBeenCalledWith(-10780, 'SIGKILL')
    expect(signals.listenerCount('SIGTERM')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('fails within the bound if the child never closes', async () => {
    const { child, signals, kill } = processGroup()
    const completion = superviseLocalProcess(child, signals, kill)
    const failure = expect(completion).rejects.toThrow(
      'Local process group shutdown failed'
    )
    signals.emit('SIGTERM')
    await vi.advanceTimersByTimeAsync(30000)
    await failure
    child.emit('close', 0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['SIGTERM', 'SIGKILL', 0] as const)(
    'fails safely when signaling the group with %s is denied',
    async (deniedSignal) => {
      const { child, signals, kill } = processGroup()
      const allowedKill = kill.getMockImplementation()!
      kill.mockImplementation((pid, signal) => {
        if (signal === deniedSignal)
          throw Object.assign(new Error('denied'), { code: 'EPERM' })
        return allowedKill(pid, signal)
      })
      const completion = superviseLocalProcess(child, signals, kill)
      const failure = expect(completion).rejects.toThrow(
        'Local process group shutdown failed'
      )
      child.emit('exit', 0)
      child.emit('close', 0)
      await vi.advanceTimersByTimeAsync(30000)
      await failure
      expect(signals.listenerCount('SIGTERM')).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('reports spawn failure without signaling a process group or leaving timers', async () => {
    const child = new EventEmitter() as ChildProcess
    const signals = new EventEmitter()
    const kill = vi.fn<typeof process.kill>()
    const completion = superviseLocalProcess(child, signals, kill)
    child.emit('error', new Error('spawn failed'))
    await expect(completion).rejects.toThrow('Local process unavailable')
    child.emit('close', -1)
    expect(kill).not.toHaveBeenCalled()
    expect(signals.listenerCount('SIGINT')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('local authority topology diagnostics', () => {
  it('refuses to start over an existing API or standalone process', async () => {
    const listening = vi.fn(async (_host: string, port: number) => {
      if (port !== 4002) throw new Error('refused')
    })
    await expect(checkStartPorts(4010, listening)).rejects.toThrow('occupied')
    expect(listening.mock.calls.map(([, port]) => port)).toEqual([4000, 4002])
    const empty = vi.fn().mockRejectedValue(new Error('refused'))
    await checkStartPorts(4010, empty)
    expect(empty.mock.calls.map(([, port]) => port)).toEqual([
      4000, 4002, 4003, 4004, 4005, 4008, 4010, 4011
    ])
  })
  it('checks public/private exposure and absence of the legacy listener without sending credentials', async () => {
    const profiles = fixture()
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        Response.json({ issuer: profiles['api-users'].AUTH_ISSUER })
      )
      .mockResolvedValue(new Response(null, { status: 404 }))
    const listening = vi.fn().mockRejectedValue(new Error('refused'))
    await checkAuthorityTopology(profiles, request, listening)
    expect(String(request.mock.calls[0][0])).toBe(
      'http://127.0.0.1:4002/.well-known/apollo/server-health'
    )
    expect(String(request.mock.calls[2][0])).toBe(
      'http://localhost:14879/internal/reads/exchange'
    )
    for (const [, options] of request.mock.calls)
      expect(options?.headers).toBeUndefined()
    expect(listening).toHaveBeenCalledWith('127.0.0.1', 4011)
  })

  it.each(['issuer', 'ingress', 'legacy'] as const)(
    'refuses an invalid %s observation',
    async (failure) => {
      const profiles = fixture()
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 200 }))
        .mockResolvedValueOnce(
          Response.json({
            issuer:
              failure === 'issuer'
                ? 'http://old.invalid'
                : profiles['api-users'].AUTH_ISSUER
          })
        )
        .mockResolvedValue(
          new Response(null, { status: failure === 'ingress' ? 403 : 404 })
        )
      const listening = vi.fn().mockResolvedValue(undefined)
      await expect(
        checkAuthorityTopology(profiles, request, listening)
      ).rejects.toThrow()
    }
  )
})
