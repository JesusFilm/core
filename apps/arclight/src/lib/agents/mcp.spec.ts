import { handleMcp } from './mcp'
import { AgentsError, AgentsService } from './service'

function fakeService(overrides: Partial<AgentsService> = {}): AgentsService {
  return {
    search: vi.fn().mockResolvedValue({ results: [] }),
    getVideo: vi.fn().mockResolvedValue({ id: 'a' }),
    listChildren: vi.fn().mockResolvedValue({ children: [] }),
    listVideoLanguages: vi.fn().mockResolvedValue([]),
    listLanguages: vi.fn().mockResolvedValue([]),
    ...overrides
  }
}

function post(body: string): Request {
  return new Request('https://example.com/agents/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body
  })
}

function rpc(method: string, params: Record<string, unknown> = {}): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
}

async function callTool(
  service: AgentsService,
  name: string,
  args: Record<string, unknown>
): Promise<{ isError?: boolean; content: Array<{ text: string }> }> {
  const response = await handleMcp(
    post(rpc('tools/call', { name, arguments: args })),
    service
  )
  const { result } = await response.json()
  return result
}

describe('handleMcp', () => {
  it('lists the tools as JSON without issuing a session', async () => {
    const response = await handleMcp(post(rpc('tools/list')), fakeService())
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.get('mcp-session-id')).toBeNull()
    const { result } = await response.json()
    expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      'search',
      'get',
      'children'
    ])
  })

  it('searches with every argument, including the cursor', async () => {
    const service = fakeService()
    const input = {
      language: 'es',
      query: 'jesus',
      collection: 'LUMO',
      limit: 5,
      cursor: '5'
    }
    const result = await callTool(service, 'search', input)
    expect(service.search).toHaveBeenCalledWith(input)
    expect(JSON.parse(result.content[0].text)).toEqual({ results: [] })
  })

  it('gets a video in a language', async () => {
    const service = fakeService()
    const result = await callTool(service, 'get', { id: 'a', language: 'es' })
    expect(service.getVideo).toHaveBeenCalledWith('a', 'es')
    expect(JSON.parse(result.content[0].text)).toEqual({ id: 'a' })
  })

  it('points a collection at the children tool, not the REST path', async () => {
    const service = fakeService({
      getVideo: vi.fn().mockResolvedValue({
        id: 'root',
        hint: 'page through GET /agents/v1/videos/root/children'
      })
    })
    const result = await callTool(service, 'get', { id: 'root' })
    const { hint } = JSON.parse(result.content[0].text)
    expect(hint).toContain('children tool')
    expect(hint).not.toContain('/agents/v1')
  })

  it('pages through children', async () => {
    const service = fakeService()
    await callTool(service, 'children', {
      id: 'root',
      language: 'es',
      cursor: '20',
      limit: 10
    })
    expect(service.listChildren).toHaveBeenCalledWith('root', {
      language: 'es',
      cursor: '20',
      limit: 10
    })
  })

  it('returns a service error as the same body REST returns', async () => {
    const service = fakeService({
      getVideo: vi.fn().mockRejectedValue(
        new AgentsError('not_offered', 404, 'Not offered.', {
          languages: ['en']
        })
      )
    })
    const result = await callTool(service, 'get', { id: 'a', language: 'zh' })
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text)).toEqual({
      error: 'not_offered',
      message: 'Not offered.',
      languages: ['en']
    })
  })

  it('does not expose the message of an unexpected error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failure = new Error('connect ECONNREFUSED 10.0.0.1:4000')
    const service = fakeService({
      search: vi.fn().mockRejectedValue(failure)
    })
    const result = await callTool(service, 'search', {})
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text)).toEqual({
      error: 'internal_error',
      message: 'Something went wrong'
    })
    expect(log).toHaveBeenCalledWith(failure)
    log.mockRestore()
  })

  it('refuses a limit above the REST cap', async () => {
    const service = fakeService()
    const result = await callTool(service, 'search', { limit: 51 })
    expect(result.isError).toBe(true)
    expect(service.search).not.toHaveBeenCalled()
  })

  it('rejects a batch, which would run many calls on one rate limit token', async () => {
    const service = fakeService()
    const call = rpc('tools/call', { name: 'search', arguments: {} })
    const response = await handleMcp(post(` [${call},${call}]`), service)
    expect(response.status).toBe(400)
    expect((await response.json()).error.code).toBe(-32600)
    expect(service.search).not.toHaveBeenCalled()
  })

  it('rejects an oversized body', async () => {
    const response = await handleMcp(
      post(rpc('tools/list', { padding: 'x'.repeat(70_000) })),
      fakeService()
    )
    expect(response.status).toBe(413)
  })

  it('answers invalid JSON with a parse error', async () => {
    const response = await handleMcp(post('not json'), fakeService())
    expect(response.status).toBe(400)
    expect((await response.json()).error.code).toBe(-32700)
  })
})
