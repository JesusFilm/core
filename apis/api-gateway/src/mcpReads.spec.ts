import { generateKeyPairSync, randomUUID } from 'node:crypto'

import { configuredMedia } from '@core/yoga/mcp/mediaAvailabilityContract'
import {
  fingerprint,
  internalSignature,
  readRequest,
  signEnvelope
} from '@core/yoga/mcp/readContract'

import { commonConfig } from './common.config'
import { useMcpReads } from './mcpReads'

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const config = {
  issuer: 'http://127.0.0.1:4011',
  audience: 'http://127.0.0.1:4000/mcp/reads',
  environment: 'local',
  publicKey: keys.publicKey.export({ format: 'jwk' }),
  ownerUrl: 'http://127.0.0.1:4004/internal/mcp/reads',
  internalSecret: 'controlled-gateway-secret-at-least-32'
}
const input = { tool: 'journeys_list', input: { limit: 20 } }
const credential = (
  request: unknown = input,
  overrides: Record<string, unknown> = {}
) =>
  signEnvelope(
    {
      purpose: 'gateway-dynamic-read-v1',
      ...config,
      executorId: randomUUID(),
      subject: 'alice',
      clientId: 'client',
      connectionId: 'connection',
      grantVersion: 1,
      journeyIds: ['journey'],
      mode: 'view',
      requestId: randomUUID(),
      requestHash: fingerprint(request),
      expiresAt: Date.now() + 60000,
      consentExpiresAt: Date.now() + 60000,
      consentHistoryGeneration: 0,
      scope: 'journeys:read',
      ...overrides
    },
    keys.privateKey.export({ format: 'jwk' })
  )

async function invoke(request: Request, configured = true) {
  const endResponse = vi.fn()
  const hook = useMcpReads(configured ? config : undefined).onRequest
  if (typeof hook !== 'function') throw new Error('Missing request hook')
  await hook({ request, endResponse } as unknown as Parameters<typeof hook>[0])
  return endResponse.mock.calls[0]?.[0] as Response | undefined
}

describe('MCP gateway relay', () => {
  const fetchOwner = vi.fn()

  beforeEach(() => {
    fetchOwner.mockReset()
    vi.stubGlobal('fetch', fetchOwner)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('preserves the owner capability snapshot on status validation failure', async () => {
    const request = readRequest.parse({
      tool: 'journey_media_status',
      input: { journeyId: 'journey', jobId: randomUUID() }
    })
    const mediaStatusAvailability = configuredMedia({
      MCP_MEDIA_ENABLED: 'true',
      MCP_IMAGE_UPLOADS_ENABLED: 'true'
    })
    fetchOwner.mockResolvedValueOnce(
      Response.json(
        {
          error: 'VALIDATION_FAILED',
          mediaStatusAvailability,
          privateDetail: 'private-provider-secret'
        },
        { status: 403 }
      )
    )
    const response = await invoke(
      new Request('http://gateway/mcp/reads', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `MCP ${credential(request, { mode: 'edit', scope: 'journeys:edit' })}`
        },
        body: JSON.stringify({ request, stage: 'read' })
      })
    )
    expect(response?.status).toBe(403)
    expect(await response?.json()).toEqual({
      error: 'VALIDATION_FAILED',
      mediaStatusAvailability
    })
    expect(fetchOwner).toHaveBeenCalledTimes(1)
  })

  it('forwards Admin identity and Undo/Redo metadata only to the owning API', async () => {
    const propagate = commonConfig.propagateHeaders?.fromClientToSubgraphs
    if (typeof propagate !== 'function') throw new Error('Missing propagation')
    for (const kind of ['undo', 'redo', 'invalid']) {
      const request = new Request('http://gateway/', {
        headers: {
          'x-journey-admin-action-id': 'unchanged',
          'x-journey-admin-action-kind': kind
        }
      })
      for (const subgraphName of [
        'api-journeys-modern',
        'api-users',
        'api-media',
        'api-analytics',
        'api-languages'
      ]) {
        const headers = await propagate({ request, subgraphName })
        if (subgraphName === 'api-journeys-modern')
          expect(headers).toMatchObject({
            'x-journey-admin-action-id': 'unchanged',
            'x-journey-admin-action-kind': kind
          })
        else {
          expect(headers).not.toHaveProperty('x-journey-admin-action-id')
          expect(headers).not.toHaveProperty('x-journey-admin-action-kind')
        }
      }
    }
  })

  it.each(['allocation', 'failure report'] as const)(
    'constructs a fixed %s Media operation and forwards only its restricted context to federation',
    async (operation) => {
      const request = readRequest.parse(
        operation === 'failure report'
          ? {
              tool: 'journey_media_report_failure',
              input: {
                journeyId: 'journey',
                jobId: 'mcp-11111111-1111-4111-8111-111111111111',
                httpStatus: 415
              }
            }
          : {
              tool: 'journey_media_start',
              input: {
                journeyId: 'journey',
                kind: 'image_upload',
                idempotencyKey: 'file',
                file: {
                  name: 'one.png',
                  mime: 'image/png',
                  size: 100,
                  sha256: 'a'.repeat(64)
                }
              }
            }
      )
      const token = credential(request, {
        mode: 'edit',
        scope: 'journeys:edit',
        policy: 'eligible-journeys',
        policyVersion: 1
      })
      const hook = useMcpReads(config).onRequest
      if (typeof hook !== 'function') throw new Error('Missing hook')
      const setRequest = vi.fn(),
        endResponse = vi.fn()
      const permitId = randomUUID()
      await hook({
        request: new Request('http://gateway/mcp/media', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `MCP ${token}`
          },
          body: JSON.stringify({ request, stage: 'read', permitId })
        }),
        setRequest,
        endResponse
      } as never)
      expect(endResponse).not.toHaveBeenCalled()
      const forwarded = setRequest.mock.calls[0][0] as Request
      expect(new URL(forwarded.url).pathname).toBe('/')
      expect(forwarded.headers.has('authorization')).toBe(false)
      const propagate = commonConfig.propagateHeaders?.fromClientToSubgraphs
      if (typeof propagate !== 'function')
        throw new Error('Missing propagation')
      const subgraphHeaders = await propagate({
        request: forwarded,
        subgraphName: 'api-media'
      })
      expect(subgraphHeaders).toMatchObject({
        'interop-token': '',
        'x-mcp-media': forwarded.headers.get('x-mcp-media')
      })
      expect(subgraphHeaders).not.toHaveProperty('authorization')
      expect(await forwarded.json()).toMatchObject({
        query:
          operation === 'allocation'
            ? 'mutation McpImageUpload($journeyId: ID!) { createCloudflareUploadByFile(journeyId: $journeyId) { id uploadUrl } }'
            : 'mutation McpImageReportFailure($id: ID!, $httpStatus: Int!) { reportCloudflareUploadFailure(id: $id, httpStatus: $httpStatus) }',
        variables:
          operation === 'allocation'
            ? { journeyId: 'journey' }
            : {
                id: 'mcp-11111111-1111-4111-8111-111111111111',
                httpStatus: 415
              }
      })
      expect(
        JSON.parse(
          Buffer.from(
            forwarded.headers.get('x-mcp-media')!,
            'base64url'
          ).toString('utf8')
        )
      ).toEqual({ request, credential: token, stage: 'read', permitId })
      expect(fetchOwner).not.toHaveBeenCalled()
    }
  )

  it.each([
    'view',
    'wrong journey',
    'changed payload',
    'unsupported status',
    'extra text'
  ])('denies a failure report with %s before federation', async (denial) => {
    const request = {
      tool: 'journey_media_report_failure',
      input: {
        journeyId: 'journey',
        jobId: 'mcp-11111111-1111-4111-8111-111111111111',
        httpStatus: 415
      }
    }
    const token = credential(request, {
      mode: denial === 'view' ? 'view' : 'edit',
      scope: denial === 'view' ? 'journeys:read' : 'journeys:edit',
      journeyIds: denial === 'wrong journey' ? ['other'] : ['journey']
    })
    const sent = {
      ...request,
      input: {
        ...request.input,
        ...(denial === 'changed payload'
          ? { jobId: 'mcp-22222222-2222-4222-8222-222222222222' }
          : {}),
        ...(denial === 'unsupported status' ? { httpStatus: 500 } : {}),
        ...(denial === 'extra text' ? { message: 'private-provider-body' } : {})
      }
    }
    const response = await invoke(
      new Request('http://gateway/mcp/media', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `MCP ${token}`
        },
        body: JSON.stringify({
          request: sent,
          stage: 'read',
          permitId: randomUUID()
        })
      })
    )
    expect(response?.status).toBe(403)
    expect(fetchOwner).not.toHaveBeenCalled()
  })

  it('accepts only bound file operations on the restricted GraphQL entry point', async () => {
    const request = {
      tool: 'journey_media_start',
      input: {
        journeyId: 'journey',
        kind: 'image_upload',
        idempotencyKey: 'file',
        file: {
          name: 'one.png',
          mime: 'image/png',
          size: 100,
          sha256: 'a'.repeat(64)
        }
      }
    }
    const token = credential(request, {
      mode: 'edit',
      scope: 'journeys:edit',
      policy: 'eligible-journeys',
      policyVersion: 1
    })
    const hook = useMcpReads(config).onRequest
    if (typeof hook !== 'function') throw new Error('Missing hook')
    for (const extra of [
      { query: 'mutation { deleteCloudflareImage(id: "foreign") }' },
      { variables: { journeyId: 'foreign' } }
    ]) {
      const endResponse = vi.fn(),
        setRequest = vi.fn()
      await hook({
        request: new Request('http://gateway/mcp/media', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `MCP ${token}`
          },
          body: JSON.stringify({
            request,
            stage: 'read',
            permitId: randomUUID(),
            ...extra
          })
        }),
        endResponse,
        setRequest
      } as never)
      expect((endResponse.mock.calls[0][0] as Response).status).toBe(403)
      expect(setRequest).not.toHaveBeenCalled()
    }
    expect(fetchOwner).not.toHaveBeenCalled()
  })

  it('denies a forged Media context on ordinary GraphQL and preserves the Firebase path', async () => {
    expect(
      (
        await invoke(
          new Request('http://gateway/', {
            headers: { 'x-mcp-media': 'forged' }
          })
        )
      )?.status
    ).toBe(403)
    expect(
      await invoke(
        new Request('http://gateway/', {
          headers: { Authorization: 'JWT ordinary-firebase-token' }
        })
      )
    ).toBeUndefined()
  })

  it('leaves ordinary GraphQL to federation and denies restricted credentials there', async () => {
    expect(await invoke(new Request('http://gateway/graphql'))).toBeUndefined()
    expect(
      (
        await invoke(
          new Request('http://gateway/graphql', {
            headers: { Authorization: 'MCP private-token' }
          })
        )
      )?.status
    ).toBe(403)
    expect(fetchOwner).not.toHaveBeenCalled()
  })

  it('denies missing configuration, malformed credentials and forged internal headers before forwarding', async () => {
    const invalidHeaders: Record<string, string>[] = [
      {},
      { Authorization: 'MCP invalid' },
      { 'x-mcp-context': 'forged' }
    ]
    for (const headers of invalidHeaders) {
      const response = await invoke(
        new Request('http://gateway/mcp/reads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: '{}'
        })
      )
      expect(response?.status).toBe(403)
      expect(await response?.text()).not.toContain('forged')
    }
    expect(
      (await invoke(new Request('http://gateway/mcp/reads'), false))?.status
    ).toBe(403)
    expect(fetchOwner).not.toHaveBeenCalled()
  })

  it.each(['read', 'output'] as const)(
    'binds the history Media withholding option into the signed owner %s relay',
    async (stage) => {
      const request = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      const token = credential(request, {
        mode: 'edit',
        scope: 'journeys:edit',
        policy: 'eligible-journeys',
        policyVersion: 1
      })
      const body = JSON.stringify({
        request,
        stage,
        withholdHistoryMedia: true,
        ...(stage === 'output'
          ? { outputHash: 'a'.repeat(64), dataHash: 'b'.repeat(64) }
          : {})
      })
      fetchOwner.mockResolvedValueOnce(
        Response.json({ permitId: randomUUID() })
      )
      const response = await invoke(
        new Request('http://gateway/mcp/reads', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `MCP ${token}`
          },
          body
        })
      )
      expect(response?.status).toBe(200)
      expect(fetchOwner).toHaveBeenCalledExactlyOnceWith(
        config.ownerUrl,
        expect.objectContaining({
          headers: expect.objectContaining({
            'x-mcp-context': token,
            'x-mcp-signature': internalSignature(
              token,
              body,
              config.internalSecret
            )
          }),
          body
        })
      )
    }
  )

  it('forwards a bound read only to its owner and contains dependency failures', async () => {
    const token = credential()
    const request = () =>
      new Request('http://gateway/mcp/reads', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `MCP ${token}`
        },
        body: JSON.stringify({ request: input, stage: 'read' })
      })
    fetchOwner.mockResolvedValueOnce(Response.json({ data: { journeys: [] } }))
    const response = await invoke(request())
    expect(response?.status).toBe(200)
    expect(await response?.json()).toEqual({ data: { journeys: [] } })
    expect(response?.headers.get('Cache-Control')).toBe('private, no-store')
    expect(fetchOwner).toHaveBeenCalledWith(
      config.ownerUrl,
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({ 'x-mcp-context': token })
      })
    )
    fetchOwner.mockRejectedValueOnce(new Error('private-provider-secret'))
    const failed = await invoke(request())
    expect(failed?.status).toBe(403)
    expect(await failed?.json()).toEqual({ error: 'DEPENDENCY_UNAVAILABLE' })
  })

  it.each(['journey_edit', 'journey_undo', 'journey_redo'])(
    'preserves an unconfirmed %s outcome across owner transport failures',
    async (tool) => {
      const operation = readRequest.parse({
        tool,
        input: {
          journeyId: 'journey',
          expectedRevision: '1',
          idempotencyKey: 'unconfirmed-operation',
          ...(tool === 'journey_edit'
            ? {
                commands: [
                  {
                    type: 'typography_set',
                    blockId: 'text',
                    content: 'Changed'
                  }
                ]
              }
            : { entryId: '11111111-1111-4111-8111-111111111111' })
        }
      })
      const token = credential(operation, {
        mode: 'edit',
        scope: 'journeys:edit',
        policy: 'eligible-journeys',
        policyVersion: 1
      })
      const body = JSON.stringify({ request: operation, stage: 'read' })
      const request = (authorization = token, payload = body) =>
        new Request('http://gateway/mcp/reads', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `MCP ${authorization}`
          },
          body: payload
        })

      fetchOwner.mockRejectedValueOnce(
        new TypeError('private-connection-reset')
      )
      const disconnected = await invoke(request())
      expect(await disconnected?.json()).toEqual({
        error: 'DEPENDENCY_UNAVAILABLE'
      })

      fetchOwner.mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error('private-response-reset'))
            }
          })
        )
      )
      const interrupted = await invoke(request())
      expect(await interrupted?.json()).toEqual({
        error: 'DEPENDENCY_UNAVAILABLE'
      })

      fetchOwner.mockRejectedValueOnce(
        new DOMException('private-timeout', 'TimeoutError')
      )
      const timedOut = await invoke(request())
      expect(await timedOut?.json()).toEqual({
        error: 'DEPENDENCY_UNAVAILABLE'
      })

      for (const [, options] of fetchOwner.mock.calls)
        expect(options.body).toBe(body)

      fetchOwner.mockResolvedValueOnce(
        Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' }, { status: 403 })
      )
      const denied = await invoke(request())
      expect(denied?.status).toBe(403)
      expect(await denied?.json()).toEqual({
        error: 'ACCESS_DENIED_OR_NOT_FOUND'
      })

      fetchOwner.mockClear()
      for (const invalid of [
        request('invalid'),
        request(credential(operation)),
        request(token, JSON.stringify({ request: input, stage: 'read' }))
      ]) {
        const rejected = await invoke(invalid)
        expect(rejected?.status).toBe(403)
        expect(await rejected?.json()).toEqual({
          error: 'ACCESS_DENIED_OR_NOT_FOUND'
        })
      }
      expect(fetchOwner).not.toHaveBeenCalled()
    }
  )
})
