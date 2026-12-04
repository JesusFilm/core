import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY
} from '@modelcontextprotocol/server'

import { GET as rest } from '../../app/agents/v1/[[...route]]/route'

import { createMcpEndpoint, handleMcp } from './mcp'
import { AgentsError, AgentsService, createAgentsService } from './service'

interface ServiceModule {
  AgentsError: typeof AgentsError
  createAgentsService: typeof createAgentsService
}

vi.mock('.', async () => {
  const { AgentsError, createAgentsService } =
    await vi.importActual<ServiceModule>('./service')
  const languages = [
    { id: '529', code: 'en', name: 'English' },
    { id: '21028', code: 'es', name: 'Spanish' }
  ]
  const text = (value: string) =>
    languages.map(({ id, code }) => ({
      value: `${value} ${code}`,
      languageId: id
    }))
  const labelOf = (id: string) =>
    id === 'root' || id === 'luke' ? 'collection' : 'segment'
  const agents = createAgentsService(
    {
      getMedia: async (id) => ({
        id,
        label: labelOf(id),
        title: text(`Jesus ${id}`),
        description: text('Description'),
        snippet: [],
        studyQuestions: text('Why?'),
        bibleCitations: [],
        imageUrl: null,
        variantLanguages: languages
      }),
      getVariant: async (id, languageId) => ({
        id: `${id}-${languageId}`,
        hls: 'https://example.com/a.m3u8',
        shareUrl: null,
        durationMs: 61_400,
        downloadable: true,
        downloads: [
          {
            quality: 'low',
            width: 320,
            height: 180,
            sizeInBytes: 1,
            url: 'https://example.com/a.mp4'
          }
        ]
      }),
      getChildIds: async (id) => (id === 'root' ? ['a', 'b'] : []),
      findLanguages: async (code) => languages.filter((l) => l.code === code),
      listInLanguage: async (ids, languageId) =>
        ids.map((id) => ({
          id,
          label: labelOf(id),
          title: `Jesus ${id} ${languageId}`,
          hasDescription: true,
          imageUrl: null,
          variant: { id: `${id}-v`, durationMs: 61_400 }
        }))
    },
    async () => [
      { bcp47: 'en', name: 'English', nativeName: 'English' },
      { bcp47: 'es', name: 'Spanish', nativeName: 'Español' }
    ],
    [
      { id: 'root', collection: 'JESUS' },
      { id: 'luke', collection: 'LUMO' }
    ]
  )
  return { agents, AgentsError }
})

const TOOLS = [
  'videos_search',
  'video_get',
  'video_children_list',
  'languages_list'
]

interface ToolResult {
  isError?: boolean
  content: Array<{ text: string }>
  structuredContent?: unknown
}

function fakeService(overrides: Partial<AgentsService> = {}): AgentsService {
  return {
    search: vi.fn(),
    getVideo: vi.fn(),
    listChildren: vi.fn(),
    listVideoLanguages: vi.fn(),
    listLanguages: vi.fn(),
    ...overrides
  }
}

function post(body: string, headers: Record<string, string> = {}): Request {
  return new Request('https://example.com/agents/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers
    },
    body
  })
}

function rpc(method: string, params: Record<string, unknown> = {}): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
}

async function message(response: Response) {
  const text = await response.text()
  const data = text.split('\n').find((line) => line.startsWith('data: '))
  return JSON.parse(data == null ? text : data.slice('data: '.length))
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  endpoint = handleMcp
): Promise<ToolResult> {
  const response = await endpoint(
    post(rpc('tools/call', { name, arguments: args }))
  )
  return (await message(response)).result
}

async function restBody(path: string): Promise<unknown> {
  const response = await rest(
    new Request(`https://example.com/agents/v1${path}`, {
      headers: { 'x-api-key': 'demo' }
    })
  )
  return response.json()
}

describe('agents MCP', () => {
  describe('tools', () => {
    it('lists four domain-prefixed read-only tools in a stable order', async () => {
      const response = await handleMcp(post(rpc('tools/list')))
      expect(response.headers.get('mcp-session-id')).toBeNull()
      const { tools } = (await message(response)).result
      expect(tools.map((tool: { name: string }) => tool.name)).toEqual(TOOLS)
      for (const tool of tools) {
        expect(tool.title).toBeTruthy()
        expect(tool.outputSchema.type).toBe('object')
        expect(tool.annotations).toEqual({
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false
        })
        for (const field of Object.values(tool.inputSchema.properties)) {
          expect(field).toHaveProperty('description')
        }
      }
    })

    it('answers a current-protocol client with plain JSON', async () => {
      const version = '2026-07-28'
      const response = await handleMcp(
        post(
          rpc('tools/list', {
            _meta: {
              [PROTOCOL_VERSION_META_KEY]: version,
              [CLIENT_INFO_META_KEY]: { name: 'spec', version: '1' },
              [CLIENT_CAPABILITIES_META_KEY]: {}
            }
          }),
          { 'mcp-protocol-version': version, 'mcp-method': 'tools/list' }
        )
      )
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('application/json')
      expect((await response.json()).result.tools).toHaveLength(4)
    })

    it.each([
      ['videos_search', { query: 'jesus', limit: 2, cursor: '1' }, 'search'],
      ['videos_search', { language: 'es', collection: 'LUMO' }, 'search'],
      ['video_get', { videoId: 'a' }, 'videos/a'],
      ['video_get', { videoId: 'a', language: 'es' }, 'videos/a'],
      [
        'video_children_list',
        { videoId: 'root', language: 'es' },
        'videos/root/children'
      ],
      ['video_get', { videoId: 'root', language: 'en' }, 'videos/root'],
      [
        'video_children_list',
        { videoId: 'root', limit: 1, cursor: '1' },
        'videos/root/children'
      ],
      ['languages_list', {}, 'languages'],
      ['languages_list', { videoId: 'a' }, 'videos/a/languages']
    ])('%s %j returns what REST returns', async (name, args, path) => {
      const { videoId, query, ...params } = args as Record<
        string,
        string | number
      >
      const search = new URLSearchParams(
        Object.entries({ ...params, ...(query ? { q: query } : {}) }).map(
          ([key, value]): [string, string] => [key, String(value)]
        )
      )
      const expected = await restBody(`/${path}?${search.toString()}`)
      const result = await callTool(name, args)
      expect(result.isError).toBeUndefined()
      expect(result.structuredContent).toEqual(expected)
      expect(JSON.parse(result.content[0].text)).toEqual(expected)
    })

    it.each([
      ['video_get', { videoId: 'a', language: 'zh' }, '/videos/a?language=zh'],
      ['videos_search', { cursor: 'x' }, '/search?cursor=x']
    ])('%s %j reports errors with the REST body', async (name, args, path) => {
      const result = await callTool(name, args)
      expect(result.isError).toBe(true)
      expect(JSON.parse(result.content[0].text)).toEqual(await restBody(path))
    })

    it('does not expose the message of an unexpected error', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const failure = new Error('connect ECONNREFUSED 10.0.0.1:4000')
      const endpoint = createMcpEndpoint(
        fakeService({ listLanguages: vi.fn().mockRejectedValue(failure) })
      )
      const result = await callTool('languages_list', {}, endpoint)
      expect(result.isError).toBe(true)
      expect(JSON.parse(result.content[0].text)).toEqual({
        error: 'internal_error',
        message: 'Something went wrong'
      })
      expect(log).toHaveBeenCalledWith(failure)
      log.mockRestore()
    })

    it('reports a service error from any tool', async () => {
      const endpoint = createMcpEndpoint(
        fakeService({
          listChildren: vi
            .fn()
            .mockRejectedValue(
              new AgentsError('upstream_error', 502, 'Gateway down')
            )
        })
      )
      const result = await callTool(
        'video_children_list',
        { videoId: 'a' },
        endpoint
      )
      expect(JSON.parse(result.content[0].text)).toEqual({
        error: 'upstream_error',
        message: 'Gateway down'
      })
    })

    it('refuses a limit above the REST cap', async () => {
      const service = fakeService()
      const result = await callTool(
        'videos_search',
        { limit: 51 },
        createMcpEndpoint(service)
      )
      expect(result.isError).toBe(true)
      expect(service.search).not.toHaveBeenCalled()
    })
  })

  describe('transport', () => {
    it('rejects a batch, which would run many calls on one rate limit token', async () => {
      const service = fakeService()
      const call = rpc('tools/call', { name: 'videos_search', arguments: {} })
      const response = await createMcpEndpoint(service)(
        post(` [${call},${call}]`)
      )
      expect(response.status).toBe(400)
      expect((await response.json()).error.code).toBe(-32600)
      expect(service.search).not.toHaveBeenCalled()
    })

    it('passes the message method to the rate limit and runs nothing it refuses', async () => {
      const service = fakeService()
      const rateLimit = vi.fn(() => ({
        ok: false,
        status: 429 as const,
        headers: { 'Retry-After': '30' },
        body: { error: 'rate_limited', message: 'Slow down' }
      }))
      const response = await createMcpEndpoint(service)(
        post(rpc('tools/call', { name: 'videos_search', arguments: {} })),
        rateLimit
      )
      expect(rateLimit).toHaveBeenCalledWith('tools/call')
      expect(response.status).toBe(429)
      expect(response.headers.get('Retry-After')).toBe('30')
      expect((await response.json()).error).toBe('rate_limited')
      expect(service.search).not.toHaveBeenCalled()
    })

    it('rejects an oversized body', async () => {
      const response = await handleMcp(
        post(rpc('tools/list', { padding: 'x'.repeat(70_000) }))
      )
      expect(response.status).toBe(413)
    })

    it('opens no subscription stream', async () => {
      const version = '2026-07-28'
      const response = await handleMcp(
        post(
          rpc('subscriptions/listen', {
            notifications: { toolsListChanged: true },
            _meta: {
              [PROTOCOL_VERSION_META_KEY]: version,
              [CLIENT_INFO_META_KEY]: { name: 'spec', version: '1' },
              [CLIENT_CAPABILITIES_META_KEY]: {}
            }
          }),
          {
            'mcp-protocol-version': version,
            'mcp-method': 'subscriptions/listen'
          }
        )
      )
      expect(response.headers.get('content-type')).toContain('application/json')
      expect((await response.json()).error.message).toContain(
        'Subscription limit'
      )
    })
  })
})
