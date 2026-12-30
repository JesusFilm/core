import { generateKeyPairSync, randomUUID } from 'node:crypto'

import { buildSchema, graphql } from 'graphql'
import { mockDeep } from 'vitest-mock-extended'

import type {
  McpReadExecution,
  Prisma,
  PrismaClient
} from '@core/prisma/journeys/client'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import {
  authoringDecisionWindowMs,
  authoringPlan,
  issueAuthoringDecision
} from '@core/yoga/mcp/authoringContract'
import { mockJourneyActivityOperations } from '@core/yoga/mcp/journeyActivity.mock'
import {
  configuredMedia,
  probeMediaAvailability,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailability'
import {
  type ReadRequest,
  fingerprint,
  internalSignature,
  postJson,
  readRequest,
  readTransportRequest,
  signEnvelope,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import { graphqlRequest } from './gateway/graphqlRequest'
import { readJourneyActivity } from './mcpActivity'
import { discoveryCursor } from './mcpDiscovery'
import { reconcileJourneyEdits } from './mcpEditsStore'
import { createJourneyReadHandler, useJourneyMcpReads } from './mcpReads'
import {
  createJourneyReadCleanup,
  reconcileJourneyReads
} from './mcpReadSettlement'

vi.mock('./gateway/graphqlRequest', () => ({ graphqlRequest: vi.fn() }))

vi.mock('@core/yoga/mcp/mediaAvailability', async (original) => {
  const actual =
    await original<typeof import('@core/yoga/mcp/mediaAvailability')>()
  return {
    ...actual,
    probeMediaAvailability: vi.fn(async (config) =>
      config
        ? actual.configuredMedia({
            NODE_ENV: 'test',
            MCP_MEDIA_ENABLED: 'true',
            MCP_IMAGE_UPLOADS_ENABLED: 'true'
          })
        : actual.unavailableMedia('disabled')
    )
  }
})

const deliveryQueue = vi.hoisted(() => ({ getJob: vi.fn() }))
vi.mock('../workers/revalidate/queue', () => ({ queue: deliveryQueue }))

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const config = {
  issuer: 'https://auth.example',
  audience: 'https://gateway.example/mcp/reads',
  environment: 'local',
  publicKey: keys.publicKey.export({ format: 'jwk' }),
  internalSecret: 'synthetic-internal-secret-at-least-32',
  authorityUrl: 'https://auth.example',
  authoritySecret: 'synthetic-authority-secret-at-least-32',
  adminOrigin: 'https://admin.example',
  authoringUrl: 'https://mcp.example/internal/authoring/decision',
  editsEnabled: true
}
const permitId = '11111111-1111-4111-8111-111111111111'
const input = {
  tool: 'journey_read' as const,
  input: { journeyId: 'journey', view: 'outline' as const, revision: '1' }
}

describe.each(['read', 'edit'] as const)('%s execution recovery', (owner) => {
  const now = new Date('2026-12-22T12:00:00Z')
  const execution = (
    id: string,
    overrides: Partial<McpReadExecution> = {}
  ): McpReadExecution => ({
    id,
    executorId: `executor-${id}`,
    requestId: `request-${id}`,
    status: 'prepared',
    responseExpiresAt: new Date(now.getTime() - 1),
    reportedAt: null,
    completedAt: null,
    createdAt: new Date('2020-01-01T00:00:00Z'),
    failureCode: null,
    ...overrides
  })
  function recovery(rows: McpReadExecution[]) {
    const db = mockDeep<PrismaClient>()
    const store = owner === 'read' ? db.mcpReadExecution : db.mcpEditExecution
    store.findMany.mockResolvedValueOnce(rows as never).mockResolvedValue([])
    store.findUnique.mockImplementation(
      ({ where }) =>
        Promise.resolve(rows.find(({ id }) => id === where.id) ?? null) as never
    )
    store.updateMany.mockImplementation(({ where, data }) => {
      Object.assign(rows.find(({ id }) => id === where?.id)!, data)
      return Promise.resolve({ count: 1 }) as never
    })
    store.update.mockImplementation(({ where, data }) => {
      const row = rows.find(({ id }) => id === where.id)!
      Object.assign(row, data)
      return Promise.resolve(row) as never
    })
    db.$queryRaw.mockResolvedValue([{ time: now }])
    db.$transaction.mockImplementation(async (callback) =>
      (callback as (tx: PrismaClient) => Promise<unknown>)(db)
    )
    const reconcile = (permit?: string) =>
      (owner === 'read' ? reconcileJourneyReads : reconcileJourneyEdits)(
        db,
        config,
        permit,
        () => now
      )
    vi.mocked(postJson).mockReset().mockResolvedValue({})
    return { db, store, reconcile }
  }

  it.each([new Date(now.getTime() + 1), null])(
    'does not recover prepared work with expiry %s, regardless of creation age',
    async (responseExpiresAt) => {
      const row = execution('live', { responseExpiresAt })
      const { reconcile, store } = recovery([row])
      expect(await reconcile()).toBe(0)
      expect(row.status).toBe('prepared')
      expect(store.updateMany).not.toHaveBeenCalled()
      expect(postJson).not.toHaveBeenCalled()
      expect(store.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            reportedAt: null,
            OR: [
              { status: { in: ['committed', 'settled', 'fenced'] } },
              { status: 'prepared', responseExpiresAt: { lte: now } }
            ]
          }
        })
      )
    }
  )

  it('durably fences an expired candidate before reporting', async () => {
    const row = execution('expired')
    const { reconcile, store } = recovery([row])
    vi.mocked(postJson).mockImplementation(async () => {
      expect(row.status).toBe('fenced')
      expect(row.completedAt).toEqual(now)
      return {}
    })
    expect(await reconcile()).toBe(0)
    expect(row.reportedAt).toEqual(now)
    expect(store.updateMany).toHaveBeenCalledTimes(1)
  })

  it('immediately fences an explicitly abandoned permit without reconciling other permits', async () => {
    const row = execution('abandoned', {
      responseExpiresAt: new Date(now.getTime() + 60000)
    })
    const { reconcile, store } = recovery([row])
    expect(await reconcile(row.id)).toBe(0)
    expect(row.status).toBe('fenced')
    expect(row.reportedAt).toEqual(now)
    expect(store.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { reportedAt: null, id: row.id },
      orderBy: { id: 'asc' },
      take: 100
    })
  })

  it.each(['committed', 'settled', 'fenced'])(
    'immediately retries terminal %s receipts before expiry',
    async (status) => {
      const row = execution('terminal', {
        status,
        responseExpiresAt: new Date(now.getTime() + 60000)
      })
      const { reconcile, store } = recovery([row])
      expect(await reconcile()).toBe(0)
      expect(row.status).toBe(status)
      expect(row.reportedAt).toEqual(now)
      expect(store.updateMany).not.toHaveBeenCalled()
    }
  )

  it('observes a concurrent commit after acquiring the execution lock', async () => {
    const row = execution('committing')
    const { db, reconcile, store } = recovery([row])
    db.$queryRaw.mockImplementation(() => {
      row.status = owner === 'read' ? 'settled' : 'committed'
      return Promise.resolve([{ time: now }]) as never
    })
    expect(await reconcile()).toBe(0)
    expect(row.status).toBe(owner === 'read' ? 'settled' : 'committed')
    expect(row.reportedAt).toEqual(now)
    expect(store.updateMany).not.toHaveBeenCalled()
  })

  it('rechecks changed expiry and reporting under the execution lock', async () => {
    const row = execution('changed')
    const { db, reconcile, store } = recovery([row])
    db.$queryRaw.mockImplementation(() => {
      row.responseExpiresAt = new Date(now.getTime() + 60000)
      return Promise.resolve([{ time: now }]) as never
    })
    expect(await reconcile()).toBe(0)
    expect(store.updateMany).not.toHaveBeenCalled()
    expect(postJson).not.toHaveBeenCalled()
    row.status = 'settled'
    store.findMany.mockResolvedValueOnce([row] as never)
    db.$queryRaw.mockImplementation(() => {
      row.reportedAt = now
      return Promise.resolve([{ time: now }]) as never
    })
    expect(await reconcile()).toBe(0)
    expect(postJson).not.toHaveBeenCalled()
  })

  it('does not report when the owning fence transaction fails', async () => {
    const row = execution('unfenced')
    const { db, reconcile } = recovery([row])
    db.$transaction.mockRejectedValueOnce(new Error('database unavailable'))
    expect(await reconcile()).toBe(1)
    expect(postJson).not.toHaveBeenCalled()
    expect(row.reportedAt).toBeNull()
  })

  it('propagates explicit permit errors to its caller', async () => {
    const row = execution('explicit')
    const { reconcile } = recovery([row])
    const error = new Error('authority unavailable')
    vi.mocked(postJson).mockRejectedValueOnce(error)
    await expect(reconcile(row.id)).rejects.toBe(error)
    expect(row.status).toBe('fenced')
    expect(row.reportedAt).toBeNull()
  })

  it('continues after a failed first report through page two and retries it later', async () => {
    const rows = Array.from({ length: 101 }, (_, index) =>
      execution(`row-${String(index).padStart(3, '0')}`)
    )
    const { reconcile, store } = recovery(rows)
    store.findMany
      .mockReset()
      .mockResolvedValueOnce(rows.slice(0, 100) as never)
      .mockResolvedValueOnce(rows.slice(100) as never)
      .mockResolvedValue([])
    vi.mocked(postJson).mockRejectedValueOnce(
      new Error('authority unavailable')
    )
    expect(await reconcile()).toBe(1)
    expect(rows[0].reportedAt).toBeNull()
    expect(rows[0].status).toBe('fenced')
    expect(
      rows
        .slice(1)
        .every(({ reportedAt }) => reportedAt?.getTime() === now.getTime())
    ).toBe(true)
    expect(store.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ id: { gt: 'row-099' } }),
        take: 100
      })
    )
    store.findMany.mockResolvedValueOnce([rows[0]] as never)
    expect(await reconcile()).toBe(0)
    expect(rows[0].reportedAt).toEqual(now)
  })
})

function fixture(media = false, languageId = '529') {
  const db = mockDeep<PrismaClient>()
  const operations = mockJourneyActivityOperations(db)
  const journey = {
    id: 'journey',
    teamId: 'team',
    title: 'private-title',
    languageId,
    status: 'published',
    aiEditingEnabled: true,
    aiEditingGeneration: 1n,
    revision: { revision: 1n },
    userJourneys: [],
    team: { userTeams: [{ userId: 'alice', role: 'member' }] }
  }
  db.journey.findMany
    .mockResolvedValue([journey] as never)
    .mockResolvedValueOnce([
      { id: 'journey', teamId: 'team', languageId }
    ] as never)
  db.journeyProfile.findUnique.mockResolvedValue({
    acceptedTermsAt: new Date()
  } as never)
  db.block.findMany.mockResolvedValue([])
  db.mcpReadExecution.findUniqueOrThrow.mockResolvedValue({
    status: 'prepared'
  } as never)
  db.mcpReadExecution.findMany.mockResolvedValue([])
  db.mcpEditNamespace.findUniqueOrThrow.mockResolvedValue({
    id: 'connection',
    actorId: 'alice',
    clientId: 'client',
    retiredAt: null
  } as never)
  db.$transaction.mockImplementation(async (callback) =>
    (callback as (tx: PrismaClient) => Promise<unknown>)(db)
  )
  vi.mocked(postJson).mockImplementation(async (url) =>
    url.endsWith('/prepare') ? { permitId } : {}
  )
  const claims = {
    ...dynamicPolicy,
    ...config,
    purpose: 'gateway-dynamic-read-v1',
    executorId: randomUUID(),
    subject: 'alice',
    clientId: 'client',
    connectionId: 'connection',
    grantVersion: 1,
    journeyIds: ['journey'],
    mode: 'view',
    requestId: randomUUID(),
    requestHash: fingerprint(input),
    expiresAt: Date.now() + 60000,
    consentExpiresAt: Date.now() + 86400000,
    consentHistoryGeneration: 0,
    scope: 'journeys:read'
  }
  const handler = createJourneyReadHandler(
    {
      ...config,
      ...(media
        ? {
            media: {
              url: 'https://media.example/mcp/media-sources',
              internalSecret: config.internalSecret
            }
          }
        : {})
    },
    db,
    undefined,
    { now: () => new Date() }
  )
  const invoke = (
    requestInput: ReadRequest = input,
    overrides: Record<string, unknown> = {},
    stage: 'read' | 'output' = 'read',
    dataHash?: string,
    observeMediaJob?: true
  ) => {
    const credential = signEnvelope(
      { ...claims, ...overrides },
      keys.privateKey.export({ format: 'jwk' })
    )
    const body = JSON.stringify(
      readTransportRequest.parse({
        stage,
        request: requestInput,
        ...(observeMediaJob ? { observeMediaJob } : {}),
        ...(stage === 'output' ? { dataHash, outputHash: 'a'.repeat(64) } : {})
      })
    )
    return handler(
      new Request('https://journeys.example/mcp/reads', {
        method: 'POST',
        headers: {
          'x-mcp-context': credential,
          'x-mcp-signature': internalSignature(
            credential,
            body,
            config.internalSecret
          )
        },
        body
      })
    )
  }
  return { db, journey, invoke, operations }
}

describe('media status capability routing', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(['start', 'cancel'])(
    'rechecks a %s receipt and forwards read-only observation across a job transition',
    async (operation) => {
      const { invoke, journey } = fixture(true)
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
            : {
                journeyId: 'journey',
                jobId: permitId,
                idempotencyKey: 'cancel'
              }
      })
      const identity = {
        mode: 'edit',
        scope: 'journeys:edit',
        requestHash: fingerprint(request)
      }
      const cancellation = {
        state: 'cancel_requested',
        completedAt: '2026-12-02T00:00:00.000Z'
      }
      let state =
        operation === 'start' ? 'dispatch_pending' : 'cancel_requested'
      const media = vi.fn<typeof fetch>(async () =>
        Response.json({
          data: {
            contractVersion: '1',
            kind: 'media_job',
            jobId: permitId,
            state,
            ...(operation === 'cancel' ? { cancellation } : {})
          }
        })
      )
      vi.stubGlobal('fetch', media)
      const response = await invoke(request, identity)
      expect(response.status).toBe(200)
      const { data: initial } = await response.json()
      state = operation === 'start' ? 'processing' : 'cancelled'
      expect(
        (await invoke(request, identity, 'output', fingerprint(initial))).status
      ).toBe(403)
      const observation = await invoke(
        request,
        { ...identity, requestId: randomUUID() },
        'read',
        undefined,
        true
      )
      expect(observation.status).toBe(200)
      const { data: current } = await observation.json()
      expect(current).toEqual({ ...initial, state })
      expect(
        JSON.parse(media.mock.calls.at(-1)?.[1]?.body as string)
      ).toMatchObject({ request, stage: 'read', observeMediaJob: true })
      expect(
        (await invoke(request, identity, 'output', fingerprint(current))).status
      ).toBe(200)
      state = 'ready'
      expect(
        (await invoke(request, identity, 'output', fingerprint(current))).status
      ).toBe(403)
      expect(
        (
          await invoke(
            request,
            { ...identity, expiresAt: Date.now() - 1 },
            'read',
            undefined,
            true
          )
        ).status
      ).toBe(403)
      journey.team.userTeams = []
      const revoked = await invoke(request, identity, 'read', undefined, true)
      expect(revoked.status).toBe(403)
      expect(await revoked.json()).toEqual({
        error: 'ACCESS_DENIED_OR_NOT_FOUND'
      })
    }
  )

  it.each(
    (['read', 'output'] as const).flatMap((stage) =>
      ([undefined, 'image_upload', 'video_upload'] as const).map((kind) => ({
        stage,
        kind
      }))
    )
  )(
    'returns a dependency error for $kind status at $stage when the capability probe is unavailable',
    async ({ stage, kind }) => {
      const { invoke } = fixture(true)
      vi.mocked(probeMediaAvailability).mockClear()
      vi.mocked(probeMediaAvailability).mockResolvedValueOnce(
        unavailableMedia('unavailable')
      )
      const fetch = vi.fn(async () =>
        Response.json({ data: { state: 'processing' } })
      )
      vi.stubGlobal('fetch', fetch)
      const request = readRequest.parse({
        tool: 'journey_media_status',
        input: {
          journeyId: 'journey',
          jobId: permitId,
          ...(kind ? { kind } : {})
        }
      })
      const response = await invoke(
        request,
        {
          requestHash: fingerprint(request),
          mode: 'edit',
          scope: 'journeys:edit'
        },
        stage,
        stage === 'output' ? fingerprint({ state: 'processing' }) : undefined
      )
      expect(await response.json()).toEqual({ error: 'DEPENDENCY_UNAVAILABLE' })
      expect(probeMediaAvailability).toHaveBeenCalledTimes(1)
      expect(fetch).not.toHaveBeenCalled()
      expect(
        vi
          .mocked(postJson)
          .mock.calls.some(([url]) => url.endsWith('/mcp/media'))
      ).toBe(false)
    }
  )

  it.each([
    ['image-only', true, false, false],
    ['uploads-only', true, true, false],
    ['all media', true, true, true]
  ] as const)(
    'rejects unsupported status shapes before routing with %s configuration',
    async (_label, imageUploads, videoUploads, imageGeneration) => {
      const media = configuredMedia({
        NODE_ENV: 'test',
        MCP_MEDIA_ENABLED: 'true',
        MCP_IMAGE_UPLOADS_ENABLED: String(imageUploads),
        MCP_VIDEO_UPLOADS_ENABLED: String(videoUploads),
        MCP_IMAGE_GENERATION_ENABLED: String(imageGeneration)
      })
      const fetch = vi.fn(async () =>
        Response.json({ data: { state: 'processing' } })
      )
      vi.stubGlobal('fetch', fetch)
      for (const [fields, valid] of [
        [{}, imageGeneration],
        [{ resume: true }, imageGeneration],
        [{ resume: false }, imageGeneration],
        [{ kind: 'image_upload' }, imageUploads],
        [{ kind: 'video_upload' }, videoUploads],
        [{ kind: 'image_upload', resume: true }, false],
        [{ kind: 'video_upload', resume: false }, false]
      ] as const) {
        const { invoke } = fixture(true)
        vi.mocked(probeMediaAvailability).mockResolvedValueOnce(media)
        const authority = vi.mocked(postJson).getMockImplementation()!
        vi.mocked(postJson).mockImplementation(async (url, ...args) =>
          url.endsWith('/mcp/media')
            ? {
                data: {
                  cloudflareUploadComplete: false,
                  getMyMuxVideo: {
                    id: permitId,
                    readyToStream: false,
                    playbackId: null,
                    duration: 0
                  }
                }
              }
            : authority(url, ...args)
        )
        const request = readRequest.parse({
          tool: 'journey_media_status',
          input: { journeyId: 'journey', jobId: permitId, ...fields }
        })
        fetch.mockClear()
        vi.mocked(postJson).mockClear()
        const claims = {
          requestHash: fingerprint(request),
          mode: 'edit',
          scope: 'journeys:edit'
        }
        vi.mocked(probeMediaAvailability).mockClear()
        const response = await invoke(request, claims)
        expect(probeMediaAvailability).toHaveBeenCalledTimes(1)
        if (!valid) {
          expect(await response.json()).toEqual({
            error: 'VALIDATION_FAILED',
            mediaStatusAvailability: media
          })
          expect(fetch).not.toHaveBeenCalled()
          expect(
            vi
              .mocked(postJson)
              .mock.calls.some(([url]) => url.endsWith('/mcp/media'))
          ).toBe(false)
          continue
        }
        expect(response.status).toBe(200)
        const result = await response.json()
        expect(result).toMatchObject({
          data: { state: 'processing' }
        })
        vi.mocked(probeMediaAvailability).mockResolvedValueOnce(media)
        const output = await invoke(
          request,
          claims,
          'output',
          fingerprint(result.data)
        )
        expect(output.status).toBe(200)
        if ('kind' in fields) {
          expect(fetch).not.toHaveBeenCalled()
          expect(postJson).toHaveBeenCalledWith(
            'https://gateway.example/mcp/media',
            expect.objectContaining({ request }),
            expect.any(String),
            15000
          )
          continue
        }
        expect(fetch).toHaveBeenCalledWith(
          'https://media.example/mcp/media-jobs',
          expect.anything()
        )
      }
    }
  )
})

describe('in-flight read activity', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns a first read without an edit namespace when the final activity delete fails', async () => {
    const { db, journey, invoke, operations } = fixture()
    db.journey.findUnique.mockResolvedValue(journey as never)
    db.mcpJourneyActivityOperation.deleteMany.mockRejectedValueOnce(
      new Error('Final activity delete unavailable')
    )

    const response = await invoke(input, {
      mode: 'edit',
      scope: 'journeys:edit'
    })

    expect(response.status).toBe(200)
    expect(operations.size).toBe(1)
    expect(db.mcpEditNamespace.upsert).not.toHaveBeenCalled()
    expect([...operations.values()]).toMatchObject([
      {
        connectionId: 'connection',
        actorId: 'alice',
        clientId: 'client',
        journeyId: 'journey'
      }
    ])
  })

  it.each(['lookup', 'lease'] as const)(
    'returns an authorized read when the advisory %s fails',
    async (failure) => {
      const { db, journey, invoke, operations } = fixture()
      db.journey.findUnique.mockResolvedValue(journey as never)
      if (failure === 'lookup')
        db.journey.findUnique.mockRejectedValue(
          new Error('Activity lookup unavailable')
        )
      else
        db.mcpJourneyActivityOperation.create.mockRejectedValue(
          new Error('Activity lease unavailable')
        )

      const response = await invoke()

      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        data: { journeyId: 'journey', revision: '1', view: 'outline' }
      })
      expect(db.mcpReadExecution.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'settled' })
        })
      )
      expect(operations.size).toBe(0)
    }
  )

  it.each(['profile', 'membership', 'authority'] as const)(
    'still denies a read with invalid %s when the activity lookup fails',
    async (failure) => {
      const { db, invoke, operations } = fixture()
      db.journey.findUnique.mockRejectedValue(
        new Error('Activity lookup unavailable')
      )
      if (failure === 'profile')
        db.journeyProfile.findUnique.mockResolvedValue(null)
      if (failure === 'membership')
        db.journey.findMany.mockResolvedValueOnce([])
      if (failure === 'authority') {
        const authority = vi.mocked(postJson).getMockImplementation()!
        vi.mocked(postJson).mockImplementation(async (url, ...args) => {
          if (url.endsWith('/accept')) throw new Error('Access denied')
          return authority(url, ...args)
        })
      }

      const response = await invoke()

      expect(response.status).toBe(403)
      expect(await response.text()).not.toContain('private-title')
      expect(db.journeyProfile.findUnique).toHaveBeenCalled()
      expect(operations.size).toBe(0)
    }
  )

  it.each(['read', 'media'] as const)(
    'shows a lock-taking %s while permission is delayed',
    async (kind) => {
      const { db, journey, invoke, operations } = fixture(kind === 'media')
      if (kind === 'media')
        vi.stubGlobal(
          'fetch',
          vi.fn(async () => Response.json({ data: { results: [] } }))
        )
      db.journey.findUnique.mockResolvedValue(journey as never)
      db.journeyProfile.findMany.mockResolvedValue([
        { userId: 'alice' }
      ] as never)
      db.mcpJourneyActivity.findMany.mockResolvedValue([])
      db.$queryRaw.mockResolvedValue([{ time: new Date() }])
      let reached!: () => void
      let release!: () => void
      const waiting = new Promise<void>((resolve) => {
        reached = resolve
      })
      const permission = new Promise<void>((resolve) => {
        release = resolve
      })
      vi.mocked(postJson).mockImplementation(async (url) => {
        if (url.endsWith('/prepare')) return { permitId }
        if (url.endsWith('/activity')) return { connectionIds: ['connection'] }
        if (url.endsWith('/accept')) {
          reached()
          await permission
        }
        return {}
      })
      const request =
        kind === 'read'
          ? input
          : readRequest.parse({
              tool: 'journey_media_search',
              input: { journeyId: 'journey', source: 'unsplash', query: 'sun' }
            })
      const pending = invoke(request, {
        mode: 'edit',
        scope: 'journeys:edit',
        requestHash: fingerprint(request)
      })
      await waiting
      try {
        expect(await readJourneyActivity(db, 'journey', config)).toBe(true)
        expect(operations.size).toBe(1)
        const lockIndex = db.$queryRaw.mock.calls.findIndex(([query]) =>
          ('text' in query ? query.text : query.join('')).includes('FOR SHARE')
        )
        expect(lockIndex).toBeGreaterThanOrEqual(0)
        expect(
          db.mcpJourneyActivityOperation.create.mock.invocationCallOrder[0]
        ).toBeLessThan(db.$queryRaw.mock.invocationCallOrder[lockIndex])
      } finally {
        release()
        await pending
      }
      expect(operations.size).toBe(0)
    }
  )

  it('does not create operation activity for discovery', async () => {
    const { db, invoke, operations } = fixture()
    const request = readRequest.parse({ tool: 'journeys_list', input: {} })
    await invoke(request, { requestHash: fingerprint(request) })
    expect(operations.size).toBe(0)
    expect(db.mcpJourneyActivityOperation.create).not.toHaveBeenCalled()
  })
})

describe('periodic read receipt cleanup', () => {
  beforeEach(() => vi.clearAllMocks())

  function receiptsFixture(retainedPrefixLength = 0) {
    const now = new Date('2026-12-20T00:00:00Z')
    const db = mockDeep<PrismaClient>()
    const receipt = (
      id: string,
      overrides: Partial<McpReadExecution> = {}
    ): McpReadExecution => ({
      id,
      executorId: id,
      requestId: null,
      status: 'settled',
      failureCode: 'ACCESS_DENIED',
      createdAt: new Date('2026-01-01'),
      completedAt: new Date('2026-01-01'),
      reportedAt: new Date('2026-01-01'),
      responseExpiresAt: now,
      ...overrides
    })
    const witnesses = [
      receipt('success', { failureCode: null }),
      receipt('fenced', { status: 'fenced', failureCode: null }),
      receipt('unreported', { reportedAt: null }),
      receipt('future', { responseExpiresAt: new Date(now.getTime() + 1) }),
      receipt('no-expiry', { responseExpiresAt: null }),
      receipt('prepared', {
        status: 'prepared',
        failureCode: null,
        reportedAt: null
      })
    ]
    const retainedPrefix = Array.from(
      { length: retainedPrefixLength },
      (_, index) =>
        receipt(`a-retained-${String(index).padStart(6, '0')}`, {
          failureCode: null
        })
    )
    let receipts = [
      ...retainedPrefix,
      ...Array.from({ length: 205 }, (_, index) =>
        receipt(`expired-${String(index).padStart(3, '0')}`)
      ),
      ...witnesses
    ]
    const matchesEligibility = (
      row: McpReadExecution,
      where?: Prisma.McpReadExecutionWhereInput
    ) => {
      const expiryFilter = where?.responseExpiresAt
      return (
        (!where?.failureCode || row.failureCode !== null) &&
        (!where?.reportedAt || row.reportedAt !== null) &&
        (typeof expiryFilter !== 'object' ||
          expiryFilter === null ||
          !('lte' in expiryFilter) ||
          !(expiryFilter.lte instanceof Date) ||
          (row.responseExpiresAt !== null &&
            row.responseExpiresAt <= expiryFilter.lte))
      )
    }
    db.mcpReadExecution.findMany.mockImplementation(
      ({ take, where } = {}) =>
        Promise.resolve(
          receipts
            .filter(
              (row) =>
                typeof where?.id !== 'object' ||
                typeof where.id?.gt !== 'string' ||
                row.id > where.id.gt
            )
            .filter((row) => matchesEligibility(row, where))
            .sort((left, right) => left.id.localeCompare(right.id))
            .slice(0, take ?? receipts.length)
        ) as never
    )
    db.mcpReadExecution.deleteMany.mockImplementation(({ where } = {}) => {
      const ids =
        typeof where?.id === 'object' && where.id !== null ? where.id.in : []
      const before = receipts.length
      receipts = receipts.filter(
        (row) =>
          !Array.isArray(ids) ||
          !ids.includes(row.id) ||
          !matchesEligibility(row, where)
      )
      return Promise.resolve({ count: before - receipts.length }) as never
    })
    return {
      db,
      now,
      witnesses: [...retainedPrefix, ...witnesses],
      receipts: () => receipts
    }
  }

  it('expires late-ordered failures across repeated restarts behind a long retained prefix', async () => {
    const { db, now, witnesses, receipts } = receiptsFixture(10000)
    for (const expectedCount of [100, 100, 5, 0]) {
      const restartedCleanup = createJourneyReadCleanup(db, () => now)
      expect(await restartedCleanup()).toBe(expectedCount)
    }
    expect(receipts()).toEqual(witnesses)
    expect(db.mcpReadExecution.deleteMany).toHaveBeenCalledTimes(3)
  })

  it('deletes at most 100 eligible failures per pass and preserves witnesses', async () => {
    const { db, now, witnesses, receipts } = receiptsFixture()
    const cleanup = createJourneyReadCleanup(db, () => now)
    const eligibility = {
      failureCode: { not: null },
      reportedAt: { not: null },
      responseExpiresAt: { lte: now }
    }

    expect(await cleanup()).toBe(100)
    expect(db.mcpReadExecution.findMany).toHaveBeenCalledExactlyOnceWith({
      where: eligibility,
      orderBy: { id: 'asc' },
      take: 100,
      select: { id: true }
    })
    expect(db.mcpReadExecution.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        ...eligibility,
        id: {
          in: Array.from(
            { length: 100 },
            (_, index) => `expired-${String(index).padStart(3, '0')}`
          )
        }
      }
    })
    expect(await cleanup()).toBe(100)
    expect(db.mcpReadExecution.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: eligibility })
    )
    expect(await cleanup()).toBe(5)
    expect(await cleanup()).toBe(0)
    expect(db.mcpReadExecution.findMany).toHaveBeenCalledTimes(4)
    expect(db.mcpReadExecution.deleteMany).toHaveBeenCalledTimes(3)
    expect(receipts()).toEqual(witnesses)
  })

  it('retries the same eligible batch after a failed deletion', async () => {
    const { db, now, receipts } = receiptsFixture()
    const cleanup = createJourneyReadCleanup(db, () => now)
    db.mcpReadExecution.deleteMany.mockRejectedValueOnce(new Error('offline'))
    await expect(cleanup()).rejects.toThrow('offline')
    expect(receipts()).toHaveLength(211)
    expect(await cleanup()).toBe(100)
    expect(db.mcpReadExecution.deleteMany.mock.calls[1]).toEqual(
      db.mcpReadExecution.deleteMany.mock.calls[0]
    )
  })

  it.each<Partial<McpReadExecution>>([
    { failureCode: null },
    { reportedAt: null },
    { responseExpiresAt: null },
    { responseExpiresAt: new Date('2026-12-21') }
  ])(
    'preserves a selected receipt that becomes ineligible: %o',
    async (changes) => {
      const { db, now, receipts } = receiptsFixture()
      const selected = receipts()[0]
      db.mcpReadExecution.findMany.mockImplementationOnce(() => {
        const page = [{ id: selected.id }]
        Object.assign(selected, changes)
        return Promise.resolve(page) as never
      })

      expect(await createJourneyReadCleanup(db, () => now)()).toBe(0)
      expect(receipts()).toContain(selected)
      expect(receipts()).toHaveLength(211)
    }
  )

  it('revisits earlier-ordered receipts that expire on a later pass', async () => {
    const { db, now, receipts } = receiptsFixture()
    const cleanup = createJourneyReadCleanup(db, () => now)
    await cleanup()
    await cleanup()
    await cleanup()
    expect(await cleanup()).toBe(0)
    now.setTime(now.getTime() + 1)
    expect(await cleanup()).toBe(1)
    expect(receipts().map(({ id }) => id)).not.toContain('future')
    expect(db.mcpReadExecution.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          failureCode: { not: null },
          reportedAt: { not: null },
          responseExpiresAt: { lte: now }
        }
      })
    )
  })

  it('runs bounded cleanup at startup and every minute and stops on disposal', async () => {
    vi.useFakeTimers()
    const { db } = fixture()
    db.mcpEditExecution.findMany.mockResolvedValue([])
    db.mcpEditNamespace.findMany.mockResolvedValue([])
    db.mcpEditEffect.findMany.mockResolvedValue([])
    const handler = createJourneyReadHandler(config, db)
    const plugin = useJourneyMcpReads(handler)
    try {
      ;(plugin.onYogaInit as () => void)()
      await vi.advanceTimersByTimeAsync(0)
      expect(db.mcpReadExecution.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 100,
          select: expect.objectContaining({ id: true })
        })
      )
      expect(db.mcpReadExecution.findMany).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(60000)
      expect(db.mcpReadExecution.findMany).toHaveBeenCalledTimes(4)
      await (plugin.onDispose as () => void)()
      await vi.advanceTimersByTimeAsync(60000)
      expect(db.mcpReadExecution.findMany).toHaveBeenCalledTimes(4)
    } finally {
      await (plugin.onDispose as () => void)()
      vi.useRealTimers()
    }
  })

  it('skips overlapping cleanup, redacts a failure and allows the next attempt', async () => {
    const { db } = fixture()
    const logger = { info: vi.fn() }
    const handler = createJourneyReadHandler(config, db, logger)
    let rejectCleanup: (error: Error) => void = () => undefined
    db.mcpReadExecution.findMany.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectCleanup = reject
        }) as never
    )
    const first = handler.cleanupReadReceipts()
    await handler.cleanupReadReceipts()
    expect(db.mcpReadExecution.findMany).toHaveBeenCalledTimes(1)
    rejectCleanup(new Error('private payload and credential'))
    await first
    expect(logger.info).toHaveBeenCalledExactlyOnceWith({
      event: 'mcp_read_cleanup_failed'
    })
    await handler.cleanupReadReceipts()
    expect(db.mcpReadExecution.findMany).toHaveBeenCalledTimes(2)
    expect(db.mcpReadExecution.deleteMany).not.toHaveBeenCalled()
  })
})

describe('dynamic private owner release', () => {
  beforeEach(() => vi.clearAllMocks())

  it('completes one read without sweeping historical receipts', async () => {
    const { db, invoke } = fixture()
    const historical = Array.from({ length: 10000 }, (_, index) => ({
      id: `historical-${index}`,
      executorId: `historical-executor-${index}`,
      failureCode: 'ACCESS_DENIED',
      reportedAt: new Date('2026-01-01'),
      responseExpiresAt: new Date('2026-01-02')
    }))
    const receipts = [
      ...historical,
      { id: permitId, executorId: 'current', reportedAt: null }
    ]
    db.mcpReadExecution.findUnique.mockResolvedValue({
      id: permitId,
      executorId: 'current',
      status: 'prepared',
      reportedAt: null
    } as never)
    db.mcpReadExecution.findMany.mockImplementation(({ where } = {}) => {
      expect(where).toEqual({ reportedAt: null, id: permitId })
      return Promise.resolve(
        receipts.filter(
          ({ id, reportedAt }) => id === where?.id && reportedAt === null
        )
      ) as never
    })

    expect((await invoke()).status).toBe(200)
    expect(db.mcpReadExecution.findMany).toHaveBeenCalledTimes(1)
    expect(db.mcpReadExecution.deleteMany).not.toHaveBeenCalled()
    expect(db.mcpReadExecution.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: permitId, status: 'prepared' },
      data: { status: 'fenced', completedAt: expect.any(Date) }
    })
    expect(db.mcpReadExecution.update).toHaveBeenCalledWith({
      where: { id: permitId },
      data: { reportedAt: expect.any(Date) }
    })
  })

  it('does not run expiry during explicit permit reconciliation', async () => {
    const { db } = fixture()
    await reconcileJourneyReads(db, config, permitId)
    expect(db.mcpReadExecution.deleteMany).not.toHaveBeenCalled()
    expect(db.mcpReadExecution.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { reportedAt: null, id: permitId },
      orderBy: { id: 'asc' },
      take: 100
    })
  })

  it('preserves a read awaiting Media while another handler reconciles', async () => {
    const { db, invoke } = fixture(true)
    const now = new Date()
    const execution = {
      id: permitId,
      executorId: 'live-executor',
      status: 'prepared',
      responseExpiresAt: new Date(now.getTime() + 60000),
      reportedAt: null
    }
    db.mcpReadExecution.create.mockImplementation(({ data }) => {
      Object.assign(execution, data)
      return Promise.resolve(execution) as never
    })
    db.mcpReadExecution.findUnique.mockImplementation(
      () => Promise.resolve(execution) as never
    )
    db.mcpReadExecution.findUniqueOrThrow.mockImplementation(
      () => Promise.resolve(execution) as never
    )
    db.mcpReadExecution.updateMany.mockImplementation(({ data }) => {
      Object.assign(execution, data)
      return Promise.resolve({ count: 1 }) as never
    })
    db.mcpReadExecution.update.mockImplementation(({ data }) => {
      Object.assign(execution, data)
      return Promise.resolve(execution) as never
    })
    let statusDuringRecovery: string | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        db.mcpReadExecution.findMany.mockResolvedValueOnce([execution] as never)
        await reconcileJourneyReads(db, config, undefined, () => now)
        statusDuringRecovery = execution.status
        return Response.json({ data: { items: [], nextCursor: null } })
      })
    )
    const request = readRequest.parse({
      tool: 'journey_media_search',
      input: {
        journeyId: 'journey',
        source: 'unsplash',
        query: 'sky',
        limit: 20
      }
    })
    try {
      const response = await invoke(request, {
        requestHash: fingerprint(request),
        mode: 'edit',
        scope: 'journeys:edit'
      })
      expect(response.status).toBe(200)
      expect(statusDuringRecovery).toBe('prepared')
      expect(execution.status).toBe('settled')
      expect(postJson).not.toHaveBeenCalledWith(
        expect.stringContaining('/fence'),
        expect.anything(),
        expect.anything()
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('logs redacted failures for every sweep and continues to later owners', async () => {
    const { db } = fixture()
    const privateError = new Error(
      `private payload Bearer ${config.authoritySecret}`
    )
    db.mcpReadExecution.findMany.mockRejectedValueOnce(privateError)
    db.mcpEditExecution.findMany.mockRejectedValueOnce(privateError)
    db.mcpEditNamespace.findMany.mockRejectedValueOnce(privateError)
    const logger = { info: vi.fn() }
    const handler = createJourneyReadHandler(config, db, logger)

    await handler.reconcile()

    expect(logger.info.mock.calls).toEqual([
      [{ event: 'mcp_read_reconciliation_failed' }],
      [{ event: 'mcp_edit_reconciliation_failed' }],
      [{ event: 'mcp_edit_cleanup_failed' }]
    ])
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(
      config.authoritySecret
    )
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(
      'private payload'
    )
    db.mcpReadExecution.findMany.mockResolvedValue([])
    db.mcpEditExecution.findMany.mockResolvedValue([])
    db.mcpEditNamespace.findMany.mockResolvedValue([])
    logger.info.mockClear()
    await handler.reconcile()
    expect(logger.info).not.toHaveBeenCalled()
  })

  it('logs separate read and edit report backlogs and retries both', async () => {
    const { db } = fixture()
    const now = new Date()
    const row = {
      id: permitId,
      executorId: 'executor',
      status: 'settled',
      reportedAt: null
    }
    db.mcpReadExecution.findUnique.mockResolvedValue(row as never)
    db.mcpEditExecution.findUnique.mockResolvedValue(row as never)
    db.mcpEditExecution.findMany.mockResolvedValue([])
    db.mcpEditNamespace.findMany.mockResolvedValue([])
    db.$queryRaw.mockResolvedValue([{ time: now }])
    const logger = { info: vi.fn() }
    const handler = createJourneyReadHandler(config, db, logger, {
      now: () => now
    })
    const fail = new Error(
      `private result and Bearer ${config.authoritySecret}`
    )
    vi.mocked(postJson).mockRejectedValue(fail)
    db.mcpReadExecution.findMany.mockResolvedValueOnce([row] as never)
    db.mcpEditExecution.findMany.mockResolvedValueOnce([row] as never)

    await handler.reconcile()

    expect(logger.info.mock.calls).toEqual([
      [{ event: 'mcp_read_reconciliation_pending', failed: 1 }],
      [{ event: 'mcp_edit_reconciliation_pending', failed: 1 }]
    ])
    vi.mocked(postJson).mockResolvedValue({})
    db.mcpReadExecution.findMany.mockResolvedValueOnce([row] as never)
    db.mcpEditExecution.findMany.mockResolvedValueOnce([row] as never)
    logger.info.mockClear()
    await handler.reconcile()
    expect(logger.info).not.toHaveBeenCalled()
    expect(db.mcpReadExecution.update).toHaveBeenCalledWith({
      where: { id: permitId },
      data: { reportedAt: now }
    })
    expect(db.mcpEditExecution.update).toHaveBeenCalledWith({
      where: { id: permitId },
      data: { reportedAt: now }
    })
  })

  it('reports startup sweep exceptions and retries on the minute scheduler', async () => {
    const { db } = fixture()
    const error = new Error('private request and credentials')
    db.mcpReadExecution.findMany.mockRejectedValueOnce(error)
    db.mcpEditExecution.findMany
      .mockRejectedValueOnce(error)
      .mockResolvedValue([])
    db.mcpEditNamespace.findMany
      .mockRejectedValueOnce(error)
      .mockResolvedValue([])
    db.mcpEditEffect.findMany.mockResolvedValue([])
    const logger = { info: vi.fn() }
    const plugin = useJourneyMcpReads(
      createJourneyReadHandler(config, db, logger)
    )
    vi.useFakeTimers()
    try {
      ;(plugin.onYogaInit as () => void)()
      await vi.advanceTimersByTimeAsync(0)
      expect(logger.info.mock.calls).toEqual([
        [{ event: 'mcp_read_reconciliation_failed' }],
        [{ event: 'mcp_edit_reconciliation_failed' }],
        [{ event: 'mcp_edit_cleanup_failed' }]
      ])
      logger.info.mockClear()
      await vi.advanceTimersByTimeAsync(60000)
      expect(
        db.mcpReadExecution.findMany.mock.calls.filter(
          ([query]) => query?.select === undefined
        )
      ).toHaveLength(2)
      expect(
        db.mcpReadExecution.findMany.mock.calls.filter(
          ([query]) => query?.select !== undefined
        )
      ).toHaveLength(2)
      expect(db.mcpEditExecution.findMany).toHaveBeenCalledTimes(2)
      expect(db.mcpEditNamespace.findMany).toHaveBeenCalledTimes(2)
      expect(logger.info).not.toHaveBeenCalled()
    } finally {
      await (plugin.onDispose as () => void)()
      vi.useRealTimers()
    }
  })

  it('logs failed cleanup pages and purge acknowledgements while later pages progress and retry', async () => {
    const { db } = fixture()
    const now = new Date()
    const namespaces = Array.from({ length: 101 }, (_, index) => ({
      id: `connection-${String(index).padStart(3, '0')}`,
      actorId: 'alice',
      clientId: 'client',
      retiredAt: null
    }))
    db.mcpEditExecution.findMany.mockResolvedValue([])
    db.mcpEditNamespace.findMany.mockResolvedValue([])
    const pages = () =>
      db.mcpEditNamespace.findMany
        .mockResolvedValueOnce(namespaces.slice(0, 100) as never)
        .mockResolvedValueOnce(namespaces.slice(100) as never)
    let failPage = true
    let failAcknowledgement = true
    vi.mocked(postJson).mockImplementation(async (url, body) => {
      if (url.endsWith('/connections')) {
        if (failPage) {
          failPage = false
          throw new Error(`private payload ${config.authoritySecret}`)
        }
        const { connectionIds } = body as { connectionIds: string[] }
        return {
          observedAt: now.toISOString(),
          connections: connectionIds.map((id) => ({
            id,
            userId: 'alice',
            clientId: 'client',
            expiresAt: new Date(now.getTime() + 60000).toISOString(),
            revokedAt: null,
            historyGeneration: 0,
            accountRetired: false,
            historyPurgeRequestedAt: now.toISOString()
          }))
        }
      }
      if (url.endsWith('/purge-complete') && failAcknowledgement) {
        failAcknowledgement = false
        throw new Error(`private purge payload ${config.authoritySecret}`)
      }
      return {}
    })
    const logger = { info: vi.fn() }
    const handler = createJourneyReadHandler(config, db, logger, {
      now: () => now
    })
    pages()

    await handler.reconcile()

    expect(logger.info.mock.calls).toEqual([
      [{ event: 'mcp_edit_cleanup_pending', failed: 101 }]
    ])
    expect(db.mcpEditAudit.deleteMany).toHaveBeenCalledWith({
      where: { namespaceId: namespaces[100].id, expiresAt: { lte: now } }
    })
    expect(postJson).toHaveBeenCalledWith(
      'https://auth.example/internal/reads/purge-complete',
      { connectionId: namespaces[100].id, requestedAt: now.toISOString() },
      expect.any(String)
    )
    pages()
    logger.info.mockClear()
    await handler.reconcile()
    expect(logger.info).not.toHaveBeenCalled()
    expect(db.mcpEditAudit.deleteMany).toHaveBeenCalledTimes(102)
  })

  it.each([
    {
      language: {
        id: '529',
        name: [{ value: 'English', languageId: '529', primary: true }]
      },
      name: 'English'
    },
    {
      language: {
        id: '20615',
        name: [{ value: '普通話', languageId: '20615', primary: true }]
      },
      name: '普通話'
    },
    {
      language: {
        id: '20615',
        name: [
          { value: '普通話', languageId: '20615', primary: true },
          { value: 'Mandarin Chinese', languageId: '529', primary: false }
        ]
      },
      name: 'Mandarin Chinese'
    },
    ...['', ' \t\n'].flatMap((value) => [
      {
        language: {
          id: '20615',
          name: [
            { value, languageId: '529', primary: false },
            { value: '普通話', languageId: '20615', primary: true }
          ]
        },
        name: '普通話'
      },
      {
        language: {
          id: '20615',
          name: [{ value, languageId: '20615', primary: true }]
        },
        name: null
      },
      {
        language: {
          id: '20615',
          name: [
            { value, languageId: '529', primary: false },
            { value, languageId: '20615', primary: true }
          ]
        },
        name: null
      },
      {
        language: {
          id: '529',
          name: [{ value, languageId: '529', primary: true }]
        },
        name: null
      }
    ]),
    { language: { id: '529', name: [] }, name: null },
    { language: null, name: null }
  ])(
    'reads language name $name alongside its ID without exposing team data',
    async ({ language, name }) => {
      const languageId = language?.id ?? '529'
      const { invoke, db } = fixture(false, languageId)
      db.journey.findUniqueOrThrow.mockResolvedValue({
        title: 'private-title',
        languageId,
        displayTitle: null,
        seoTitle: null,
        chatButtons: []
      } as never)
      const schema = buildSchema(`
        type LanguageName { value: String!, languageId: ID!, primary: Boolean! }
        type Language { id: ID!, name(languageId: ID, primary: Boolean): [LanguageName!]! }
        type Query { language(id: ID!): Language }
      `)
      vi.mocked(graphqlRequest).mockImplementation(async (query, variables) => {
        const result = await graphql({
          schema,
          source: query,
          variableValues: variables,
          rootValue: {
            language: language && {
              id: language.id,
              name: (args: { languageId?: string; primary?: boolean }) =>
                language.name.filter((entry) =>
                  args.languageId == null && args.primary == null
                    ? entry.languageId === '529' || entry.primary
                    : entry.languageId === args.languageId ||
                      entry.primary === args.primary
                )
            }
          }
        })
        expect(result.errors).toBeUndefined()
        return result.data ?? {}
      })
      const request = readRequest.parse({
        tool: 'journey_read',
        input: { journeyId: 'journey', view: 'settings' }
      })

      const response = await invoke(request, {
        requestHash: fingerprint(request)
      })
      expect(response.status).toBe(200)
      const { data } = await response.json()
      expect(data.settings).toMatchObject({
        languageId,
        languageName: name
      })
      expect(graphqlRequest).toHaveBeenCalledWith(expect.any(String), {
        id: languageId
      })
      expect(data).not.toHaveProperty('team')
      expect(data).not.toHaveProperty('teamId')
      expect(data.settings).not.toHaveProperty('team')
      expect(data.settings).not.toHaveProperty('teamId')
      expect(
        (
          await invoke(
            request,
            { requestHash: fingerprint(request) },
            'output',
            fingerprint(data)
          )
        ).status
      ).toBe(200)
    }
  )

  it('requires a fresh read if the language changes while resolving its name', async () => {
    const { invoke, db } = fixture()
    db.journey.findUniqueOrThrow.mockResolvedValue({
      languageId: '21028',
      chatButtons: []
    } as never)
    vi.mocked(graphqlRequest).mockResolvedValue({
      language: { id: '529', name: [{ value: 'English', primary: true }] }
    })
    const request = readRequest.parse({
      tool: 'journey_read',
      input: { journeyId: 'journey', view: 'settings' }
    })

    const response = await invoke(request, {
      requestHash: fingerprint(request)
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      data: {
        contractVersion: '1',
        kind: 'read_failure',
        code: 'REVISION_CONFLICT'
      }
    })
  })

  it('preserves ordinary read-size failures during output authorization', async () => {
    const { invoke, db } = fixture()
    vi.mocked(graphqlRequest).mockResolvedValue({
      language: { id: '529', name: [{ value: 'English', primary: true }] }
    })
    db.journey.findUniqueOrThrow.mockResolvedValue({
      languageId: '529',
      chatButtons: Array.from({ length: 101 }, () => ({}))
    } as never)
    const request = readRequest.parse({
      tool: 'journey_read',
      input: { journeyId: 'journey', view: 'settings' }
    })
    const identity = { requestHash: fingerprint(request) }
    const failure = {
      contractVersion: '1',
      kind: 'read_failure',
      code: 'LIMIT_EXCEEDED'
    }
    const response = await invoke(request, identity)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: failure })
    db.mcpReadExecution.findUnique.mockResolvedValue({
      status: 'settled',
      failureCode: 'LIMIT_EXCEEDED'
    } as never)
    expect(
      (await invoke(request, identity, 'output', fingerprint(failure))).status
    ).toBe(200)
  })

  it.each(['allowed', 'revoked', 'expired'] as const)(
    'releases protected library search results only with a fresh decision (%s)',
    async (access) => {
      const { invoke } = fixture(true)
      const request = readRequest.parse({
        tool: 'journey_media_search',
        input: { journeyId: 'journey', source: 'library', limit: 20 }
      })
      const identity = {
        mode: 'edit',
        scope: 'journeys:edit',
        requestHash: fingerprint(request)
      }
      const outputPermit = '22222222-2222-4222-8222-222222222222'
      let now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
      const phases: string[] = []
      let searches = 0
      vi.mocked(postJson).mockImplementation(async (url, body) => {
        const permit = body as { stage?: string; permitId?: string }
        if (url.endsWith('/prepare'))
          return {
            permitId: permit.stage === 'output' ? outputPermit : permitId
          }
        if (
          url.endsWith('/accept') &&
          permit.permitId === outputPermit &&
          access === 'expired'
        )
          now += authoringDecisionWindowMs + 1
        return {}
      })
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(async (url, options) => {
          if (typeof options?.body !== 'string')
            throw new Error('Expected serialized request')
          if (url === config.authoringUrl) {
            const credential = new Headers(options.headers).get(
              'x-mcp-context'
            )!
            const plan = authoringPlan.parse(JSON.parse(options.body))
            expect(plan.features).toEqual(['mediaLibrary'])
            phases.push(plan.phase)
            if (access === 'revoked' && searches === 2)
              return Response.json(
                { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
                { status: 403 }
              )
            return Response.json(
              issueAuthoringDecision(
                credential,
                plan,
                verifyReadCredential(credential, config),
                config.internalSecret
              )
            )
          }
          expect(url).toBe('https://media.example/mcp/media-sources')
          expect(JSON.parse(options.body)).toMatchObject({
            mediaLibraryAllowed: true
          })
          searches++
          return Response.json({
            data: { items: [{ id: 'library-image' }], nextCursor: null }
          })
        })
      )

      try {
        const preview = await invoke(request, identity)
        expect(preview.status).toBe(200)
        const { data } = await preview.json()
        const output = await invoke(
          request,
          identity,
          'output',
          fingerprint(data)
        )

        expect(searches).toBe(2)
        expect(output.status).toBe(access === 'allowed' ? 200 : 403)
        expect(phases).toEqual(['planning', 'planning', 'commit'])
        if (access === 'allowed') {
          expect(await output.json()).toEqual({ permitId: outputPermit })
        } else {
          expect(await output.json()).toEqual({
            error: 'ACCESS_DENIED_OR_NOT_FOUND'
          })
          expect(postJson).toHaveBeenCalledWith(
            'https://auth.example/internal/reads/deny',
            expect.objectContaining({ permitId: outputPermit }),
            expect.any(String)
          )
        }
      } finally {
        clock.mockRestore()
        vi.unstubAllGlobals()
      }
    }
  )

  it('requires a fresh report result hash and current journey rights when a rejection becomes ready during output', async () => {
    const { invoke, journey } = fixture(true)
    const request = readRequest.parse({
      tool: 'journey_media_report_failure',
      input: { journeyId: 'journey', jobId: permitId, httpStatus: 415 }
    })
    const identity = {
      mode: 'edit',
      scope: 'journeys:edit',
      requestHash: fingerprint(request)
    }
    let ready = false
    vi.mocked(postJson).mockImplementation(async (url) => {
      if (url === 'https://gateway.example/mcp/media')
        return ready
          ? { data: { reportCloudflareUploadFailure: true } }
          : {
              errors: [
                {
                  extensions: {
                    code: 'MEDIA_UPLOAD_FAILED',
                    reason: 'UNSUPPORTED_IMAGE',
                    httpStatus: 415
                  }
                }
              ]
            }
      return url.endsWith('/prepare') ? { permitId } : {}
    })
    const { data: failed } = await (await invoke(request, identity)).json()
    expect(failed).toMatchObject({
      state: 'failed',
      failure: { reason: 'UNSUPPORTED_IMAGE' }
    })
    ready = true
    const stale = await invoke(request, identity, 'output', fingerprint(failed))
    expect(stale.status).toBe(403)
    expect(await stale.json()).toEqual({ error: 'ACCESS_DENIED_OR_NOT_FOUND' })
    const { data: refreshed } = await (
      await invoke(request, { ...identity, requestId: randomUUID() })
    ).json()
    expect(refreshed).toMatchObject({
      state: 'ready',
      asset: { source: 'upload', jobId: permitId }
    })
    expect(
      (await invoke(request, identity, 'output', fingerprint(refreshed))).status
    ).toBe(200)
    journey.team.userTeams = []
    expect(
      (await invoke(request, identity, 'output', fingerprint(refreshed))).status
    ).toBe(403)
  })

  it.each(
    (['video_upload', 'image_generation'] as const).flatMap((kind) =>
      (['ready', 'failed'] as const).map((state) => ({ kind, state }))
    )
  )(
    'requires the current $kind status hash and authorization after processing becomes $state',
    async ({ kind, state }) => {
      const { invoke, journey } = fixture(true)
      const request = readRequest.parse({
        tool: 'journey_media_status',
        input: {
          journeyId: 'journey',
          jobId: permitId,
          ...(kind === 'video_upload' ? { kind } : { resume: false })
        }
      })
      const identity = {
        mode: 'edit',
        scope: 'journeys:edit',
        requestHash: fingerprint(request)
      }
      let currentState = 'processing'
      vi.mocked(postJson).mockImplementation(async (url) => {
        if (url !== 'https://gateway.example/mcp/media')
          return url.endsWith('/prepare') ? { permitId } : {}
        return currentState === 'failed'
          ? { errors: [{ extensions: { code: 'MEDIA_UPLOAD_FAILED' } }] }
          : {
              data: {
                getMyMuxVideo: {
                  id: permitId,
                  readyToStream: currentState === 'ready',
                  playbackId: currentState === 'ready' ? 'playback' : null,
                  duration: 10
                }
              }
            }
      })
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(async () =>
          Response.json({
            data: {
              contractVersion: '1',
              kind: 'media_job',
              mediaKind: kind,
              journeyId: 'journey',
              jobId: permitId,
              state: currentState,
              ...(currentState === 'ready'
                ? { asset: { source: 'upload', jobId: permitId } }
                : {})
            }
          })
        )
      )
      const originalProbeImplementation = vi
        .mocked(probeMediaAvailability)
        .getMockImplementation()!
      vi.mocked(probeMediaAvailability).mockResolvedValue(
        configuredMedia({
          NODE_ENV: 'test',
          MCP_MEDIA_ENABLED: 'true',
          MCP_IMAGE_UPLOADS_ENABLED: 'true',
          MCP_VIDEO_UPLOADS_ENABLED: String(kind === 'video_upload'),
          MCP_IMAGE_GENERATION_ENABLED: String(kind === 'image_generation')
        })
      )
      try {
        const initial = await invoke(request, identity)
        expect(initial.status).toBe(200)
        const { data: processing } = await initial.json()
        expect(processing.state).toBe('processing')
        currentState = state
        expect(
          (await invoke(request, identity, 'output', fingerprint(processing)))
            .status
        ).toBe(403)
        const observed = await invoke(request, {
          ...identity,
          requestId: randomUUID()
        })
        expect(observed.status).toBe(200)
        const { data: current } = await observed.json()
        expect(current.state).toBe(state)
        if (state === 'ready') expect(current.asset).toBeDefined()
        else expect(current.asset).toBeUndefined()
        const hash = fingerprint(current)
        expect((await invoke(request, identity, 'output', hash)).status).toBe(
          200
        )
        currentState = state === 'ready' ? 'failed' : 'ready'
        expect((await invoke(request, identity, 'output', hash)).status).toBe(
          403
        )
        currentState = state
        expect(
          (
            await invoke(
              request,
              { ...identity, expiresAt: Date.now() - 1 },
              'output',
              hash
            )
          ).status
        ).toBe(403)
        journey.team.userTeams = []
        const revoked = await invoke(request, identity, 'output', hash)
        expect(revoked.status).toBe(403)
        expect(await revoked.json()).toEqual({
          error: 'ACCESS_DENIED_OR_NOT_FOUND'
        })
      } finally {
        vi.mocked(probeMediaAvailability).mockImplementation(
          originalProbeImplementation
        )
        vi.unstubAllGlobals()
      }
    }
  )

  it('settles a cancellation conflict and rechecks its ownership, access and grant before output', async () => {
    const { invoke, db, journey } = fixture(true)
    const request = readRequest.parse({
      tool: 'journey_media_cancel',
      input: {
        journeyId: 'journey',
        jobId: permitId,
        idempotencyKey: 'conflict'
      }
    })
    const identity = {
      mode: 'edit',
      scope: 'journeys:edit',
      requestHash: fingerprint(request)
    }
    const failure = {
      contractVersion: '1',
      kind: 'read_failure',
      code: 'IDEMPOTENCY_KEY_REUSED'
    }
    let owned = true
    let conflict = true
    const media = vi.fn<typeof fetch>(async (_url, options) => {
      if (typeof options?.body !== 'string')
        throw new Error('Expected serialized Media request')
      const body = JSON.parse(options.body)
      if (body.stage === 'read')
        return Response.json({ error: failure.code }, { status: 403 })
      if (!owned)
        return Response.json(
          { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
          { status: 403 }
        )
      return Response.json({
        data: conflict
          ? failure
          : { contractVersion: '1', kind: 'media_job', jobId: permitId }
      })
    })
    vi.stubGlobal('fetch', media)
    try {
      const response = await invoke(request, identity)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ data: failure })
      expect(db.mcpReadExecution.update).toHaveBeenCalledWith({
        where: { id: permitId },
        data: expect.objectContaining({
          status: 'settled',
          failureCode: 'IDEMPOTENCY_KEY_REUSED'
        })
      })
      db.mcpReadExecution.findUnique.mockResolvedValue({
        status: 'settled',
        failureCode: failure.code
      } as never)
      const output = () =>
        invoke(request, identity, 'output', fingerprint(failure))
      expect((await output()).status).toBe(200)
      expect(
        (
          await invoke(
            request,
            identity,
            'output',
            fingerprint({ ...failure, code: 'LIMIT_EXCEEDED' })
          )
        ).status
      ).toBe(403)
      conflict = false
      expect((await output()).status).toBe(403)
      conflict = true
      owned = false
      expect((await output()).status).toBe(403)
      owned = true
      journey.aiEditingEnabled = false
      expect((await output()).status).toBe(403)
      journey.aiEditingEnabled = true
      db.journeyProfile.findUnique.mockResolvedValueOnce(null)
      expect((await output()).status).toBe(403)
      journey.team.userTeams = []
      expect((await output()).status).toBe(403)
      journey.team.userTeams = [{ userId: 'alice', role: 'member' }]
      vi.mocked(postJson).mockImplementation(async (url) => {
        if (url.endsWith('/accept')) throw new Error('revoked grant')
        return url.endsWith('/prepare') ? { permitId } : {}
      })
      const revoked = await output()
      expect(revoked.status).toBe(403)
      expect(await revoked.json()).toEqual({
        error: 'ACCESS_DENIED_OR_NOT_FOUND'
      })
      const requests = media.mock.calls.map(([, options]) => {
        if (typeof options?.body !== 'string')
          throw new Error('Expected serialized Media request')
        return JSON.parse(options.body)
      })
      expect(requests.filter(({ stage }) => stage === 'read')).toHaveLength(1)
      expect(
        requests.every((body) => body.request.tool === 'journey_media_cancel')
      ).toBe(true)
      expect(requests.slice(1).every(({ stage }) => stage === 'output')).toBe(
        true
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([
    { kind: 'image_upload', code: 'IDEMPOTENCY_KEY_REUSED' },
    { kind: 'video_upload', code: 'IDEMPOTENCY_KEY_REUSED' },
    { kind: 'image_generation', code: 'IDEMPOTENCY_KEY_REUSED' },
    { kind: 'image_generation', code: 'LIMIT_EXCEEDED' },
    { kind: 'image_upload', code: 'LIMIT_EXCEEDED' },
    { kind: 'video_upload', code: 'LIMIT_EXCEEDED' }
  ] as const)(
    'settles an authorized $kind $code and checks output without replaying allocation',
    async ({ kind, code }) => {
      const { invoke, db, journey } = fixture(true)
      const request = readRequest.parse({
        tool: 'journey_media_start',
        input: {
          journeyId: 'journey',
          kind,
          idempotencyKey: 'conflict',
          ...(kind === 'image_generation'
            ? { prompt: 'A synthetic landscape' }
            : {
                file: {
                  name: kind === 'image_upload' ? 'one.png' : 'one.mp4',
                  mime: kind === 'image_upload' ? 'image/png' : 'video/mp4',
                  size: 100,
                  sha256: 'a'.repeat(64)
                }
              })
        }
      })
      const identity = {
        mode: 'edit',
        scope: 'journeys:edit',
        requestHash: fingerprint(request)
      }
      const failure = {
        contractVersion: '1',
        kind: 'read_failure',
        code
      }
      const allocation = vi.fn(async () => ({
        errors: [
          {
            message: 'private provider details',
            extensions: { code }
          }
        ]
      }))
      vi.mocked(postJson).mockImplementation(async (url) => {
        if (url === 'https://gateway.example/mcp/media') return allocation()
        return url.endsWith('/prepare') ? { permitId } : {}
      })
      const generation = vi.fn(async () =>
        Response.json(
          {
            error: code
          },
          { status: 403 }
        )
      )
      vi.stubGlobal('fetch', generation)
      try {
        const response = await invoke(request, identity)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ data: failure })
        expect(db.mcpReadExecution.update).toHaveBeenCalledWith({
          where: { id: permitId },
          data: expect.objectContaining({
            status: 'settled',
            failureCode: code
          })
        })
        db.mcpReadExecution.findUnique.mockResolvedValue({
          status: 'settled',
          failureCode: code
        } as never)
        expect(
          (await invoke(request, identity, 'output', fingerprint(failure)))
            .status
        ).toBe(200)
        expect(
          (
            await invoke(
              request,
              identity,
              'output',
              fingerprint({ ...failure, code: 'REVISION_CONFLICT' })
            )
          ).status
        ).toBe(403)
        journey.aiEditingEnabled = false
        const revoked = await invoke(
          request,
          identity,
          'output',
          fingerprint(failure)
        )
        expect(revoked.status).toBe(403)
        expect(await revoked.json()).toEqual({
          error: 'ACCESS_DENIED_OR_NOT_FOUND'
        })
        journey.aiEditingEnabled = true
        db.journeyProfile.findUnique.mockResolvedValueOnce(null)
        expect(
          (await invoke(request, identity, 'output', fingerprint(failure)))
            .status
        ).toBe(403)
        journey.team.userTeams = []
        expect(
          (await invoke(request, identity, 'output', fingerprint(failure)))
            .status
        ).toBe(403)
        expect(
          kind === 'image_generation' ? generation : allocation
        ).toHaveBeenCalledTimes(1)
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it('routes file allocation and protected output through Gateway without a source gate or upload job', async () => {
    const { invoke, db } = fixture(true)
    const request = readRequest.parse({
      tool: 'journey_media_start',
      input: {
        journeyId: 'journey',
        kind: 'image_upload',
        idempotencyKey: 'file',
        file: {
          name: 'one.png',
          mime: 'image/png',
          size: 100,
          sha256: 'a'.repeat(64)
        }
      }
    })
    const overrides = {
      mode: 'edit',
      scope: 'journeys:edit',
      requestHash: fingerprint(request)
    }
    vi.mocked(postJson).mockImplementation(async (url) =>
      url === 'https://gateway.example/mcp/media'
        ? {
            data: {
              createCloudflareUploadByFile: {
                id: permitId,
                uploadUrl: 'https://upload.imagedelivery.net/capability'
              }
            }
          }
        : url.endsWith('/prepare')
          ? { permitId }
          : {}
    )
    const response = await invoke(request, overrides)
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data).toMatchObject({
      kind: 'media_upload',
      jobId: permitId,
      state: 'provider_allocated'
    })
    expect(
      (await invoke(request, overrides, 'output', fingerprint(data))).status
    ).toBe(200)
    expect(postJson).toHaveBeenCalledWith(
      'https://gateway.example/mcp/media',
      expect.objectContaining({ request, permitId, stage: 'output' }),
      expect.stringMatching(/^MCP /),
      15000
    )
    expect(postJson).toHaveBeenCalledWith(
      'https://auth.example/internal/reads/prepare',
      expect.objectContaining({ media: false }),
      expect.any(String)
    )
    expect(db.block.update).not.toHaveBeenCalled()
    expect(db.journeyRevision.update).not.toHaveBeenCalled()
  })

  it('starts explicitly authorized planning activity without changing journey content', async () => {
    const { db, invoke } = fixture()
    const request = {
      tool: 'journey_activity',
      input: {
        journeyId: 'journey',
        action: 'start',
        activityId: randomUUID(),
        idempotencyKey: randomUUID()
      }
    } satisfies ReadRequest
    const response = await invoke(request, {
      mode: 'edit',
      scope: 'journeys:edit',
      requestHash: fingerprint(request)
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: {
        kind: 'journey_activity',
        active: true,
        activityId: request.input.activityId
      }
    })
    expect(db.mcpJourneyActivity.upsert).toHaveBeenCalledOnce()
    expect(db.block.update).not.toHaveBeenCalled()
    expect(db.journeyRevision.update).not.toHaveBeenCalled()
  })

  it('releases the stored activity receipt under fresh rights without renewing during output', async () => {
    const { db, invoke } = fixture()
    const request = {
      tool: 'journey_activity',
      input: {
        journeyId: 'journey',
        action: 'start',
        activityId: randomUUID(),
        idempotencyKey: randomUUID()
      }
    } satisfies ReadRequest
    const identity = {
      mode: 'edit',
      scope: 'journeys:edit',
      requestHash: fingerprint(request)
    }
    const first = await invoke(request, identity)
    expect(first.status).toBe(200)
    const { data } = await first.json()
    const stored = db.mcpJourneyActivitySignal.create.mock.calls[0][0].data
    db.mcpJourneyActivitySignal.findUnique.mockResolvedValue(stored as never)
    const output = await invoke(request, identity, 'output', fingerprint(data))
    expect(output.status).toBe(200)
    expect(db.mcpJourneyActivity.upsert).toHaveBeenCalledTimes(1)
    vi.mocked(postJson).mockRejectedValue(new Error('revoked'))
    expect(
      (await invoke(request, identity, 'output', fingerprint(data))).status
    ).toBe(403)
  })

  it.each(['view', 'wrong-journey', 'no-edit-rights', 'disabled', 'revoked'])(
    'denies activity for %s before storing presence',
    async (reason) => {
      const { db, journey, invoke } = fixture()
      const request = {
        tool: 'journey_activity',
        input: {
          journeyId: 'journey',
          action: 'start',
          activityId: randomUUID(),
          idempotencyKey: randomUUID()
        }
      } satisfies ReadRequest
      if (reason === 'no-edit-rights') journey.team.userTeams = []
      if (reason === 'disabled') journey.aiEditingEnabled = false
      if (reason === 'revoked')
        vi.mocked(postJson).mockRejectedValue(new Error('Access denied'))
      const response = await invoke(request, {
        mode: reason === 'view' ? 'view' : 'edit',
        scope: 'journeys:edit',
        journeyIds: reason === 'wrong-journey' ? ['other'] : ['journey'],
        requestHash: fingerprint(request)
      })
      expect(response.status).toBe(403)
      expect(db.mcpJourneyActivity.upsert).not.toHaveBeenCalled()
    }
  )

  it('settles and cleans up accepted work while Redis delivery readiness never resolves', async () => {
    const { db } = fixture()
    db.mcpEditExecution.findMany.mockResolvedValue([])
    db.mcpEditNamespace.findMany.mockResolvedValue([])
    db.mcpEditEffect.findMany
      .mockResolvedValueOnce([
        {
          id: 'intent',
          payload: { version: '1', revision: '2', paths: ['/home/live'] }
        }
      ] as never)
      .mockResolvedValue([])
    deliveryQueue.getJob.mockImplementation(() => new Promise(() => undefined))
    const handler = createJourneyReadHandler(config, db)
    const plugin = useJourneyMcpReads(handler)
    try {
      ;(plugin.onYogaInit as () => void)()
      await vi.waitFor(
        () => expect(db.mcpEditNamespace.findMany).toHaveBeenCalled(),
        { timeout: 200 }
      )
      await handler.reconcile()
      expect(db.mcpEditExecution.findMany).toHaveBeenCalledTimes(2)
    } finally {
      await (plugin.onDispose as () => void)()
    }
  })

  it('withholds unconfigured media while advertising content commands for eligible draft and published journeys', async () => {
    const { invoke, db, journey } = fixture()
    journey.status = 'draft'
    db.journey.findMany.mockReset().mockResolvedValue([journey] as never)
    const request = { tool: 'journeys_list' as const, input: { limit: 50 } }
    const overrides = {
      requestHash: fingerprint(request),
      journeyIds: [],
      mode: 'edit'
    }
    const { data } = await (await invoke(request, overrides)).json()
    expect(data.journeys[0].allowedOperations).toEqual(
      expect.arrayContaining([
        'journey_edit',
        'journey_history',
        'journey_undo',
        'journey_redo',
        'journey_operation_get'
      ])
    )
    expect(data.journeys[0].commands).toEqual(
      expect.arrayContaining([
        'typography_set',
        'button_set',
        'step_add',
        'response_set'
      ])
    )
    expect(data.journeys[0].commands).not.toContain('image_set')
    expect(
      (await invoke(request, overrides, 'output', fingerprint(data))).status
    ).toBe(200)
    journey.status = 'published'
    const published = await (await invoke(request, overrides)).json()
    expect(published.data.journeys[0].allowedOperations).toContain(
      'journey_edit'
    )
    expect(published.data.journeys[0].commands).toContain('step_add')
    expect(published.data.journeys[0].commands).not.toContain('image_set')
  })

  it.each(['edit', 'view'])(
    'discovers configured media only with current %s authority',
    async (mode) => {
      const { invoke, db, journey } = fixture(true)
      db.journey.findMany.mockReset().mockResolvedValue([journey] as never)
      const request = { tool: 'journeys_list' as const, input: { limit: 50 } }
      const { data } = await (
        await invoke(request, {
          requestHash: fingerprint(request),
          journeyIds: [],
          mode
        })
      ).json()
      expect(data.journeys[0].commands.includes('image_set')).toBe(
        mode === 'edit'
      )
      expect(
        data.journeys[0].allowedOperations.includes('journey_media_start')
      ).toBe(mode === 'edit')
      expect(data.mediaAvailability.imageUploads).toBe(mode === 'edit')
    }
  )

  it('releases an explicit restart result through normal admission after a snapshot change', async () => {
    const { invoke, db, journey } = fixture()
    db.journey.findMany.mockReset().mockImplementation((args) => {
      const ids = args?.where?.id
      const selectedIds =
        typeof ids === 'object' && Array.isArray(ids.in) ? ids.in : undefined
      const selected = selectedIds
        ? [journey].filter(({ id }) => selectedIds.includes(id))
        : [journey]
      return Promise.resolve(selected) as never
    })
    const request = {
      tool: 'journeys_list' as const,
      input: {
        cursor: discoveryCursor('a'.repeat(64), 50, config.internalSecret),
        limit: 50
      }
    }
    const overrides = { requestHash: fingerprint(request), journeyIds: [] }
    const response = await invoke(request, overrides)
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data).toEqual({
      contractVersion: '1',
      kind: 'read_failure',
      code: 'REVISION_CONFLICT'
    })
    expect(
      (await invoke(request, overrides, 'output', fingerprint(data))).status
    ).toBe(200)
  })

  it('reports Media availability without adding capabilities to dynamic discovery', async () => {
    const { invoke, db, journey } = fixture()
    db.journey.findMany.mockReset().mockResolvedValue([journey] as never)
    const request = { tool: 'journeys_list' as const, input: { limit: 50 } }
    const overrides = { requestHash: fingerprint(request), journeyIds: [] }

    const response = await invoke(request, overrides)
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data).toMatchObject({
      mediaAvailability: { state: 'disabled', sources: false },
      journeys: [
        {
          id: journey.id,
          allowedOperations: ['journey_read']
        }
      ],
      nextCursor: null
    })
    expect(
      (await invoke(request, overrides, 'output', fingerprint(data))).status
    ).toBe(200)
  })

  it('returns the Admin editor link for an authorized journey without visitor effects', async () => {
    const { invoke, db } = fixture()
    const response = await invoke()
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    const { data } = await response.json()
    expect(data).toMatchObject({
      journeyId: 'journey',
      adminLink: 'https://admin.example/journeys/journey',
      allowedOperations: ['journey_read']
    })
    expect(data).not.toHaveProperty('previewLink')
    expect(data).not.toHaveProperty('routeChecklist')
    expect(JSON.stringify(data)).not.toContain('/preview')
    expect(db.journey.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ aiEditingEnabled: true })
      })
    )
    expect(db.visitor.create).not.toHaveBeenCalled()
    expect(db.event.create).not.toHaveBeenCalled()
  })

  it.each(['subject', 'resource', 'payload', 'version', 'team'])(
    'denies changed %s before private output',
    async (change) => {
      const { invoke, journey } = fixture()
      if (change === 'team') {
        vi.mocked(postJson).mockImplementation(async (url) => {
          if (url.endsWith('/prepare')) {
            journey.teamId = 'forged-team'
            return { permitId }
          }
          return {}
        })
      }
      const response = await invoke(
        change === 'payload'
          ? { ...input, input: { ...input.input, revision: '2' } }
          : input,
        change === 'subject'
          ? { subject: 'bob' }
          : change === 'resource'
            ? { journeyIds: ['foreign'] }
            : change === 'version'
              ? { policyVersion: 2 }
              : {}
      )
      expect(response.status).toBe(403)
      expect(await response.text()).not.toContain('private-title')
    }
  )

  it('rechecks rights and setting before buffered output and contains stale gate denial', async () => {
    const { invoke, db } = fixture()
    const first = await invoke()
    const { data } = await first.json()
    db.journey.findMany
      .mockResolvedValueOnce([{ id: 'journey', teamId: 'team' }] as never)
      .mockResolvedValueOnce([])
    const denied = await invoke(input, {}, 'output', fingerprint(data))
    expect(denied.status).toBe(403)
    expect(await denied.text()).not.toContain('private-title')
    vi.mocked(postJson).mockImplementation(async (url) => {
      if (url.endsWith('/accept')) throw new Error('stale generation')
      return { permitId }
    })
    expect((await invoke()).status).toBe(403)
  })
})
