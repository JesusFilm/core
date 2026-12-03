import { NextRequest } from 'next/server'

import { AgentsError } from '../../../../lib/agents/service'

import { GET } from './route'

const { agentsMock } = vi.hoisted(() => ({
  agentsMock: {
    search: vi.fn(),
    getVideo: vi.fn(),
    listChildren: vi.fn(),
    listVideoLanguages: vi.fn(),
    listLanguages: vi.fn()
  }
}))

vi.mock('../../../../lib/agents', async () => ({
  agents: agentsMock,
  AgentsError: (
    await vi.importActual<{ AgentsError: unknown }>(
      '../../../../lib/agents/service'
    )
  ).AgentsError
}))

const language = { bcp47: 'en', name: 'English', nativeName: 'English' }

let clientIndex = 0

async function get(path: string): Promise<Response> {
  clientIndex += 1
  return await GET(
    new NextRequest(`http://localhost/agents/v1${path}`, {
      headers: { 'x-forwarded-for': `203.0.113.${clientIndex}` }
    })
  )
}

describe('agents v1 route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sends Cache-Control on a 200 from /languages', async () => {
    agentsMock.listLanguages.mockResolvedValue([language])
    const response = await get('/languages')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
  })

  it('sends Cache-Control on a 200 from /search', async () => {
    agentsMock.search.mockResolvedValue({
      language,
      query: '',
      total: 0,
      results: [],
      nextCursor: null
    })
    const response = await get('/search?language=en')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
  })

  it('sends Cache-Control on a 200 from /videos/{id}/languages', async () => {
    agentsMock.listVideoLanguages.mockResolvedValue([language])
    const response = await get('/videos/1_jf-0-0/languages')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
  })

  it('does not send Cache-Control on a 404', async () => {
    agentsMock.getVideo.mockRejectedValue(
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
