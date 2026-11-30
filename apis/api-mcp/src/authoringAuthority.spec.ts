import { generateKeyPairSync, randomUUID } from 'node:crypto'

import {
  type AuthoringPlan,
  verifyAuthoringDecision
} from '@core/yoga/mcp/authoringContract'
import {
  type ReadCredential,
  internalSignature,
  signEnvelope
} from '@core/yoga/mcp/readContract'

import {
  payload,
  post,
  config as runtimeConfig,
  runtimeUrl
} from '../test/helpers'

import { createAuthoringAuthority } from './authoringAuthority'
import { createProtocolServer } from './protocol'
import { createRuntime } from './runtime'

describe('private MCP authoring decisions', () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privateKey = keys.privateKey.export({ format: 'jwk' })
  const config = {
    issuer: 'http://127.0.0.1:4011',
    audience: 'http://127.0.0.1:4000/mcp/reads',
    environment: 'local',
    publicKey: keys.publicKey.export({ format: 'jwk' }),
    internalSecret: 'controlled-authoring-secret-at-least-32'
  }
  const claims = (): ReadCredential => ({
    executorId: randomUUID(),
    subject: 'alice',
    clientId: 'client',
    connectionId: 'connection',
    grantVersion: 1,
    journeyIds: ['journey'],
    mode: 'edit',
    requestId: randomUUID(),
    requestHash: 'a'.repeat(64),
    expiresAt: Date.now() + 60000,
    consentExpiresAt: Date.now() + 60000,
    consentHistoryGeneration: 0,
    scope: 'journeys:edit'
  })
  const credential = (overrides: Record<string, unknown> = {}) =>
    signEnvelope(
      {
        purpose: 'gateway-read',
        issuer: config.issuer,
        audience: config.audience,
        environment: config.environment,
        ...claims(),
        ...overrides
      },
      privateKey
    )
  const plan = (): AuthoringPlan => ({
    contractVersion: '1',
    environment: 'local',
    journeyId: 'journey',
    expectedRevision: '2',
    planHash: 'b'.repeat(64),
    features: ['aiChatEditor'],
    phase: 'commit'
  })
  const evaluate = vi.fn(async (subject: string) =>
    subject === 'alice' ? ['aiChatEditor' as const] : []
  )
  const handler = createAuthoringAuthority(config, { evaluate, close: vi.fn() })
  const request = (token: string, body: unknown, signature?: string) =>
    handler(
      new Request('http://127.0.0.1/internal/authoring/decision', {
        method: 'POST',
        headers: {
          'x-mcp-context': token,
          'x-mcp-signature':
            signature ??
            internalSignature(
              token,
              JSON.stringify(body),
              config.internalSecret
            )
        },
        body: JSON.stringify(body)
      })
    )

  beforeEach(() => evaluate.mockClear())

  it('reserves bounded callback capacity while the sole public request slot awaits its decision', async () => {
    const token = credential()
    const binding = plan()
    const runtime = createRuntime(
      { ...runtimeConfig(), authoring: config, maxConcurrentRequests: 1 },
      {
        features: { evaluate, close: vi.fn() },
        factory: () =>
          createProtocolServer({
            async read() {
              const body = JSON.stringify(binding)
              const response = await fetch(
                new URL('/internal/authoring/decision', runtimeUrl(runtime)),
                {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-mcp-context': token,
                    'x-mcp-signature': internalSignature(
                      token,
                      body,
                      config.internalSecret
                    )
                  },
                  body
                }
              )
              expect(response.status).toBe(200)
              verifyAuthoringDecision(
                await response.json(),
                token,
                binding,
                config.internalSecret
              )
              return { contractVersion: '1', decisionValidated: true }
            },
            authorizeOutput: vi.fn(),
            settleOutput: vi.fn()
          })
      }
    )
    await runtime.listen()
    try {
      const response = await payload(
        await post(runtimeUrl(runtime), '2026-07-28', 'tools/call', {
          name: 'journey_read',
          arguments: { journeyId: 'journey', view: 'settings' }
        })
      )
      expect(response.result.structuredContent).toMatchObject({
        decisionValidated: true
      })
    } finally {
      await runtime.shutdown()
    }
  })

  it('evaluates only verified identity and issues a short decision for this exact credential and plan', async () => {
    const token = credential()
    const binding = plan()
    const response = await request(token, binding)
    expect(response.status).toBe(200)
    const decision = verifyAuthoringDecision(
      await response.json(),
      token,
      binding,
      config.internalSecret
    )
    expect(decision.expiresAt - decision.issuedAt).toBeLessThanOrEqual(2000)
    expect(evaluate).toHaveBeenCalledExactlyOnceWith('alice')
    expect(
      (await request(credential({ subject: 'bob' }), binding)).status
    ).toBe(403)
  })

  it.each([
    { subject: 'bob' },
    { connectionId: 'other' },
    { grantVersion: 2 },
    { requestHash: 'c'.repeat(64) },
    { environment: 'stage' },
    { requestId: randomUUID() },
    { executorId: randomUUID() }
  ])('rejects reuse across credential binding %j', async (overrides) => {
    const token = credential()
    const binding = plan()
    const decision = await (await request(token, binding)).json()
    expect(() =>
      verifyAuthoringDecision(
        decision,
        credential(overrides),
        binding,
        config.internalSecret
      )
    ).toThrow()
  })

  it.each([
    { journeyId: 'other' },
    { expectedRevision: '3' },
    { planHash: 'c'.repeat(64) },
    { environment: 'stage' },
    { features: ['websiteMode'] },
    { phase: 'planning' }
  ])('rejects reuse across owner plan binding %j', async (overrides) => {
    const token = credential()
    const binding = plan()
    const decision = await (await request(token, binding)).json()
    expect(() =>
      verifyAuthoringDecision(
        decision,
        token,
        { ...binding, ...overrides } as AuthoringPlan,
        config.internalSecret
      )
    ).toThrow()
  })

  it('rejects missing, altered, expired, unsupported and caller-supplied decisions and identity', async () => {
    const token = credential()
    const binding = plan()
    const decision = (await (await request(token, binding)).json()) as Record<
      string,
      unknown
    >
    for (const value of [
      undefined,
      { ...decision, signature: 'a'.repeat(64) },
      { ...decision, expiresAt: 1 },
      { ...decision, contractVersion: '2' }
    ])
      expect(() =>
        verifyAuthoringDecision(value, token, binding, config.internalSecret)
      ).toThrow()
    expect(
      (
        await request(token, {
          ...binding,
          subject: 'bob',
          flags: { aiChatEditor: true }
        })
      ).status
    ).toBe(403)
    expect((await request(token, binding, 'a'.repeat(64))).status).toBe(403)
    expect(
      (await request(credential({ environment: 'stage' }), binding)).status
    ).toBe(403)
    expect((await request(credential({ expiresAt: 1 }), binding)).status).toBe(
      403
    )
    expect((await request(credential({ mode: 'view' }), binding)).status).toBe(
      403
    )
    expect(
      (await request(token, { ...binding, contractVersion: '2' })).status
    ).toBe(403)
  })

  it('re-evaluates after planning and fails closed on flag reduction or provider failure', async () => {
    const token = credential()
    expect((await request(token, { ...plan(), phase: 'planning' })).ok).toBe(
      true
    )
    evaluate.mockResolvedValueOnce([])
    expect((await request(token, plan())).status).toBe(403)
    evaluate.mockRejectedValueOnce(new Error('controlled failure'))
    expect(await (await request(token, plan())).json()).toEqual({
      error: 'ACCESS_DENIED_OR_NOT_FOUND'
    })
  })
})
