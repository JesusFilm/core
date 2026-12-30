import { EventEmitter } from 'node:events'

import { mockDeep } from 'vitest-mock-extended'

import {
  type ReadRequest,
  fingerprint,
  internalSignature,
  readRequest,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import { mediaJobHttp } from './mcpMediaJobHttp'
import type { MediaJobs } from './mcpMediaJobs'
import { useMcpMediaSources } from './mcpMediaSources'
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
  const jobs = mockDeep<MediaJobs>()
  jobs.resultForOutput.mockResolvedValue({
    data: { state: 'provider_allocated', jobId } as never,
    permitId: jobId
  })
  jobs.admit.mockResolvedValue(jobId)
  jobs.observeForOutput.mockResolvedValue({
    data: { state: 'dispatch_pending', jobId } as never,
    permitId: jobId
  })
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
    adminOrigin: 'https://admin.example',
    internalSecret: 'synthetic-internal-secret-at-least-32'
  }
  const hook = mediaJobHttp(config, jobs).onRequest
  const legacy = useMcpMediaSources().onRequest
  if (typeof hook !== 'function') throw new Error('Missing request hook')
  const response = Object.assign(new EventEmitter(), {
    destroyed: false,
    writableEnded: false,
    closed: false
  })
  const invoke = async (request: Request) => {
    let result: Response | undefined
    if (typeof legacy !== 'function') throw new Error('Missing hook')
    await legacy({
      request,
      endResponse: (value: Response) => {
        result = value
      }
    } as never)
    await hook({
      request,
      serverContext: { res: response },
      endResponse: (value: Response) => {
        result = value
      }
    } as unknown as Parameters<typeof hook>[0])
    return result!
  }
  const send = async (
    request: ReadRequest,
    stage: 'read' | 'output',
    observeMediaJob?: true
  ) => {
    vi.mocked(verifyReadCredential).mockReturnValue({
      requestHash: fingerprint(request)
    } as never)
    const body = JSON.stringify({
      credential: 'synthetic-context',
      permitId: jobId,
      request,
      stage,
      ...(observeMediaJob ? { observeMediaJob } : {})
    })
    return invoke(
      new Request('https://media.example/mcp/media-jobs', {
        method: 'POST',
        body,
        headers: {
          'x-mcp-signature': internalSignature(
            'synthetic-context',
            body,
            config.internalSecret
          )
        }
      })
    )
  }
  return { jobs, response, config, invoke, send }
}

describe('media upload HTTP boundary without listeners', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['start', 'cancel'])(
    'observes a %s receipt without repeating its effect during output or refresh',
    async (operation) => {
      const f = fixture()
      const request = readRequest.parse({
        tool:
          operation === 'start'
            ? 'journey_media_start'
            : 'journey_media_cancel',
        input:
          operation === 'start'
            ? {
                journeyId: 'journey',
                kind: 'image_generation',
                prompt: 'Synthetic generation',
                idempotencyKey: 'generate'
              }
            : { journeyId: 'journey', jobId, idempotencyKey: 'cancel' }
      })
      const data = {
        contractVersion: '1',
        kind: 'media_job',
        jobId,
        state: operation === 'start' ? 'dispatch_pending' : 'cancel_requested',
        ...(operation === 'cancel'
          ? {
              cancellation: {
                state: 'cancel_requested',
                completedAt: 'original'
              }
            }
          : {})
      }
      f.jobs.observeForOutput.mockResolvedValue({
        data,
        permitId: jobId
      } as never)
      expect(await (await f.send(request, 'read')).json()).toEqual({ data })
      const current = {
        ...data,
        state: operation === 'start' ? 'processing' : 'cancelled'
      }
      f.jobs.observeForOutput.mockResolvedValue({
        data: current,
        permitId: jobId
      } as never)
      for (const [stage, observe] of [
        ['output', undefined],
        ['read', true],
        ['output', undefined]
      ] as const) {
        const response = await f.send(request, stage, observe)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ data: current })
      }
      expect(f.jobs.admit).toHaveBeenCalledTimes(operation === 'start' ? 1 : 0)
      expect(f.jobs.cancel).toHaveBeenCalledTimes(
        operation === 'cancel' ? 1 : 0
      )
      expect(f.jobs.resume).not.toHaveBeenCalled()
      expect(f.jobs.observeForOutput).toHaveBeenCalledTimes(4)
      f.jobs.observeForOutput.mockRejectedValue(
        new Error('ACCESS_DENIED_OR_NOT_FOUND')
      )
      const revoked = await f.send(request, 'read', true)
      expect(revoked.status).toBe(403)
      expect(await revoked.json()).toEqual({
        error: 'ACCESS_DENIED_OR_NOT_FOUND'
      })
      expect(f.jobs.admit).toHaveBeenCalledTimes(operation === 'start' ? 1 : 0)
      expect(f.jobs.cancel).toHaveBeenCalledTimes(
        operation === 'cancel' ? 1 : 0
      )
      f.response.emit('finish')
      expect(f.jobs.closeOutput).toHaveBeenCalledTimes(4)
    }
  )

  it('observes a protected cancellation conflict without repeating cancellation', async () => {
    const f = fixture()
    const request = readRequest.parse({
      tool: 'journey_media_cancel',
      input: { journeyId: 'journey', jobId, idempotencyKey: 'generate' }
    })
    const failure = {
      contractVersion: '1' as const,
      kind: 'read_failure' as const,
      code: 'IDEMPOTENCY_KEY_REUSED' as const
    }
    f.jobs.cancel.mockRejectedValue(new Error('IDEMPOTENCY_KEY_REUSED'))
    const initial = await f.send(request, 'read')
    expect(initial.status).toBe(403)
    expect(await initial.json()).toEqual({ error: failure.code })
    f.jobs.observeForOutput.mockResolvedValue({
      data: failure,
      permitId: jobId
    })
    for (let retry = 0; retry < 2; retry++) {
      const response = await f.send(request, 'output')
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ data: failure })
    }
    f.jobs.observeForOutput.mockRejectedValue(
      new Error('ACCESS_DENIED_OR_NOT_FOUND')
    )
    const revoked = await f.send(request, 'output')
    expect(revoked.status).toBe(403)
    expect(await revoked.json()).toEqual({
      error: 'ACCESS_DENIED_OR_NOT_FOUND'
    })
    expect(f.jobs.cancel).toHaveBeenCalledOnce()
    expect(f.jobs.admit).not.toHaveBeenCalled()
    expect(f.jobs.resume).not.toHaveBeenCalled()
    f.response.emit('finish')
    expect(f.jobs.closeOutput).toHaveBeenCalledTimes(2)
  })

  it('denies the retired browser continuation for every method', async () => {
    const f = fixture()
    for (const method of ['GET', 'POST', 'PUT', 'OPTIONS']) {
      expect(
        (
          await f.invoke(
            new Request(`https://media.example/mcp/uploads/${jobId}`, {
              method
            })
          )
        ).status
      ).toBe(403)
    }
    expect(f.jobs.resultForOutput).not.toHaveBeenCalled()
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'rejects %s on the generation job transport',
    async (kind) => {
      const f = fixture()
      const request = readRequest.parse({
        tool: 'journey_media_start',
        input: {
          journeyId: 'journey',
          idempotencyKey: 'file',
          kind,
          file: {
            name: kind === 'image_upload' ? 'one.png' : 'one.mp4',
            mime: kind === 'image_upload' ? 'image/png' : 'video/mp4',
            size: 100,
            sha256: 'a'.repeat(64)
          }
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
      expect(response.status).toBe(403)
      expect(f.jobs.admit).not.toHaveBeenCalled()
    }
  )

  it.each(['ready', 'failed'] as const)(
    'observes generation becoming %s without resuming again during output or a fresh poll',
    async (state) => {
      const f = fixture()
      f.jobs.own.mockResolvedValue({ kind: 'image_generation' } as never)
      const send = async (stage: 'read' | 'output', resume: boolean) => {
        const request = readRequest.parse({
          tool: 'journey_media_status',
          input: { journeyId: 'journey', jobId, resume }
        })
        vi.mocked(verifyReadCredential).mockReturnValue({
          requestHash: fingerprint(request)
        } as never)
        const body = JSON.stringify({
          credential: 'synthetic-context',
          permitId: jobId,
          request,
          stage
        })
        return f.invoke(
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
      }
      const data = {
        contractVersion: '1',
        kind: 'media_job',
        jobId,
        state: 'processing'
      }
      f.jobs.resultForOutput.mockResolvedValue({
        data,
        permitId: jobId
      } as never)
      expect(await (await send('read', true)).json()).toEqual({ data })
      const current = {
        ...data,
        state,
        ...(state === 'ready' ? { asset: { source: 'upload', jobId } } : {})
      }
      f.jobs.resultForOutput.mockResolvedValue({
        data: current,
        permitId: jobId
      } as never)
      for (const [stage, resume] of [
        ['output', true],
        ['read', false],
        ['output', false]
      ] as const) {
        const response = await send(stage, resume)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ data: current })
      }
      expect(f.jobs.resume).toHaveBeenCalledExactlyOnceWith(context, jobId, {
        deferProcessing: true
      })
      f.jobs.resultForOutput.mockRejectedValue(
        new Error('ACCESS_DENIED_OR_NOT_FOUND')
      )
      const revoked = await send('output', false)
      expect(revoked.status).toBe(403)
      expect(await revoked.json()).toEqual({
        error: 'ACCESS_DENIED_OR_NOT_FOUND'
      })
      f.response.emit('finish')
      expect(f.jobs.closeOutput).toHaveBeenCalledTimes(4)
      expect(f.jobs.admit).not.toHaveBeenCalled()
    }
  )

  it('maps the MCP start to admission and requested generation, without any binary ingress', async () => {
    const f = fixture()
    const request = readRequest.parse({
      tool: 'journey_media_start',
      input: {
        journeyId: 'journey',
        kind: 'image_generation',
        prompt: 'Explicit generation',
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
        kind: 'image_generation'
      })
    )
  })

  it.each(['LIMIT_EXCEEDED', 'ACCESS_DENIED_OR_NOT_FOUND'])(
    'returns only the safe %s code when generation admission is denied',
    async (code) => {
      const f = fixture()
      f.jobs.admit.mockRejectedValue(new Error(code))
      const request = readRequest.parse({
        tool: 'journey_media_start',
        input: {
          journeyId: 'journey',
          kind: 'image_generation',
          prompt: 'Explicit generation',
          idempotencyKey: 'denied'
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
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: code })
      expect(response.headers.get('Cache-Control')).toBe('private, no-store')
      expect(f.jobs.resultForOutput).not.toHaveBeenCalled()
      expect(f.jobs.resume).not.toHaveBeenCalled()
    }
  )
})
