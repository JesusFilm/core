import { DELETE, GET, OPTIONS, POST } from './route'

function post(ip: string, headers: Record<string, string> = {}): Request {
  return new Request('https://example.com/agents/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-forwarded-for': ip,
      ...headers
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  })
}

describe('/agents/mcp', () => {
  it('adds rate limit and CORS headers to a protocol response', async () => {
    const response = await POST(post('10.1.0.1'))
    expect(response.status).toBe(200)
    expect(response.headers.get('RateLimit-Limit')).toBe('10')
    expect(response.headers.get('RateLimit-Remaining')).toBe('9')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect((await response.json()).result.tools).toHaveLength(3)
  })

  it('answers an over-limit request with the same 429 REST returns', async () => {
    for (let i = 0; i < 10; i++) await POST(post('10.1.0.2'))
    const response = await POST(post('10.1.0.2'))
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).not.toBeNull()
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect((await response.json()).error).toBe('rate_limited')
  })

  it('rejects an unknown api key', async () => {
    const response = await POST(post('10.1.0.3', { 'x-api-key': 'nope' }))
    expect(response.status).toBe(401)
    expect((await response.json()).error).toBe('invalid_api_key')
  })

  it.each([
    ['GET', GET],
    ['DELETE', DELETE]
  ])('refuses %s, which a stateless server cannot serve', (_, handler) => {
    const response = handler()
    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
  })

  it('answers a CORS preflight', () => {
    const response = OPTIONS()
    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain(
      'x-api-key'
    )
  })
})
