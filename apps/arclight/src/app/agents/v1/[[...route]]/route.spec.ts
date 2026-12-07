import { z } from 'zod'

import { AgentsError, agents } from '../../../../lib/agents'
import { buildLlmsTxt } from '../../../../lib/agents/llmsTxt'
import {
  AgentsErrorCode,
  COLLECTIONS,
  SearchResponse,
  Video
} from '../../../../lib/agents/service'

import { GET } from './route'

vi.mock('../../../../lib/agents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/agents')>()
  return {
    ...actual,
    agents: {
      search: vi.fn().mockResolvedValue({ results: [] }),
      getVideo: vi.fn().mockResolvedValue({ id: '1_jf-0-0' }),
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
    for (let i = 0; i < 15; i++) {
      const response = await get('/agents/v1/llms.txt', '10.1.0.2')
      expect(response.status).toBe(200)
      expect(response.headers.get('RateLimit-Limit')).toBeNull()
    }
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
    expect(text).toBe(buildLlmsTxt(document))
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
    for (let i = 0; i < 10; i++) await get('/agents/v1/languages', '10.1.3.1')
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
  AgentsErrorCode | 'invalid_api_key' | 'rate_limited' | 'internal_error',
  true
> = {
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
      durationSeconds: 61,
      imageUrl: null
    }
  ],
  nextCursor: null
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
