import { z } from 'zod'

import { AgentsError, agents } from '../../../../lib/agents'
import { buildLlmsTxt } from '../../../../lib/agents/llmsTxt'
import type { RateLimitResult } from '../../../../lib/agents/rateLimit'
import {
  AgentsErrorCode,
  COLLECTIONS,
  SearchResponse,
  Video
} from '../../../../lib/agents/service'

import { GET, OPTIONS } from './route'

const { info, error } = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }))

vi.mock('../../../../logger', () => ({
  logger: { child: () => ({ info, error, warn: vi.fn() }) }
}))

const { getVideo } = vi.hoisted(() => ({
  getVideo: vi.fn().mockResolvedValue({ id: '1_jf-0-0' })
}))

const { checkRateLimit } = vi.hoisted(() => ({
  checkRateLimit: vi.fn(
    async (): Promise<RateLimitResult> => ({
      ok: true,
      status: 200,
      headers: {}
    })
  )
}))

vi.mock('../../../../lib/agents/rateLimit', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../lib/agents/rateLimit')>()
  return { ...actual, checkRateLimit }
})

vi.mock('../../../../lib/agents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/agents')>()
  return {
    ...actual,
    agents: {
      search: vi.fn().mockResolvedValue({ results: [] }),
      getVideo,
      listChildren: vi.fn().mockResolvedValue({ children: [] }),
      listVideoLanguages: vi.fn().mockResolvedValue([]),
      listLanguages: vi.fn().mockResolvedValue([])
    }
  }
})

const LINK_HEADER = '</agents/v1/llms.txt>; rel="describedby"'

async function get(path: string, ip = '10.1.0.1'): Promise<Response> {
  return GET(
    new Request(`https://example.com${path}`, {
      headers: { 'x-forwarded-for': ip }
    })
  )
}

async function llmsTxt(): Promise<string> {
  return (await get('/agents/v1/llms.txt')).text()
}

describe('GET /agents/v1/llms.txt', () => {
  it('serves plain text with a five minute public cache', async () => {
    const response = await get('/agents/v1/llms.txt')
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe(
      'text/plain; charset=utf-8'
    )
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
    expect(response.headers.get('Link')).toBe(LINK_HEADER)
  })

  it('is not rate limited', async () => {
    checkRateLimit.mockClear()
    const response = await get('/agents/v1/llms.txt', '10.1.0.2')
    expect(response.status).toBe(200)
    expect(checkRateLimit).not.toHaveBeenCalled()
  })

  it('lists every operation in the OpenAPI document exactly once', async () => {
    const document = await (await get('/agents/v1/openapi.json')).json()
    const text = await llmsTxt()
    const operationIds = Object.values(
      document.paths as Record<string, Record<string, { operationId: string }>>
    ).flatMap((pathItem) =>
      Object.values(pathItem).map((operation) => operation.operationId)
    )
    expect(operationIds).toHaveLength(5)
    for (const operationId of operationIds) {
      expect(text.split(`\`${operationId}\``)).toHaveLength(2)
    }
    expect(text).toBe(
      buildLlmsTxt(document, {
        demoApiKey: 'demo',
        demoLimit: 60,
        anonymousLimit: 10
      })
    )
  })

  it('links only to paths that answer 200', async () => {
    const text = await llmsTxt()
    const paths = [...text.matchAll(/\]\((\/[^)]+)\)/g)].map(
      (match) => match[1]
    )
    expect(paths).toHaveLength(5)
    for (const [index, path] of paths.entries()) {
      const response = await get(path, `10.1.1.${index}`)
      expect({ path, status: response.status }).toEqual({ path, status: 200 })
    }
  })
})

describe('GET /agents/v1', () => {
  it('serves a JSON index of the docs, the optional key and every endpoint', async () => {
    checkRateLimit.mockClear()
    const response = await get('/agents/v1', '10.1.5.1')
    expect(response.status).toBe(200)
    expect(checkRateLimit).not.toHaveBeenCalled()
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
    const index = await response.json()
    expect(index.auth).toMatchObject({ header: 'x-api-key', demoKey: 'demo' })
    expect(
      index.endpoints.map((e: { operationId: string }) => e.operationId).sort()
    ).toEqual([
      'getVideo',
      'listChildren',
      'listLanguages',
      'listVideoLanguages',
      'searchVideos'
    ])
  })

  it('links only to docs that answer 200', async () => {
    const index = await (await get('/agents/v1', '10.1.5.2')).json()
    for (const [name, path] of Object.entries(index.docs)) {
      const response = await get(path as string, '10.1.5.3')
      expect({ name, status: response.status }).toEqual({ name, status: 200 })
    }
  })
})

describe('unknown paths', () => {
  it('answer a JSON not_found that points at the index and llms.txt', async () => {
    const response = await get('/agents/v1/videos', '10.1.6.1')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      error: 'not_found',
      message:
        'No endpoint at /agents/v1/videos. GET /agents/v1 lists every endpoint; agent notes are at /agents/v1/llms.txt.'
    })
  })
})

describe('Link header', () => {
  it.each([
    '/agents/v1/openapi.json',
    '/agents/v1/docs',
    '/agents/v1/languages',
    '/agents/v1/nope'
  ])('points %s at llms.txt', async (path) => {
    const response = await get(path, '10.1.2.1')
    expect(response.headers.get('Link')).toBe(LINK_HEADER)
  })

  it('is sent on rate-limited and rejected responses', async () => {
    checkRateLimit.mockResolvedValueOnce({
      ok: false,
      status: 429,
      headers: { 'Retry-After': '30' },
      body: { error: 'rate_limited', message: 'Retry in 30s.' }
    })
    const limited = await get('/agents/v1/languages', '10.1.3.1')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Link')).toBe(LINK_HEADER)
  })

  it('is exposed to browsers', async () => {
    const response = await get('/agents/v1/languages', '10.1.4.1')
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain(
      'Link'
    )
  })
})

interface Parameter {
  name: string
  in: string
  description?: string
  example?: unknown
  schema: { enum?: string[]; example?: unknown }
}

interface ResponseObject {
  content?: { 'application/json': { schema: Record<string, unknown> } }
}

interface Operation {
  operationId?: string
  summary?: string
  description?: string
  parameters?: Parameter[]
  responses: Record<string, ResponseObject>
}

interface OpenApiDocument {
  servers?: Array<{ url: string }>
  paths: Record<string, Record<string, Operation>>
  components: { schemas: Record<string, Record<string, unknown>> }
}

// Keyed by AgentsErrorCode so a new service code fails type-check here. The
// rate limiter types its codes as plain strings, so those stay hand-listed.
const EMITTED_ERROR_CODES: Record<
  | AgentsErrorCode
  | 'invalid_api_key'
  | 'rate_limited'
  | 'internal_error'
  | 'not_found',
  true
> = {
  not_found: true,
  video_not_found: true,
  not_offered: true,
  bad_request: true,
  upstream_error: true,
  invalid_api_key: true,
  rate_limited: true,
  internal_error: true
}
const ERROR_CODES = Object.keys(EMITTED_ERROR_CODES)

const SPANISH = { bcp47: 'es', name: 'Spanish', nativeName: 'Español' }

const VIDEO: Video = {
  id: '1_jf6102-0-0',
  type: 'segment',
  collection: 'JESUS',
  language: SPANISH,
  languages: ['en', 'es'],
  parent: { id: '1_jf-0-0', title: 'Película JESÚS' },
  title: 'El nacimiento de Jesús',
  description: 'Descripción',
  snippet: null,
  studyQuestions: [],
  bibleCitations: [
    { book: 'Lucas', osisId: 'Luke', reference: 'Lucas 1:1-2:20' }
  ],
  imageUrl: null,
  media: {
    durationSeconds: 61,
    embed: { url: 'https://example.com/player', html: '<iframe></iframe>' },
    hls: null,
    mp4: [],
    shareUrl: null
  },
  childrenCount: 0,
  omittedChildren: 0,
  children: [],
  childrenNextCursor: null,
  untranslated: ['snippet'],
  terms: { attribution: 'Jesus Film Project', url: 'https://example.com' }
}

const SEARCH: SearchResponse = {
  language: SPANISH,
  query: 'jesús',
  total: 1,
  results: [
    {
      id: '1_jf6102-0-0',
      type: 'segment',
      collection: 'JESUS',
      parent: null,
      title: 'El nacimiento de Jesús',
      playable: true,
      durationSeconds: 61,
      imageUrl: null
    }
  ],
  nextCursor: null,
  terms: { attribution: 'Jesus Film Project', url: 'https://example.com' }
}

async function loadDocument(): Promise<OpenApiDocument> {
  const response = await GET(
    new Request('http://localhost/agents/v1/openapi.json')
  )
  expect(response.status).toBe(200)
  return (await response.json()) as OpenApiDocument
}

function operations(document: OpenApiDocument): Array<[string, Operation]> {
  return Object.entries(document.paths).flatMap(([path, methods]) =>
    Object.values(methods).map((operation): [string, Operation] => [
      path,
      operation
    ])
  )
}

function operation(document: OpenApiDocument, operationId: string): Operation {
  const found = operations(document).find(
    ([, op]) => op.operationId === operationId
  )
  if (found == null) throw new Error(`No operation ${operationId}`)
  return found[1]
}

// @hono/zod-openapi leaves objects open, so without this a field the service
// returns but the document never declares would still parse.
function closeObjects(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(closeObjects)
  if (node == null || typeof node !== 'object') return node
  const closed = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, closeObjects(value)])
  )
  if (closed.type === 'object' && closed.additionalProperties === undefined)
    closed.additionalProperties = false
  return closed
}

function responseSchema(
  document: OpenApiDocument,
  operationId: string,
  status: number
): z.ZodType {
  const schema = operation(document, operationId).responses[String(status)]
    ?.content?.['application/json'].schema
  if (schema == null) throw new Error(`${operationId} declares no ${status}`)
  const withDefinitions = JSON.parse(
    JSON.stringify({ ...schema, definitions: document.components.schemas })
      .split('#/components/schemas/')
      .join('#/definitions/')
  )
  return z.fromJSONSchema(
    closeObjects(withDefinitions) as Parameters<typeof z.fromJSONSchema>[0],
    { defaultTarget: 'openapi-3.0' }
  )
}

function request(path: string): Request {
  return new Request(`http://localhost/agents/v1${path}`, {
    headers: { 'x-forwarded-for': '203.0.113.7' }
  })
}

describe('agents v1 OpenAPI document', () => {
  it('gives every operation a unique operationId, summary and description', async () => {
    const document = await loadDocument()
    const ops = operations(document).map(([, op]) => op)
    const ids = ops.map((op) => op.operationId)

    expect(new Set(ids).size).toBe(ids.length)
    for (const op of ops) {
      expect(op.operationId, JSON.stringify(op)).toBeTruthy()
      expect(op.summary, op.operationId).toBeTruthy()
      expect(op.description, op.operationId).toBeTruthy()
    }
    expect([...ids].sort()).toMatchInlineSnapshot(`
      [
        "getVideo",
        "listChildren",
        "listLanguages",
        "listVideoLanguages",
        "searchVideos",
      ]
    `)
  })

  it('describes and exemplifies every parameter', async () => {
    const document = await loadDocument()
    for (const [, op] of operations(document)) {
      for (const parameter of op.parameters ?? []) {
        const label = `${op.operationId} ${parameter.name}`
        expect(parameter.description, label).toBeTruthy()
        expect(
          parameter.example ?? parameter.schema.example,
          label
        ).toBeDefined()
      }
    }
  })

  it('declares 429 on rate limited operations and the Error schema on every 4xx and 5xx', async () => {
    const document = await loadDocument()
    for (const [, op] of operations(document)) {
      expect(Object.keys(op.responses), op.operationId).toContain('429')
      for (const [status, response] of Object.entries(op.responses)) {
        if (Number(status) < 400) continue
        expect(
          response.content?.['application/json'].schema,
          `${op.operationId} ${status}`
        ).toEqual({ $ref: '#/components/schemas/Error' })
      }
    }
  })

  it('lists every emitted error code in the Error enum', async () => {
    const document = await loadDocument()
    const error = document.components.schemas.Error as {
      properties: { error: { enum: string[] } }
    }

    expect([...error.properties.error.enum].sort()).toEqual(
      [...ERROR_CODES].sort()
    )
  })

  it('declares collection as an enum of COLLECTIONS', async () => {
    const document = await loadDocument()
    const collection = operation(document, 'searchVideos').parameters?.find(
      (parameter) => parameter.name === 'collection'
    )

    expect(collection?.schema.enum).toEqual([...COLLECTIONS])
  })

  it('declares x-api-key as an optional apiKey security scheme', async () => {
    const document = (await loadDocument()) as OpenApiDocument & {
      security?: Array<Record<string, string[]>>
      components: { securitySchemes?: Record<string, unknown> }
    }
    expect(document.components.securitySchemes?.ApiKey).toMatchObject({
      type: 'apiKey',
      in: 'header',
      name: 'x-api-key'
    })
    expect(document.security).toEqual([{}, { ApiKey: [] }])
  })

  it('uses OpenAPI path templates and declares servers', async () => {
    const document = await loadDocument()

    for (const path of Object.keys(document.paths)) {
      expect(path).not.toContain(':')
    }
    expect(document.servers?.length).toBeGreaterThan(0)
  })
})

describe('agents v1 responses match the document', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('returns a getVideo body that parses with the declared 200 schema', async () => {
    vi.mocked(agents.getVideo).mockResolvedValue(VIDEO)
    const document = await loadDocument()

    const response = await GET(request('/videos/1_jf6102-0-0?language=es'))

    expect(response.status).toBe(200)
    expect(agents.getVideo).toHaveBeenCalledWith('1_jf6102-0-0', 'es')
    responseSchema(document, 'getVideo', 200).parse(await response.json())
  })

  it('returns a searchVideos body that parses with the declared 200 schema', async () => {
    vi.mocked(agents.search).mockResolvedValue(SEARCH)
    const document = await loadDocument()

    const response = await GET(request('/search?language=es&q=jes%C3%BAs'))

    expect(response.status).toBe(200)
    responseSchema(document, 'searchVideos', 200).parse(await response.json())
  })

  it('returns a not_offered body that parses with the declared 404 schema', async () => {
    vi.mocked(agents.getVideo).mockRejectedValue(
      new AgentsError('not_offered', 404, 'Not offered.', {
        videoId: '1_jf6102-0-0',
        language: 'xx',
        languages: ['en', 'es']
      })
    )
    const document = await loadDocument()

    const response = await GET(request('/videos/1_jf6102-0-0?language=xx'))

    expect(response.status).toBe(404)
    const body = responseSchema(document, 'getVideo', 404).parse(
      await response.json()
    )
    expect(body).toMatchObject({
      error: 'not_offered',
      languages: ['en', 'es']
    })
  })
})

async function loggedRequest(
  path: string,
  ip: string,
  headers: Record<string, string> = {}
): Promise<Response> {
  return await GET(
    new Request(`http://localhost/agents/v1${path}`, {
      headers: { 'x-forwarded-for': ip, ...headers }
    })
  )
}

describe('agents v1 request log', () => {
  beforeEach(() => {
    info.mockReset()
    error.mockReset()
    getVideo.mockReset()
  })

  it('logs a 200 with the operation, language and key label', async () => {
    getVideo.mockResolvedValue({ id: '1_jf6102-0-0' })
    const response = await loggedRequest(
      '/videos/1_jf6102-0-0?language=es',
      '10.0.0.1',
      {
        'x-api-key': 'demo'
      }
    )
    expect(response.status).toBe(200)
    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith({
      surface: 'rest',
      operation: 'getVideo',
      status: 200,
      durationMs: expect.any(Number),
      keyLabel: 'keyed',
      language: 'es'
    })
    expect(JSON.stringify(info.mock.calls)).not.toContain('demo')
  })

  it('logs a 404 not_offered with its error code', async () => {
    getVideo.mockRejectedValue(
      new AgentsError('not_offered', 404, 'Not offered in xx', {
        languages: ['en']
      })
    )
    const response = await loggedRequest(
      '/videos/1_jf6102-0-0?language=xx',
      '10.0.0.2'
    )
    expect(response.status).toBe(404)
    expect(info).toHaveBeenCalledWith({
      surface: 'rest',
      operation: 'getVideo',
      status: 404,
      durationMs: expect.any(Number),
      keyLabel: 'anonymous',
      language: 'xx',
      errorCode: 'not_offered'
    })
  })

  it('omits a language that is not shaped like a BCP-47 tag', async () => {
    getVideo.mockResolvedValue({ id: '1_jf6102-0-0' })
    await loggedRequest(
      '/videos/1_jf6102-0-0?language=free%20text%20search',
      '10.0.0.7'
    )
    expect(info).toHaveBeenCalledTimes(1)
    expect(info.mock.calls[0][0]).not.toHaveProperty('language')
    expect(JSON.stringify(info.mock.calls)).not.toContain('free text')
  })

  it('logs a 400 validation failure with its error code', async () => {
    const response = await loggedRequest(
      '/videos/1_jf6102-0-0/children?limit=abc',
      '10.0.0.6'
    )
    expect(response.status).toBe(400)
    expect(info).toHaveBeenCalledWith({
      surface: 'rest',
      operation: 'listChildren',
      status: 400,
      durationMs: expect.any(Number),
      keyLabel: 'anonymous',
      errorCode: 'bad_request'
    })
  })

  it('logs a 429 rate-limit rejection without the search text', async () => {
    checkRateLimit.mockResolvedValueOnce({
      ok: false,
      status: 429,
      headers: { 'Retry-After': '30' },
      body: { error: 'rate_limited', message: 'Retry in 30s.' }
    })
    const response = await loggedRequest('/search?q=secret-words', '10.0.0.3')
    expect(response.status).toBe(429)
    expect(info).toHaveBeenCalledWith({
      surface: 'rest',
      operation: 'searchVideos',
      status: 429,
      durationMs: expect.any(Number),
      keyLabel: 'anonymous',
      errorCode: 'rate_limited'
    })
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret-words')
    expect(JSON.stringify(info.mock.calls)).not.toContain('10.0.0.3')
  })

  it('never logs the value of an unknown key', async () => {
    checkRateLimit.mockResolvedValueOnce({
      ok: false,
      status: 401,
      headers: {},
      body: { error: 'invalid_api_key', message: 'Unknown API key.' }
    })
    const response = await loggedRequest('/languages', '10.0.0.4', {
      'x-api-key': 'not-a-real-key-123'
    })
    expect(response.status).toBe(401)
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'listLanguages',
        keyLabel: 'keyed',
        errorCode: 'invalid_api_key'
      })
    )
    expect(JSON.stringify(info.mock.calls)).not.toContain('not-a-real-key-123')
  })

  it('logs a CORS preflight', async () => {
    const response = await OPTIONS(
      new Request('http://localhost/agents/v1/videos/1_jf6102-0-0', {
        method: 'OPTIONS',
        headers: {
          origin: 'https://example.com',
          'access-control-request-method': 'GET',
          'x-forwarded-for': '10.0.0.8'
        }
      })
    )
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ surface: 'rest', status: 204 })
    )
  })

  it('logs unexpected errors through the logger', async () => {
    const failure = new Error('boom')
    getVideo.mockRejectedValue(failure)
    const response = await loggedRequest('/videos/1_jf6102-0-0', '10.0.0.5')
    expect(response.status).toBe(500)
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ status: 500, errorCode: 'internal_error' })
    )
    expect(error).toHaveBeenCalledWith(
      { err: failure },
      'Unhandled agents error'
    )
  })
})

describe('agents v1 Cache-Control', () => {
  const language = { bcp47: 'en', name: 'English', nativeName: 'English' }
  let clientIndex = 0

  // A fresh client address per request keeps these out of one rate limit bucket.
  async function get(path: string): Promise<Response> {
    clientIndex += 1
    return await GET(
      new Request(`http://localhost/agents/v1${path}`, {
        headers: { 'x-forwarded-for': `198.51.100.${clientIndex}` }
      })
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sends Cache-Control on a 200 from /languages', async () => {
    vi.mocked(agents.listLanguages).mockResolvedValue([language])
    const response = await get('/languages')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
  })

  it('sends Cache-Control on a 200 from /search', async () => {
    vi.mocked(agents.search).mockResolvedValue({
      language,
      query: '',
      total: 0,
      results: [],
      nextCursor: null,
      terms: { attribution: 'Jesus Film Project', url: 'https://example.com' }
    })
    const response = await get('/search?language=en')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
  })

  it('sends Cache-Control on a 200 from /videos/{id}/languages', async () => {
    vi.mocked(agents.listVideoLanguages).mockResolvedValue([language])
    const response = await get('/videos/1_jf-0-0/languages')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
  })

  it('does not send Cache-Control on a 404', async () => {
    vi.mocked(agents.getVideo).mockRejectedValue(
      new AgentsError('video_not_found', 404, 'Video not found')
    )
    const response = await get('/videos/missing?language=en')
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBeNull()
  })

  it('does not send Cache-Control on the OpenAPI document', async () => {
    const response = await get('/openapi.json')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBeNull()
  })
})
