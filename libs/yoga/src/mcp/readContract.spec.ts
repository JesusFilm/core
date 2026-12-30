import { generateKeyPairSync, randomUUID } from 'node:crypto'

import { configuredMedia, unavailableMedia } from './mediaAvailabilityContract'
import { MediaStatusValidationError } from './mediaJobContract'
import {
  assertRequestInputSize,
  boundedJson,
  maxToolInputBytes,
  maxTransportBytes,
  readRequest,
  readTransportRequest,
  signEnvelope,
  verifyEnvelope,
  verifyReadCredential
} from './readContract'

describe('restricted journey read credentials', () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privateKey = keys.privateKey.export({ format: 'jwk' })
  const publicKey = keys.publicKey.export({ format: 'jwk' })

  it('limits read-only job observation to generation admission and cancellation', () => {
    const requests = [
      { tool: 'journeys_list', input: {} },
      {
        tool: 'journey_media_status',
        input: { journeyId: 'journey', jobId: randomUUID() }
      },
      {
        tool: 'journey_media_start',
        input: {
          journeyId: 'journey',
          kind: 'image_generation',
          prompt: 'Synthetic generation',
          idempotencyKey: 'generate'
        }
      },
      {
        tool: 'journey_media_cancel',
        input: {
          journeyId: 'journey',
          jobId: randomUUID(),
          idempotencyKey: 'cancel'
        }
      },
      {
        tool: 'journey_media_start',
        input: {
          journeyId: 'journey',
          idempotencyKey: 'upload',
          kind: 'image_upload',
          file: {
            name: 'one.png',
            mime: 'image/png',
            size: 100,
            sha256: 'a'.repeat(64)
          }
        }
      }
    ]
    for (const request of requests) {
      expect(readRequest.safeParse(request).success).toBe(true)
      expect(
        readTransportRequest.safeParse({
          request,
          stage: 'read',
          observeMediaJob: true
        }).success
      ).toBe(
        (request.tool === 'journey_media_start' &&
          request.input.kind === 'image_generation') ||
          request.tool === 'journey_media_cancel'
      )
      expect(
        readTransportRequest.safeParse({
          request,
          stage: 'output',
          observeMediaJob: true,
          dataHash: 'a'.repeat(64),
          outputHash: 'b'.repeat(64)
        }).success
      ).toBe(false)
      expect(
        readRequest.safeParse({ ...request, observeMediaJob: true }).success
      ).toBe(false)
    }
  })

  it.each(['read', 'output'] as const)(
    'permits withholding Media only on internal history %s transport',
    (stage) => {
      const body = {
        stage,
        withholdHistoryMedia: true,
        ...(stage === 'output'
          ? { dataHash: 'a'.repeat(64), outputHash: 'b'.repeat(64) }
          : {})
      }
      const history = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      expect(readTransportRequest.parse({ ...body, request: history })).toEqual(
        {
          ...body,
          request: history
        }
      )
      for (const request of [
        { tool: 'journeys_list', input: {} },
        {
          tool: 'journey_edit',
          input: {
            journeyId: 'journey',
            expectedRevision: '1',
            idempotencyKey: randomUUID(),
            commands: [
              { type: 'typography_set', blockId: 'text', content: 'New' }
            ]
          }
        },
        {
          tool: 'journey_undo',
          input: {
            journeyId: 'journey',
            expectedRevision: '1',
            idempotencyKey: randomUUID(),
            entryId: randomUUID()
          }
        }
      ]) {
        expect(readRequest.safeParse(request).success).toBe(true)
        expect(
          readTransportRequest.safeParse({ ...body, request }).success
        ).toBe(false)
      }
      expect(
        readRequest.safeParse({ ...history, withholdHistoryMedia: true })
          .success
      ).toBe(false)
    }
  )

  it('binds a signed credential to its purpose, audience and environment', () => {
    const token = signEnvelope(
      {
        purpose: 'gateway-dynamic-read-v1',
        issuer: 'issuer',
        audience: 'gateway',
        environment: 'local',
        expiresAt: Date.now() + 60000,
        subject: 'alice'
      },
      privateKey
    )
    const binding = {
      purpose: 'gateway-dynamic-read-v1',
      issuer: 'issuer',
      audience: 'gateway',
      environment: 'local'
    }
    expect(verifyEnvelope(token, publicKey, binding)).toMatchObject({
      subject: 'alice'
    })
    for (const mismatch of [
      { purpose: 'permit' },
      { issuer: 'other' },
      { audience: 'owner' },
      { environment: 'stage' }
    ]) {
      expect(() =>
        verifyEnvelope(token, publicKey, { ...binding, ...mismatch })
      ).toThrow()
    }
    expect(() =>
      verifyEnvelope(token.slice(0, -8) + 'forged', publicKey, binding)
    ).toThrow()
  })

  it('binds edit authority to a verified OAuth client and finite scope', () => {
    const claims = {
      purpose: 'gateway-dynamic-read-v1',
      issuer: 'issuer',
      audience: 'gateway',
      environment: 'local',
      expiresAt: Date.now() + 60000,
      consentExpiresAt: Date.now() + 86400000,
      consentHistoryGeneration: 0,
      executorId: randomUUID(),
      subject: 'alice',
      clientId: 'verified-client',
      connectionId: 'connection',
      grantVersion: 1,
      journeyIds: ['journey'],
      mode: 'edit',
      scope: 'journeys:edit',
      requestId: randomUUID(),
      requestHash: 'a'.repeat(64)
    }
    const trust = {
      issuer: 'issuer',
      audience: 'gateway',
      environment: 'local',
      publicKey
    }
    expect(
      verifyReadCredential(signEnvelope(claims, privateKey), trust)
    ).toMatchObject({ clientId: 'verified-client', scope: 'journeys:edit' })
    expect(() =>
      verifyReadCredential(
        signEnvelope({ ...claims, clientId: undefined }, privateKey),
        trust
      )
    ).toThrow()
    expect(() =>
      verifyReadCredential(
        signEnvelope({ ...claims, scope: 'journeys:admin' }, privateKey),
        trust
      )
    ).toThrow()
  })

  it('bounds decoded tool input while allowing signed transport metadata', () => {
    const request = {
      tool: 'journey_edit' as const,
      input: {
        journeyId: 'journey',
        expectedRevision: '4',
        idempotencyKey: '53e8ac4b-facd-4597-a300-a100b787ba09',
        commands: [
          { type: 'typography_set' as const, blockId: 'heading', content: '' }
        ]
      }
    }
    const remaining =
      maxToolInputBytes - Buffer.byteLength(JSON.stringify(request.input))
    request.input.commands[0].content = 'x'.repeat(remaining)
    expect(() => assertRequestInputSize(request)).not.toThrow()
    const envelope = {
      request,
      stage: 'output',
      dataHash: 'a'.repeat(64),
      outputHash: 'b'.repeat(64)
    }
    expect(Buffer.byteLength(JSON.stringify(envelope))).toBeGreaterThan(
      maxToolInputBytes
    )
    expect(Buffer.byteLength(JSON.stringify(envelope))).toBeLessThan(
      maxTransportBytes
    )
    request.input.commands[0].content += 'é'
    expect(() => assertRequestInputSize(request)).toThrow('LIMIT_EXCEEDED')
  })

  it('rejects expired credentials, arbitrary identity and raw query inputs', () => {
    const binding = {
      purpose: 'gateway-dynamic-read-v1',
      issuer: 'issuer',
      audience: 'gateway',
      environment: 'local'
    }
    const token = signEnvelope(
      { ...binding, expiresAt: Date.now() - 1 },
      privateKey
    )
    expect(() => verifyEnvelope(token, publicKey, binding)).toThrow()
    expect(
      readRequest.safeParse({ tool: 'journeys_list', input: { userId: 'bob' } })
        .success
    ).toBe(false)
    expect(
      readRequest.safeParse({
        tool: 'journey_read',
        input: { journeyId: 'a', view: 'outline', query: '{ journey }' }
      }).success
    ).toBe(false)
  })
})

describe('media status validation transport', () => {
  const mediaStatusAvailability = configuredMedia({
    MCP_MEDIA_ENABLED: 'true',
    MCP_IMAGE_UPLOADS_ENABLED: 'true'
  })

  it.each([
    mediaStatusAvailability,
    unavailableMedia('disabled'),
    unavailableMedia('unavailable')
  ])(
    'preserves only validated status availability for $state media',
    async (availability) => {
      await expect(
        boundedJson(
          Response.json(
            {
              error: 'VALIDATION_FAILED',
              mediaStatusAvailability: availability,
              privateDetail: 'private-provider-secret'
            },
            { status: 403 }
          )
        )
      ).rejects.toMatchObject({
        message: 'VALIDATION_FAILED',
        mediaStatusAvailability: availability
      })
    }
  )

  it.each([
    { error: 'VALIDATION_FAILED' },
    {
      error: 'VALIDATION_FAILED',
      mediaStatusAvailability: {
        ...mediaStatusAvailability,
        imageUploads: 'true'
      }
    },
    {
      error: 'VALIDATION_FAILED',
      mediaStatusAvailability: { ...mediaStatusAvailability, state: 'disabled' }
    },
    { error: 'ACCESS_DENIED_OR_NOT_FOUND', mediaStatusAvailability }
  ])(
    'does not retain status metadata on invalid or unrelated failures %j',
    async (body) => {
      const failure = await boundedJson(
        Response.json(body, { status: 403 })
      ).catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(Error)
      expect(failure).not.toBeInstanceOf(MediaStatusValidationError)
      expect(failure).not.toHaveProperty('mediaStatusAvailability')
      expect(failure).toHaveProperty('message', body.error)
    }
  )
})
