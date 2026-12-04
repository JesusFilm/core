import { AgentsError } from '../../../../lib/agents'

import { GET } from './route'

const { info, error } = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }))

vi.mock('../../../../logger', () => ({
  logger: { child: () => ({ info, error, warn: vi.fn() }) }
}))

const { getVideo } = vi.hoisted(() => ({ getVideo: vi.fn() }))

vi.mock('../../../../lib/agents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../lib/agents')>()),
  agents: { getVideo }
}))

async function request(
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
    const response = await request(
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
    const response = await request(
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

  it('logs a 400 validation failure with its error code', async () => {
    const response = await request(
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
    for (let i = 0; i < 10; i++) {
      await request('/search?q=secret-words', '10.0.0.3')
    }
    info.mockReset()
    const response = await request('/search?q=secret-words', '10.0.0.3')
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
    const response = await request('/languages', '10.0.0.4', {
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

  it('logs unexpected errors through the logger', async () => {
    const failure = new Error('boom')
    getVideo.mockRejectedValue(failure)
    const response = await request('/videos/1_jf6102-0-0', '10.0.0.5')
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
