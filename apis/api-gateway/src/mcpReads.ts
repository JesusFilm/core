import type { GatewayPlugin } from '@graphql-hive/gateway'
import { z } from 'zod'

import { MediaStatusValidationError } from '@core/yoga/mcp/mediaJobContract'
import {
  mediaUploadOperation,
  mediaUploadTransport
} from '@core/yoga/mcp/mediaUploadContract'
import {
  type ReadTrust,
  assertRequestInputSize,
  assertStructuredResultSize,
  boundedJson,
  fingerprint,
  internalSignature,
  isContentWrite,
  maxTransportBytes,
  readTransportRequest,
  readTrustSchema,
  safeReadError,
  serviceUrl,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

export interface GatewayReadsConfig extends ReadTrust {
  ownerUrl: string
  internalSecret: string
}

/** A closed HTTP relay, separate from the unrestricted federation endpoint. */
export function useMcpReads(config?: GatewayReadsConfig): GatewayPlugin {
  return {
    onResponse({ request, response }) {
      if (request.headers.has('x-mcp-media'))
        response.headers.set('Cache-Control', 'private, no-store')
    },
    async onRequest(payload) {
      const { request } = payload
      const path = new URL(request.url, 'http://yoga').pathname
      const authorization = request.headers.get('authorization') ?? ''
      const hasInternal =
        request.headers.has('x-mcp-context') ||
        request.headers.has('x-mcp-signature') ||
        request.headers.has('x-mcp-media')
      const restricted = /^MCP /i.test(authorization) || hasInternal
      if (path !== '/mcp/reads' && path !== '/mcp/media') {
        if (restricted)
          payload.endResponse(
            Response.json(
              { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
              { status: 403 }
            )
          )
        return
      }
      let ownerRequestStarted = false
      try {
        if (
          !config ||
          request.method !== 'POST' ||
          hasInternal ||
          request.headers.has('interop-token') ||
          request.headers.get('content-type') !== 'application/json'
        )
          throw new Error('Access denied')
        const token = /^MCP ([^\s]+)$/.exec(authorization)?.[1]
        if (!token) throw new Error('Access denied')
        const claims = verifyReadCredential(token, config)
        if (path === '/mcp/media') {
          const input = mediaUploadTransport
            .omit({ credential: true })
            .parse(
              await boundedJson(new Response(request.body), maxTransportBytes)
            )
          if (
            claims.mode !== 'edit' ||
            claims.scope !== 'journeys:edit' ||
            claims.requestHash !== fingerprint(input.request) ||
            !('journeyId' in input.request.input) ||
            !claims.journeyIds.includes(input.request.input.journeyId)
          )
            throw new Error('Access denied')
          const operation = mediaUploadOperation(input.request)
          const url = new URL('/', request.url)
          // Run the ordinary federation path. Only Media receives the verified
          // request binding; no Firebase token or generic GraphQL is accepted.
          payload.setRequest(
            new Request(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-mcp-media': Buffer.from(
                  JSON.stringify({ ...input, credential: token })
                ).toString('base64url')
              },
              body: JSON.stringify({
                query: operation.query,
                variables: operation.variables
              })
            })
          )
          return
        }
        const body = readTransportRequest.parse(
          await boundedJson(new Response(request.body), maxTransportBytes)
        )
        if (
          fingerprint(body.request) !== claims.requestHash ||
          (isContentWrite(body.request.tool) &&
            (claims.scope !== 'journeys:edit' || claims.mode !== 'edit'))
        )
          throw new Error('Access denied')
        assertRequestInputSize(body.request)
        const serialized = JSON.stringify(body)
        ownerRequestStarted = true
        const response = await fetch(config.ownerUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-mcp-context': token,
            'x-mcp-signature': internalSignature(
              token,
              serialized,
              config.internalSecret
            )
          },
          body: serialized,
          redirect: 'error',
          signal: AbortSignal.timeout(15000)
        })
        const output = await boundedJson(response)
        if (output && typeof output === 'object' && 'data' in output)
          assertStructuredResultSize(output.data)
        payload.endResponse(
          Response.json(output, {
            headers: { 'Cache-Control': 'private, no-store' }
          })
        )
      } catch (error) {
        const code = safeReadError(
          error,
          ownerRequestStarted
            ? 'DEPENDENCY_UNAVAILABLE'
            : 'ACCESS_DENIED_OR_NOT_FOUND'
        )
        payload.endResponse(
          Response.json(
            {
              error: code,
              ...(ownerRequestStarted &&
              error instanceof MediaStatusValidationError
                ? { mediaStatusAvailability: error.mediaStatusAvailability }
                : {})
            },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          )
        )
      }
    }
  }
}

export function gatewayReadsEnvironment(
  env: NodeJS.ProcessEnv
): GatewayReadsConfig | undefined {
  if (!env.MCP_READS_ENABLED || env.MCP_READS_ENABLED === 'false') return
  if (env.MCP_READS_ENABLED !== 'true')
    throw new Error('Invalid read configuration')
  return readTrustSchema
    .extend({ ownerUrl: serviceUrl, internalSecret: z.string().min(32) })
    .parse({
      issuer: env.MCP_READ_ISSUER,
      audience: env.MCP_READ_GATEWAY_AUDIENCE,
      environment: env.MCP_READ_ENVIRONMENT,
      publicKey: JSON.parse(env.MCP_READ_PUBLIC_KEY ?? 'null'),
      ownerUrl: env.MCP_READ_OWNER_URL,
      internalSecret: env.GATEWAY_MCP_INTERNAL_SECRET
    })
}
