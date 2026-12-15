import { z } from 'zod'

import { maxTransportBytes, readTrustSchema } from '@core/yoga/mcp/readContract'

import type { AuthoringConfig } from './authoringAuthority'

export interface McpConfig {
  host: string
  port: number
  publicUrl: URL
  issuerUrl?: URL
  authorityUrl?: URL
  gatewayUrl?: URL
  requestDeadlineMs: number
  drainDeadlineMs: number
  maxRequestBytes: number
  maxResponseBytes: number
  maxConcurrentRequests: number
  admissionEnabled: boolean
  exchangeSecret?: string
  authoring?: AuthoringConfig
}

function integer(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  maximum: number
): number {
  const value = env[name] ?? String(fallback)
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > maximum) {
    throw new Error(`Invalid ${name}`)
  }
  return Number(value)
}

function endpoint(value: string | undefined, name: string): URL {
  try {
    const url = new URL(value ?? '')
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error('Invalid endpoint')
    }
    return url
  } catch {
    throw new Error(`Invalid ${name}`)
  }
}

export function readListenerConfig(env: NodeJS.ProcessEnv) {
  const host = env.MCP_HOST ?? '127.0.0.1'
  if (!host || host.trim() !== host) throw new Error('Invalid MCP_HOST')
  return { host, port: integer(env, 'MCP_PORT', 4010, 65535) }
}

export function readConfig(env: NodeJS.ProcessEnv): McpConfig {
  const authorityUrl = env.MCP_AUTHORITY_URL
    ? endpoint(env.MCP_AUTHORITY_URL, 'MCP_AUTHORITY_URL')
    : undefined
  if (authorityUrl && authorityUrl.pathname !== '/')
    throw new Error('MCP_AUTHORITY_URL requires an origin')
  if (
    env.MCP_AUTHORING_ENABLED !== undefined &&
    !['true', 'false'].includes(env.MCP_AUTHORING_ENABLED)
  )
    throw new Error('Invalid authoring configuration')
  const authoring =
    env.MCP_AUTHORING_ENABLED === 'true'
      ? readTrustSchema
          .extend({
            internalSecret: z.string().min(32),
            sdkKey: z.string().min(1).optional(),
            internalUrl: z.string().url()
          })
          .parse({
            issuer: env.MCP_READ_ISSUER,
            audience: env.MCP_READ_GATEWAY_AUDIENCE,
            environment: env.MCP_READ_ENVIRONMENT,
            publicKey: JSON.parse(env.MCP_READ_PUBLIC_KEY ?? 'null'),
            internalSecret: env.MCP_AUTHORING_INTERNAL_SECRET,
            sdkKey: env.MCP_LAUNCH_DARKLY_SDK_KEY,
            internalUrl: endpoint(
              env.MCP_AUTHORING_INTERNAL_URL,
              'MCP_AUTHORING_INTERNAL_URL'
            ).href
          })
      : undefined
  if (
    authoring &&
    new URL(authoring.internalUrl).pathname !== '/internal/authoring/decision'
  )
    throw new Error('Invalid authoring authority path')
  if (!['disabled', 'granted-reads'].includes(env.MCP_AUTH_MODE ?? '')) {
    throw new Error(
      'MCP_AUTH_MODE must be disabled until identity is integrated'
    )
  }
  const publicUrl = endpoint(env.MCP_PUBLIC_URL, 'MCP_PUBLIC_URL')
  const issuerUrl = env.MCP_ISSUER_URL
    ? endpoint(env.MCP_ISSUER_URL, 'MCP_ISSUER_URL')
    : undefined
  if (issuerUrl && issuerUrl.pathname !== '/')
    throw new Error('MCP_ISSUER_URL requires an origin')
  const readsEnabled = env.MCP_AUTH_MODE === 'granted-reads'
  if (
    readsEnabled &&
    (!issuerUrl ||
      !authorityUrl ||
      !env.MCP_GATEWAY_URL ||
      (env.MCP_EXCHANGE_CLIENT_SECRET?.length ?? 0) < 32)
  )
    throw new Error(
      'Granted reads require public issuer, private authority, gateway and exchange credentials'
    )
  if (authoring && authoring.issuer !== issuerUrl?.origin)
    throw new Error('Authoring issuer must match discovery issuer')
  if (['/', '/health', '/ready'].includes(publicUrl.pathname)) {
    throw new Error('MCP_PUBLIC_URL requires a distinct MCP path')
  }
  if (
    env.MCP_ADMISSION_ENABLED !== undefined &&
    !['true', 'false'].includes(env.MCP_ADMISSION_ENABLED)
  ) {
    throw new Error('Invalid MCP_ADMISSION_ENABLED')
  }
  return {
    ...readListenerConfig(env),
    publicUrl,
    authorityUrl,
    issuerUrl,
    gatewayUrl: env.MCP_GATEWAY_URL
      ? endpoint(env.MCP_GATEWAY_URL, 'MCP_GATEWAY_URL')
      : undefined,
    requestDeadlineMs: integer(env, 'MCP_REQUEST_DEADLINE_MS', 20000, 20000),
    drainDeadlineMs: integer(env, 'MCP_DRAIN_DEADLINE_MS', 10000, 30000),
    maxRequestBytes: integer(
      env,
      'MCP_MAX_REQUEST_BYTES',
      maxTransportBytes,
      1048576
    ),
    maxResponseBytes: integer(env, 'MCP_MAX_RESPONSE_BYTES', 1048576, 4194304),
    maxConcurrentRequests: integer(env, 'MCP_MAX_CONCURRENT_REQUESTS', 64, 256),
    admissionEnabled: env.MCP_ADMISSION_ENABLED !== 'false',
    exchangeSecret: readsEnabled ? env.MCP_EXCHANGE_CLIENT_SECRET : undefined,
    authoring
  }
}
