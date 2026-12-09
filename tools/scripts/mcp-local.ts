import { type ChildProcess, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'

import { PrismaPg } from '@prisma/adapter-pg'

import { readUsersAuthorizationConfig } from '../../apis/api-users/src/authorizationConfig'
import { agentIssuer } from '../../apps/journeys-admin/src/libs/agentIssuer'
import {
  readConfig as mcpConfig,
  readListenerConfig
} from '../../mcps/next-steps/src/config'
import {
  configuredMedia,
  probeMediaAvailability
} from '../../libs/yoga/src/mcp/mediaAvailability'
import { readTrustSchema } from '../../libs/yoga/src/mcp/readContract'

export const localParticipants = [
  'mcp-next-steps',
  'api-gateway',
  'api-journeys',
  'api-media',
  'api-users',
  'api-languages',
  'api-analytics'
] as const
type Participant = (typeof localParticipants)[number]
const profileNames = [...localParticipants, 'journeys-admin'] as const
type ProfileName = (typeof profileNames)[number]
export type LocalProfiles = Record<ProfileName, NodeJS.ProcessEnv>
class ProfileReadError extends Error {
  constructor(readonly component: ProfileName) {
    super('Local profile unavailable')
  }
}
type Diagnostic = {
  component: string
  category: string
  state: 'configured' | 'reachable' | 'failed' | 'disabled' | 'pending'
}

function localUrl(value: string | undefined, protocol: string, path?: RegExp) {
  const url = new URL(value ?? '')
  if (
    protocol === 'postgresql:' &&
    [...url.searchParams].some(
      ([key, value]) => key !== 'schema' || value !== 'public'
    )
  )
    throw new Error('Invalid local database options')
  if (
    url.protocol !== protocol ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.hash ||
    (path && !path.test(url.pathname))
  )
    throw new Error('Invalid local endpoint')
  return url
}

/** Apply preview defaults before validation and passing profiles to services. */
export function applyLocalProfileDefaults(profiles: LocalProfiles): void {
  const owner = profiles['api-journeys']
  const media = profiles['api-media']
  const mcp = profiles['mcp-next-steps']
  const auth = profiles['api-users']
  const gateway = profiles['api-gateway']
  const admin = profiles['journeys-admin']

  auth.USERS_AUTHORIZATION_ENABLED ??= 'true'
  auth.USERS_AUTHORIZATION_PRIVATE_ORIGIN ??= 'http://127.0.0.1:4002'
  auth.AUTH_ISSUER ??= mcp.MCP_ISSUER_URL
  auth.AUTH_AUDIENCE ??= mcp.MCP_PUBLIC_URL
  auth.AUTH_ADMIN_ORIGIN ??= owner.JOURNEYS_ADMIN_URL
  auth.AUTH_ENVIRONMENT ??= 'local'
  auth.AUTH_INTROSPECTION_CLIENT_ID ??= 'local'
  auth.AUTH_GATEWAY_URL ??= mcp.MCP_GATEWAY_URL ?? 'http://127.0.0.1:4000'
  auth.AUTH_READ_GATEWAY_AUDIENCE ??= endpointPath(
    auth.AUTH_GATEWAY_URL,
    '/mcp/reads'
  )
  mcp.MCP_AUTH_MODE ??= 'granted-reads'
  mcp.MCP_AUTHORITY_URL ??= auth.USERS_AUTHORIZATION_PRIVATE_ORIGIN
  mcp.MCP_GATEWAY_URL ??= auth.AUTH_GATEWAY_URL
  gateway.MCP_READ_OWNER_URL ??= 'http://127.0.0.1:4004/mcp/reads'
  owner.MCP_READ_AUTHORITY_URL ??= auth.USERS_AUTHORIZATION_PRIVATE_ORIGIN
  media.MCP_READ_AUTHORITY_URL ??= auth.USERS_AUTHORIZATION_PRIVATE_ORIGIN
  owner.MCP_MEDIA_OWNER_URL ??= 'http://127.0.0.1:4005/mcp/media-sources'

  for (const env of [gateway, owner, media, mcp]) {
    env.MCP_READ_ISSUER ??= mcp.MCP_ISSUER_URL
    env.MCP_READ_GATEWAY_AUDIENCE ??= auth.AUTH_READ_GATEWAY_AUDIENCE
    env.MCP_READ_ENVIRONMENT ??= 'local'
  }
  for (const env of [gateway, owner, auth]) env.MCP_READS_ENABLED ??= 'true'

  // Read the runtime's listener defaults without duplicating its port/host values.
  // Invalid listeners remain invalid and are reported by the runtime check.
  try {
    const { host, port } = readListenerConfig(mcp)
    mcp.MCP_AUTHORING_INTERNAL_URL ??= `http://${host}:${port}/internal/authoring/decision`
  } catch {
    // Validation supplies redacted diagnostics before any process is started.
  }
  owner.MCP_AUTHORING_AUTHORITY_URL ??= mcp.MCP_AUTHORING_INTERNAL_URL

  admin.MCP_PUBLIC_URL = mcp.MCP_PUBLIC_URL
  owner.MCP_EDITS_ENABLED ??= mcp.MCP_AUTHORING_ENABLED ?? 'true'
  mcp.MCP_AUTHORING_ENABLED ??= owner.MCP_EDITS_ENABLED
  owner.MCP_MEDIA_ENABLED ??= media.MCP_MEDIA_ENABLED ?? 'true'
  media.MCP_MEDIA_ENABLED ??= owner.MCP_MEDIA_ENABLED
  for (const name of [
    'MCP_IMAGE_UPLOADS_ENABLED',
    'MCP_VIDEO_UPLOADS_ENABLED',
    'MCP_IMAGE_GENERATION_ENABLED'
  ] as const) {
    const fallback =
      name === 'MCP_IMAGE_GENERATION_ENABLED'
        ? 'false'
        : name === 'MCP_VIDEO_UPLOADS_ENABLED'
          ? media.MCP_IMAGE_UPLOADS_ENABLED
          : media.MCP_MEDIA_ENABLED
    owner[name] ??= media[name] ?? fallback
    media[name] ??= owner[name]
  }
}

function endpointPath(origin: string | undefined, path: string) {
  try {
    return new URL(path, origin).href
  } catch {
    return undefined
  }
}

/** Inspect only the supplied profiles. No dotenv lookup or network activity. */
export function validateLocalProfiles(profiles: LocalProfiles): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const check = (component: string, category: string, inspect: () => void) => {
    try {
      inspect()
      diagnostics.push({ component, category, state: 'configured' })
    } catch {
      diagnostics.push({ component, category, state: 'failed' })
    }
  }
  const auth = profiles['api-users']
  const admin = profiles['journeys-admin']
  const mcp = profiles['mcp-next-steps']
  const owner = profiles['api-journeys']
  const media = profiles['api-media']
  check('api-users', 'runtime', () => {
    if (!readUsersAuthorizationConfig(auth)) throw new Error()
    if (
      auth.AUTH_ENVIRONMENT !== 'local' ||
      JSON.parse(auth.GOOGLE_APPLICATION_JSON ?? '{}').project_id !==
        auth.AUTH_FIREBASE_PROJECT_ID ||
      auth.MCP_ACCOUNT_AUTHORITY_URL ||
      auth.MCP_ACCOUNT_AUTHORITY_SECRET ||
      auth.AUTH_HOST ||
      auth.AUTH_PORT
    )
      throw new Error()
    for (const name of [
      'AUTH_INTROSPECTION_CLIENT_ID',
      'AUTH_INTROSPECTION_CLIENT_SECRET'
    ])
      if (!auth[name]?.trim() || auth[name] !== auth[name]?.trim())
        throw new Error()
  })
  check('mcp-next-steps', 'runtime', () => {
    mcpConfig(mcp)
    if (
      (owner.MCP_EDITS_ENABLED !== undefined &&
        !['true', 'false'].includes(owner.MCP_EDITS_ENABLED)) ||
      (owner.MCP_EDITS_ENABLED === 'true') !==
        (mcp.MCP_AUTHORING_ENABLED === 'true')
    )
      throw new Error()
    if (mcp.MCP_AUTH_MODE !== 'granted-reads') throw new Error()
  })
  const enabled = owner.MCP_MEDIA_ENABLED === 'true'
  const privateOrigin = auth.USERS_AUTHORIZATION_PRIVATE_ORIGIN
  check('journeys-admin', 'browser-binding', () => {
    if (
      agentIssuer(admin) !== auth.AUTH_ISSUER ||
      owner.JOURNEYS_ADMIN_URL !== auth.AUTH_ADMIN_ORIGIN ||
      (enabled && media.JOURNEYS_ADMIN_URL !== auth.AUTH_ADMIN_ORIGIN) ||
      (media.MCP_IMAGE_UPLOADS_ENABLED === 'true' &&
        admin.MCP_MEDIA_INGRESS_URL !== media.MCP_MEDIA_INGRESS_URL)
    )
      throw new Error()
  })
  check('participants', 'owner-routing', () => {
    for (const participant of [
      'api-gateway',
      'api-journeys',
      'api-users'
    ] as Participant[])
      if (profiles[participant].MCP_READS_ENABLED !== 'true') throw new Error()
    if (
      !privateOrigin ||
      privateOrigin === auth.AUTH_ISSUER ||
      mcp.MCP_AUTHORITY_URL !== privateOrigin ||
      owner.MCP_READ_AUTHORITY_URL !== privateOrigin ||
      (enabled && media.MCP_READ_AUTHORITY_URL !== privateOrigin) ||
      mcp.MCP_GATEWAY_URL !== auth.AUTH_GATEWAY_URL
    )
      throw new Error()
    if (
      new URL(auth.AUTH_GATEWAY_URL ?? '').pathname !== '/' ||
      new URL(auth.AUTH_READ_GATEWAY_AUDIENCE ?? '').pathname !== '/mcp/reads'
    )
      throw new Error()
    if (
      new URL(profiles['api-gateway'].MCP_READ_OWNER_URL ?? '').pathname !==
      '/mcp/reads'
    )
      throw new Error()
  })
  check('participants', 'database-consistency', () => {
    if (
      new URL(auth.PG_DATABASE_URL_USERS_AUTH!).username ===
      new URL(profiles['api-users'].PG_DATABASE_URL_USERS!).username
    )
      throw new Error()
    const databases = new Map<string, string>()
    let namespace: string | undefined
    for (const env of Object.values(profiles))
      for (const [name, value] of Object.entries(env)) {
        if (!name.startsWith('PG_DATABASE_URL_') || !value) continue
        const logicalName =
          name === 'PG_DATABASE_URL_USERS_AUTH' ? 'PG_DATABASE_URL_USERS' : name
        const url = localUrl(value, 'postgresql:')
        const database = url.host + url.pathname
        const suffix = /_issue_[0-9]+(?:_[0-9]+)?$/.exec(url.pathname)?.[0]
        if (
          !suffix ||
          (namespace && namespace !== suffix) ||
          (databases.has(logicalName) &&
            databases.get(logicalName) !== database)
        )
          throw new Error()
        namespace = suffix
        databases.set(logicalName, database)
      }
  })
  for (const participant of profileNames) {
    const env = profiles[participant]
    check(participant, 'local-runtime', () => {
      if (env.NODE_ENV && env.NODE_ENV !== 'development') throw new Error()
      if (env.SKIP_ENV_VALIDATION) throw new Error()
      if (
        env.PG_DATABASE_URL_AUTH ||
        Object.keys(env).some((name) => name.endsWith('_MIGRATION')) ||
        (participant !== 'api-users' &&
          (env.PG_DATABASE_URL_USERS_AUTH ||
            env.AUTH_JWKS ||
            env.AUTH_COOKIE_KEYS))
      )
        throw new Error()
      if (env.API_HOST && env.API_HOST !== '127.0.0.1') throw new Error()
      if (env.MCP_HOST && env.MCP_HOST !== '127.0.0.1') throw new Error()
      if (
        participant === 'mcp-next-steps' &&
        Object.keys(env).some((name) =>
          /^(PG_DATABASE_URL_|AUTH_|AWS_|MEDIA_MCP_)/.test(name)
        )
      )
        throw new Error()
    })
    check(participant, 'local-databases', () => {
      for (const [name, value] of Object.entries(env)) {
        if (!name.startsWith('PG_DATABASE_URL_')) continue
        localUrl(value, 'postgresql:', /^\/[a-z]+_issue_[0-9]+(?:_[0-9]+)?$/)
      }
      const domains: Partial<Record<ProfileName, string[]>> = {
        'api-journeys': ['JOURNEYS', 'USERS', 'MEDIA'],
        'api-media': ['MEDIA', 'JOURNEYS', 'LANGUAGES', 'USERS'],
        'api-users': ['USERS', 'USERS_AUTH'],
        'api-languages': ['LANGUAGES'],
        'api-analytics': ['ANALYTICS']
      }
      for (const domain of domains[participant] ?? [])
        if (!env[`PG_DATABASE_URL_${domain}`]) throw new Error()
    })
    check(participant, 'local-endpoints', () => {
      for (const [name, value] of Object.entries(env))
        if (
          value !== undefined &&
          /^(MCP_.*(?:URL|ISSUER|AUDIENCE)|USERS_AUTHORIZATION_PRIVATE_ORIGIN|AUTH_(?:ISSUER|AUDIENCE|GATEWAY_URL|ADMIN_ORIGIN|READ_GATEWAY_AUDIENCE)|JOURNEYS_ADMIN_URL|GATEWAY_URL)$/.test(
            name
          )
        ) {
          const url = localUrl(value, 'http:')
          if (url.username || url.password || url.search) throw new Error()
        }
    })
  }
  check('participants', 'issuer-binding', () => {
    const key = JSON.parse(owner.MCP_READ_PUBLIC_KEY ?? 'null')
    for (const participant of [
      'api-gateway',
      'api-journeys',
      ...(mcp.MCP_AUTHORING_ENABLED === 'true' ? ['mcp-next-steps'] : []),
      ...(enabled ? ['api-media'] : [])
    ] as Participant[]) {
      const env = profiles[participant]
      const publicKey = JSON.parse(env.MCP_READ_PUBLIC_KEY ?? 'null')
      if (['d', 'p', 'q', 'dp', 'dq', 'qi'].some((name) => name in publicKey))
        throw new Error()
      const trust = readTrustSchema.parse({
        issuer: env.MCP_READ_ISSUER,
        audience: env.MCP_READ_GATEWAY_AUDIENCE,
        environment: env.MCP_READ_ENVIRONMENT,
        publicKey: JSON.parse(env.MCP_READ_PUBLIC_KEY ?? 'null')
      })
      if (
        trust.environment !== 'local' ||
        trust.issuer !== auth.AUTH_ISSUER ||
        trust.audience !== auth.AUTH_READ_GATEWAY_AUDIENCE ||
        JSON.stringify(trust.publicKey) !== JSON.stringify(key)
      )
        throw new Error()
    }
    const keys = JSON.parse(auth.AUTH_JWKS ?? '{}').keys as Array<
      Record<string, unknown>
    >
    if (!keys.some((signing) => signing.n === key.n && signing.e === key.e))
      throw new Error()
    if (
      mcp.MCP_ISSUER_URL !== auth.AUTH_ISSUER ||
      mcp.MCP_PUBLIC_URL !== auth.AUTH_AUDIENCE
    )
      throw new Error()
  })
  check('participants', 'credentials', () => {
    const gatewaySecret = profiles['api-gateway'].GATEWAY_HMAC_SECRET
    if (
      !gatewaySecret ||
      gatewaySecret !== gatewaySecret.trim() ||
      (
        [
          'api-journeys',
          'api-media',
          'api-users',
          'api-languages',
          'api-analytics'
        ] as const
      ).some(
        (participant) =>
          profiles[participant].GATEWAY_HMAC_SECRET !== gatewaySecret
      )
    )
      throw new Error()
    const pairs = [
      [auth.AUTH_EXCHANGE_CLIENT_SECRET, mcp.MCP_EXCHANGE_CLIENT_SECRET],
      [auth.AUTH_READ_OWNER_SECRET, owner.JOURNEYS_MCP_AUTHORITY_SECRET],
      [
        auth.AUTH_PERMISSION_JOURNEYS_SECRET,
        owner.MCP_PERMISSION_AUTHORITY_SECRET
      ],
      [
        profiles['api-gateway'].GATEWAY_MCP_INTERNAL_SECRET,
        owner.JOURNEYS_MCP_INTERNAL_SECRET
      ],
      ...(enabled
        ? [
            [auth.AUTH_READ_MEDIA_SECRET, media.MEDIA_MCP_AUTHORITY_SECRET],
            [
              auth.AUTH_PERMISSION_MEDIA_SECRET,
              media.MCP_PERMISSION_MEDIA_SECRET
            ],
            [owner.MEDIA_MCP_INTERNAL_SECRET, media.MEDIA_MCP_INTERNAL_SECRET]
          ]
        : [])
    ]
    if (
      pairs.some(([a, b]) => !a || a.length < 32 || a !== a.trim() || a !== b)
    )
      throw new Error()
    if (
      mcp.MCP_AUTHORING_ENABLED === 'true' &&
      mcp.MCP_AUTHORING_INTERNAL_SECRET !== owner.JOURNEYS_MCP_INTERNAL_SECRET
    )
      throw new Error()
  })
  if (mcp.MCP_AUTHORING_ENABLED === 'true')
    check('mcp-next-steps', 'authoring-participant', () => {
      if (
        owner.MCP_AUTHORING_AUTHORITY_URL !== mcp.MCP_AUTHORING_INTERNAL_URL ||
        !mcp.MCP_LAUNCH_DARKLY_SDK_KEY ||
        !mcp.GOOGLE_APPLICATION_JSON
      )
        throw new Error()
    })
  check('api-media', 'participant', () => {
    configuredMedia(owner)
    const capability = configuredMedia(media)
    if (capability.sources !== enabled) throw new Error()
    for (const name of [
      'MCP_IMAGE_UPLOADS_ENABLED',
      'MCP_VIDEO_UPLOADS_ENABLED',
      'MCP_IMAGE_GENERATION_ENABLED'
    ])
      if (owner[name] !== undefined && owner[name] !== media[name])
        throw new Error()
    if (
      enabled &&
      (!media.CLOUDFLARE_IMAGE_ACCOUNT ||
        !media.GOOGLE_APPLICATION_JSON ||
        !media.LAUNCH_DARKLY_SDK_KEY)
    )
      throw new Error()
    if (
      enabled &&
      new URL(owner.MCP_MEDIA_OWNER_URL ?? '').pathname !== '/mcp/media-sources'
    )
      throw new Error()
  })
  if (!enabled)
    diagnostics.push({
      component: 'media',
      category: 'capabilities',
      state: 'disabled'
    })
  else {
    check('api-media', 'admin-image-provider-config', () => {
      if (!media.CLOUDFLARE_ACCOUNT_ID || !media.CLOUDFLARE_IMAGES_TOKEN)
        throw new Error()
    })
    check('api-media', 'unsplash-provider-config', () => {
      if (!media.UNSPLASH_ACCESS_KEY) throw new Error()
    })
    if (media.MCP_IMAGE_UPLOADS_ENABLED === 'true') {
      check('api-media', 'direct-upload-config', () => {
        if (!media.CLOUDFLARE_ACCOUNT_ID || !media.CLOUDFLARE_IMAGES_TOKEN)
          throw new Error()
        localUrl(media.MCP_MEDIA_INGRESS_URL, 'http:')
        localUrl(media.JOURNEYS_ADMIN_URL, 'http:')
      })
    }
    if (media.MCP_IMAGE_GENERATION_ENABLED === 'true')
      check('api-media', 'generation-provider-config', () => {
        if (
          !/^[a-zA-Z0-9_-]+$/.test(media.CLOUDFLARE_ACCOUNT_ID ?? '') ||
          !media.CLOUDFLARE_IMAGES_TOKEN?.trim()
        )
          throw new Error()
      })
    if (media.MCP_VIDEO_UPLOADS_ENABLED === 'true')
      check('api-media', 'video-provider-config', () => {
        if (!media.MUX_UGC_ACCESS_TOKEN_ID || !media.MUX_UGC_SECRET_KEY)
          throw new Error()
      })
    diagnostics.push({
      component: 'providers',
      category: 'live-verification',
      state: 'pending'
    })
  }
  check('workers', 'isolated-redis', () => {
    for (const env of [media, owner, auth, profiles['api-languages']]) {
      const port = Number(env.REDIS_PORT)
      if (
        !['127.0.0.1', 'localhost', '::1'].includes(env.REDIS_URL ?? '') ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535 ||
        port === 6379
      )
        throw new Error()
    }
    if (
      media.REDIS_URL !== owner.REDIS_URL ||
      media.REDIS_PORT !== owner.REDIS_PORT ||
      auth.REDIS_URL !== owner.REDIS_URL ||
      auth.REDIS_PORT !== owner.REDIS_PORT ||
      profiles['api-languages'].REDIS_URL !== owner.REDIS_URL ||
      profiles['api-languages'].REDIS_PORT !== owner.REDIS_PORT
    )
      throw new Error()
  })
  return diagnostics
}

export async function preflight(
  profiles: LocalProfiles,
  probe: (component: string, env: NodeJS.ProcessEnv) => Promise<void>
): Promise<Diagnostic[]> {
  const diagnostics = validateLocalProfiles(profiles)
  if (diagnostics.some((entry) => entry.state === 'failed')) return diagnostics
  const probes = await Promise.all(
    localParticipants.map(async (component): Promise<Diagnostic> => {
      try {
        await probe(component, profiles[component])
        return { component, category: 'dependencies', state: 'reachable' }
      } catch {
        return { component, category: 'dependencies', state: 'failed' }
      }
    })
  )
  return [...diagnostics, ...probes]
}

async function tcp(host: string, port: number) {
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host, port })
    socket.setTimeout(1000)
    socket.once('connect', () => {
      socket.destroy()
      resolve()
    })
    socket.once('error', reject)
    socket.once('timeout', () => {
      socket.destroy()
      reject(new Error('Unavailable'))
    })
  })
}

/** Read-only deployment checks. Never send service credentials to public ingress. */
export async function checkAuthorityTopology(
  profiles: LocalProfiles,
  request: typeof fetch = fetch,
  listening: typeof tcp = tcp
): Promise<void> {
  const env = profiles['api-users']
  const options = {
    redirect: 'error' as const,
    signal: AbortSignal.timeout(3000)
  }
  const ready = await request(
    new URL(
      '/.well-known/apollo/server-health',
      env.USERS_AUTHORIZATION_PRIVATE_ORIGIN
    ),
    options
  )
  if (!ready.ok) throw new Error('Authority unavailable')
  const discovery = await request(
    new URL('/.well-known/oauth-authorization-server', env.AUTH_ISSUER),
    options
  )
  if (
    !discovery.ok ||
    ((await discovery.json()) as { issuer?: string }).issuer !== env.AUTH_ISSUER
  )
    throw new Error('Issuer mismatch')
  for (const path of [
    '/internal/reads/exchange',
    '/internal/operations',
    '/token/introspection',
    '/graphql'
  ]) {
    const response = await request(new URL(path, env.AUTH_ISSUER), {
      ...options,
      method: 'POST'
    })
    if (response.status !== 404) throw new Error('Public private route')
  }
  let legacyListening = false
  try {
    await listening('127.0.0.1', 4011)
    legacyListening = true
  } catch {
    // Refusal is expected at the retired default standalone port.
  }
  if (legacyListening) throw new Error('Standalone listener present')
}

export async function checkStartPorts(
  mcpPort: number,
  listening: typeof tcp = tcp
): Promise<void> {
  for (const port of new Set([
    4000,
    4002,
    4003,
    4004,
    4005,
    4008,
    mcpPort,
    4011
  ])) {
    let occupied = false
    try {
      await listening('127.0.0.1', port)
      occupied = true
    } catch {
      // Only start an isolated composition when all its listeners are absent.
    }
    if (occupied) throw new Error('Local port already occupied')
  }
}

async function dependencies(
  component: string,
  env: NodeJS.ProcessEnv,
  running: boolean
) {
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith('PG_DATABASE_URL_')) continue
    const adapter = await new PrismaPg({
      connectionString: value,
      connectionTimeoutMillis: 1000,
      query_timeout: 1000
    }).connect()
    const client = adapter.underlyingDriver()
    try {
      const tables: Record<string, string[]> = {
        USERS_AUTH: ['User', 'UserAIAgent', 'ReadPermit'],
        JOURNEYS: ['Journey', 'JourneyRevision', 'McpReadExecution'],
        MEDIA: ['CloudflareImage', 'McpMediaJob'],
        USERS: ['User'],
        LANGUAGES: ['Language']
      }
      for (const table of tables[name.slice('PG_DATABASE_URL_'.length)] ?? []) {
        const result = await client.query(
          'SELECT to_regclass($1) AS relation',
          ['"' + table + '"']
        )
        if (!result.rows[0]?.relation) throw new Error('Missing schema')
      }
    } finally {
      await adapter.dispose()
    }
  }
  if (
    ['api-media', 'api-journeys', 'api-users', 'api-languages'].includes(
      component
    )
  )
    await tcp(env.REDIS_URL!, Number(env.REDIS_PORT))
  if (!running) return
  await Promise.all(
    [
      'MCP_READ_AUTHORITY_URL',
      'MCP_READ_OWNER_URL',
      'MCP_ISSUER_URL',
      'MCP_AUTHORITY_URL',
      'MCP_GATEWAY_URL',
      'MCP_ACCOUNT_AUTHORITY_URL',
      'AUTH_GATEWAY_URL',
      'MCP_AUTHORING_AUTHORITY_URL',
      ...(env.MCP_MEDIA_ENABLED === 'true' ? ['MCP_MEDIA_OWNER_URL'] : [])
    ]
      .filter((name) => env[name])
      .map(async (name) => {
        const url = new URL(env[name]!)
        await tcp(
          url.hostname === '[::1]' ? '::1' : url.hostname,
          Number(url.port || 80)
        )
      })
  )
  const ports: Record<string, number> = {
    'mcp-next-steps': readListenerConfig(env).port,
    'api-gateway': 4000,
    'api-journeys': 4004,
    'api-media': 4005,
    'api-users': 4002,
    'api-languages': 4003,
    'api-analytics': 4008
  }
  await tcp('127.0.0.1', ports[component])
}

/** Signal only the process group created by this invocation, with a finite stop. */
export function superviseLocalProcess(
  child: ChildProcess,
  signals: {
    once(signal: 'SIGINT' | 'SIGTERM', listener: () => void): unknown
    off(signal: 'SIGINT' | 'SIGTERM', listener: () => void): unknown
  } = process,
  kill: typeof process.kill = process.kill
): Promise<number> {
  return new Promise((resolve, reject) => {
    const groupId = child.pid ? -child.pid : undefined
    let deadline: NodeJS.Timeout | undefined
    let poll: NodeJS.Timeout | undefined
    let stopping = false
    let settled = false
    let exitCode: number | undefined
    const signalGroup = (signal: NodeJS.Signals | 0): boolean => {
      if (groupId === undefined) return false
      try {
        kill(groupId, signal)
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
        return false
      }
    }
    const cleanup = () => {
      settled = true
      clearTimeout(deadline)
      clearInterval(poll)
      signals.off('SIGINT', stop)
      signals.off('SIGTERM', stop)
    }
    const fail = () => {
      cleanup()
      reject(new Error('Local process group shutdown failed'))
    }
    const checkStopped = (): boolean => {
      if (settled) return true
      try {
        if (exitCode === undefined || signalGroup(0)) return false
        cleanup()
        resolve(exitCode)
      } catch {
        fail()
      }
      return true
    }
    const stop = () => {
      if (stopping || settled) return
      stopping = true
      try {
        signalGroup('SIGTERM')
      } catch {
        fail()
        return
      }
      deadline = setTimeout(() => {
        try {
          signalGroup('SIGKILL')
          if (!checkStopped()) fail()
        } catch {
          fail()
        }
      }, 30000)
      poll = setInterval(checkStopped, 100)
      checkStopped()
    }
    signals.once('SIGINT', stop)
    signals.once('SIGTERM', stop)
    child.once('exit', stop)
    child.once('error', () => {
      cleanup()
      reject(new Error('Local process unavailable'))
    })
    child.once('close', (code) => {
      exitCode = code ?? 1
      stop()
      checkStopped()
    })
  })
}

export async function localMain(args: string[]) {
  const [command, directory, participant] = args
  if (
    !['validate', 'preflight', 'start', 'service'].includes(command) ||
    !directory
  )
    throw new Error('Invalid local command')
  const profiles = Object.fromEntries(
    await Promise.all(
      profileNames.map(async (name) => {
        try {
          return [
            name,
            parseEnv(await readFile(resolve(directory, `${name}.env`), 'utf8'))
          ]
        } catch {
          throw new ProfileReadError(name)
        }
      })
    )
  ) as LocalProfiles
  applyLocalProfileDefaults(profiles)
  if (command === 'service') {
    if (
      validateLocalProfiles(profiles).some((entry) => entry.state === 'failed')
    )
      throw new Error('Invalid local configuration')
    if (
      !profileNames.includes(participant as ProfileName) &&
      participant !== 'gateway-watcher'
    )
      throw new Error('Invalid participant')
    const profile =
      participant === 'gateway-watcher'
        ? 'api-gateway'
        : (participant as ProfileName)
    // Foreman's wrappers and their workers must stay in the launcher's group.
    const inheritedGroup = process.env.MCP_LOCAL_ENV_DIR === resolve(directory)
    const child = spawn(
      'pnpm',
      participant === 'gateway-watcher'
        ? ['exec', 'nx', 'generate-graphql', 'api-gateway', '--watch']
        : ['exec', 'nx', 'serve', participant],
      {
        detached: !inheritedGroup,
        stdio: 'inherit',
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          PNPM_HOME: process.env.PNPM_HOME,
          ...profiles[profile],
          NX_LOAD_DOT_ENV_FILES: 'false',
          NX_DAEMON: 'false'
        }
      }
    )
    process.exitCode = inheritedGroup
      ? await new Promise<number>((resolve, reject) => {
          child.once('error', () =>
            reject(new Error('Local process unavailable'))
          )
          child.once('close', (code) => resolve(code ?? 1))
        })
      : await superviseLocalProcess(child)
    return
  }
  const diagnostics =
    command === 'validate'
      ? validateLocalProfiles(profiles)
      : await preflight(profiles, (component, env) =>
          dependencies(component, env, command === 'preflight')
        )
  if (
    command === 'preflight' &&
    !diagnostics.some((entry) => entry.state === 'failed')
  ) {
    try {
      await checkAuthorityTopology(profiles)
      diagnostics.push({
        component: 'api-users',
        category: 'authority-topology',
        state: 'reachable'
      })
    } catch {
      diagnostics.push({
        component: 'api-users',
        category: 'authority-topology',
        state: 'failed'
      })
    }
    const env = profiles['api-journeys']
    const trust = readTrustSchema.parse({
      issuer: env.MCP_READ_ISSUER,
      audience: env.MCP_READ_GATEWAY_AUDIENCE,
      environment: env.MCP_READ_ENVIRONMENT,
      publicKey: JSON.parse(env.MCP_READ_PUBLIC_KEY!)
    })
    const status = await probeMediaAvailability(
      env.MCP_MEDIA_ENABLED === 'true'
        ? {
            url: env.MCP_MEDIA_OWNER_URL!,
            internalSecret: env.MEDIA_MCP_INTERNAL_SECRET!
          }
        : undefined,
      trust
    )
    diagnostics.push({
      component: 'media',
      category: 'participant-reachability',
      state:
        status.state === 'unavailable'
          ? 'failed'
          : status.state === 'disabled'
            ? 'disabled'
            : 'reachable'
    })
  }
  for (const diagnostic of diagnostics)
    process.stdout.write(JSON.stringify(diagnostic) + '\n')
  if (diagnostics.some((entry) => entry.state === 'failed')) {
    process.exitCode = 1
    return
  }
  if (command !== 'start') return
  await checkStartPorts(readListenerConfig(profiles['mcp-next-steps']).port)
  const child = spawn(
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
    {
      detached: true,
      stdio: 'inherit',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        PNPM_HOME: process.env.PNPM_HOME,
        MCP_LOCAL_ENV_DIR: resolve(directory)
      }
    }
  )
  process.exitCode = await superviseLocalProcess(child)
}

if (process.argv[1]?.endsWith('/mcp-local.ts'))
  void localMain(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(
      JSON.stringify({
        component:
          error instanceof ProfileReadError ? error.component : 'local-setup',
        category: 'configuration',
        state: 'failed'
      }) + '\n'
    )
    process.exitCode = 1
  })
