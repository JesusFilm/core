import { EventEmitter } from 'node:events'
import {
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
  createServer
} from 'node:http'

import pino from 'pino'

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
  return { runtime, server, features, probe }
}

describe('runtime decisions with a controlled HTTP server', () => {
  beforeEach(() => vi.useFakeTimers())

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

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
