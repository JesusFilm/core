import { handleMcp } from '../../../lib/agents/mcp'

import { DELETE, GET, OPTIONS, POST } from './route'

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

  it('serves a request with no Origin, with rate limit headers and no session', async () => {
    const response = await POST(post('10.1.0.1'))
    expect(response.status).toBe(200)
    expect(response.headers.get('RateLimit-Limit')).toBe('10')
    expect(response.headers.get('RateLimit-Remaining')).toBe('9')
    expect(response.headers.get('mcp-session-id')).toBeNull()
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(await response.text()).toContain('videos_search')
  })

  it('echoes the origin of a same-origin browser request', async () => {
    const response = await POST(
      post('10.1.0.2', { origin: 'https://api.arclight.org' })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://api.arclight.org'
    )
    expect(response.headers.get('Vary')).toBe('Origin')
  })

  it.each([
    'https://evil.example',
    'http://api.arclight.org',
    'https://api.arclight.org.evil.example',
    'null'
  ])('refuses the foreign origin %s', async (origin) => {
    for (const response of [
      await POST(post('10.1.0.3', { origin })),
      await OPTIONS(bare('OPTIONS', { origin })),
      await GET(bare('GET', { origin }))
    ]) {
      expect(response.status).toBe(403)
      expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull()
    }
  })

  it('accepts an origin listed in AGENTS_MCP_ALLOWED_ORIGINS', async () => {
    vi.stubEnv(
      'AGENTS_MCP_ALLOWED_ORIGINS',
      'https://one.example, https://two.example'
    )
    const response = await POST(
      post('10.1.0.4', { origin: 'https://two.example' })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://two.example'
    )
  })

  it.each([
    'arclight.org',
    'core.arclight.org',
    'core-stage.arclight.org',
    'arc.gt',
    'localhost:4600',
    '127.0.0.1:4600'
  ])('accepts the host %s', async (host) => {
    expect((await OPTIONS(bare('OPTIONS', { host }))).status).toBe(204)
  })

  it.each(['evil.example', 'notarclight.org', 'arclight.org.evil.example'])(
    'refuses the host %s, which a rebound DNS name would send',
    async (host) => {
      const response = await POST(
        post('10.1.0.5', { host, origin: `https://${host}` })
      )
      expect(response.status).toBe(403)
      expect((await response.json()).error).toBe('forbidden_host')
    }
  )

  it('accepts a host listed in AGENTS_MCP_ALLOWED_HOSTS', async () => {
    vi.stubEnv('AGENTS_MCP_ALLOWED_HOSTS', 'dev.example')
    const response = await OPTIONS(
      bare('OPTIONS', { host: 'dev.example:4600' })
    )
    expect(response.status).toBe(204)
  })

  it('answers an over-limit request with the same 429 REST returns, without running it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    for (let i = 0; i < 10; i++) await POST(post('10.1.0.6'))
    vi.mocked(handleMcp).mockClear()
    const response = await POST(post('10.1.0.6'))
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).not.toBeNull()
    expect((await response.json()).error).toBe('rate_limited')
    expect(handleMcp).not.toHaveBeenCalled()
  })

  const call = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'languages_list', arguments: {} }
  })

  it.each([
    ['initialize', '{"jsonrpc":"2.0","id":1,"method":"initialize"}'],
    ['ping', '{"jsonrpc":"2.0","id":1,"method":"ping"}'],
    ['a body that is not JSON', 'not json'],
    ['a tool call behind two byte order marks', `\uFEFF\uFEFF${call}`]
  ])('spends a rate limit token on %s', async (name, body) => {
    const response = await POST(
      new Request(URL, {
        method: 'POST',
        headers: headersFor({ 'x-forwarded-for': `10.2.0.${name.length}` }),
        body
      })
    )
    expect(response.headers.get('RateLimit-Remaining')).toBe('9')
  })

  it('rejects an unknown api key', async () => {
    const response = await POST(post('10.1.0.7', { 'x-api-key': 'nope' }))
    expect(response.status).toBe(401)
    expect((await response.json()).error).toBe('invalid_api_key')
  })

  it.each([
    ['GET', GET],
    ['DELETE', DELETE]
  ])('refuses %s with Allow: POST', async (method, handler) => {
    const response = await handler(bare(method))
    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST')
  })

  it.each(['http', 'https'])(
    'takes no scheme from a client that sends x-forwarded-proto: %s',
    async (proto) => {
      const preflight = (origin: string): Promise<Response> =>
        OPTIONS(bare('OPTIONS', { origin, 'x-forwarded-proto': proto }))
      expect((await preflight('https://api.arclight.org')).status).toBe(204)
      expect((await preflight('http://api.arclight.org')).status).toBe(403)
    }
  )

  it('accepts a plain http same origin on a local host only', async () => {
    const response = await OPTIONS(
      bare('OPTIONS', {
        host: 'localhost:4600',
        origin: 'http://localhost:4600'
      })
    )
    expect(response.status).toBe(204)
  })

  it('answers a CORS preflight', async () => {
    const response = await OPTIONS(
      bare('OPTIONS', { origin: 'https://api.arclight.org' })
    )
    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain(
      'x-api-key'
    )
  })
})
