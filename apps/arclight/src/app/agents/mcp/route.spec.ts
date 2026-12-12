import { GET, OPTIONS, POST } from './route'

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

const LIST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
const CALL = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'unknown_tool', arguments: {} }
})

function post(
  ip: string,
  headers: Record<string, string> = {},
  body = LIST
): Request {
  return new Request(URL, {
    method: 'POST',
    headers: headersFor({ 'x-forwarded-for': ip, ...headers }),
    body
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

  it('serves a request with no Origin', async () => {
    const response = await POST(post('10.1.0.1'))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('videos_search')
  })

  it('charges tool calls but not the messages that set a session up', async () => {
    for (const body of [
      '{"jsonrpc":"2.0","id":1,"method":"initialize"}',
      '{"jsonrpc":"2.0","id":1,"method":"server/discover"}',
      '{"jsonrpc":"2.0","method":"notifications/initialized"}',
      LIST
    ]) {
      await POST(post('10.1.0.8', {}, body))
    }
    const response = await POST(post('10.1.0.8', {}, CALL))
    expect(response.headers.get('RateLimit-Remaining')).toBe('9')
  })

  it('rejects a query-string api key on a setup message, as REST does', async () => {
    const response = await POST(
      new Request(`${URL}?apiKey=nope`, {
        method: 'POST',
        headers: headersFor({ 'x-forwarded-for': '10.1.0.9' }),
        body: LIST
      })
    )
    expect(response.status).toBe(401)
    expect((await response.json()).error).toBe('invalid_api_key')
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

  it('answers an over-limit tool call with 429', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    for (let i = 0; i < 10; i++) await POST(post('10.1.0.6', {}, CALL))
    const response = await POST(post('10.1.0.6', {}, CALL))
    expect(response.status).toBe(429)
    expect((await response.json()).error).toBe('rate_limited')
  })

  it('charges a tool call hidden behind two byte order marks', async () => {
    const response = await POST(post('10.1.0.7', {}, `\uFEFF\uFEFF${CALL}`))
    expect(response.headers.get('RateLimit-Remaining')).toBe('9')
  })

  it('refuses GET, so no stream is ever opened', async () => {
    const response = await GET(bare('GET'))
    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST')
  })
})
