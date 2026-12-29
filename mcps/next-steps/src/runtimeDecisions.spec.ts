import { EventEmitter } from 'node:events'
import {
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
  createServer
} from 'node:http'
import { Readable } from 'node:stream'

import pino from 'pino'
import { z } from 'zod'

import { createLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'
import { fingerprint } from '@core/yoga/mcp/readContract'

import { config } from '../test/helpers'

import {
  type AuthoringFeatures,
  createAuthoringFeatures
} from './authoringFeatures'
import type { McpConfig } from './config'
import { createRuntime } from './runtime'

vi.mock('node:http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:http')>()),
  createServer: vi.fn()
}))
vi.mock('@core/shared/ui/getLaunchDarklyClient', () => ({
  createLaunchDarklyClient: vi.fn()
}))

function fixture(
  overrides: Partial<McpConfig> = {},
  ownedFeatures?: AuthoringFeatures
) {
  const server = Object.assign(new EventEmitter(), {
    setTimeout: vi.fn(),
    listen: vi.fn(),
    close: vi.fn((complete: () => void) => complete()),
    closeAllConnections: vi.fn()
  })
  vi.mocked(createServer).mockReturnValue(
    server as unknown as ReturnType<typeof createServer>
  )
  const features = ownedFeatures ?? {
    evaluate: vi.fn(),
    close: vi.fn(async () => undefined)
  }
  const logger = pino({ enabled: false })
  const runtime = createRuntime(
    { ...config(), ...overrides },
    {
      features,
      logger
    }
  )
  const handler = vi
    .mocked(createServer)
    .mock.calls.at(-1)![0] as unknown as RequestListener
  function probe(
    url: string,
    method = 'GET',
    body?: unknown,
    headers: Record<string, string> = {}
  ) {
    let complete!: () => void
    const completed = new Promise<void>((resolve) => {
      complete = resolve
    })
    const response = Object.assign(new EventEmitter(), {
      writeHead: vi.fn(),
      setHeader: vi.fn(),
      end: vi.fn<(body: string) => void>(() => {
        response.writableEnded = true
        response.emit('close')
        complete()
      }),
      writableEnded: false,
      destroyed: false
    })
    handler(
      Object.assign(
        Readable.from(body === undefined ? [] : [JSON.stringify(body)]),
        {
          url,
          method,
          headers: {
            host: '127.0.0.1:4010',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...headers
          }
        }
      ) as IncomingMessage,
      response as unknown as ServerResponse
    )
    return Object.assign(response, { completed })
  }
  function call(body: unknown, protocolVersion = '2026-07-28') {
    let complete!: () => void
    const done = new Promise<void>((resolve) => {
      complete = resolve
    })
    const response = Object.assign(new EventEmitter(), {
      writeHead: vi.fn(),
      setHeader: vi.fn(),
      end: vi.fn<(body: Buffer | string) => void>(() => {
        complete()
      }),
      writableEnded: false,
      destroyed: false
    })
    const request = Object.assign(new EventEmitter(), {
      url: '/mcp',
      method: 'POST',
      headers: {
        host: '127.0.0.1:4010',
        authorization: 'Bearer controlled-token',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': protocolVersion,
        'mcp-method': 'tools/call',
        'mcp-name': (body as { params: { name: string } }).params.name
      },
      iterator: async function* () {
        yield Buffer.from(JSON.stringify(body))
      }
    })
    handler(
      request as unknown as IncomingMessage,
      response as unknown as ServerResponse
    )
    return { response, done }
  }
  return { runtime, server, features, probe, call, logger }
}

const protectedConfig = {
  exchangeSecret: 'controlled-exchange-secret',
  issuerUrl: new URL('http://localhost:4002'),
  authorityUrl: new URL('http://127.0.0.1:4002'),
  gatewayUrl: new URL('http://127.0.0.1:4000')
}
const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'controlled-client', version: '1' }
  }
}
const readJourney = {
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: {
    name: 'journey_read',
    arguments: { journeyId: 'journey', view: 'outline' },
    _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
      'io.modelcontextprotocol/clientInfo': {
        name: 'controlled-client',
        version: '1'
      }
    }
  }
}
const protectedHeaders = {
  authorization: 'Bearer controlled-token',
  'mcp-protocol-version': '2026-07-28',
  'mcp-method': 'tools/call',
  'mcp-name': 'journey_read'
}

describe('runtime decisions with a controlled HTTP server', () => {
  beforeEach(() => vi.useFakeTimers())

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it.each([initialize, readJourney])(
    'challenges a definitively invalid credential for $method',
    async (request) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => Response.json({ active: false }))
      vi.stubGlobal('fetch', fetchMock)
      const { runtime, probe } = fixture(protectedConfig)
      try {
        const response = probe('/mcp', 'POST', request, protectedHeaders)
        await response.completed
        expect(response.writeHead).toHaveBeenCalledWith(401, expect.anything())
        expect(response.setHeader).toHaveBeenCalledWith(
          'WWW-Authenticate',
          'Bearer resource_metadata="http://127.0.0.1:4010/.well-known/oauth-protected-resource/mcp"'
        )
        expect(JSON.parse(response.end.mock.calls[0][0])).toEqual({
          error: 'AUTHORIZATION_REQUIRED'
        })
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
          'http://127.0.0.1:4002/internal/reads/authenticate',
          expect.objectContaining({ body: '{"token":"controlled-token"}' })
        )
      } finally {
        await runtime.shutdown()
      }
    }
  )

  it('keeps the missing bearer challenge without calling the verifier', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    const { runtime, probe } = fixture(protectedConfig)
    try {
      const response = probe('/mcp', 'POST', initialize)
      await response.completed
      expect(response.writeHead).toHaveBeenCalledWith(401, expect.anything())
      expect(response.setHeader).toHaveBeenCalledWith(
        'WWW-Authenticate',
        expect.stringContaining('resource_metadata=')
      )
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      await runtime.shutdown()
    }
  })

  it.each([initialize, readJourney])(
    'challenges an overlong bearer for $method without calling the verifier',
    async (request) => {
      const fetchMock = vi.fn<typeof fetch>()
      vi.stubGlobal('fetch', fetchMock)
      const { runtime, probe } = fixture(protectedConfig)
      try {
        const response = probe('/mcp', 'POST', request, {
          ...protectedHeaders,
          authorization: `Bearer ${'t'.repeat(4097)}`
        })
        await response.completed
        expect(response.writeHead).toHaveBeenCalledWith(401, expect.anything())
        expect(response.setHeader).toHaveBeenCalledWith(
          'WWW-Authenticate',
          'Bearer resource_metadata="http://127.0.0.1:4010/.well-known/oauth-protected-resource/mcp"'
        )
        expect(JSON.parse(response.end.mock.calls[0][0])).toEqual({
          error: 'AUTHORIZATION_REQUIRED'
        })
        expect(fetchMock).not.toHaveBeenCalled()
      } finally {
        await runtime.shutdown()
      }
    }
  )

  it.each([16, 4096])(
    'initializes a valid legacy connection with a %i character bearer through the protocol handler',
    async (length) => {
      const token = 't'.repeat(length)
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => Response.json({ active: true }))
      vi.stubGlobal('fetch', fetchMock)
      const { runtime, probe } = fixture(protectedConfig)
      try {
        const response = probe('/mcp', 'POST', initialize, {
          authorization: `Bearer ${token}`
        })
        await response.completed
        expect(response.writeHead).toHaveBeenCalledWith(200, expect.anything())
        expect(response.setHeader).not.toHaveBeenCalled()
        expect(String(response.end.mock.calls[0][0])).toContain(
          '"protocolVersion":"2025-11-25"'
        )
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
          'http://127.0.0.1:4002/internal/reads/authenticate',
          expect.objectContaining({ body: JSON.stringify({ token }) })
        )
      } finally {
        await runtime.shutdown()
      }
    }
  )

  it('keeps the request deadline when verification finishes late', async () => {
    let finishVerification!: (response: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation(
        () =>
          new Promise((resolve) => {
            finishVerification = resolve
          })
      )
    )
    const { runtime, probe } = fixture(protectedConfig)
    try {
      const response = probe('/mcp', 'POST', initialize, protectedHeaders)
      await vi.advanceTimersByTimeAsync(config().requestDeadlineMs)
      await response.completed
      expect(response.writeHead).toHaveBeenCalledWith(504, expect.anything())
      finishVerification(Response.json({ active: false }))
      await vi.advanceTimersByTimeAsync(0)
      expect(response.writeHead).toHaveBeenCalledOnce()
      expect(response.setHeader).not.toHaveBeenCalled()
    } finally {
      await runtime.shutdown()
    }
  })

  it.each(['offline', 'denied', 'malformed'])(
    'does not challenge when credential verification is %s',
    async (failure) => {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>().mockImplementation(async () => {
          if (failure === 'offline') throw new Error('private-network-detail')
          return failure === 'denied'
            ? Response.json(
                { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
                { status: 403 }
              )
            : Response.json({
                active: 'false',
                privateDetail: 'private-sentinel'
              })
        })
      )
      const { runtime, probe } = fixture(protectedConfig)
      try {
        const response = probe('/mcp', 'POST', initialize, protectedHeaders)
        await response.completed
        expect(response.writeHead).toHaveBeenCalledWith(503, expect.anything())
        expect(response.setHeader).not.toHaveBeenCalled()
        expect(JSON.parse(response.end.mock.calls[0][0])).toEqual({
          error: 'DEPENDENCY_UNAVAILABLE'
        })
      } finally {
        await runtime.shutdown()
      }
    }
  )

  it.each(['denied', 'unavailable', 'authorized'])(
    'preserves a valid connection read that is %s',
    async (outcome) => {
      const data = {
        contractVersion: '1',
        journeyId: 'journey',
        content: 'controlled-content'
      }
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async (url, init) => {
          const href =
            typeof url === 'string'
              ? url
              : url instanceof URL
                ? url.href
                : url.url
          if (href.endsWith('/authenticate'))
            return Response.json({ active: true })
          if (href.endsWith('/exchange'))
            return Response.json({ credential: 'signed' })
          if (href.endsWith('/fence')) return Response.json({ fenced: true })
          const input = JSON.parse(init?.body as string)
          if (input.stage === 'output')
            return Response.json({
              permitId: '11111111-1111-4111-8111-111111111111'
            })
          if (outcome === 'authorized') return Response.json({ data })
          return Response.json(
            {
              error:
                outcome === 'denied'
                  ? 'ACCESS_DENIED_OR_NOT_FOUND'
                  : 'DEPENDENCY_UNAVAILABLE',
              privateDetail: 'private-sentinel'
            },
            { status: outcome === 'denied' ? 403 : 503 }
          )
        })
      vi.stubGlobal('fetch', fetchMock)
      const { runtime, probe } = fixture(protectedConfig)
      try {
        const response = probe('/mcp', 'POST', readJourney, protectedHeaders)
        await response.completed
        expect(response.writeHead).toHaveBeenCalledWith(200, expect.anything())
        expect(response.setHeader).not.toHaveBeenCalled()
        const wire = String(response.end.mock.calls[0][0])
        expect(wire).not.toContain('private-sentinel')
        const result = JSON.parse(wire).result
        if (outcome === 'authorized') {
          expect(result.structuredContent).toMatchObject(data)
          expect(result.isError).not.toBe(true)
          expect(
            fetchMock.mock.calls.some(
              ([, init]) => JSON.parse(init?.body as string).stage === 'output'
            )
          ).toBe(true)
        } else {
          expect(result.isError).toBe(true)
          expect(result.structuredContent.code).toBe(
            outcome === 'denied'
              ? 'ACCESS_DENIED_OR_NOT_FOUND'
              : 'DEPENDENCY_UNAVAILABLE'
          )
        }
      } finally {
        await runtime.shutdown()
      }
    }
  )

  it.each(
    ['2026-07-28', '2025-11-25'].flatMap((protocolVersion) =>
      (
        [
          'report_failure',
          'image_upload',
          'video_upload',
          'image_generation'
        ] as const
      ).flatMap((kind) =>
        (kind === 'report_failure' ? ['ready'] : ['ready', 'failed']).flatMap(
          (state) =>
            (['allowed', 'revoked', 'changed-again', 'oversized'] as const).map(
              (access) => ({ protocolVersion, access, kind, state })
            )
        )
      )
    )
  )(
    'releases $kind status $state only after bounded authorization with $protocolVersion and access $access',
    async ({ protocolVersion, access, kind, state }) => {
      vi.useRealTimers()
      const request = {
        tool:
          kind === 'report_failure'
            ? 'journey_media_report_failure'
            : 'journey_media_status',
        input: {
          journeyId: 'journey',
          jobId: '11111111-1111-4111-8111-111111111111',
          ...(kind === 'report_failure'
            ? { httpStatus: 415 }
            : kind === 'image_generation'
              ? { resume: true }
              : { kind })
        }
      }
      const processing = {
        contractVersion: '1',
        kind: kind === 'image_generation' ? 'media_job' : 'media_upload',
        mediaKind: kind === 'report_failure' ? 'image_upload' : kind,
        journeyId: 'journey',
        jobId: request.input.jobId,
        state: kind === 'report_failure' ? 'failed' : 'processing'
      }
      const current = {
        ...processing,
        state,
        ...(state === 'ready'
          ? { asset: { source: 'upload', jobId: request.input.jobId } }
          : { failure: { reason: 'PROVIDER_REJECTED' } }),
        ...(access === 'oversized' ? { attachment: 'x'.repeat(5000) } : {})
      }
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => Response.json({}))
        .mockResolvedValueOnce(Response.json({ active: true }))
        .mockResolvedValueOnce(Response.json({ credential: 'signed' }))
        .mockResolvedValueOnce(Response.json({ data: processing }))
        .mockResolvedValueOnce(
          Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
        )
        .mockResolvedValueOnce(Response.json({ credential: 'fresh-signed' }))
        .mockResolvedValueOnce(
          Response.json(
            access === 'revoked'
              ? { error: 'ACCESS_DENIED_OR_NOT_FOUND' }
              : { data: current }
          )
        )
        .mockResolvedValueOnce(
          Response.json(
            access === 'changed-again'
              ? { error: 'ACCESS_DENIED_OR_NOT_FOUND' }
              : { permitId: '22222222-2222-4222-8222-222222222222' }
          )
        )
      vi.stubGlobal('fetch', fetchMock)
      const { runtime, server, call } = fixture({
        exchangeSecret: 'controlled-exchange-secret-at-least-32',
        authorityUrl: new URL('http://127.0.0.1:4002'),
        gatewayUrl: new URL('http://127.0.0.1:4000'),
        maxResponseBytes: 4096
      })
      const { response, done } = call(
        {
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: {
            name: request.tool,
            arguments: request.input,
            _meta:
              protocolVersion === '2025-11-25'
                ? undefined
                : {
                    'io.modelcontextprotocol/protocolVersion': protocolVersion,
                    'io.modelcontextprotocol/clientCapabilities': {},
                    'io.modelcontextprotocol/clientInfo': {
                      name: 'controlled-client',
                      version: '1'
                    }
                  }
          }
        },
        protocolVersion
      )
      try {
        await done
        expect(server.listen).not.toHaveBeenCalled()
        expect(fetchMock).toHaveBeenNthCalledWith(
          1,
          'http://127.0.0.1:4002/internal/reads/authenticate',
          expect.anything()
        )
        if (access === 'allowed') {
          expect(response.writeHead).toHaveBeenCalledWith(
            200,
            expect.anything()
          )
          const body = response.end.mock.calls[0][0] as Buffer
          const wire = body.toString('utf8')
          const legacy = protocolVersion === '2025-11-25'
          expect(response.writeHead.mock.calls[0][1]).toMatchObject({
            'Content-Type': expect.stringContaining(
              legacy ? 'text/event-stream' : 'application/json'
            )
          })
          const payload = legacy
            ? wire
                .split('\n')
                .find((line) => line.startsWith('data: '))!
                .slice(6)
            : wire
          expect(JSON.parse(payload)).toMatchObject({
            id: 7,
            result: { structuredContent: current }
          })
          expect(
            JSON.parse(fetchMock.mock.lastCall?.[1]?.body as string)
          ).toMatchObject({
            stage: 'output',
            request:
              kind === 'image_generation'
                ? { ...request, input: { ...request.input, resume: false } }
                : request,
            dataHash: fingerprint(current),
            outputHash: fingerprint(body.toString('utf8'))
          })
        } else {
          expect(response.writeHead).toHaveBeenCalledWith(
            500,
            expect.anything()
          )
          expect(JSON.parse(response.end.mock.calls[0][0] as string)).toEqual({
            error: 'Request failed'
          })
        }
        expect(fetchMock).toHaveBeenCalledTimes(access === 'revoked' ? 6 : 7)
      } finally {
        response.emit('close')
        await runtime.shutdown()
        vi.unstubAllGlobals()
      }
    }
  )

  it.each(['2025-11-25', '2026-07-28'])(
    'withholds a committed redo receipt on output dependency failure and releases exact retry with %s',
    async (protocolVersion) => {
      vi.useRealTimers()
      const request = {
        tool: 'journey_redo',
        input: {
          journeyId: 'journey',
          expectedRevision: '8',
          entryId: '11111111-1111-4111-8111-111111111111',
          idempotencyKey: '22222222-2222-4222-8222-222222222222'
        }
      }
      const receipt = {
        contractVersion: '1',
        kind: 'historical_receipt',
        operationId: '33333333-3333-4333-8333-333333333333',
        journeyId: 'journey',
        committedRevision: '9',
        status: 'committed',
        completedAt: '2026-12-28T00:00:00.000Z',
        adminLink: 'https://admin.example/journeys/journey',
        historyId: request.input.entryId,
        historyAction: 'redo',
        changedFields: [],
        idMap: {},
        effectIds: [],
        warnings: []
      }
      const ownerRequests: unknown[] = []
      let outputAttempts = 0
      const fetchMock = vi.fn<typeof fetch>(async (url, options) => {
        if (typeof url !== 'string' || typeof options?.body !== 'string')
          throw new Error('Expected a serialized dependency request')
        const body = JSON.parse(options.body)
        if (url.endsWith('/authenticate'))
          return Response.json({ active: true })
        if (url.endsWith('/exchange'))
          return Response.json({ credential: 'signed' })
        if (body.stage === 'read') {
          ownerRequests.push(body.request)
          return Response.json({ data: receipt })
        }
        if (body.stage === 'output') {
          expect(body.request).toEqual(request)
          expect(body.dataHash).toBe(fingerprint(receipt))
          outputAttempts++
          if (outputAttempts === 1)
            throw new Error('controlled-output-dependency-failure')
          return Response.json({
            permitId: '44444444-4444-4444-8444-444444444444'
          })
        }
        return Response.json({})
      })
      vi.stubGlobal('fetch', fetchMock)
      const { runtime, server, call, logger } = fixture(protectedConfig)
      const info = vi.spyOn(logger, 'info')
      const warn = vi.spyOn(logger, 'warn')
      try {
        for (const attempt of ['initial', 'retry']) {
          const { response, done } = call(
            {
              jsonrpc: '2.0',
              id: 7,
              method: 'tools/call',
              params: {
                name: request.tool,
                arguments: request.input,
                _meta:
                  protocolVersion === '2025-11-25'
                    ? undefined
                    : {
                        'io.modelcontextprotocol/protocolVersion':
                          protocolVersion,
                        'io.modelcontextprotocol/clientCapabilities': {},
                        'io.modelcontextprotocol/clientInfo': {
                          name: 'controlled-client',
                          version: '1'
                        }
                      }
              }
            },
            protocolVersion
          )
          await done
          expect(response.writeHead).toHaveBeenCalledWith(
            attempt === 'initial' ? 500 : 200,
            expect.anything()
          )
          const wire = String(response.end.mock.calls[0][0])
          if (attempt === 'initial')
            expect(JSON.parse(wire)).toEqual({ error: 'Request failed' })
          else expect(wire).toContain('"committedRevision":"9"')
          response.emit('close')
        }
        expect(server.listen).not.toHaveBeenCalled()
        expect(ownerRequests).toEqual([request, request])
        expect(info).toHaveBeenCalledWith(
          expect.objectContaining({
            stage: 'owner',
            outcome: 'receipt_received',
            committedRevision: '9'
          })
        )
        const observation = z.object({
          outcome: z.string(),
          executorId: z.string()
        })
        const withheld = info.mock.calls
          .map(([entry]) => observation.safeParse(entry))
          .find((entry) => entry.success && entry.data.outcome === 'withheld')
        expect(withheld?.success).toBe(true)
        if (!withheld?.success) throw new Error('Missing withheld observation')
        expect(warn).toHaveBeenCalledWith({
          event: 'request_failed',
          executorId: withheld.data.executorId
        })
      } finally {
        await runtime.shutdown()
        vi.unstubAllGlobals()
      }
    }
  )

  it('reports transport readiness without starting a listener and fences it on drain', async () => {
    const { runtime, server, probe } = fixture()
    expect(server.listen).not.toHaveBeenCalled()
    expect(probe('/ready').writeHead).toHaveBeenCalledWith(
      200,
      expect.anything()
    )
    runtime.beginDrain()
    const readiness = probe('/ready')
    expect(readiness.writeHead).toHaveBeenCalledWith(503, expect.anything())
    expect(JSON.parse(readiness.end.mock.calls[0][0])).toEqual({
      status: 'unavailable',
      dataTools: false
    })
    expect(probe('/health').writeHead).toHaveBeenCalledWith(
      200,
      expect.anything()
    )
    await runtime.shutdown()
  })

  it('rejects probe methods other than GET', async () => {
    const { runtime, probe } = fixture()
    const response = probe('/ready', 'POST')
    expect(response.setHeader).toHaveBeenCalledWith('Allow', 'GET')
    expect(response.writeHead).toHaveBeenCalledWith(405, expect.anything())
    await runtime.shutdown()
  })

  it.each([false, true])(
    'reports configured data tools %s independently of disabled admission',
    async (dataTools) => {
      const { runtime, probe } = fixture({
        admissionEnabled: false,
        exchangeSecret: dataTools ? 'controlled-exchange-secret' : undefined
      })
      const response = probe('/ready')
      expect(response.writeHead).toHaveBeenCalledWith(503, expect.anything())
      expect(JSON.parse(response.end.mock.calls[0][0])).toEqual({
        status: 'unavailable',
        dataTools
      })
      await runtime.shutdown()
    }
  )

  it('closes controlled connections at the drain bound before releasing feature resources', async () => {
    const { runtime, server, features } = fixture()
    server.close.mockImplementation(() => undefined)
    const stopped = runtime.shutdown()
    expect(features.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(config().drainDeadlineMs)
    await stopped
    expect(server.closeAllConnections).toHaveBeenCalledOnce()
    expect(features.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([false, true])(
    'closes warmed SDK resources when listener startup fails with retry pending %s',
    async (retryPending) => {
      const closeSdk = vi.fn()
      vi.mocked(createLaunchDarklyClient).mockImplementation(() => {
        if (retryPending) throw new Error('controlled provider failure')
        return {
          on: vi.fn(),
          initialized: () => true,
          removeListener: vi.fn(),
          close: closeSdk
        } as unknown as ReturnType<typeof createLaunchDarklyClient>
      })
      const features = createAuthoringFeatures('controlled-sdk-key')
      const { runtime, server } = fixture({}, features)
      await vi.advanceTimersByTimeAsync(0)
      server.listen.mockImplementation(() => {
        server.emit('error', new Error('controlled listener failure'))
      })
      try {
        await expect(runtime.listen()).rejects.toThrow(
          'controlled listener failure'
        )
        expect(closeSdk).toHaveBeenCalledTimes(retryPending ? 0 : 1)
        expect(vi.getTimerCount()).toBe(0)
        await vi.advanceTimersByTimeAsync(60000)
        expect(createLaunchDarklyClient).toHaveBeenCalledOnce()
      } finally {
        await runtime.shutdown()
      }
    }
  )

  it('cancels pending SDK readiness without diagnostic retries when listener startup fails', async () => {
    const sendDiagnostic = vi.fn()
    const sdk = Object.assign(new EventEmitter(), {
      initialized: () => false,
      waitForInitialization: vi.fn(
        () =>
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error('controlled SDK timeout')), 10000)
          })
      ),
      close: vi.fn()
    })
    vi.mocked(createLaunchDarklyClient).mockImplementation((_, options) => {
      if (!options?.diagnosticOptOut) setTimeout(sendDiagnostic, 1000)
      return sdk as unknown as ReturnType<typeof createLaunchDarklyClient>
    })
    const features = createAuthoringFeatures('controlled-sdk-key')
    const { runtime, server } = fixture({}, features)
    await vi.advanceTimersByTimeAsync(0)
    server.listen.mockImplementation(() => {
      server.emit('error', new Error('controlled listener failure'))
    })
    try {
      await expect(runtime.listen()).rejects.toThrow(
        'controlled listener failure'
      )
      expect(sdk.close).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
      expect(sdk.waitForInitialization).not.toHaveBeenCalled()
      expect(sdk.listenerCount('ready')).toBe(0)
      expect(sdk.listenerCount('failed')).toBe(0)
      await vi.advanceTimersByTimeAsync(60000)
      expect(createLaunchDarklyClient).toHaveBeenCalledOnce()
      expect(sendDiagnostic).not.toHaveBeenCalled()
    } finally {
      await runtime.shutdown()
    }
  })
})
