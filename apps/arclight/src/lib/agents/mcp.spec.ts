import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY
} from '@modelcontextprotocol/server'

import { GET as rest } from '../../app/agents/v1/[[...route]]/route'
import { logger } from '../../logger'

import { createMcpEndpoint, handleMcp } from './mcp'
import type { RateLimitResult } from './rateLimit'
import { AgentsError, AgentsService, createAgentsService } from './service'

interface ServiceModule {
  AgentsError: typeof AgentsError
  createAgentsService: typeof createAgentsService
}

vi.mock('../../logger', () => {
  const mockLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => mockLogger
  }
  return { logger: mockLogger }
})

vi.mock('./rateLimit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rateLimit')>()),
  checkRateLimit: vi.fn(
    async (): Promise<RateLimitResult> => ({
      ok: true,
      status: 200,
      keyLabel: 'anonymous',
      headers: {}
    })
  )
}))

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

function modern(method: string, params: Record<string, unknown> = {}): Request {
  const version = '2026-07-28'
  return post(
    rpc(method, {
      ...params,
      _meta: {
        [PROTOCOL_VERSION_META_KEY]: version,
        [CLIENT_INFO_META_KEY]: { name: 'spec', version: '1' },
        [CLIENT_CAPABILITIES_META_KEY]: {}
      }
    }),
    { 'mcp-protocol-version': version, 'mcp-method': method }
  )
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  endpoint = handleMcp
): Promise<ToolResult> {
  const response = await endpoint(
    post(rpc('tools/call', { name, arguments: args }))
  )
  return (await response.json()).result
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
  it('lists the four read-only tools', async () => {
    const response = await handleMcp(post(rpc('tools/list')))
    const { tools } = (await response.json()).result
    expect(
      tools.map(
        (tool: { name: string; annotations: { readOnlyHint: boolean } }) => [
          tool.name,
          tool.annotations.readOnlyHint
        ]
      )
    ).toEqual([
      ['videos_search', true],
      ['video_get', true],
      ['video_children_list', true],
      ['languages_list', true]
    ])
  })

  it('answers a 2025-era client with plain JSON and no session', async () => {
    const response = await handleMcp(
      post(rpc('tools/call', { name: 'languages_list', arguments: {} }))
    )
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.get('mcp-session-id')).toBeNull()
    expect((await response.json()).result.structuredContent).toBeDefined()
  })

  it('answers a current-protocol client with plain JSON', async () => {
    const response = await handleMcp(modern('tools/list'))
    expect(response.headers.get('content-type')).toContain('application/json')
    expect((await response.json()).result.tools).toHaveLength(4)
  })

  it.each([
    ['videos_search', { query: 'jesus', limit: 2, cursor: '1' }, 'search'],
    ['video_get', { videoId: 'a', language: 'es' }, 'videos/a'],
    [
      'video_children_list',
      { videoId: 'root', limit: 1, cursor: '1' },
      'videos/root/children'
    ],
    ['languages_list', { videoId: 'a' }, 'videos/a/languages']
  ])('%s returns what REST returns', async (name, args, path) => {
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
  })

  it('reports a service error with the REST body', async () => {
    const result = await callTool('video_get', {
      videoId: 'a',
      language: 'zh'
    })
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text)).toEqual(
      await restBody('/videos/a?language=zh')
    )
  })

  it('does not expose the message of an unexpected error', async () => {
    const failure = new Error('connect ECONNREFUSED 10.0.0.1:4000')
    const endpoint = createMcpEndpoint(
      fakeService({ listLanguages: vi.fn().mockRejectedValue(failure) })
    )
    const result = await callTool('languages_list', {}, endpoint)
    expect(JSON.parse(result.content[0].text)).toEqual({
      error: 'internal_error',
      message: 'Something went wrong'
    })
    expect(logger.error).toHaveBeenCalledWith(
      { error: failure },
      'Agents MCP tool failed'
    )
  })

  it('rejects a batch, which would run many calls on one rate limit token', async () => {
    const service = fakeService()
    const call = rpc('tools/call', { name: 'videos_search', arguments: {} })
    const response = await createMcpEndpoint(service)(post(`[${call},${call}]`))
    expect(response.status).toBe(400)
    expect(service.search).not.toHaveBeenCalled()
  })

  it('rejects an oversized body', async () => {
    const response = await handleMcp(
      post(rpc('tools/list', { padding: 'x'.repeat(70_000) }))
    )
    expect(response.status).toBe(413)
  })

  it('opens no subscription stream', async () => {
    const response = await handleMcp(
      modern('subscriptions/listen', {
        notifications: { toolsListChanged: true }
      })
    )
    expect(response.headers.get('content-type')).toContain('application/json')
    expect((await response.json()).error.message).toContain(
      'Subscription limit'
    )
  })
})
