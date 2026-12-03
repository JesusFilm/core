import { EventEmitter } from 'node:events'

import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/media/client'
import {
  fingerprint,
  internalSignature,
  readRequest,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import { mediaJobHttp } from './mcpMediaJobHttp'
import type { MediaJobs } from './mcpMediaJobs'
import type { MediaSourcesConfig } from './mcpMediaSources'

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  verifyReadCredential: vi.fn()
}))
const context = {
  userId: 'alice',
  connectionId: 'connection',
  journeyId: 'journey'
}
const jobId = '11111111-1111-4111-8111-111111111111'
function fixture() {
  const db = mockDeep<PrismaClient>()
  const jobs = mockDeep<MediaJobs>()
  const identity = vi.fn(async () => 'alice')
  db.mcpMediaJob.findUnique.mockResolvedValue({
    id: jobId,
    userId: 'alice',
    connectionId: 'connection',
    journeyId: 'journey'
  } as never)
  jobs.resultForOutput.mockResolvedValue({
    data: { state: 'provider_allocated', jobId } as never,
    permitId: jobId
  })
  jobs.admit.mockResolvedValue(jobId)
  jobs.closeOutput.mockResolvedValue(undefined)
  jobs.fromClaims.mockReturnValue(context)
  const config: MediaSourcesConfig & { adminOrigin: string } = {
    issuer: 'https://auth.example',
    audience: 'https://gateway.example',
    environment: 'local',
    publicKey: { kty: 'RSA', n: 'synthetic', e: 'AQAB' },
    authorityUrl: 'https://auth.example',
    authoritySecret: 'synthetic-secret-at-least-32-characters',
    imageAccount: 'account',
    flags: async () => ({ mediaLibrary: false, websiteMode: false }),
    adminOrigin: 'https://admin.example',
    internalSecret: 'synthetic-internal-secret-at-least-32'
  }
  const hook = mediaJobHttp(config, db, jobs, identity).onRequest
  if (typeof hook !== 'function') throw new Error('Missing request hook')
  const response = Object.assign(new EventEmitter(), {
    destroyed: false,
    writableEnded: false,
    closed: false
  })
  const invoke = async (request: Request) => {
    let result: Response | undefined
    await hook({
      request,
      serverContext: { res: response },
      endResponse: (value: Response) => {
        result = value
      }
    } as unknown as Parameters<typeof hook>[0])
    return result!
  }
  return { db, jobs, identity, response, config, invoke }
}

describe('media upload HTTP boundary without listeners', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['PUT', 'cookie', 'ticket', 'foreign-user', 'foreign-origin'])(
    'denies retired ingress or invalid continuation authority: %s',
    async (kind) => {
      const f = fixture()
      if (kind === 'foreign-user') f.identity.mockResolvedValue('other')
      const response = await f.invoke(
        new Request(`https://media.example/mcp/uploads/${jobId}`, {
          method: kind === 'PUT' ? 'PUT' : 'GET',
          headers: {
            ...(kind === 'cookie'
              ? { cookie: 'session=not-authority' }
              : {
                  authorization:
                    kind === 'ticket'
                      ? 'Upload retired-ticket'
                      : 'JWT synthetic-token'
                }),
            origin:
              kind === 'foreign-origin'
                ? 'https://foreign.example'
                : 'https://admin.example'
          }
        })
      )
      expect(response.status).toBe(403)
      expect(f.jobs.bind).not.toHaveBeenCalled()
      expect(f.jobs.resultForOutput).not.toHaveBeenCalled()
    }
  )

  it('continues the same job after fresh Firebase identity and holds output until physical close', async () => {
    const f = fixture()
    const response = await f.invoke(
      new Request(`https://media.example/mcp/uploads/${jobId}`, {
        headers: {
          authorization: 'JWT synthetic-token',
          origin: 'https://admin.example'
        }
      })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(f.jobs.resultForOutput).toHaveBeenCalledWith(context, jobId)
    expect(f.jobs.closeOutput).not.toHaveBeenCalled()
    f.response.emit('finish')
    expect(f.jobs.closeOutput).toHaveBeenCalledWith(jobId)
  })

  it('maps the MCP start to admission and same-job provider allocation, without any binary ingress', async () => {
    const f = fixture()
    const request = readRequest.parse({
      tool: 'journey_media_start',
      input: {
        journeyId: 'journey',
        kind: 'image_upload',
        idempotencyKey: 'original'
      }
    })
    vi.mocked(verifyReadCredential).mockReturnValue({
      requestHash: fingerprint(request)
    } as never)
    const body = JSON.stringify({
      credential: 'synthetic-context',
      permitId: jobId,
      request,
      stage: 'read'
    })
    const response = await f.invoke(
      new Request('https://media.example/mcp/media-jobs', {
        method: 'POST',
        body,
        headers: {
          'x-mcp-signature': internalSignature(
            'synthetic-context',
            body,
            f.config.internalSecret
          )
        }
      })
    )
    expect(response.status).toBe(200)
    expect(f.jobs.admit).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        idempotencyKey: 'original',
        kind: 'image_upload'
      })
    )
    expect(f.jobs.start).toHaveBeenCalledWith(context, jobId)
    expect(f.jobs.bind).not.toHaveBeenCalled()
  })
})
