import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'

import { createLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'
import { auth } from '@core/yoga/firebaseClient'
import type { HistoryResult } from '@core/yoga/mcp/editContract'
import {
  configuredMedia,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailabilityContract'
import { mediaStatusInput } from '@core/yoga/mcp/mediaJobContract'
import {
  type ReadRequest,
  fingerprint,
  maxStructuredResultBytes,
  resultContractVersion,
  signEnvelope
} from '@core/yoga/mcp/readContract'

import { config } from '../test/helpers'

import {
  type AuthoringFeatures,
  createAuthoringFeatures
} from './authoringFeatures'
import { createReadSession } from './reads'

vi.mock('@core/shared/ui/getLaunchDarklyClient', () => ({
  createLaunchDarklyClient: vi.fn()
}))
vi.mock('@core/yoga/firebaseClient', () => ({ auth: { getUser: vi.fn() } }))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

describe('versioned owning-service results', () => {
  const fetchMock = vi.fn<typeof fetch>()
  const discoveryLog = vi.fn()
  const request = { tool: 'journeys_list' as const, input: { limit: 20 } }
  const session = (logger?: Parameters<typeof createReadSession>[5]) =>
    createReadSession(
      {
        ...config(),
        issuerUrl: new URL('http://localhost:4002'),
        authorityUrl: new URL('http://127.0.0.1:4002'),
        gatewayUrl: new URL('http://127.0.0.1:4000'),
        exchangeSecret: 'controlled-exchange-secret-at-least-32'
      },
      'controlled-token',
      '0b276608-2afd-4d72-8567-09c90e7433dc',
      undefined,
      undefined,
      logger
    )

  beforeEach(() => {
    fetchMock.mockReset()
    discoveryLog.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockResolvedValueOnce(Response.json({ credential: 'signed' }))
  })

  it('sends activity through granted exchange, owning execution and fresh output authorization', async () => {
    const reads = session()
    const request = {
      tool: 'journey_activity' as const,
      input: {
        journeyId: 'journey',
        action: 'renew' as const,
        activityId: randomUUID(),
        idempotencyKey: randomUUID()
      }
    }
    const data = {
      contractVersion: '1',
      kind: 'journey_activity',
      journeyId: 'journey',
      activityId: request.input.activityId,
      active: true,
      expiresAt: '2026-12-04T00:30:00.000Z'
    }
    fetchMock.mockResolvedValueOnce(Response.json({ data }))
    expect(await reads.read(request)).toEqual(data)
    const exchange = JSON.parse(fetchMock.mock.calls[0][1]?.body as string)
    expect(exchange.request).toEqual(request)
    expect(
      JSON.parse(fetchMock.mock.calls[1][1]?.body as string)
    ).toMatchObject({ stage: 'read', request })
    fetchMock.mockResolvedValueOnce(Response.json({ permitId: randomUUID() }))
    await reads.authorizeOutput(Buffer.from('wire response'))
    expect(
      JSON.parse(fetchMock.mock.calls[2][1]?.body as string)
    ).toMatchObject({
      stage: 'output',
      request,
      dataHash: fingerprint(data)
    })
  })

  it.each(
    ['json', 'sse'].flatMap((format) =>
      ['start', 'replay', 'cancel'].flatMap((operation) =>
        [
          'allowed',
          'revoked-at-exchange',
          'revoked',
          'revoked-at-output',
          'changed-again',
          'different-job',
          'closed'
        ].map((access) => ({ format, operation, access }))
      )
    )
  )(
    'preserves an accepted generation $operation across a transition over $format with access $access',
    async ({ format, operation, access }) => {
      const reads = session()
      const jobId = randomUUID()
      const request: ReadRequest =
        operation === 'cancel'
          ? {
              tool: 'journey_media_cancel',
              input: { journeyId: 'journey', jobId, idempotencyKey: 'cancel' }
            }
          : {
              tool: 'journey_media_start',
              input: {
                journeyId: 'journey',
                kind: 'image_generation',
                prompt: 'Synthetic generation',
                idempotencyKey: operation
              }
            }
      const data = {
        contractVersion: '1',
        kind: 'media_job',
        jobId,
        journeyId: 'journey',
        state: operation === 'cancel' ? 'cancel_requested' : 'dispatch_pending',
        ...(operation === 'cancel'
          ? {
              cancellation: {
                state: 'cancel_requested',
                completedAt: '2026-12-02T00:00:00.000Z'
              }
            }
          : {})
      }
      fetchMock.mockResolvedValueOnce(Response.json({ data }))
      expect(await reads.read(request)).toEqual(data)
      const current = {
        ...data,
        ...(access === 'different-job' ? { jobId: randomUUID() } : {}),
        state: operation === 'cancel' ? 'cancelled' : 'processing'
      }
      fetchMock
        .mockResolvedValueOnce(
          Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
        )
        .mockResolvedValueOnce(
          access === 'revoked-at-exchange'
            ? Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
            : Response.json({ credential: 'fresh-signed' })
        )
        .mockResolvedValueOnce(
          access === 'revoked'
            ? Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
            : Response.json({ data: current })
        )
        .mockResolvedValueOnce(
          ['revoked-at-output', 'changed-again'].includes(access)
            ? Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
            : Response.json({ permitId: randomUUID() })
        )
      const frame = (structuredContent: unknown) => {
        const payload = JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          result: { structuredContent }
        })
        return Buffer.from(
          format === 'json' ? payload : `event: message\ndata: ${payload}\n\n`
        )
      }
      if (access === 'closed') await reads.settleOutput()
      const authorization = reads.authorizeOutput(
        frame(data),
        format === 'json' ? 'application/json' : 'text/event-stream'
      )
      if (access !== 'allowed') {
        await expect(authorization).rejects.toThrow()
        expect(fetchMock).toHaveBeenCalledTimes(
          access === 'closed'
            ? 3
            : access === 'revoked-at-exchange'
              ? 4
              : ['revoked', 'different-job'].includes(access)
                ? 5
                : 6
        )
        return
      }
      const result = await authorization
      expect(result).toEqual(frame(current))
      expect(JSON.parse(fetchMock.mock.calls[4][1]?.body as string)).toEqual({
        request,
        stage: 'read',
        observeMediaJob: true
      })
      expect(JSON.parse(fetchMock.mock.calls[5][1]?.body as string)).toEqual({
        request,
        stage: 'output',
        dataHash: fingerprint(current),
        outputHash: fingerprint(result.toString('utf8'))
      })
      expect(fetchMock).toHaveBeenCalledTimes(6)
    }
  )

  it.each(
    ['json', 'sse', 'sse-crlf', 'sse-keepalive'].flatMap((format) =>
      (
        [
          'report_failure',
          'image_upload',
          'video_upload',
          'image_generation'
        ] as const
      ).flatMap((kind) =>
        (kind === 'report_failure' ? ['ready'] : ['ready', 'failed']).flatMap(
          (state) =>
            (
              [
                'allowed',
                'revoked',
                'revoked-at-output',
                'changed-again'
              ] as const
            ).map((access) => ({
              format,
              kind,
              state,
              access
            }))
        )
      )
    )
  )(
    'observes a $kind status transition to $state with $format and current access $access',
    async ({ format, kind, state, access }) => {
      const reads = session()
      const request: ReadRequest =
        kind === 'report_failure'
          ? {
              tool: 'journey_media_report_failure',
              input: {
                journeyId: 'journey',
                jobId: randomUUID(),
                httpStatus: 415
              }
            }
          : {
              tool: 'journey_media_status',
              input: {
                journeyId: 'journey',
                jobId: randomUUID(),
                ...(kind === 'image_generation' ? { resume: true } : { kind })
              }
            }
      const statusInput = mediaStatusInput(
        configuredMedia({
          MCP_MEDIA_ENABLED: 'true',
          MCP_IMAGE_UPLOADS_ENABLED: 'true',
          MCP_VIDEO_UPLOADS_ENABLED: String(kind === 'video_upload'),
          MCP_IMAGE_GENERATION_ENABLED: String(kind === 'image_generation')
        })
      )
      if (request.tool === 'journey_media_status')
        expect(statusInput.safeParse(request.input).success).toBe(true)
      const processing = {
        contractVersion: '1',
        kind: kind === 'image_generation' ? 'media_job' : 'media_upload',
        mediaKind: kind === 'report_failure' ? 'image_upload' : kind,
        journeyId: 'journey',
        jobId: request.input.jobId,
        state: kind === 'report_failure' ? 'failed' : 'processing'
      }
      const current = {
        ...processing,
        state,
        ...(state === 'ready'
          ? { asset: { source: 'upload', jobId: request.input.jobId } }
          : { failure: { reason: 'PROVIDER_REJECTED' } })
      }
      fetchMock.mockResolvedValueOnce(Response.json({ data: processing }))
      expect(await reads.read(request)).toEqual(processing)
      const envelope = {
        jsonrpc: '2.0',
        id: 7,
        result: {
          content: [
            { type: 'text', text: 'Returned the authorized media job state.' }
          ],
          structuredContent: processing
        }
      }
      const newline = format === 'sse-crlf' ? '\r\n' : '\n'
      const frame = (payload: string) =>
        Buffer.from(
          format === 'json'
            ? payload
            : format === 'sse-keepalive'
              ? `:keepalive\n\nevent: message\ndata: ${payload}\n\n`
              : `event: message${newline}data: ${payload}${newline}${newline}`
        )
      const contentType =
        format === 'json'
          ? 'application/json'
          : 'text/event-stream; charset=utf-8'
      const body = frame(JSON.stringify(envelope))
      fetchMock
        .mockResolvedValueOnce(
          Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
        )
        .mockResolvedValueOnce(Response.json({ credential: 'fresh-signed' }))
        .mockImplementationOnce(async (_url, init) => {
          const { request: refreshedRequest } = JSON.parse(
            init?.body as string
          ) as {
            request: ReadRequest
          }
          if (
            refreshedRequest.tool === 'journey_media_status' &&
            !statusInput.safeParse(refreshedRequest.input).success
          )
            return Response.json(
              { error: 'VALIDATION_FAILED' },
              { status: 403 }
            )
          return access === 'revoked'
            ? Response.json(
                { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
                { status: 403 }
              )
            : Response.json({ data: current })
        })
        .mockResolvedValueOnce(
          access === 'revoked-at-output'
            ? Response.json(
                { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
                { status: 403 }
              )
            : access === 'changed-again'
              ? Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
              : Response.json({ permitId: randomUUID() })
        )
      if (access !== 'allowed') {
        await expect(reads.authorizeOutput(body, contentType)).rejects.toThrow()
        expect(fetchMock).toHaveBeenCalledTimes(access === 'revoked' ? 5 : 6)
        return
      }
      const refreshed = await reads.authorizeOutput(body, contentType)
      const expectedBody = frame(
        JSON.stringify({
          ...envelope,
          result: {
            structuredContent: current,
            content: envelope.result.content
          }
        })
      )
      expect(refreshed).toEqual(expectedBody)
      expect(fetchMock).toHaveBeenCalledTimes(6)
      const observation =
        request.tool === 'journey_media_status' && kind === 'image_generation'
          ? { ...request, input: { ...request.input, resume: false } }
          : request
      expect(
        JSON.parse(fetchMock.mock.calls[3][1]?.body as string)
      ).toMatchObject({ request: observation })
      expect(JSON.parse(fetchMock.mock.calls[4][1]?.body as string)).toEqual({
        request: observation,
        stage: 'read'
      })
      expect(fetchMock.mock.calls[5][1]?.headers).toMatchObject({
        Authorization: 'MCP fresh-signed'
      })
      expect(JSON.parse(fetchMock.mock.calls[5][1]?.body as string)).toEqual({
        request: observation,
        stage: 'output',
        dataHash: fingerprint(JSON.parse(JSON.stringify(current))),
        outputHash: fingerprint(refreshed.toString('utf8'))
      })
    }
  )

  it.each(
    [
      'journey_media_status',
      'journey_media_start',
      'journey_media_cancel',
      'journey_history'
    ].flatMap((tool) =>
      [
        'before-refresh',
        'during-exchange',
        'during-read',
        'during-output'
      ].flatMap((phase) =>
        ['json', 'sse'].map((format) => ({ tool, phase, format }))
      )
    )
  )(
    'withholds $tool output over $format when the deadline expires $phase',
    async ({ tool, phase, format }) => {
      vi.useFakeTimers()
      const deadlineAt = Date.now() + config().requestDeadlineMs
      const request: ReadRequest =
        tool === 'journey_history'
          ? { tool, input: { journeyId: 'journey' } }
          : tool === 'journey_media_start'
            ? {
                tool,
                input: {
                  journeyId: 'journey',
                  kind: 'image_generation',
                  prompt: 'Synthetic generation',
                  idempotencyKey: 'generation'
                }
              }
            : tool === 'journey_media_cancel'
              ? {
                  tool,
                  input: {
                    journeyId: 'journey',
                    jobId: randomUUID(),
                    idempotencyKey: 'cancel'
                  }
                }
              : {
                  tool: 'journey_media_status',
                  input: {
                    journeyId: 'journey',
                    jobId: randomUUID(),
                    resume: true
                  }
                }
      const data =
        request.tool === 'journey_history'
          ? {
              contractVersion: '1',
              kind: 'journey_history',
              journeyId: 'journey',
              revision: '3',
              entries: [],
              undoEntryId: null,
              redoEntryId: null
            }
          : {
              contractVersion: '1',
              kind: 'media_job',
              state: 'processing',
              jobId:
                'jobId' in request.input ? request.input.jobId : randomUUID()
            }
      try {
        const reads = session()
        fetchMock.mockResolvedValueOnce(Response.json({ data }))
        const bufferedData = await reads.read(request)
        const payload = JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          result: { structuredContent: bufferedData }
        })
        const body = Buffer.from(
          format === 'json' ? payload : `event: message\ndata: ${payload}\n\n`
        )
        fetchMock
          .mockImplementationOnce(async () => {
            if (phase === 'before-refresh') vi.setSystemTime(deadlineAt)
            return Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
          })
          .mockImplementationOnce(async () => {
            if (phase === 'during-exchange') vi.setSystemTime(deadlineAt)
            return Response.json({ credential: 'fresh' })
          })
          .mockImplementationOnce(async () => {
            if (phase === 'during-read') vi.setSystemTime(deadlineAt)
            return Response.json({
              data:
                request.tool === 'journey_history'
                  ? { ...data, revision: '4' }
                  : {
                      ...data,
                      state: 'ready',
                      asset: { id: 'must-not-release' }
                    }
            })
          })
          .mockImplementationOnce(async () => {
            vi.setSystemTime(deadlineAt)
            return Response.json({ permitId: randomUUID() })
          })
        await expect(
          reads.authorizeOutput(
            body,
            format === 'json' ? 'application/json' : 'text/event-stream'
          )
        ).rejects.toThrow()
        expect(fetchMock).toHaveBeenCalledTimes(
          phase === 'before-refresh'
            ? 3
            : phase === 'during-exchange'
              ? 4
              : phase === 'during-read'
                ? 5
                : 6
        )
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it.each([
    'malformed',
    'mismatched',
    'malformed-sse',
    'mismatched-sse',
    'multiple-sse',
    'incomplete-sse',
    'wrong-event-sse'
  ])(
    'does not refresh a report with a %s buffered response',
    async (scenario) => {
      const reads = session()
      const request = {
        tool: 'journey_media_report_failure' as const,
        input: {
          journeyId: 'journey',
          jobId: randomUUID(),
          httpStatus: 415 as const
        }
      }
      const data = {
        contractVersion: '1',
        kind: 'media_upload',
        state: 'failed'
      }
      fetchMock.mockResolvedValueOnce(Response.json({ data }))
      await reads.read(request)
      fetchMock.mockResolvedValueOnce(
        Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
      )
      const payload = scenario.startsWith('malformed')
        ? 'invalid JSON'
        : JSON.stringify({
            jsonrpc: '2.0',
            id: 7,
            result: {
              structuredContent: scenario.startsWith('mismatched')
                ? { ...data, jobId: 'changed' }
                : data
            }
          })
      const frame = `event: message\ndata: ${payload}\n\n`
      const body = Buffer.from(
        scenario === 'multiple-sse'
          ? frame.repeat(2)
          : scenario === 'incomplete-sse'
            ? frame.trimEnd()
            : scenario === 'wrong-event-sse'
              ? frame.replace('event: message', 'event: other')
              : scenario.endsWith('-sse')
                ? frame
                : payload
      )
      await expect(
        reads.authorizeOutput(
          body,
          scenario.endsWith('-sse') ? 'text/event-stream' : 'application/json'
        )
      ).rejects.toThrow()
      expect(fetchMock).toHaveBeenCalledTimes(3)
    }
  )

  it('sends exchanges to the private authority while retaining the public issuer', async () => {
    const issuerUrl = new URL('https://issuer.example')
    const reads = createReadSession(
      {
        ...config(),
        issuerUrl,
        authorityUrl: new URL('https://users.internal'),
        gatewayUrl: new URL('https://gateway.example'),
        exchangeSecret: 'synthetic-exchange-credential-at-least-32'
      },
      'token',
      randomUUID()
    )
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { error: 'controlled stop after exchange' },
        { status: 403 }
      )
    )
    await expect(reads.read(request)).rejects.toThrow()
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://users.internal/internal/reads/exchange',
      expect.any(Object)
    )
    expect(issuerUrl.origin).toBe('https://issuer.example')
  })

  afterEach(() => vi.unstubAllGlobals())

  it('preserves detailed card content and empty fields in the structured page', async () => {
    const data = {
      contractVersion: resultContractVersion,
      journeyId: 'journey',
      revision: '7',
      view: 'steps',
      blocks: [
        {
          id: 'card',
          typename: 'CardBlock',
          parentBlockId: 'step',
          parentOrder: 0,
          fullscreen: false,
          backgroundColor: '#FFFFFF',
          coverBlockId: null,
          content: null,
          src: null,
          videoId: null,
          settings: {},
          action: null,
          aiChat: { enabled: false, collapse: false }
        },
        {
          id: 'heading',
          typename: 'TypographyBlock',
          parentBlockId: 'card',
          parentOrder: 0,
          content: '<p>Welcome</p>',
          variant: 'h1',
          src: null,
          videoId: null,
          settings: {},
          action: null
        }
      ],
      warnings: [],
      nextCursor: null
    }
    fetchMock.mockResolvedValueOnce(Response.json({ data }))
    expect(
      await session().read({
        tool: 'journey_read',
        input: { journeyId: 'journey', view: 'steps', stepIds: ['step'] }
      })
    ).toEqual({ ...data, availableFeatures: [] })
  })

  function authoringFixture(
    evaluate: AuthoringFeatures['evaluate'] = async () => [],
    deadlineAt?: number,
    mode: 'edit' | 'view' = 'edit',
    targeting?: unknown,
    logger: Parameters<typeof createReadSession>[5] = { info: discoveryLog }
  ) {
    const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const trust = {
      issuer: 'http://127.0.0.1:4011',
      audience: 'http://127.0.0.1:4000/mcp/reads',
      environment: 'local',
      publicKey: keys.publicKey.export({ format: 'jwk' }),
      internalSecret: 'controlled-authoring-read-secret-32bytes'
    }
    const credential = signEnvelope(
      {
        ...trust,
        publicKey: undefined,
        internalSecret: undefined,
        policy: 'eligible-journeys',
        policyVersion: 1,
        purpose: 'gateway-dynamic-read-v1',
        subject: 'alice',
        executorId: randomUUID(),
        clientId: 'client',
        connectionId: 'connection',
        grantVersion: 1,
        journeyIds: ['journey'],
        mode,
        requestId: randomUUID(),
        requestHash: 'a'.repeat(64),
        expiresAt: Date.now() + 60000,
        consentExpiresAt: Date.now() + 60000,
        consentHistoryGeneration: 0,
        scope: 'journeys:edit'
      },
      keys.privateKey.export({ format: 'jwk' })
    )
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(Response.json({ credential, targeting }))
    const reads = createReadSession(
      {
        ...config(),
        issuerUrl: new URL(trust.issuer),
        authorityUrl: new URL('http://127.0.0.1:4002'),
        gatewayUrl: new URL(trust.audience),
        exchangeSecret: 'controlled-exchange-secret-at-least-32',
        authoring: trust
      },
      'token',
      randomUUID(),
      {
        evaluate,
        close: vi.fn()
      },
      deadlineAt,
      logger
    )
    return { reads, credential }
  }

  function authoringSession(...args: Parameters<typeof authoringFixture>) {
    return authoringFixture(...args).reads
  }

  it.each(
    ['json', 'sse'].flatMap((format) =>
      (
        [
          'allowed',
          'feature-disabled',
          'revoked',
          'changed-again',
          'incompatible'
        ] as const
      ).map((access) => ({ format, access }))
    )
  )(
    'refreshes an initially denied history read with $format and current access $access',
    async ({ format, access }) => {
      const evaluate = vi
        .fn()
        .mockResolvedValue(
          access === 'feature-disabled' ? [] : ['mediaLibrary']
        )
      const { reads, credential } = authoringFixture(evaluate)
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      const imageId = randomUUID()
      const textId = randomUUID()
      const owner: HistoryResult = {
        contractVersion: '1',
        kind: 'journey_history',
        journeyId: 'journey',
        revision: '3',
        undoEntryId: imageId,
        redoEntryId: textId,
        entries: [
          {
            entryId: imageId,
            operationId: randomUUID(),
            label: 'Content and presentation edit',
            state: 'undo',
            createdAt: '2026-12-26T00:00:00.000Z',
            eligible: false
          },
          {
            entryId: textId,
            operationId: randomUUID(),
            label: 'Typography edit',
            state: 'redo',
            createdAt: '2026-12-26T00:00:01.000Z',
            eligible: true,
            requiredFeatures: []
          }
        ]
      }
      fetchMock
        .mockResolvedValueOnce(
          Response.json(
            { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
            { status: 403 }
          )
        )
        .mockResolvedValueOnce(Response.json({ credential }))
        .mockResolvedValueOnce(
          access === 'revoked' || access === 'incompatible'
            ? Response.json(
                {
                  error:
                    access === 'revoked'
                      ? 'ACCESS_DENIED_OR_NOT_FOUND'
                      : 'VALIDATION_FAILED'
                },
                { status: access === 'revoked' ? 403 : 400 }
              )
            : Response.json({ data: owner })
        )
      if (access === 'revoked' || access === 'incompatible') {
        await expect(reads.read(request)).rejects.toThrow()
        expect(fetchMock).toHaveBeenCalledTimes(4)
        expect(evaluate).not.toHaveBeenCalled()
        return
      }
      const data = await reads.read(request)
      expect(data).toEqual({
        ...owner,
        undoEntryId: null,
        availableFeatures: []
      })
      expect(JSON.parse(fetchMock.mock.calls[3][1]?.body as string)).toEqual({
        request,
        stage: 'read',
        withholdHistoryMedia: true
      })
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        result: { structuredContent: data }
      })
      const body = Buffer.from(
        format === 'json' ? payload : `event: message\ndata: ${payload}\n\n`
      )
      fetchMock.mockResolvedValueOnce(
        access === 'changed-again'
          ? Response.json(
              { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
              { status: 403 }
            )
          : Response.json({ permitId: randomUUID() })
      )
      const output = reads.authorizeOutput(
        body,
        format === 'json' ? 'application/json' : 'text/event-stream'
      )
      if (access === 'changed-again') await expect(output).rejects.toThrow()
      else expect(await output).toEqual(body)
      expect(fetchMock).toHaveBeenCalledTimes(5)
      expect(JSON.parse(fetchMock.mock.calls[4][1]?.body as string)).toEqual({
        request,
        stage: 'output',
        withholdHistoryMedia: true,
        dataHash: fingerprint(owner),
        outputHash: fingerprint(body.toString('utf8')),
        capabilityProjection: {
          contractVersion: '1',
          availableFeatures:
            access === 'feature-disabled' ? [] : ['mediaLibrary']
        }
      })
      expect(evaluate).toHaveBeenCalledTimes(1)
    }
  )

  it.each([
    'expired',
    'expires-during-exchange',
    'closed',
    'other-tool'
  ] as const)(
    'bounds the initially denied history retry when %s',
    async (scenario) => {
      vi.useFakeTimers()
      const { reads, credential } = authoringFixture(
        vi.fn().mockResolvedValue([]),
        Date.now() + 1000
      )
      const request: ReadRequest =
        scenario === 'other-tool'
          ? {
              tool: 'journey_read',
              input: { journeyId: 'journey', view: 'outline' }
            }
          : { tool: 'journey_history', input: { journeyId: 'journey' } }
      fetchMock.mockImplementationOnce(async () => {
        if (scenario === 'expired') await vi.advanceTimersByTimeAsync(1001)
        if (scenario === 'closed') await reads.settleOutput()
        return Response.json(
          { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
          { status: 403 }
        )
      })
      if (scenario === 'expires-during-exchange') {
        fetchMock.mockImplementationOnce(async () => {
          await vi.advanceTimersByTimeAsync(1001)
          return Response.json({ credential })
        })
      } else if (scenario === 'closed') {
        fetchMock.mockResolvedValueOnce(Response.json({}))
      }
      try {
        await expect(reads.read(request)).rejects.toThrow(
          scenario === 'expires-during-exchange'
            ? 'Request deadline exceeded'
            : 'ACCESS_DENIED_OR_NOT_FOUND'
        )
        expect(fetchMock).toHaveBeenCalledTimes(
          scenario === 'expires-during-exchange' || scenario === 'closed'
            ? 3
            : 2
        )
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it.each(
    ['json', 'sse', 'sse-crlf', 'sse-keepalive'].flatMap((format) =>
      (
        ['allowed', 'feature-disabled', 'revoked', 'changed-again'] as const
      ).map((access) => ({ format, access }))
    )
  )(
    'refreshes history after output-only Media failure with $format and current access $access',
    async ({ format, access }) => {
      const evaluate = vi.fn().mockResolvedValue(['mediaLibrary'])
      const { reads, credential } = authoringFixture(evaluate)
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      const imageId = randomUUID()
      const textId = randomUUID()
      const owner: HistoryResult = {
        contractVersion: '1',
        kind: 'journey_history',
        journeyId: 'journey',
        revision: '3',
        undoEntryId: imageId,
        redoEntryId: textId,
        entries: [
          {
            entryId: imageId,
            operationId: randomUUID(),
            label: 'Content and presentation edit',
            state: 'undo',
            createdAt: '2026-12-26T00:00:00.000Z',
            eligible: true,
            requiredFeatures: ['mediaLibrary']
          },
          {
            entryId: textId,
            operationId: randomUUID(),
            label: 'Typography edit',
            state: 'redo',
            createdAt: '2026-12-26T00:00:01.000Z',
            eligible: true,
            requiredFeatures: []
          }
        ]
      }
      fetchMock.mockResolvedValueOnce(Response.json({ data: owner }))
      const data = await reads.read(request)
      const envelope = {
        jsonrpc: '2.0',
        id: 7,
        result: {
          content: [{ type: 'text', text: 'Returned authorized history.' }],
          structuredContent: data
        }
      }
      const newline = format === 'sse-crlf' ? '\r\n' : '\n'
      const frame = (payload: unknown) =>
        Buffer.from(
          format === 'json'
            ? JSON.stringify(payload)
            : `${format === 'sse-keepalive' ? ':keepalive\n\n' : ''}event: message${newline}data: ${JSON.stringify(payload)}${newline}${newline}`
        )
      const freshOwner = structuredClone(owner)
      freshOwner.entries[0].eligible = false
      delete freshOwner.entries[0].requiredFeatures
      if (access === 'feature-disabled') evaluate.mockResolvedValue([])
      fetchMock
        .mockResolvedValueOnce(
          Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
        )
        .mockResolvedValueOnce(Response.json({ credential }))
        .mockResolvedValueOnce(
          access === 'revoked'
            ? Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
            : Response.json({ data: freshOwner })
        )
        .mockResolvedValueOnce(
          access === 'changed-again'
            ? Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
            : Response.json({ permitId: randomUUID() })
        )
      if (access === 'revoked' || access === 'changed-again') {
        await expect(
          reads.authorizeOutput(
            frame(envelope),
            format === 'json' ? 'application/json' : 'text/event-stream'
          )
        ).rejects.toThrow()
        expect(fetchMock).toHaveBeenCalledTimes(access === 'revoked' ? 5 : 6)
        return
      }
      const refreshed = await reads.authorizeOutput(
        frame(envelope),
        format === 'json' ? 'application/json' : 'text/event-stream'
      )
      const projected = {
        ...freshOwner,
        undoEntryId: null,
        availableFeatures: []
      }
      expect(refreshed.toString('utf8')).toEqual(
        frame({
          ...envelope,
          result: {
            structuredContent: projected,
            content: envelope.result.content
          }
        }).toString('utf8')
      )
      expect(fetchMock).toHaveBeenCalledTimes(6)
      expect(JSON.parse(fetchMock.mock.calls[4][1]?.body as string)).toEqual({
        request,
        stage: 'read',
        withholdHistoryMedia: true
      })
      expect(JSON.parse(fetchMock.mock.calls[5][1]?.body as string)).toEqual({
        request,
        stage: 'output',
        withholdHistoryMedia: true,
        dataHash: fingerprint(freshOwner),
        outputHash: fingerprint(refreshed.toString('utf8')),
        capabilityProjection: {
          contractVersion: '1',
          availableFeatures: access === 'allowed' ? ['mediaLibrary'] : []
        }
      })
      expect(evaluate).toHaveBeenCalledTimes(2)
    }
  )

  it.each([
    'tampered',
    'malformed',
    'multiple-sse',
    'expired',
    'closed'
  ] as const)(
    'does not refresh history from a %s output buffer',
    async (scenario) => {
      const deadlineAt = Date.now() + 1000
      const reads = authoringSession(vi.fn().mockResolvedValue([]), deadlineAt)
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      fetchMock.mockResolvedValueOnce(
        Response.json({
          data: {
            contractVersion: '1',
            kind: 'journey_history',
            journeyId: 'journey',
            revision: '3',
            entries: [],
            undoEntryId: null,
            redoEntryId: null
          }
        })
      )
      const data = await reads.read(request)
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        result: {
          structuredContent:
            scenario === 'tampered' ? { ...data, revision: '0' } : data
        }
      })
      const body = Buffer.from(
        scenario === 'malformed'
          ? '{'
          : scenario === 'multiple-sse'
            ? `event: message\ndata: ${payload}\n\nevent: message\ndata: ${payload}\n\n`
            : payload
      )
      fetchMock.mockResolvedValueOnce(
        Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
      )
      if (scenario === 'closed') await reads.settleOutput()
      const clock =
        scenario === 'expired'
          ? vi.spyOn(Date, 'now').mockReturnValue(deadlineAt)
          : undefined
      try {
        await expect(
          reads.authorizeOutput(
            body,
            scenario === 'multiple-sse'
              ? 'text/event-stream'
              : 'application/json'
          )
        ).rejects.toThrow()
      } finally {
        clock?.mockRestore()
      }
      expect(fetchMock).toHaveBeenCalledTimes(scenario === 'expired' ? 2 : 3)
    }
  )

  it('ends the history refresh when its remaining deadline expires during exchange', async () => {
    vi.useFakeTimers()
    const deadlineAt = Date.now() + 1000
    const { reads, credential } = authoringFixture(
      vi.fn().mockResolvedValue([]),
      deadlineAt
    )
    const request: ReadRequest = {
      tool: 'journey_history',
      input: { journeyId: 'journey' }
    }
    fetchMock.mockResolvedValueOnce(
      Response.json({
        data: {
          contractVersion: '1',
          kind: 'journey_history',
          journeyId: 'journey',
          revision: '3',
          entries: [],
          undoEntryId: null,
          redoEntryId: null
        }
      })
    )
    try {
      const data = await reads.read(request)
      fetchMock
        .mockResolvedValueOnce(
          Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
        )
        .mockImplementationOnce(async (_url, options) => {
          expect(options?.signal?.aborted).toBe(false)
          await vi.advanceTimersByTimeAsync(1001)
          return Response.json({ credential })
        })
      await expect(
        reads.authorizeOutput(
          Buffer.from(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 7,
              result: { structuredContent: data }
            })
          )
        )
      ).rejects.toThrow('Request deadline exceeded')
      expect(fetchMock).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['disabled', 'enabled', 'missing', 'view-only'] as const)(
    'keeps list rows and individual reads consistent with %s capabilities and preserves owner hashes',
    async (context) => {
      const features = [
        'aiChatEditor',
        'websiteMode',
        'editJourneyTrackingMetrics'
      ] as const
      const commands = [
        'typography_set',
        'tracking_set',
        'card_chat_set',
        'menu_create',
        'menu_remove',
        'card_slug_set',
        'media_slot_set',
        'media_slot_clear'
      ]
      const expectedCommands =
        context === 'enabled'
          ? commands
          : context === 'view-only'
            ? []
            : ['typography_set', 'media_slot_set', 'media_slot_clear']
      const editable = {
        id: 'first',
        title: 'First journey',
        commands: context === 'view-only' ? [] : commands,
        allowedOperations:
          context === 'view-only'
            ? ['journey_read']
            : ['journey_read', 'journey_edit']
      }
      const rows = [
        editable,
        { ...editable, id: 'second', title: 'Second journey' },
        { id: 'read-only', commands: [], allowedOperations: ['journey_read'] }
      ]
      for (const tool of ['journeys_list', 'journey_read'] as const) {
        fetchMock
          .mockReset()
          .mockResolvedValueOnce(Response.json({ credential: 'signed' }))
        const evaluate = vi.fn<AuthoringFeatures['evaluate']>(async () =>
          context === 'disabled' ? [] : [...features]
        )
        const reads =
          context === 'missing'
            ? session()
            : authoringSession(
                evaluate,
                undefined,
                context === 'view-only' ? 'view' : 'edit'
              )
        const owner = {
          contractVersion: '1',
          ...(tool === 'journeys_list'
            ? { journeys: rows, nextCursor: 'next-page' }
            : { ...editable, content: 'authorized content' })
        }
        fetchMock.mockResolvedValueOnce(Response.json({ data: owner }))
        const projected = await reads.read(
          tool === 'journeys_list'
            ? { tool, input: { limit: 20 } }
            : { tool, input: { journeyId: 'first', view: 'settings' } }
        )
        if (tool === 'journeys_list') {
          expect(projected.journeys).toEqual([
            { ...rows[0], commands: expectedCommands },
            { ...rows[1], commands: expectedCommands },
            rows[2]
          ])
          expect(projected.nextCursor).toBe('next-page')
        } else {
          expect(projected.commands).toEqual(expectedCommands)
          expect(projected.content).toBe('authorized content')
        }
        if (context === 'missing' || context === 'view-only')
          expect(evaluate).not.toHaveBeenCalled()
        fetchMock.mockResolvedValueOnce(
          Response.json({ permitId: randomUUID() })
        )
        const body = Buffer.from(JSON.stringify(projected))
        await reads.authorizeOutput(body)
        const authorization = JSON.parse(
          fetchMock.mock.calls[2][1]?.body as string
        )
        expect(authorization).toMatchObject({
          stage: 'output',
          dataHash: fingerprint(owner),
          outputHash: fingerprint(body.toString('utf8'))
        })
        if (context === 'missing')
          expect(authorization).not.toHaveProperty('capabilityProjection')
        else
          expect(authorization.capabilityProjection).toEqual({
            contractVersion: '1',
            availableFeatures: context === 'enabled' ? [...features] : []
          })
      }
    }
  )

  it('keeps both flags discoverable when a duplicate Firebase lookup would take 400 ms', async () => {
    vi.useFakeTimers()
    const targeting = {
      key: 'alice',
      firstName: 'Private Alice',
      email: 'private@synthetic.example'
    }
    const allFlagsState = vi.fn(async () => ({
      valid: true,
      toJSON: () => ({ aiChatEditor: true, websiteMode: true })
    }))
    vi.mocked(createLaunchDarklyClient).mockReturnValue(
      Object.assign(new EventEmitter(), {
        initialized: () => true,
        allFlagsState,
        close: vi.fn()
      }) as unknown as ReturnType<typeof createLaunchDarklyClient>
    )
    let lookupDelayMs = 0
    vi.mocked(auth.getUser)
      .mockClear()
      .mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, lookupDelayMs))
        return { uid: 'alice' } as Awaited<ReturnType<typeof auth.getUser>>
      })
    const flags = createAuthoringFeatures('controlled-key')
    const reads = authoringSession(flags.evaluate, undefined, 'edit', targeting)
    try {
      let credential: string | undefined
      for (const delayMs of [0, 400, 0]) {
        lookupDelayMs = delayMs
        if (credential)
          fetchMock.mockResolvedValueOnce(
            Response.json({ credential, targeting })
          )
        fetchMock.mockResolvedValueOnce(
          Response.json({ data: { contractVersion: '1', journeys: [] } })
        )
        const pending = reads.read(request)
        await vi.advanceTimersByTimeAsync(250)
        expect((await pending).availableFeatures).toEqual([
          'aiChatEditor',
          'websiteMode'
        ])
        const headers = fetchMock.mock.lastCall![1]!.headers as Record<
          string,
          string
        >
        credential = headers.Authorization.slice('MCP '.length)
      }
      expect(auth.getUser).not.toHaveBeenCalled()
      expect(allFlagsState).toHaveBeenCalledTimes(3)
      expect(allFlagsState).toHaveBeenLastCalledWith(targeting)
    } finally {
      await vi.runAllTimersAsync()
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('passes verified targeting to direct feature discovery', async () => {
    const targeting = { key: 'alice' }
    const evaluate = vi.fn<AuthoringFeatures['evaluate']>(async () => [
      'aiChatEditor',
      'websiteMode'
    ])
    expect(
      await authoringSession(evaluate, undefined, 'edit', targeting).features()
    ).toEqual(['aiChatEditor', 'websiteMode'])
    expect(evaluate).toHaveBeenCalledExactlyOnceWith('alice', targeting)
  })

  it('uses targeting only for its exchange and keeps it out of public output and gateway requests', async () => {
    const targeting = {
      key: 'alice',
      firstName: 'Private Alice',
      email: 'private@synthetic.example'
    }
    const evaluate = vi.fn<AuthoringFeatures['evaluate']>(async () => [
      'aiChatEditor',
      'websiteMode'
    ])
    const reads = authoringSession(evaluate, undefined, 'edit', targeting)
    const owner = { contractVersion: '1', journeys: [] }
    fetchMock.mockResolvedValueOnce(Response.json({ data: owner }))
    const first = await reads.read(request)
    expect(first.availableFeatures).toEqual(['aiChatEditor', 'websiteMode'])
    expect(evaluate).toHaveBeenNthCalledWith(1, 'alice', targeting)
    const gatewayHeaders = fetchMock.mock.calls[1][1]!.headers as Record<
      string,
      string
    >
    const credential = gatewayHeaders.Authorization.slice('MCP '.length)
    fetchMock.mockResolvedValueOnce(Response.json({ credential }))
    fetchMock.mockResolvedValueOnce(Response.json({ data: owner }))
    const second = await reads.read(request)
    expect(evaluate).toHaveBeenNthCalledWith(2, 'alice')
    fetchMock.mockResolvedValueOnce(Response.json({ permitId: randomUUID() }))
    fetchMock.mockResolvedValueOnce(Response.json({ permitId: randomUUID() }))
    await reads.authorizeOutput(Buffer.from(JSON.stringify(second)))
    const publicAndGateway = JSON.stringify([
      first,
      second,
      fetchMock.mock.calls,
      discoveryLog.mock.calls
    ])
    expect(publicAndGateway).not.toMatch(
      /Private Alice|private@synthetic|firstName|"targeting"/
    )
    expect(discoveryLog).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        event: 'mcp_discovery',
        requestId: expect.any(String),
        timestamp: expect.any(String),
        operation: 'journeys_list',
        identitySource: 'exchange',
        outcome: 'available'
      })
    )
    expect(discoveryLog).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ identitySource: 'firebase_fallback' })
    )
  })

  it.each([
    null,
    {},
    { key: 'bob' },
    { key: 'alice', disabled: true },
    { key: 'alice', email: 42 }
  ])(
    'fails closed for invalid or mismatched exchange targeting %j',
    async (targeting) => {
      const evaluate = vi.fn<AuthoringFeatures['evaluate']>(async () => [
        'aiChatEditor'
      ])
      expect(
        await authoringSession(
          evaluate,
          undefined,
          'edit',
          targeting
        ).features()
      ).toEqual([])
      expect(evaluate).not.toHaveBeenCalled()
      expect(discoveryLog).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'identity_mismatch' })
      )
      expect(JSON.stringify(discoveryLog.mock.calls)).not.toMatch(
        /alice|bob|"key"|"email"/
      )
    }
  )

  it('does not advertise tracking commands to a View only connection with a targeted actor', async () => {
    const evaluate = vi.fn<AuthoringFeatures['evaluate']>(async () => [
      'editJourneyTrackingMetrics'
    ])
    expect(
      await authoringSession(evaluate, undefined, 'view').features()
    ).toEqual([])
    expect(evaluate).not.toHaveBeenCalled()
  })

  it.each([
    { snapshotDelayMs: 100, identitySource: 'firebase_fallback' },
    { snapshotDelayMs: 400, identitySource: 'firebase_fallback' },
    { snapshotDelayMs: 100, identitySource: 'exchange' },
    { snapshotDelayMs: 400, identitySource: 'exchange' }
  ])(
    'restores commands and tool features after a $snapshotDelayMs ms snapshot delay with $identitySource targeting',
    async ({ snapshotDelayMs, identitySource }) => {
      vi.useFakeTimers()
      let interrupt!: () => void
      let sdkCount = 0
      let enabled = true
      const logger = { info: vi.fn() }
      vi.mocked(auth.getUser)
        .mockClear()
        .mockResolvedValue({ uid: 'alice' } as Awaited<
          ReturnType<typeof auth.getUser>
        >)
      const targeting =
        identitySource === 'exchange'
          ? {
              key: 'alice',
              email: 'private-targeting-sentinel@synthetic.example'
            }
          : undefined
      vi.mocked(createLaunchDarklyClient).mockImplementation(
        (_key, options) => {
          const replacement = sdkCount++ > 0
          interrupt = () =>
            options!.logger!.warn('private-provider-warning-sentinel')
          const events = new EventEmitter()
          let snapshotReady = !replacement
          if (replacement) {
            setTimeout(() => {
              snapshotReady = true
              events.emit('ready')
            }, snapshotDelayMs)
          }
          return {
            initialized: () => snapshotReady,
            allFlagsState: async () => ({
              valid: true,
              toJSON: () => ({ aiChatEditor: enabled, websiteMode: enabled })
            }),
            close: vi.fn(),
            on: events.on.bind(events),
            removeListener: events.removeListener.bind(events)
          } as unknown as ReturnType<typeof createLaunchDarklyClient>
        }
      )
      const flags = createAuthoringFeatures('private-sdk-key-sentinel', logger)
      const { reads, credential } = authoringFixture(
        flags.evaluate,
        undefined,
        'edit',
        targeting,
        logger
      )
      const owner = {
        contractVersion: '1',
        commands: ['card_chat_set', 'card_slug_set', 'typography_set'],
        content: 'private-content-sentinel'
      }
      fetchMock
        .mockReset()
        .mockImplementation(async (url) =>
          url === 'http://127.0.0.1:4002/internal/reads/exchange'
            ? Response.json({ credential, targeting })
            : Response.json({ data: owner })
        )
      const journey = {
        tool: 'journey_read' as const,
        input: { journeyId: 'journey', view: 'settings' as const }
      }
      try {
        expect((await reads.read(journey)).commands).toEqual(owner.commands)
        expect(await reads.features()).toEqual(['aiChatEditor', 'websiteMode'])
        interrupt()
        const recovering = reads.read(journey)
        await vi.advanceTimersByTimeAsync(Math.min(snapshotDelayMs, 250))
        const during = await recovering
        expect(during.content).toBe(owner.content)
        expect(during.commands).toEqual(
          snapshotDelayMs > 250 ? ['typography_set'] : owner.commands
        )
        if (snapshotDelayMs > 250) {
          expect(logger.info).toHaveBeenCalledWith(
            expect.objectContaining({
              event: 'mcp_discovery',
              identitySource,
              operation: 'journey_read',
              outcome: 'deadline',
              durationMs: 250,
              timeoutMs: 250
            })
          )
          await vi.advanceTimersByTimeAsync(snapshotDelayMs - 250)
          expect(during.commands).toEqual(['typography_set'])
        }
        expect((await reads.read(journey)).commands).toEqual(owner.commands)
        expect(await reads.features()).toEqual(['aiChatEditor', 'websiteMode'])
        enabled = false
        expect((await reads.read(journey)).commands).toEqual(['typography_set'])
        expect(await reads.features()).toEqual([])
        expect(sdkCount).toBe(2)
        if (targeting) expect(auth.getUser).not.toHaveBeenCalled()
        else expect(auth.getUser).toHaveBeenCalledWith('alice')
        expect(JSON.stringify(logger.info.mock.calls)).not.toContain('sentinel')
      } finally {
        await flags.close()
        vi.useRealTimers()
      }
    }
  )

  it.each(['journey_read', 'journey_history', 'journeys_list'] as const)(
    'bounds optional capabilities for %s and discards late approvals',
    async (tool) => {
      vi.useFakeTimers()
      const evaluation =
        deferred<Awaited<ReturnType<AuthoringFeatures['evaluate']>>>()
      const evaluate = vi.fn(() => evaluation.promise)
      const reads = authoringSession(evaluate)
      const request =
        tool === 'journeys_list'
          ? { tool, input: { limit: 20 } }
          : tool === 'journey_history'
            ? { tool, input: { journeyId: 'journey' } }
            : {
                tool,
                input: { journeyId: 'journey', view: 'settings' as const }
              }
      const owner =
        tool === 'journey_history'
          ? {
              contractVersion: '1',
              kind: 'journey_history',
              journeyId: 'journey',
              revision: '1',
              entries: [],
              undoEntryId: null,
              redoEntryId: null
            }
          : {
              contractVersion: '1',
              commands: ['tracking_set', 'typography_set'],
              content: 'private-synthetic-data'
            }
      fetchMock.mockResolvedValueOnce(Response.json({ data: owner }))
      try {
        const pending = reads.read(request)
        await vi.advanceTimersByTimeAsync(250)
        const projected = await pending
        expect(evaluate).toHaveBeenCalledExactlyOnceWith('alice')
        expect(projected.availableFeatures).toEqual([])
        if (tool !== 'journey_history') {
          expect(projected.content).toBe(owner.content)
          expect(projected.commands).toEqual(['typography_set'])
        }
        evaluation.resolve(['editJourneyTrackingMetrics'])
        await vi.advanceTimersByTimeAsync(0)
        expect(projected.availableFeatures).toEqual([])
        fetchMock.mockResolvedValueOnce(
          Response.json(
            { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
            { status: 403 }
          )
        )
        const body = Buffer.from(JSON.stringify(projected))
        await expect(reads.authorizeOutput(body)).rejects.toThrow(
          'ACCESS_DENIED_OR_NOT_FOUND'
        )
        expect(
          JSON.parse(fetchMock.mock.calls[2][1]?.body as string)
        ).toMatchObject({
          dataHash: fingerprint(owner),
          outputHash: fingerprint(body.toString('utf8')),
          capabilityProjection: { contractVersion: '1', availableFeatures: [] }
        })
      } finally {
        evaluation.resolve([])
        vi.useRealTimers()
      }
    }
  )

  it('skips optional evaluation when the remaining request budget belongs to output authorization', async () => {
    const evaluate = vi.fn<AuthoringFeatures['evaluate']>()
    const logger = { info: vi.fn() }
    const reads = authoringSession(
      evaluate,
      Date.now() + 15000,
      'edit',
      undefined,
      logger
    )
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: { contractVersion: '1', journeys: [] } })
    )
    const page = await reads.read(request)
    expect(page.availableFeatures).toEqual([])
    expect(evaluate).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'mcp_discovery',
        outcome: 'budget_exhausted',
        timeoutMs: 0
      })
    )
  })

  it('uses only the remaining discovery budget and preserves the final authorization window', async () => {
    vi.useFakeTimers()
    const evaluation =
      deferred<Awaited<ReturnType<AuthoringFeatures['evaluate']>>>()
    const logger = { info: vi.fn() }
    const reads = authoringSession(
      () => evaluation.promise,
      Date.now() + 15050,
      'edit',
      undefined,
      logger
    )
    try {
      const pending = reads.features()
      await vi.advanceTimersByTimeAsync(50)
      expect(await pending).toEqual([])
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'mcp_discovery',
          outcome: 'deadline',
          durationMs: 50,
          timeoutMs: 50
        })
      )
    } finally {
      evaluation.resolve([])
      vi.useRealTimers()
    }
  })

  it('removes gated capabilities when an evaluator rejects', async () => {
    const reads = authoringSession(async () => {
      throw new Error('Controlled targeting failure')
    })
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: { contractVersion: '1', journeys: [] } })
    )
    expect((await reads.read(request)).availableFeatures).toEqual([])
  })

  it('bounds discovery and handles an evaluator rejection after timeout', async () => {
    vi.useFakeTimers()
    const evaluation =
      deferred<Awaited<ReturnType<AuthoringFeatures['evaluate']>>>()
    const reads = authoringSession(() => evaluation.promise)
    try {
      const pending = reads.features()
      await vi.advanceTimersByTimeAsync(250)
      expect(await pending).toEqual([])
      expect(discoveryLog).toHaveBeenCalledWith({
        event: 'mcp_discovery',
        requestId: expect.any(String),
        timestamp: expect.any(String),
        operation: 'journeys_list',
        identitySource: 'firebase_fallback',
        outcome: 'deadline',
        durationMs: 250,
        timeoutMs: 250
      })
      evaluation.reject(new Error('Controlled late provider failure'))
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      evaluation.resolve([])
      vi.useRealTimers()
    }
  })

  it('binds capability projection and wire output while preserving the owner data hash and final denial', async () => {
    const reads = authoringSession()
    const request = {
      tool: 'journey_read' as const,
      input: { journeyId: 'journey', view: 'settings' as const }
    }
    const owner = {
      contractVersion: '1',
      commands: ['tracking_set', 'typography_set'],
      allowedOperations: ['journey_read', 'journey_edit'],
      content: 'private-synthetic-data'
    }
    fetchMock.mockResolvedValueOnce(Response.json({ data: owner }))
    const projected = await reads.read(request)
    expect(projected.commands).toEqual(['typography_set'])
    expect(owner.commands).toContain('tracking_set')
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' }, { status: 403 })
    )
    const body = Buffer.from(JSON.stringify(projected))
    await expect(reads.authorizeOutput(body)).rejects.toThrow(
      'ACCESS_DENIED_OR_NOT_FOUND'
    )
    expect(
      JSON.parse(fetchMock.mock.calls[2][1]?.body as string)
    ).toMatchObject({
      dataHash: fingerprint(owner),
      outputHash: fingerprint(body.toString('utf8')),
      capabilityProjection: { contractVersion: '1', availableFeatures: [] }
    })
  })

  it('does not send a write to a gateway or owner that rejects the version probe', async () => {
    const reads = authoringSession()
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' }, { status: 403 })
    )
    await expect(
      reads.read({
        tool: 'journey_edit',
        input: {
          journeyId: 'journey',
          expectedRevision: '1',
          idempotencyKey: randomUUID(),
          commands: [
            { type: 'typography_set', blockId: 'heading', content: 'new' }
          ]
        }
      })
    ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string).stage).toBe(
      'authoring'
    )
  })

  it('binds output acceptance to the complete versioned page and response', async () => {
    const data = { contractVersion: resultContractVersion, journeys: [] }
    fetchMock.mockResolvedValueOnce(Response.json({ data }))
    const reads = session()
    const projected = await reads.read(request)
    expect(projected).toEqual({ ...data, availableFeatures: [] })
    fetchMock.mockResolvedValueOnce(
      Response.json({ permitId: '6a8ced4d-22fd-433b-824f-d56510717135' })
    )
    const body = Buffer.from(JSON.stringify({ structuredContent: projected }))
    await reads.authorizeOutput(body)
    expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({
      request,
      stage: 'output',
      dataHash: fingerprint(data),
      outputHash: fingerprint(body.toString('utf8'))
    })
  })

  it('carries the original informational Media snapshot alongside its complete output hash', async () => {
    const availability = unavailableMedia('unavailable')
    const data = {
      contractVersion: resultContractVersion,
      journeys: [],
      mediaAvailability: availability
    }
    fetchMock.mockResolvedValueOnce(Response.json({ data }))
    const reads = session()
    await reads.read(request)
    fetchMock.mockResolvedValueOnce(
      Response.json({ permitId: '6a8ced4d-22fd-433b-824f-d56510717135' })
    )
    const body = Buffer.from(JSON.stringify({ structuredContent: data }))
    await reads.authorizeOutput(body)
    expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({
      request,
      stage: 'output',
      dataHash: fingerprint(data),
      outputHash: fingerprint(body.toString('utf8')),
      mediaAvailability: availability
    })
  })

  it.each([
    'owner failure',
    'invalid envelope',
    'invalid receipt',
    'oversized response',
    'output failure',
    'success'
  ] as const)(
    'records safe redo stages and the known revision after %s',
    async (outcome) => {
      const request: ReadRequest = {
        tool: 'journey_redo',
        input: {
          journeyId: 'private-journey-sentinel',
          expectedRevision: '8',
          idempotencyKey: randomUUID(),
          entryId: randomUUID()
        }
      }
      const receipt = {
        contractVersion: '1',
        kind: 'historical_receipt',
        operationId: randomUUID(),
        journeyId: request.input.journeyId,
        committedRevision: '9',
        adminLink: 'https://admin.example/private-journey-sentinel',
        status: 'committed',
        completedAt: '2026-12-28T00:00:00.000Z',
        historyId: request.input.entryId,
        historyAction: 'redo',
        changedFields: [],
        idMap: {},
        effectIds: [],
        warnings: []
      }
      const info = vi.fn()
      const reads = session({ info })
      if (outcome === 'owner failure') {
        fetchMock.mockRejectedValueOnce(
          new Error('private-dependency-sentinel')
        )
        await expect(reads.read(request)).rejects.toThrow()
      } else if (
        outcome === 'invalid envelope' ||
        outcome === 'invalid receipt' ||
        outcome === 'oversized response'
      ) {
        fetchMock.mockResolvedValueOnce(
          Response.json(
            outcome === 'invalid envelope'
              ? { privateContent: 'private-envelope-sentinel' }
              : {
                  data: {
                    ...receipt,
                    ...(outcome === 'invalid receipt'
                      ? { status: 'private-status-sentinel' }
                      : {
                          padding: 'private-padding-sentinel'.padEnd(
                            maxStructuredResultBytes,
                            'x'
                          )
                        })
                  }
                }
          )
        )
        await expect(reads.read(request)).rejects.toThrow(
          outcome === 'oversized response' ? 'LIMIT_EXCEEDED' : undefined
        )
        expect(fetchMock).toHaveBeenCalledTimes(2)
      } else {
        fetchMock.mockResolvedValueOnce(Response.json({ data: receipt }))
        expect(await reads.read(request)).toEqual(receipt)
        const wire = Buffer.from(JSON.stringify({ structuredContent: receipt }))
        if (outcome === 'output failure') {
          fetchMock.mockRejectedValueOnce(
            new Error('private-dependency-sentinel')
          )
          await expect(reads.authorizeOutput(wire)).rejects.toThrow()
        } else {
          fetchMock.mockResolvedValueOnce(
            Response.json({ permitId: randomUUID() })
          )
          expect(await reads.authorizeOutput(wire)).toEqual(wire)
        }
      }
      const observation = {
        event: 'mcp_content_write',
        executorId: '0b276608-2afd-4d72-8567-09c90e7433dc',
        operation: 'journey_redo',
        expectedRevision: '8'
      }
      expect(info.mock.calls.map(([entry]) => entry)).toEqual([
        { ...observation, stage: 'owner', outcome: 'started' },
        ...([
          'owner failure',
          'invalid envelope',
          'invalid receipt',
          'oversized response'
        ].includes(outcome)
          ? [{ ...observation, stage: 'owner', outcome: 'unconfirmed' }]
          : [
              {
                ...observation,
                stage: 'owner',
                outcome: 'receipt_received',
                committedRevision: '9'
              },
              {
                ...observation,
                stage: 'output',
                outcome: 'started',
                committedRevision: '9'
              },
              {
                ...observation,
                stage: 'output',
                outcome: outcome === 'output failure' ? 'withheld' : 'released',
                committedRevision: '9'
              }
            ])
      ])
      expect(JSON.stringify(info.mock.calls)).not.toMatch(
        /private-|signed|credential|entryId|idempotencyKey|adminLink/
      )
    }
  )

  it.each(
    (['journey_edit', 'journey_undo', 'journey_redo'] as const).flatMap(
      (tool) =>
        (['closed', 'deadline'] as const).flatMap((interruption) =>
          (['receipt', 'rejection'] as const).map((result) => ({
            tool,
            interruption,
            result
          }))
        )
    )
  )(
    'records the owner $tool $result after $interruption without releasing output',
    async ({ tool, interruption, result }) => {
      const input = {
        journeyId: 'private-journey-sentinel',
        expectedRevision: '8',
        idempotencyKey: randomUUID()
      }
      const request: ReadRequest =
        tool === 'journey_edit'
          ? {
              tool,
              input: {
                ...input,
                commands: [
                  {
                    type: 'typography_set',
                    blockId: 'private-block-sentinel',
                    content: 'private-request-body-sentinel'
                  }
                ]
              }
            }
          : { tool, input: { ...input, entryId: randomUUID() } }
      const receipt = {
        contractVersion: '1',
        kind: 'historical_receipt',
        operationId: randomUUID(),
        journeyId: input.journeyId,
        committedRevision: '9',
        adminLink: 'https://admin.example/private-journey-sentinel',
        status: 'committed',
        completedAt: '2026-12-28T00:00:00.000Z',
        historyId: randomUUID(),
        changedFields: [],
        idMap: {},
        effectIds: [],
        warnings: ['private-provider-sentinel']
      }
      const started = deferred<void>()
      const owner = deferred<Response>()
      fetchMock.mockImplementationOnce(() => {
        started.resolve()
        return owner.promise
      })
      const info = vi.fn()
      const reads = session({ info })
      const reading = reads.read(request)
      const expectedError =
        interruption === 'closed'
          ? 'Sender closed'
          : 'Request deadline exceeded'
      const rejected = expect(reading).rejects.toThrow(expectedError)
      await started.promise
      const clock = vi.spyOn(Date, 'now')
      try {
        if (interruption === 'closed') {
          fetchMock.mockResolvedValueOnce(Response.json({ fenced: true }))
          await reads.settleOutput()
        } else {
          clock.mockReturnValue(Date.now() + config().requestDeadlineMs)
        }
        owner.resolve(
          Response.json({
            data:
              result === 'receipt'
                ? receipt
                : {
                    contractVersion: '1',
                    kind: 'operation_failure',
                    code: 'REVISION_CONFLICT'
                  }
          })
        )
        await rejected
        await expect(
          reads.authorizeOutput(Buffer.from(JSON.stringify(receipt)))
        ).rejects.toThrow(expectedError)
        expect(fetchMock).toHaveBeenCalledTimes(
          interruption === 'closed' ? 3 : 2
        )
      } finally {
        clock.mockRestore()
      }
      const observation = {
        event: 'mcp_content_write',
        executorId: '0b276608-2afd-4d72-8567-09c90e7433dc',
        operation: tool,
        expectedRevision: '8'
      }
      expect(info.mock.calls.map(([entry]) => entry)).toEqual([
        { ...observation, stage: 'owner', outcome: 'started' },
        {
          ...observation,
          stage: 'owner',
          outcome: result === 'receipt' ? 'receipt_received' : 'rejected',
          ...(result === 'receipt' ? { committedRevision: '9' } : {})
        },
        {
          ...observation,
          stage: 'output',
          outcome: 'withheld',
          ...(result === 'receipt' ? { committedRevision: '9' } : {})
        }
      ])
      expect(JSON.stringify(info.mock.calls)).not.toMatch(
        /private-|signed|credential|entryId|idempotencyKey|adminLink|controlled-token|controlled-exchange-secret/
      )
    }
  )

  it('validates saved result structure before authorizing historical receipt output', async () => {
    const edit = {
      tool: 'journey_edit' as const,
      input: {
        journeyId: 'journey',
        expectedRevision: '4',
        idempotencyKey: '53e8ac4b-facd-4597-a300-a100b787ba09',
        commands: [
          {
            type: 'typography_set' as const,
            blockId: 'heading',
            content: 'new'
          }
        ]
      }
    }
    const receipt = {
      contractVersion: resultContractVersion,
      operationId: edit.input.idempotencyKey,
      journeyId: 'journey',
      committedRevision: '5',
      kind: 'historical_receipt',
      adminLink: 'https://admin.example/journeys/journey',
      status: 'committed',
      completedAt: '2026-11-17T00:00:00.000Z',
      historyId: null,
      changedFields: [{ blockId: 'heading', fields: ['content'] }],
      idMap: {},
      effectIds: [],
      warnings: []
    }
    fetchMock.mockResolvedValueOnce(Response.json({ data: receipt }))
    const saved = session()
    expect(await saved.read(edit)).toEqual(receipt)
    fetchMock.mockResolvedValueOnce(
      Response.json({ permitId: '6a8ced4d-22fd-433b-824f-d56510717135' })
    )
    await saved.authorizeOutput(Buffer.from(JSON.stringify(receipt)))
    expect(
      JSON.parse(fetchMock.mock.calls[2][1]?.body as string)
    ).toMatchObject({
      request: edit,
      dataHash: fingerprint(receipt),
      stage: 'output'
    })
    fetchMock.mockResolvedValueOnce(Response.json({ credential: 'signed' }))
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: { ...receipt, host: 'private-host-sentinel' } })
    )
    const invalid = session()
    await expect(invalid.read(edit)).rejects.toThrow()
    await invalid.authorizeOutput(Buffer.from('{}'))
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('delivers the same media receipt after an exact retry and reauthorizes each output', async () => {
    const edit: ReadRequest = {
      tool: 'journey_edit',
      input: {
        journeyId: 'journey',
        expectedRevision: '4',
        idempotencyKey: randomUUID(),
        commands: [
          {
            type: 'image_set',
            block: { id: 'destination-image' },
            source: { source: 'history', blockId: 'source-image' }
          },
          { type: 'image_source_clear', block: { id: 'source-image' } }
        ]
      }
    }
    const receipt = {
      contractVersion: resultContractVersion,
      operationId: randomUUID(),
      journeyId: 'journey',
      committedRevision: '6',
      kind: 'historical_receipt',
      adminLink: 'https://admin.example/journeys/journey',
      status: 'committed',
      completedAt: '2026-12-20T00:00:00.000Z',
      historyId: randomUUID(),
      changedFields: [
        { blockId: 'destination-image', fields: ['src'] },
        { blockId: 'source-image', fields: ['src'] }
      ],
      idMap: {},
      effectIds: [randomUUID()],
      warnings: []
    }
    const wire = Buffer.from(JSON.stringify({ structuredContent: receipt }))
    for (const attempt of ['initial', 'retry', 'revoked']) {
      if (attempt !== 'initial')
        fetchMock.mockResolvedValueOnce(Response.json({ credential: 'signed' }))
      fetchMock.mockResolvedValueOnce(Response.json({ data: receipt }))
      const reads = session()
      expect(await reads.read(edit)).toEqual(receipt)
      fetchMock.mockResolvedValueOnce(
        attempt === 'revoked'
          ? Response.json(
              { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
              { status: 403 }
            )
          : Response.json({ permitId: randomUUID() })
      )
      if (attempt === 'revoked')
        await expect(reads.authorizeOutput(wire)).rejects.toThrow()
      else expect(await reads.authorizeOutput(wire)).toEqual(wire)
      expect(
        JSON.parse(fetchMock.mock.calls.at(-1)![1]?.body as string)
      ).toEqual({
        request: edit,
        dataHash: fingerprint(receipt),
        stage: 'output',
        outputHash: fingerprint(wire.toString('utf8'))
      })
    }
  })

  it('counts historical errors as protected output requiring a fresh permit', async () => {
    const request = {
      tool: 'journey_operation_get' as const,
      input: {
        journeyId: 'journey',
        idempotencyKey: '53e8ac4b-facd-4597-a300-a100b787ba09'
      }
    }
    const failure = {
      contractVersion: '1',
      kind: 'operation_failure',
      code: 'RESULT_EXPIRED'
    }
    fetchMock.mockResolvedValueOnce(Response.json({ data: failure }))
    const reads = session()
    expect(await reads.read(request)).toEqual(failure)
    fetchMock.mockResolvedValueOnce(
      Response.json({ permitId: '6a8ced4d-22fd-433b-824f-d56510717135' })
    )
    await reads.authorizeOutput(Buffer.from(JSON.stringify(failure)))
    expect(
      JSON.parse(fetchMock.mock.calls[2][1]?.body as string)
    ).toMatchObject({
      request,
      dataHash: fingerprint(failure),
      stage: 'output'
    })
  })

  it.each(
    [
      ...['REVISION_CONFLICT', 'LIMIT_EXCEEDED', 'IDEMPOTENCY_KEY_REUSED'].map(
        (code) => ({ code, tool: 'journey_media_start' as const })
      ),
      { code: 'IDEMPOTENCY_KEY_REUSED', tool: 'journey_media_cancel' as const }
    ].flatMap(({ code, tool }) =>
      ['json', 'sse'].flatMap((format) =>
        ['allowed', 'revoked'].map((access) => ({ code, tool, format, access }))
      )
    )
  )(
    'counts $tool failure $code as protected $format output with $access access',
    async ({ code, tool, format, access }) => {
      const request: ReadRequest =
        tool === 'journey_media_cancel'
          ? {
              tool,
              input: {
                journeyId: 'journey',
                jobId: randomUUID(),
                idempotencyKey: 'conflict'
              }
            }
          : {
              tool,
              input: {
                journeyId: 'journey',
                kind: 'image_generation',
                idempotencyKey: 'conflict',
                prompt: 'A synthetic landscape'
              }
            }
      const failure = { contractVersion: '1', kind: 'read_failure', code }
      fetchMock.mockResolvedValueOnce(Response.json({ data: failure }))
      const reads = session()
      expect(await reads.read(request)).toEqual(failure)
      fetchMock.mockResolvedValueOnce(
        access === 'allowed'
          ? Response.json({ permitId: '6a8ced4d-22fd-433b-824f-d56510717135' })
          : Response.json(
              { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
              { status: 403 }
            )
      )
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        result: { isError: true, structuredContent: failure }
      })
      const buffer = Buffer.from(
        format === 'json' ? payload : `event: message\ndata: ${payload}\n\n`
      )
      const output = reads.authorizeOutput(
        buffer,
        format === 'json' ? 'application/json' : 'text/event-stream'
      )
      if (access === 'allowed') await expect(output).resolves.toBeDefined()
      else await expect(output).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(
        JSON.parse(fetchMock.mock.calls[2][1]?.body as string)
      ).toMatchObject({
        request,
        dataHash: fingerprint(failure),
        stage: 'output'
      })
      expect(fetchMock).toHaveBeenCalledTimes(3)
    }
  )

  it.each([undefined, '2', 1])(
    'rejects an absent or unsupported owner result version %s',
    async (contractVersion) => {
      fetchMock.mockResolvedValueOnce(
        Response.json({ data: { contractVersion, journeys: [] } })
      )
      const reads = session()
      await expect(reads.read(request)).rejects.toThrow()
      await reads.authorizeOutput(Buffer.from('{}'))
      expect(fetchMock).toHaveBeenCalledTimes(2)
    }
  )

  it('avoids metadata-only fences but closes every attempted exchange including failed authentication', async () => {
    const reads = session()
    await reads.authorizeOutput(Buffer.from('{}'))
    await reads.settleOutput()
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(Response.json({}, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ fenced: true }))
    const denied = session()
    await expect(denied.read(request)).rejects.toThrow()
    await denied.settleOutput()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe(
      'http://127.0.0.1:4002/internal/reads/fence'
    )
  })

  it('prevents a buffered response from beginning output authorization after closure', async () => {
    const data = { contractVersion: resultContractVersion, journeys: [] }
    fetchMock.mockResolvedValueOnce(Response.json({ data }))
    const reads = session()
    await reads.read(request)
    fetchMock.mockResolvedValueOnce(Response.json({ fenced: true }))
    await reads.settleOutput()
    await expect(reads.authorizeOutput(Buffer.from('{}'))).rejects.toThrow(
      'Sender closed'
    )
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('fences cancellation while credential exchange is still unresolved', async () => {
    let resolveExchange!: (response: Response) => void
    fetchMock.mockReset().mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveExchange = resolve
        })
    )
    const reads = session()
    const reading = reads.read(request)
    const rejected = expect(reading).rejects.toThrow('Sender closed')
    fetchMock.mockResolvedValueOnce(Response.json({ fenced: true }))
    await reads.settleOutput()
    resolveExchange(Response.json({ credential: 'signed' }))
    await rejected
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({
      executorId: '0b276608-2afd-4d72-8567-09c90e7433dc',
      executor: 'mcp'
    })
  })

  it('fences cancellation before an owning response without releasing buffered details', async () => {
    let resolveOwner!: (response: Response) => void
    let ownerStarted!: () => void
    const started = new Promise<void>((resolve) => {
      ownerStarted = resolve
    })
    fetchMock.mockImplementationOnce(() => {
      ownerStarted()
      return new Promise<Response>((resolve) => {
        resolveOwner = resolve
      })
    })
    const reads = session()
    const reading = reads.read(request)
    const rejected = expect(reading).rejects.toThrow('Sender closed')
    await started
    fetchMock.mockResolvedValueOnce(Response.json({ fenced: true }))
    await reads.settleOutput()
    resolveOwner(
      Response.json({
        data: { contractVersion: '1', privateContent: 'must-not-release' }
      })
    )
    await rejected
    await expect(reads.authorizeOutput(Buffer.from('private'))).rejects.toThrow(
      'Sender closed'
    )
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('accepts exactly 512 KiB of structured data with its bounded response envelope', async () => {
    const data = {
      contractVersion: resultContractVersion,
      journeys: [],
      padding: ''
    }
    data.padding = 'x'.repeat(
      maxStructuredResultBytes - Buffer.byteLength(JSON.stringify(data))
    )
    expect(Buffer.byteLength(JSON.stringify({ data }))).toBeGreaterThan(
      maxStructuredResultBytes
    )
    fetchMock.mockResolvedValueOnce(Response.json({ data }))
    expect(await session().read(request)).toEqual(data)
    fetchMock.mockResolvedValueOnce(Response.json({ credential: 'signed' }))
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: { ...data, padding: data.padding + 'x' } })
    )
    const oversized = session()
    await expect(oversized.read(request)).rejects.toThrow('LIMIT_EXCEEDED')
    await oversized.authorizeOutput(Buffer.from('{}'))
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('reports the exact sender fence when closure races a lost output acceptance response', async () => {
    const data = { contractVersion: resultContractVersion, journeys: [] }
    fetchMock.mockResolvedValueOnce(Response.json({ data }))
    const reads = session()
    await reads.read(request)
    let rejectOutput!: (error: Error) => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((_resolve, reject) => {
          rejectOutput = reject
        })
    )
    const releasing = reads.authorizeOutput(Buffer.from('{}'))
    const failed = expect(releasing).rejects.toThrow('lost response')
    fetchMock.mockResolvedValueOnce(Response.json({ fenced: true }))
    await reads.settleOutput()
    expect(fetchMock.mock.calls[3][0]).toBe(
      'http://127.0.0.1:4002/internal/reads/fence'
    )
    expect(JSON.parse(fetchMock.mock.calls[3][1]?.body as string)).toEqual({
      executorId: '0b276608-2afd-4d72-8567-09c90e7433dc',
      executor: 'mcp'
    })
    rejectOutput(new Error('lost response'))
    await failed
  })
})
