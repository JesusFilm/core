import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'

import { PrismaPg } from '@prisma/adapter-pg'

import { readConfig as authConfig } from '../../apis/api-auth/src/config'
import { readConfig as mcpConfig } from '../../apis/api-mcp/src/config'
import {
  configuredMedia,
  probeMediaAvailability
} from '../../libs/yoga/src/mcp/mediaAvailability'
import { readTrustSchema } from '../../libs/yoga/src/mcp/readContract'

export const localParticipants = [
  'api-auth',
  'api-mcp',
  'api-gateway',
  'api-journeys',
  'api-media',
  'api-users',
  'api-languages'
] as const
type Participant = (typeof localParticipants)[number]
export type LocalProfiles = Record<Participant, NodeJS.ProcessEnv>
class ProfileReadError extends Error {
  constructor(readonly component: Participant) {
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
  const auth = profiles['api-auth']
  const mcp = profiles['api-mcp']
  const owner = profiles['api-journeys']
  const media = profiles['api-media']
  check('api-auth', 'runtime', () => {
    authConfig(auth)
    if (auth.AUTH_ENVIRONMENT !== 'local') throw new Error()
  })
  check('api-mcp', 'runtime', () => {
    mcpConfig(mcp)
    if (mcp.MCP_AUTH_MODE !== 'granted-reads') throw new Error()
  })
  const enabled = owner.MCP_MEDIA_ENABLED === 'true'
  check('participants', 'owner-routing', () => {
    for (const participant of [
      'api-gateway',
      'api-journeys',
      'api-users'
    ] as Participant[])
      if (profiles[participant].MCP_READS_ENABLED !== 'true') throw new Error()
    if (
      owner.MCP_READ_AUTHORITY_URL !== auth.AUTH_ISSUER ||
      profiles['api-users'].MCP_ACCOUNT_AUTHORITY_URL !== auth.AUTH_ISSUER ||
      (enabled && media.MCP_READ_AUTHORITY_URL !== auth.AUTH_ISSUER)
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
      new URL(profiles['api-auth'].PG_DATABASE_URL_USERS_AUTH!).username ===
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
  for (const participant of localParticipants) {
    const env = profiles[participant]
    check(participant, 'local-runtime', () => {
      if (env.NODE_ENV && env.NODE_ENV !== 'development') throw new Error()
      if (env.SKIP_ENV_VALIDATION) throw new Error()
      if (
        participant === 'api-mcp' &&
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
      const domains: Partial<Record<Participant, string[]>> = {
        'api-auth': ['USERS_AUTH'],
        'api-journeys': ['JOURNEYS', 'USERS', 'MEDIA'],
        'api-media': ['MEDIA', 'JOURNEYS', 'LANGUAGES', 'USERS'],
        'api-users': ['USERS'],
        'api-languages': ['LANGUAGES']
      }
      for (const domain of domains[participant] ?? [])
        if (!env[`PG_DATABASE_URL_${domain}`]) throw new Error()
    })
    check(participant, 'local-endpoints', () => {
      for (const [name, value] of Object.entries(env))
        if (
          value &&
          /^(MCP_.*(?:URL|ISSUER|AUDIENCE)|AUTH_(?:ISSUER|AUDIENCE|GATEWAY_URL|ADMIN_ORIGIN|READ_GATEWAY_AUDIENCE)|JOURNEYS_ADMIN_URL|GATEWAY_URL)$/.test(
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
      ...(mcp.MCP_AUTHORING_ENABLED === 'true' ? ['api-mcp'] : []),
      ...(enabled ? ['api-media'] : [])
    ] as Participant[]) {
      const env = profiles[participant]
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
        ['api-journeys', 'api-media', 'api-users', 'api-languages'] as const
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
        auth.AUTH_PERMISSION_USERS_SECRET,
        profiles['api-users'].MCP_ACCOUNT_AUTHORITY_SECRET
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
    if (pairs.some(([a, b]) => !a || a.length < 32 || a !== b))
      throw new Error()
    if (
      mcp.MCP_AUTHORING_ENABLED === 'true' &&
      mcp.MCP_AUTHORING_INTERNAL_SECRET !== owner.JOURNEYS_MCP_INTERNAL_SECRET
    )
      throw new Error()
  })
  if (mcp.MCP_AUTHORING_ENABLED === 'true')
    check('api-mcp', 'authoring-participant', () => {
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
      diagnostics.push({
        component: 'api-media',
        category: 'local-upload-transport-awaiting-10768',
        state: 'failed'
      })
      check('api-media', 'staged-upload-config-awaiting-10768', () => {
        if (
          !media.MCP_MEDIA_STAGING_BUCKET ||
          !media.CLOUDFLARE_ACCOUNT_ID ||
          !media.CLOUDFLARE_IMAGES_TOKEN ||
          (media.MCP_MEDIA_UPLOAD_TICKET_SECRET?.length ?? 0) < 32
        )
          throw new Error()
        localUrl(media.MCP_MEDIA_INGRESS_URL, 'http:')
        localUrl(media.JOURNEYS_ADMIN_URL, 'http:')
      })
    }
    if (media.MCP_IMAGE_GENERATION_ENABLED === 'true')
      check('api-media', 'generation-provider-config', () => {
        if (!media.CLOUDFLARE_WORKERS_AI_TOKEN) throw new Error()
      })
    if (media.MCP_VIDEO_UPLOADS_ENABLED === 'true')
      check('api-media', 'video-provider-config', () => {
        if (
          !media.MUX_UGC_ACCESS_TOKEN_ID ||
          !media.MUX_UGC_SECRET_KEY ||
          (media.MCP_MUX_WEBHOOK_SECRET?.length ?? 0) < 32
        )
          throw new Error()
      })
    diagnostics.push({
      component: 'providers',
      category: 'live-verification',
      state: 'pending'
    })
  }
  check('workers', 'isolated-redis', () => {
    for (const env of [media, owner]) {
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
      media.REDIS_PORT !== owner.REDIS_PORT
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
  if (component === 'api-media' || component === 'api-journeys')
    await tcp(env.REDIS_URL!, Number(env.REDIS_PORT))
  if (!running) return
  await Promise.all(
    [
      'MCP_READ_AUTHORITY_URL',
      'MCP_READ_OWNER_URL',
      'MCP_ISSUER_URL',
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
    'api-auth': Number(env.AUTH_PORT ?? 4011),
    'api-mcp': Number(env.MCP_PORT ?? 4010),
    'api-gateway': 4000,
    'api-journeys': 4004,
    'api-media': 4005,
    'api-users': 4002,
    'api-languages': 4003
  }
  await tcp('127.0.0.1', ports[component])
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
      localParticipants.map(async (name) => {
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
  if (command === 'service') {
    if (
      validateLocalProfiles(profiles).some((entry) => entry.state === 'failed')
    )
      throw new Error('Invalid local configuration')
    if (!localParticipants.includes(participant as Participant))
      throw new Error('Invalid participant')
    const child = spawn('pnpm', ['exec', 'nx', 'serve', participant], {
      stdio: 'inherit',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        PNPM_HOME: process.env.PNPM_HOME,
        ...profiles[participant as Participant],
        NX_LOAD_DOT_ENV_FILES: 'false',
        NX_DAEMON: 'false'
      }
    })
    child.once('exit', (code) => {
      process.exitCode = code ?? 1
    })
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
      stdio: 'inherit',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        PNPM_HOME: process.env.PNPM_HOME,
        MCP_LOCAL_ENV_DIR: resolve(directory)
      }
    }
  )
  child.once('exit', (code) => {
    process.exitCode = code ?? 1
  })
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
