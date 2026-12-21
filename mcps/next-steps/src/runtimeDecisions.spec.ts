import { EventEmitter } from 'node:events'
import {
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
  createServer
} from 'node:http'

import pino from 'pino'

import { fingerprint } from '@core/yoga/mcp/readContract'

import { config } from '../test/helpers'

import type { McpConfig } from './config'
import { createRuntime } from './runtime'

vi.mock('node:http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:http')>()),
  createServer: vi.fn()
}))

function fixture(overrides: Partial<McpConfig> = {}) {
  const server = {
    setTimeout: vi.fn(),
    listen: vi.fn(),
    close: vi.fn((complete: () => void) => complete()),
    closeAllConnections: vi.fn()
  }
  vi.mocked(createServer).mockReturnValue(
    server as unknown as ReturnType<typeof createServer>
  )
  const features = { evaluate: vi.fn(), close: vi.fn(async () => undefined) }
  const runtime = createRuntime(
    { ...config(), ...overrides },
    {
      features,
      logger: pino({ enabled: false })
    }
  )
  const handler = vi
    .mocked(createServer)
    .mock.calls.at(-1)![0] as unknown as RequestListener
  function probe(url: string, method = 'GET') {
    const response = Object.assign(new EventEmitter(), {
      writeHead: vi.fn(),
      setHeader: vi.fn(),
      end: vi.fn(),
      writableEnded: false,
      destroyed: false
    })
    handler(
      { url, method } as IncomingMessage,
      response as unknown as ServerResponse
    )
    return response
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
        'mcp-name': 'journey_media_report_failure'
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
  return { runtime, server, features, probe, call }
}

describe('runtime decisions with a controlled HTTP server', () => {
  beforeEach(() => vi.useFakeTimers())

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it.each(
    ['2026-07-28', '2025-11-25'].flatMap((protocolVersion) =>
      (['allowed', 'revoked', 'changed-again', 'oversized'] as const).map(
        (access) => ({ protocolVersion, access })
      )
    )
  )(
    'releases the refreshed ready report only after bounded authorization with $protocolVersion and access $access',
    async ({ protocolVersion, access }) => {
      vi.useRealTimers()
      const request = {
        tool: 'journey_media_report_failure',
        input: {
          journeyId: 'journey',
          jobId: '11111111-1111-4111-8111-111111111111',
          httpStatus: 415
        }
      }
      const failed = {
        contractVersion: '1',
        kind: 'media_upload',
        mediaKind: 'image_upload',
        journeyId: 'journey',
        jobId: request.input.jobId,
        state: 'failed'
      }
      const ready = {
        ...failed,
        state: 'ready',
        asset: { source: 'upload', jobId: request.input.jobId },
        ...(access === 'oversized' ? { attachment: 'x'.repeat(5000) } : {})
      }
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => Response.json({}))
        .mockResolvedValueOnce(Response.json({ credential: 'signed' }))
        .mockResolvedValueOnce(Response.json({ data: failed }))
        .mockResolvedValueOnce(
          Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
        )
        .mockResolvedValueOnce(Response.json({ credential: 'fresh-signed' }))
        .mockResolvedValueOnce(
          Response.json(
            access === 'revoked'
              ? { error: 'ACCESS_DENIED_OR_NOT_FOUND' }
              : { data: ready }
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
            result: { structuredContent: ready }
          })
          expect(
            JSON.parse(fetchMock.mock.calls[5][1]?.body as string)
          ).toMatchObject({
            stage: 'output',
            request,
            dataHash: fingerprint(ready),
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
        expect(fetchMock).toHaveBeenCalledTimes(access === 'revoked' ? 5 : 6)
      } finally {
        response.emit('close')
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
})
