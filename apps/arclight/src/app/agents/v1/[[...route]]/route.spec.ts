import { buildLlmsTxt } from '../../../../lib/agents/llmsTxt'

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
