import { DELETE, GET, OPTIONS, POST } from './route'

const URL = 'https://api.arclight.org/agents/mcp'

function headersFor(overrides: Record<string, string> = {}): Headers {
  return new Headers({
    host: 'api.arclight.org',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...overrides
  })
}

function post(
  ip: string,
  headers: Record<string, string> = {},
  method = 'tools/list',
  params: Record<string, unknown> = {}
): Request {
  return new Request(URL, {
    method: 'POST',
    headers: headersFor({ 'x-forwarded-for': ip, ...headers }),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  })
}

function toolCall(ip: string): Request {
  return post(ip, {}, 'tools/call', { name: 'unknown_tool', arguments: {} })
}

function bare(method: string, headers: Record<string, string> = {}): Request {
  return new Request(URL, { method, headers: headersFor(headers) })
}

describe('/agents/mcp', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('serves a request with no Origin, with rate limit headers and no session', async () => {
    const response = await POST(post('10.1.0.1'))
    expect(response.status).toBe(200)
    expect(response.headers.get('RateLimit-Limit')).toBe('10')
    expect(response.headers.get('RateLimit-Remaining')).toBe('10')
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

  it('spends a token on tools/call but not on protocol messages', async () => {
    for (const method of ['initialize', 'notifications/initialized', 'ping']) {
      await POST(post('10.1.0.8', {}, method))
    }
    const listed = await POST(post('10.1.0.8'))
    expect(listed.headers.get('RateLimit-Remaining')).toBe('10')
    const called = await POST(toolCall('10.1.0.8'))
    expect(called.status).toBe(200)
    expect(called.headers.get('RateLimit-Remaining')).toBe('9')
  })

  it('spends a token on unknown methods and bodies with no method', async () => {
    const unknown = await POST(post('10.1.0.9', {}, 'resources/list'))
    expect(unknown.headers.get('RateLimit-Remaining')).toBe('9')
    const malformed = await POST(
      new Request(URL, {
        method: 'POST',
        headers: headersFor({ 'x-forwarded-for': '10.1.0.9' }),
        body: 'not json'
      })
    )
    expect(malformed.headers.get('RateLimit-Remaining')).toBe('8')
  })

  it('answers an over-limit tool call with the same 429 REST returns, but still lists tools', async () => {
    for (let i = 0; i < 10; i++) await POST(toolCall('10.1.0.6'))
    const response = await POST(toolCall('10.1.0.6'))
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).not.toBeNull()
    expect((await response.json()).error).toBe('rate_limited')
    const listed = await POST(post('10.1.0.6'))
    expect(listed.status).toBe(200)
    expect(listed.headers.get('RateLimit-Remaining')).toBe('0')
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

  it.each([
    ['https://api.arclight.org', 204],
    ['http://api.arclight.org', 403]
  ])(
    'compares %s with the scheme the load balancer saw, not the internal one',
    async (origin, status) => {
      const response = await OPTIONS(
        new Request('http://api.arclight.org/agents/mcp', {
          method: 'OPTIONS',
          headers: headersFor({ origin, 'x-forwarded-proto': 'https' })
        })
      )
      expect(response.status).toBe(status)
    }
  )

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
