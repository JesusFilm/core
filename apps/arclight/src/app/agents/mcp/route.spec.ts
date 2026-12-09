import { handleMcp } from '../../../lib/agents/mcp'

import { GET, OPTIONS, POST } from './route'

interface McpModule {
  handleMcp: typeof handleMcp
}

vi.mock('../../../lib/agents/mcp', async () => {
  const actual = await vi.importActual<McpModule>('../../../lib/agents/mcp')
  return { handleMcp: vi.fn(actual.handleMcp) }
})

vi.mock('ioredis', async () => {
  const { EventEmitter } =
    await vi.importActual<typeof import('node:events')>('node:events')
  const store = new Map<string, number>()
  return {
    Redis: class extends EventEmitter {
      status = 'ready'

      disconnect() {
        this.status = 'end'
      }

      multi() {
        let count = 0
        const chain = {
          incr(key: string) {
            count = (store.get(key) ?? 0) + 1
            store.set(key, count)
            return chain
          },
          expire() {
            return chain
          },
          exec: async () => [
            [null, count],
            [null, 1]
          ]
        }
        return chain
      }
    }
  }
})

const URL = 'https://api.arclight.org/agents/mcp'

function headersFor(overrides: Record<string, string> = {}): Headers {
  return new Headers({
    host: 'api.arclight.org',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...overrides
  })
}

function post(ip: string, headers: Record<string, string> = {}): Request {
  return new Request(URL, {
    method: 'POST',
    headers: headersFor({ 'x-forwarded-for': ip, ...headers }),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  })
}

function bare(method: string, headers: Record<string, string> = {}): Request {
  return new Request(URL, { method, headers: headersFor(headers) })
}

describe('/agents/mcp', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it('serves a request with no Origin and charges it a rate limit token', async () => {
    const response = await POST(post('10.1.0.1'))
    expect(response.status).toBe(200)
    expect(response.headers.get('RateLimit-Remaining')).toBe('9')
    expect(await response.text()).toContain('videos_search')
  })

  it('answers a same-origin CORS preflight', async () => {
    const response = await OPTIONS(
      bare('OPTIONS', { origin: 'https://api.arclight.org' })
    )
    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://api.arclight.org'
    )
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain(
      'x-api-key'
    )
  })

  it('refuses a foreign origin, including plain http on a public host', async () => {
    for (const origin of [
      'https://api.arclight.org.evil.example',
      'http://api.arclight.org'
    ]) {
      const response = await POST(
        post('10.1.0.3', { origin, 'x-forwarded-proto': 'http' })
      )
      expect(response.status).toBe(403)
    }
  })

  it('accepts an origin listed in AGENTS_MCP_ALLOWED_ORIGINS', async () => {
    vi.stubEnv('AGENTS_MCP_ALLOWED_ORIGINS', 'https://one.example')
    const response = await POST(
      post('10.1.0.4', { origin: 'https://one.example' })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://one.example'
    )
  })

  it('refuses a look-alike host, which a rebound DNS name could send', async () => {
    const response = await POST(post('10.1.0.5', { host: 'notarclight.org' }))
    expect(response.status).toBe(403)
    expect((await response.json()).error).toBe('forbidden_host')
  })

  it('answers an over-limit request with 429, without running it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    for (let i = 0; i < 10; i++) await POST(post('10.1.0.6'))
    vi.mocked(handleMcp).mockClear()
    const response = await POST(post('10.1.0.6'))
    expect(response.status).toBe(429)
    expect(handleMcp).not.toHaveBeenCalled()
  })

  it('charges a tool call hidden behind two byte order marks', async () => {
    const call = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'languages_list', arguments: {} }
    })
    const response = await POST(
      new Request(URL, {
        method: 'POST',
        headers: headersFor({ 'x-forwarded-for': '10.1.0.7' }),
        body: `\uFEFF\uFEFF${call}`
      })
    )
    expect(response.headers.get('RateLimit-Remaining')).toBe('9')
  })

  it('refuses GET, so no stream is ever opened', async () => {
    const response = await GET(bare('GET'))
    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST')
  })
})
