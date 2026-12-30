import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import {
  type McpMediaCancellation,
  type McpMediaExecution,
  type McpMediaJob,
  Prisma
} from '@core/prisma/media/client'
import { mockJourneyActivityOperations } from '@core/yoga/mcp/journeyActivity.mock'
import { fingerprint, postJson, readRequest } from '@core/yoga/mcp/readContract'

import { journeysPrismaMock } from '../../test/journeysPrismaMock'
import { mockMediaAllocations } from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'

import type { ImageGenerationProvider } from './mcpImageGenerationProvider'
import { mediaExecutorStopped } from './mcpMediaExecutor'
import { createMediaJobs } from './mcpMediaJobs'
import {
  type McpUploadContext,
  allocateMcpImageUpload,
  allocateMcpVideoUpload
} from './mcpMediaUpload'

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))
vi.mock('./mcpMediaExecutor', () => ({
  mediaExecutorIdentity: async () => ({}),
  mediaExecutorStopped: vi.fn(async () => false)
}))

const context = {
  userId: 'alice',
  connectionId: 'connection',
  journeyId: 'journey'
}
function resolved(value: unknown): never {
  return Promise.resolve(value) as never
}

function fixture(hooks: Parameters<typeof createMediaJobs>[3] = {}) {
  const media = prismaMock
  const journeys = journeysPrismaMock
  const operations = mockJourneyActivityOperations(journeys)
  journeys.mcpJourneyActivityOperation.findUnique.mockImplementation(
    ({ where }) => resolved(operations.get(where.id!) ?? null)
  )
  const generation = mockDeep<ImageGenerationProvider>()
  const allocations = mockMediaAllocations(media)
  const images = new Map<string, Record<string, unknown>>()
  const videos = new Map<string, Record<string, unknown>>()
  const legacyUploads = new Map<string, Record<string, unknown>>()
  media.mcpMediaLegacyUpload.findUnique.mockImplementation(({ where }) =>
    resolved(
      legacyUploads.get(
        JSON.stringify([where.kind_id!.kind, where.kind_id!.id])
      ) ?? null
    )
  )
  for (const [delegate, records] of [
    [media.cloudflareImage, images],
    [media.muxVideo, videos]
  ] as const) {
    delegate.findUnique.mockImplementation(({ where }) =>
      resolved(records.get(where.id!) ?? null)
    )
    delegate.findUniqueOrThrow.mockImplementation(({ where }) => {
      const record = records.get(where.id!)
      if (!record) throw new Error('Missing upload')
      return resolved(record)
    })
    delegate.create.mockImplementation(({ data }) => {
      const record = { uploadUrl: null, ...data }
      records.set(data.id!, record)
      return resolved(record)
    })
    delegate.update.mockImplementation(({ where, data }) => {
      const record = records.get(where.id!)!
      Object.assign(record, data)
      return resolved(record)
    })
  }
  const jobs = new Map<string, McpMediaJob>()
  const receipts = new Map<string, McpMediaExecution>()
  let allow = true
  let permissionHash = 'b'.repeat(64)
  let usage = 0
  let active = 0
  let now = new Date('2026-12-02T00:00:00Z')
  journeys.$transaction.mockImplementation((callback) =>
    resolved(
      typeof callback === 'function'
        ? callback(journeys)
        : Promise.all(callback)
    )
  )
  media.$queryRaw.mockImplementation(() => resolved([{ now }]))
  media.mcpMediaJob.findMany.mockImplementation(() =>
    resolved(
      [...jobs.values()].filter(
        (job) => job.active && job.kind !== 'image_generation'
      )
    )
  )
  media.mcpMediaExecution.count.mockResolvedValue(0)
  media.mcpMediaJob.count.mockImplementation((args) =>
    resolved(args?.where?.dispatchedAt ? usage : active)
  )
  media.mcpMediaJob.findUnique.mockImplementation((args) =>
    resolved(
      args.where.id
        ? jobs.get(args.where.id)
        : [...jobs.values()].find(
            (job) =>
              job.key === args.where.connectionId_key?.key &&
              job.connectionId === args.where.connectionId_key.connectionId
          )
    )
  )
  media.mcpMediaJob.findUniqueOrThrow.mockImplementation((args) =>
    resolved(jobs.get(args.where.id!))
  )
  media.mcpMediaJob.create.mockImplementation((args) => {
    const job = {
      id: randomUUID(),
      state: 'waiting_for_file',
      active: true,
      admittedAt: now,
      file: null,
      privatePurgedAt: null,
      resultExpiresAt: null,
      dispatchedAt: null,
      dispatchReceiptId: null,
      transferCompletedAt: null,
      receivedBytes: 0,
      ...args.data
    } as McpMediaJob
    jobs.set(job.id, job)
    return resolved(job)
  })
  media.mcpMediaJob.update.mockImplementation((args) => {
    const job = jobs.get(args.where.id!)!
    Object.assign(job, args.data)
    return resolved(job)
  })
  media.mcpMediaExecution.create.mockImplementation((args) => {
    const receipt = {
      status: 'prepared',
      createdAt: now,
      ...args.data
    } as McpMediaExecution
    receipts.set(receipt.id, receipt)
    return resolved(receipt)
  })
  media.mcpMediaExecution.findUniqueOrThrow.mockImplementation((args) =>
    resolved(receipts.get(args.where.id!))
  )
  media.mcpMediaExecution.updateMany.mockImplementation(({ where, data }) => {
    const receipt = receipts.get(where?.id as string)
    if (!receipt || receipt.status !== where?.status)
      return resolved({ count: 0 })
    Object.assign(receipt, data)
    return resolved({ count: 1 })
  })
  media.mcpMediaExecution.update.mockImplementation((args) => {
    const receipt = receipts.get(args.where.id!)!
    Object.assign(receipt, args.data)
    return resolved(receipt)
  })
  journeys.journey.findUnique.mockResolvedValue({
    teamId: 'team',
    team: { userTeams: [{ id: 'membership' }] }
  } as never)
  journeys.journey.findUniqueOrThrow.mockResolvedValue({
    teamId: 'team'
  } as never)
  journeys.journey.findFirst.mockResolvedValue({
    teamId: 'team',
    status: 'published',
    aiEditingGeneration: 1n
  } as never)
  journeys.journeyProfile.findUnique.mockResolvedValue({
    acceptedTermsAt: now
  } as never)
  vi.mocked(postJson).mockImplementation(async (url) => {
    if (url.endsWith('/prepare') || url.endsWith('/accept')) {
      if (!allow) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      return {
        permitId: randomUUID(),
        clientId: 'client',
        grantVersion: 1,
        permissionHash
      }
    }
    return { settled: true }
  })
  generation.dispatch.mockResolvedValue('processing')
  generation.status.mockResolvedValue('processing')
  const imageProvider = vi.fn(async (id: string) => ({
    id,
    uploadURL: 'https://upload.imagedelivery.net/controlled'
  }))
  const videoProvider = vi.fn(async (id: string) => ({
    id: `upload-${id}`,
    uploadUrl: 'https://storage.googleapis.com/controlled'
  }))
  const service = createMediaJobs(
    {
      authorityUrl: 'https://auth.example',
      authoritySecret: 'synthetic-authority-secret-at-least-32'
    },
    media,
    journeys,
    hooks,
    generation
  )
  const start = async (
    kind: 'image_upload' | 'video_upload' | 'image_generation',
    owner = context
  ) => {
    if (kind === 'image_generation') {
      const id = await service.admit(owner, {
        kind,
        idempotencyKey: 'generate',
        prompt: 'Explicit request'
      })
      await service.resume(owner, id)
      return id
    }
    const upload: McpUploadContext = {
      ...owner,
      teamId: 'team',
      grantVersion: 1,
      stage: 'read',
      input: readRequest.parse({
        tool: 'journey_media_start',
        input: {
          journeyId: owner.journeyId,
          kind,
          idempotencyKey: 'generate',
          file: {
            name: kind === 'image_upload' ? 'one.png' : 'one.mp4',
            mime: kind === 'image_upload' ? 'image/png' : 'video/mp4',
            size: 100,
            sha256: 'a'.repeat(64)
          }
        }
      }),
      check: async () => {
        if (!allow) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      },
      allocate: (operation) => operation()
    }
    const record =
      kind === 'image_upload'
        ? await allocateMcpImageUpload(upload, {}, imageProvider)
        : await allocateMcpVideoUpload(upload, {}, videoProvider)
    return record.id
  }
  return {
    providerCallCount: () =>
      imageProvider.mock.calls.length +
      videoProvider.mock.calls.length +
      generation.dispatch.mock.calls.length,
    start,
    images,
    videos,
    imageProvider,
    videoProvider,
    service,
    operations,
    media,
    journeys,
    generation,
    jobs,
    receipts,
    allocations,
    legacyUploads,
    deny: () => {
      allow = false
    },
    restore: () => {
      allow = true
    },
    changePermission: () => {
      permissionHash = 'c'.repeat(64)
    },
    usage: (value: number) => {
      usage = value
    },
    active: (value: number) => {
      active = value
    },
    advance: (milliseconds = 3600001) => {
      now = new Date(now.getTime() + milliseconds)
    },
    admit: () =>
      service.admit(context, {
        kind: 'image_generation',
        idempotencyKey: 'original',
        prompt: 'Explicit generation request'
      })
  }
}

describe('media job owner with controlled database and authority', () => {
  afterEach(() => vi.useRealTimers())

  it('observes fresh and replayed admissions under current authority with one dispatch', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-12-02T00:00:00Z'))
    const f = fixture()
    const input = {
      kind: 'image_generation' as const,
      idempotencyKey: 'original',
      prompt: 'Explicit generation request'
    }
    const request = {
      tool: 'journey_media_start' as const,
      input: { journeyId: 'journey', ...input }
    }
    const id = await f.admit()
    const initial = await f.service.observeForOutput(context, request)
    expect(initial.data).toMatchObject({ jobId: id, state: 'dispatch_pending' })
    await f.service.resume(context, id)
    const polls = f.generation.status.mock.calls.length
    const observed = await f.service.observeForOutput(context, request)
    expect(observed.data).toMatchObject({ jobId: id, state: 'processing' })
    expect(await f.service.admit(context, input)).toBe(id)
    expect((await f.service.observeForOutput(context, request)).data).toEqual(
      observed.data
    )
    await expect(
      f.service.observeForOutput(context, {
        ...request,
        input: { ...request.input, prompt: 'Changed payload' }
      })
    ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    await expect(
      f.service.observeForOutput(context, {
        ...request,
        input: { ...request.input, idempotencyKey: 'missing' }
      })
    ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    await expect(
      f.service.observeForOutput({ ...context, journeyId: 'other' }, request)
    ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    f.deny()
    await expect(f.service.observeForOutput(context, request)).rejects.toThrow(
      'ACCESS_DENIED_OR_NOT_FOUND'
    )
    expect(f.media.mcpMediaJob.create).toHaveBeenCalledOnce()
    expect(f.generation.dispatch).toHaveBeenCalledOnce()
    expect(f.generation.status).toHaveBeenCalledTimes(polls)
  })

  it('preserves the cancellation receipt across a transition and exact replay without another effect', async () => {
    const f = fixture()
    let receipt: McpMediaCancellation | null = null
    f.media.mcpMediaCancellation.findUnique.mockImplementation(() =>
      resolved(receipt)
    )
    f.media.mcpMediaCancellation.create.mockImplementation(({ data }) => {
      receipt = data as McpMediaCancellation
      return resolved(receipt)
    })
    const id = await f.start('image_generation')
    const polls = f.generation.status.mock.calls.length
    const request = {
      tool: 'journey_media_cancel' as const,
      input: { journeyId: 'journey', jobId: id, idempotencyKey: 'cancel' }
    }
    await expect(f.service.observeForOutput(context, request)).rejects.toThrow(
      'ACCESS_DENIED_OR_NOT_FOUND'
    )
    const cancellation = await f.service.cancel(context, id, 'cancel')
    const initial = await f.service.observeForOutput(context, request)
    expect(initial.data).toMatchObject({
      jobId: id,
      state: 'cancel_requested',
      cancellation
    })
    Object.assign(f.jobs.get(id)!, { state: 'cancelled', active: false })
    expect(
      (await f.service.observeForOutput(context, request)).data
    ).toMatchObject({ jobId: id, state: 'cancelled', cancellation })
    expect(await f.service.cancel(context, id, 'cancel')).toEqual(cancellation)
    expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledOnce()
    expect(
      f.media.mcpMediaJob.update.mock.calls.filter(
        ([args]) => args.data.state === 'cancel_requested'
      )
    ).toHaveLength(1)
    f.advance(30 * 86400000)
    expect(
      (await f.service.observeForOutput(context, request)).data
    ).toMatchObject({ cancellation: { code: 'RESULT_EXPIRED' } })
    f.media.mcpMediaCancellation.findUnique.mockResolvedValue({
      ...receipt!,
      jobId: 'other'
    })
    expect((await f.service.observeForOutput(context, request)).data).toEqual({
      contractVersion: '1',
      kind: 'read_failure',
      code: 'IDEMPOTENCY_KEY_REUSED'
    })
    f.deny()
    await expect(f.service.observeForOutput(context, request)).rejects.toThrow(
      'ACCESS_DENIED_OR_NOT_FOUND'
    )
    expect(f.generation.dispatch).toHaveBeenCalledOnce()
    expect(f.generation.status).toHaveBeenCalledTimes(polls)
    expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledOnce()
  })

  it.each(['start', 'other cancellation'])(
    'rechecks a conflict with a %s key without changing the job or repeating cancellation',
    async (collision) => {
      const f = fixture()
      const cancellations = new Map<string, McpMediaCancellation>()
      f.media.mcpMediaCancellation.findUnique.mockImplementation(({ where }) =>
        resolved(cancellations.get(where.connectionId_key!.key) ?? null)
      )
      f.media.mcpMediaCancellation.create.mockImplementation(({ data }) => {
        cancellations.set(data.key, data as McpMediaCancellation)
        return resolved(data)
      })
      const firstId = await f.start('image_generation')
      let jobId = firstId
      let key = 'generate'
      if (collision === 'other cancellation') {
        await f.service.cancel(context, firstId, 'cancel')
        key = 'cancel'
        jobId = await f.admit()
        await f.service.resume(context, jobId)
      }
      const request = {
        tool: 'journey_media_cancel' as const,
        input: { journeyId: 'journey', jobId, idempotencyKey: key }
      }
      const before = await f.service.result(context, jobId)
      const effects = f.media.mcpMediaJob.update.mock.calls.length
      const receipts = f.media.mcpMediaCancellation.create.mock.calls.length
      const dispatches = f.generation.dispatch.mock.calls.length
      for (let retry = 0; retry < 2; retry++) {
        await expect(f.service.cancel(context, jobId, key)).rejects.toThrow(
          'IDEMPOTENCY_KEY_REUSED'
        )
        const output = await f.service.observeForOutput(context, request)
        expect(output.data).toEqual({
          contractVersion: '1',
          kind: 'read_failure',
          code: 'IDEMPOTENCY_KEY_REUSED'
        })
        expect(f.receipts.get(output.permitId)?.status).toBe('output')
        await f.service.closeOutput(output.permitId)
      }
      expect(await f.service.result(context, jobId)).toEqual(before)
      expect(f.media.mcpMediaJob.update).toHaveBeenCalledTimes(effects)
      expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledTimes(
        receipts
      )
      expect(f.generation.dispatch).toHaveBeenCalledTimes(dispatches)
      f.deny()
      await expect(
        f.service.observeForOutput(context, request)
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      f.restore()
      f.journeys.journey.findFirst.mockResolvedValue(null)
      await expect(
        f.service.observeForOutput(context, request)
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      f.journeys.journey.findFirst.mockResolvedValue({
        teamId: 'team',
        status: 'published',
        aiEditingGeneration: 1n
      } as never)
      f.jobs.get(jobId)!.connectionId = 'other-connection'
      await expect(
        f.service.observeForOutput(context, request)
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    }
  )

  it.each(['expired', 'fresh', 'retired'] as const)(
    'clears %s cancellation results only once and preserves their permanent keys',
    async (lifecycle) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      const outcome = await f.service.cancel(context, id, 'cancel-generation')
      const cancellation = {
        id: 'cancellation',
        ...f.media.mcpMediaCancellation.create.mock.calls[0][0].data,
        resultExpiresAt: new Date(
          Date.now() + (lifecycle === 'expired' ? -1 : 86400000)
        )
      } as McpMediaCancellation
      const cleared = {
        ...cancellation,
        id: 'cleared',
        key: 'cleared',
        outcome: null
      }
      const cancellations = [cancellation, cleared]
      f.media.mcpMediaCancellation.findUnique.mockImplementation(({ where }) =>
        resolved(
          cancellations.find(
            (row) =>
              row.connectionId === where.connectionId_key?.connectionId &&
              row.key === where.connectionId_key.key
          ) ?? null
        )
      )
      const changedRows: number[] = []
      f.media.mcpMediaCancellation.updateMany.mockImplementation(
        ({ where }) => {
          const matching = cancellations.filter((row) => {
            if (where?.connectionId && where.connectionId !== row.connectionId)
              return false
            if (where?.outcome?.not === Prisma.DbNull && row.outcome === null)
              return false
            const expires = where?.resultExpiresAt
            if (
              typeof expires === 'object' &&
              'lte' in expires &&
              expires.lte instanceof Date
            )
              return row.resultExpiresAt <= expires.lte
            return true
          })
          for (const row of matching) row.outcome = null
          changedRows.push(matching.length)
          return resolved({ count: matching.length })
        }
      )
      f.media.mcpMediaExecution.findMany.mockResolvedValue([])
      f.media.mcpMediaJob.findMany.mockImplementation((args) =>
        resolved(args?.where?.id ? [] : [f.jobs.get(id)!])
      )
      const authority = vi.mocked(postJson).getMockImplementation()!
      vi.mocked(postJson).mockImplementation(async (url, ...args) => {
        if (url.endsWith('/lifecycle'))
          return {
            connections: [
              {
                id: context.connectionId,
                accountRetired: lifecycle === 'retired'
              }
            ]
          }
        return authority(url, ...args)
      })

      await f.service.recover()
      expect(changedRows.reduce((total, count) => total + count, 0)).toBe(
        lifecycle === 'fresh' ? 0 : 1
      )
      changedRows.length = 0

      await f.service.recover()
      expect(changedRows.every((count) => count === 0)).toBe(true)
      expect(
        cancellations.map(({ id, connectionId, key, jobId }) => ({
          id,
          connectionId,
          key,
          jobId
        }))
      ).toEqual([
        {
          id: 'cancellation',
          connectionId: context.connectionId,
          key: 'cancel-generation',
          jobId: id
        },
        {
          id: 'cleared',
          connectionId: context.connectionId,
          key: 'cleared',
          jobId: id
        }
      ])
      expect(cancellation.outcome).toEqual(
        lifecycle === 'fresh' ? outcome : null
      )
      await expect(
        f.service.cancel(context, id, 'cancel-generation')
      ).resolves.toEqual(
        lifecycle === 'fresh' ? outcome : { code: 'RESULT_EXPIRED' }
      )
      expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledTimes(1)
      await expect(f.service.cancel(context, id, 'cleared')).resolves.toEqual({
        code: 'RESULT_EXPIRED'
      })
    }
  )

  it('records activity before the journey lock and keeps it through a permission wait', async () => {
    let reached!: () => void
    let release!: () => void
    const waiting = new Promise<void>((resolve) => {
      reached = resolve
    })
    const permission = new Promise<void>((resolve) => {
      release = resolve
    })
    const f = fixture({
      beforeAccept: async () => {
        reached()
        await permission
      }
    })
    const pending = f.admit()
    await waiting
    try {
      expect([...f.operations.values()]).toMatchObject([
        {
          journeyId: 'journey',
          connectionId: 'connection',
          actorId: 'alice',
          aiEditingGeneration: 1n
        }
      ])
      expect(
        f.journeys.mcpJourneyActivityOperation.create.mock
          .invocationCallOrder[0]
      ).toBeLessThan(f.journeys.$queryRaw.mock.invocationCallOrder[0])
    } finally {
      release()
      await pending
    }
    expect(f.operations.size).toBe(0)
  })

  it('does not recreate retired Media-only activity during renewal or interrupt the primary request', async () => {
    vi.useFakeTimers()
    let reached!: () => void
    let release!: () => void
    const waiting = new Promise<void>((resolve) => {
      reached = resolve
    })
    const permission = new Promise<void>((resolve) => {
      release = resolve
    })
    const f = fixture({
      beforeAccept: async () => {
        reached()
        await permission
      }
    })
    const pending = f.admit()
    await waiting
    try {
      expect(f.operations.size).toBe(1)
      expect(f.journeys.mcpEditNamespace.upsert).not.toHaveBeenCalled()
      await f.journeys.mcpJourneyActivityOperation.deleteMany({
        where: { id: { in: [...f.operations.keys()] } }
      })
      await vi.advanceTimersByTimeAsync(90_000)
      expect(f.operations.size).toBe(0)
    } finally {
      release()
      await pending
    }
    expect(f.operations.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['timeout', 'cancelled', 'permission denied'])(
    'clears in-flight media activity on %s',
    async (reason) => {
      const f = fixture({
        beforeAccept: async () => {
          throw new Error(reason)
        }
      })
      await expect(f.admit()).rejects.toThrow(reason)
      expect(f.operations.size).toBe(0)
    }
  )

  it('renews background dispatch during a long provider wait and clears completed generation', async () => {
    vi.useFakeTimers()
    const f = fixture()
    const id = await f.admit()
    let reached!: () => void
    let release!: (value: 'processing') => void
    const waiting = new Promise<void>((resolve) => {
      reached = resolve
    })
    f.generation.dispatch.mockImplementation(() => {
      reached()
      return new Promise((resolve) => {
        release = resolve
      })
    })
    const dispatch = f.service.dispatch(context, id)
    await waiting
    try {
      await vi.advanceTimersByTimeAsync(31 * 60 * 1000)
      expect(
        [...f.operations.values()]
          .filter((row) => row.id !== 'media-generation:' + id)
          .every((row) => row.expiresAt > new Date())
      ).toBe(true)
      expect(f.operations.size).toBeGreaterThan(0)
    } finally {
      release('processing')
      await dispatch
    }
    expect([...f.operations.keys()]).toEqual(['media-generation:' + id])
    f.generation.status.mockResolvedValue({
      state: 'ready',
      metadata: { width: 4, height: 3, blurhash: 'controlled-blurhash' }
    })
    await f.service.reconcileJob(id, true)
    expect(f.operations.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  const kinds = ['image_upload', 'video_upload', 'image_generation'] as const
  const pairs = kinds.flatMap((first) =>
    kinds
      .filter((second) => second !== first)
      .map((second) => [first, second] as const)
  )

  it.each(pairs)(
    'keeps a %s allocation when the same connection and key request %s',
    async (first, second) => {
      const f = fixture()
      const id = await f.start(first)
      await expect(f.start(second)).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
      expect(await f.start(first)).toBe(id)
      expect(f.allocations.size).toBe(1)
      expect(f.providerCallCount()).toBe(1)
    }
  )

  it.each(pairs)(
    'admits one allocation when %s races %s under the same key',
    async (first, second) => {
      const f = fixture()
      const outcomes = await Promise.allSettled([
        f.start(first),
        f.start(second)
      ])
      expect(
        outcomes.filter((result) => result.status === 'fulfilled')
      ).toHaveLength(1)
      expect(
        outcomes.find((result) => result.status === 'rejected')
      ).toMatchObject({
        reason: { message: 'IDEMPOTENCY_KEY_REUSED' }
      })
      expect(f.allocations.size).toBe(1)
      expect(f.providerCallCount()).toBe(1)
    }
  )

  it.each(kinds)(
    'keeps %s denied before reporting a reused key',
    async (kind) => {
      const f = fixture()
      await f.start(
        kind === 'image_upload' ? 'image_generation' : 'image_upload'
      )
      f.deny()
      await expect(f.start(kind)).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.allocations.size).toBe(1)
    }
  )

  it.each(kinds)(
    'rejects %s for a different authorized journey without returning the original allocation',
    async (kind) => {
      const f = fixture()
      const id = await f.start(kind)
      await expect(
        f.start(kind, { ...context, journeyId: 'another-journey' })
      ).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
      expect(f.allocations.size).toBe(1)
      expect(await f.start(kind)).toBe(id)
      expect(f.providerCallCount()).toBe(1)
    }
  )

  it.each(kinds)(
    'allows independent connections to use the same %s key',
    async (kind) => {
      const f = fixture()
      f.generation.dispatch.mockResolvedValue('rejected')
      const id = await f.start(kind)
      const other = await f.start(kind, {
        ...context,
        connectionId: 'another-connection'
      })
      expect(other).not.toBe(id)
      expect(f.allocations.size).toBe(2)
    }
  )

  it.each(kinds)(
    'adopts an existing %s record and rejects cross-kind reuse',
    async (kind) => {
      const f = fixture()
      const id = await f.start(kind)
      f.allocations.clear()
      for (const other of kinds.filter((other) => other !== kind))
        await expect(f.start(other)).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
      expect(await f.start(kind)).toBe(id)
      expect(f.allocations.size).toBe(1)
      expect(f.providerCallCount()).toBe(1)
    }
  )

  it('replays both exact legacy uploads when older code already reused their key across kinds', async () => {
    const f = fixture()
    const image = await f.start('image_upload')
    const video = image.slice('mcp-'.length)
    const request = readRequest.parse({
      tool: 'journey_media_start',
      input: {
        journeyId: 'journey',
        kind: 'video_upload',
        idempotencyKey: 'generate',
        file: {
          name: 'one.mp4',
          mime: 'video/mp4',
          size: 100,
          sha256: 'a'.repeat(64)
        }
      }
    })
    f.videos.set(video, {
      id: video,
      userId: 'alice',
      teamId: 'team',
      uploadUrl: 'https://storage.googleapis.com/original',
      mcpUpload: {
        connectionId: 'connection',
        journeyId: 'journey',
        payloadHash: fingerprint(request.input)
      }
    })
    f.allocations.clear()
    expect(await f.start('image_upload')).toBe(image)
    expect(await f.start('video_upload')).toBe(video)
    await expect(f.start('image_generation')).rejects.toThrow(
      'IDEMPOTENCY_KEY_REUSED'
    )
    expect(f.imageProvider).toHaveBeenCalledOnce()
    expect(f.videoProvider).not.toHaveBeenCalled()
    expect(f.generation.dispatch).not.toHaveBeenCalled()
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'replays an exact legacy %s when a cancellation already shares its key',
    async (kind) => {
      const f = fixture()
      const id = await f.start(kind)
      f.allocations.clear()
      f.media.mcpMediaCancellation.findUnique.mockResolvedValue({
        id: 'old-cancellation',
        connectionId: 'connection',
        key: 'generate',
        jobId: 'another-job'
      } as never)
      expect(await f.start(kind)).toBe(id)
      await expect(f.start('image_generation')).rejects.toThrow(
        'IDEMPOTENCY_KEY_REUSED'
      )
      expect(f.providerCallCount()).toBe(1)
    }
  )

  it.each(kinds)(
    'blocks a new %s allocation under a cancellation key',
    async (kind) => {
      const f = fixture()
      f.media.mcpMediaCancellation.findUnique.mockResolvedValue({
        connectionId: 'connection',
        key: 'generate',
        jobId: 'another-job'
      } as never)
      await expect(f.start(kind)).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
      expect(f.allocations.size).toBe(0)
      expect(f.providerCallCount()).toBe(0)
    }
  )

  it('rejects changed generation payload and concurrent exact replay without another job or dispatch', async () => {
    const f = fixture()
    const input = {
      kind: 'image_generation' as const,
      idempotencyKey: 'generate',
      prompt: 'Explicit request'
    }
    const [first, second] = await Promise.all([
      f.service.admit(context, input),
      f.service.admit(context, {
        prompt: input.prompt,
        idempotencyKey: input.idempotencyKey,
        kind: input.kind
      })
    ])
    expect(second).toBe(first)
    await f.service.resume(context, first)
    await expect(
      f.service.admit(context, { ...input, prompt: 'Changed request' })
    ).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
    expect(f.jobs.size).toBe(1)
    expect(f.generation.dispatch).toHaveBeenCalledOnce()
    const providerId = f.jobs.get(first)?.providerId
    expect(providerId).toMatch(
      /^mcp-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(f.generation.dispatch).toHaveBeenCalledWith(providerId, input.prompt)
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'preserves a migrated legacy %s key through deletion before its first replay',
    async (kind) => {
      const f = fixture()
      const id = await f.start(kind)
      const records = kind === 'image_upload' ? f.images : f.videos
      f.legacyUploads.set(JSON.stringify([kind, id]), { ...records.get(id) })
      f.allocations.clear()
      records.delete(id)
      for (const other of kinds.filter((other) => other !== kind))
        await expect(f.start(other)).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
      await expect(f.start(kind)).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      await expect(
        f.start(kind, { ...context, journeyId: 'another-journey' })
      ).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
      expect(f.providerCallCount()).toBe(1)
      expect(f.allocations.size).toBe(0)
      expect(
        await f.start(kind, { ...context, connectionId: 'independent' })
      ).not.toBe(id)
      expect(f.providerCallCount()).toBe(2)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'replays a surviving migrated legacy %s with its original result',
    async (kind) => {
      const f = fixture()
      const id = await f.start(kind)
      const records = kind === 'image_upload' ? f.images : f.videos
      f.legacyUploads.set(JSON.stringify([kind, id]), { ...records.get(id) })
      f.allocations.clear()
      expect(await f.start(kind)).toBe(id)
      for (const other of kinds.filter((other) => other !== kind))
        await expect(f.start(other)).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
      expect(f.providerCallCount()).toBe(1)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'retains a durable %s key after Admin deletes the upload record',
    async (kind) => {
      const f = fixture()
      await f.start(kind)
      f.images.clear()
      f.videos.clear()
      await expect(f.start(kind)).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      await expect(f.start('image_generation')).rejects.toThrow(
        'IDEMPOTENCY_KEY_REUSED'
      )
      expect(
        f.imageProvider.mock.calls.length + f.videoProvider.mock.calls.length
      ).toBe(1)
      expect(f.generation.dispatch).not.toHaveBeenCalled()
    }
  )

  it.each(['concurrency', 'rolling usage'])(
    'rejects generation over the %s quota before allocation or provider effects',
    async (limit) => {
      const f = fixture()
      if (limit === 'concurrency') f.active(1)
      else f.usage(10)
      await expect(f.admit()).rejects.toThrow('LIMIT_EXCEEDED')
      expect(f.jobs.size).toBe(0)
      expect(f.allocations.size).toBe(0)
      expect(f.media.mcpMediaJob.create).not.toHaveBeenCalled()
      expect(f.providerCallCount()).toBe(0)
    }
  )

  it('returns the original generation on an exact retry even when both quotas are full', async () => {
    const f = fixture()
    const id = await f.start('image_generation')
    f.active(1)
    f.usage(10)
    expect(await f.start('image_generation')).toBe(id)
    expect(f.jobs.size).toBe(1)
    expect(f.allocations.size).toBe(1)
    expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
  })

  it('excludes a dispatch exactly 24 hours old and future dispatches from the rolling quota', async () => {
    const f = fixture()
    const oldest = new Date('2026-12-01T00:00:00.001Z')
    const dispatches = [
      oldest,
      ...Array.from({ length: 9 }, () => new Date('2026-12-01T12:00:00Z')),
      new Date('2026-12-03T00:00:00Z')
    ]
    f.media.mcpMediaJob.count.mockImplementation((args) => {
      if (!args?.where?.dispatchedAt) return resolved(0)
      const window = args.where.dispatchedAt as { gt: Date; lte: Date }
      return resolved(
        dispatches.filter((time) => time > window.gt && time <= window.lte)
          .length
      )
    })
    await expect(f.admit()).rejects.toThrow('LIMIT_EXCEEDED')
    expect(f.jobs.size).toBe(0)
    expect(f.allocations.size).toBe(0)
    expect(f.providerCallCount()).toBe(0)
    f.advance(1)
    const id = await f.admit()
    expect(f.jobs.has(id)).toBe(true)
    expect(f.media.mcpMediaJob.count).toHaveBeenCalledWith({
      where: {
        userId: context.userId,
        kind: 'image_generation',
        dispatchedAt: {
          gt: oldest,
          lte: new Date('2026-12-02T00:00:00.001Z')
        }
      }
    })
    await f.service.resume(context, id)
    expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
  })

  it.each(['concurrency', 'rolling usage'])(
    'hides the %s quota from a revoked caller',
    async (limit) => {
      const f = fixture()
      if (limit === 'concurrency') f.active(1)
      else f.usage(10)
      f.deny()
      await expect(f.admit()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.media.mcpMediaJob.count).not.toHaveBeenCalled()
      expect(f.jobs.size).toBe(0)
      expect(f.allocations.size).toBe(0)
      expect(f.providerCallCount()).toBe(0)
    }
  )

  it('dispatches after committing sending even when an advisory job lookup would fail', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
    const f = fixture()
    const id = await f.admit()
    const lookup = f.media.mcpMediaJob.findUnique.getMockImplementation()!
    f.media.mcpMediaJob.findUnique.mockImplementation((args) => {
      if ([...f.receipts.values()].some(({ status }) => status === 'sending'))
        return Promise.reject(new Error('Advisory lookup unavailable')) as never
      return lookup(args)
    })
    await f.service.dispatch(context, id)
    expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
    expect(f.jobs.get(id)).toMatchObject({ state: 'processing', active: true })
  })

  it.each(['stored', 'expired', 'missing', 'unavailable'])(
    'uses only the original generation during a provider poll with %s activity identity',
    async (identity) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      await f.service.dispatch(context, id)
      f.journeys.journey.findFirst.mockResolvedValue({
        teamId: 'team',
        status: 'published',
        aiEditingGeneration: 2n
      } as never)
      if (identity === 'missing') f.operations.clear()
      if (identity === 'expired')
        f.operations.get('media-generation:' + id)!.expiresAt = new Date()
      if (identity === 'unavailable')
        f.journeys.mcpJourneyActivityOperation.findUnique.mockRejectedValue(
          new Error('Activity identity unavailable')
        )
      let reached!: () => void
      let release!: (status: 'processing') => void
      const waiting = new Promise<void>((resolve) => {
        reached = resolve
      })
      f.generation.status.mockImplementation(() => {
        reached()
        return new Promise((resolve) => {
          release = resolve
        })
      })
      const pending = f.service.reconcileJob(id, true)
      await waiting
      try {
        const transient = [...f.operations.values()].filter(
          (row) => row.id !== 'media-generation:' + id
        )
        expect(transient).toHaveLength(
          identity === 'stored' || identity === 'expired' ? 1 : 0
        )
        expect(transient.every((row) => row.aiEditingGeneration === 1n)).toBe(
          true
        )
      } finally {
        release('processing')
        await pending
      }
      expect(f.jobs.get(id)).toMatchObject({
        state: 'processing',
        active: true
      })
    }
  )

  it('keeps verified processing visible when dispatch settlement fails and retries without resending', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
    const f = fixture()
    const id = await f.admit()
    const authority = vi.mocked(postJson).getMockImplementation()!
    const settlementError = new Error('Settlement unavailable')
    let activityAtSettlement: Date | undefined
    vi.mocked(postJson).mockImplementation(async (url, ...args) => {
      if (
        url.endsWith('/settle') &&
        f.generation.dispatch.mock.calls.length > 0
      ) {
        activityAtSettlement = f.operations.get(
          'media-generation:' + id
        )?.expiresAt
        throw settlementError
      }
      return authority(url, ...args)
    })

    await expect(f.service.dispatch(context, id)).rejects.toBe(settlementError)

    expect(activityAtSettlement?.getTime()).toBe(Date.now() + 360_000)
    expect([...f.operations.keys()]).toEqual(['media-generation:' + id])
    expect(f.operations.get('media-generation:' + id)?.expiresAt).toEqual(
      activityAtSettlement
    )
    const receipt = f.receipts.get(f.jobs.get(id)!.dispatchReceiptId!)!
    expect(receipt.status).toBe('settled')
    expect(receipt.reportedAt).toBeUndefined()
    expect(f.generation.status).not.toHaveBeenCalled()

    vi.mocked(postJson).mockImplementation(authority)
    await f.service.reconcileJob(id, true)

    expect(receipt.reportedAt).toEqual(new Date())
    expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
    expect(f.jobs.get(id)).toMatchObject({ state: 'processing', active: true })
    expect([...f.operations.keys()]).toEqual(['media-generation:' + id])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears committed cancellation activity before settlement even when reporting fails and can retry', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
    const f = fixture()
    const id = await f.admit()
    await f.service.dispatch(context, id)
    expect(f.operations.has('media-generation:' + id)).toBe(true)
    const authority = vi.mocked(postJson).getMockImplementation()!
    const settlementError = new Error('Settlement unavailable')
    let activityAtSettlement: boolean | undefined
    vi.mocked(postJson).mockImplementation(async (url, ...args) => {
      if (url.endsWith('/settle')) {
        activityAtSettlement = f.operations.has('media-generation:' + id)
        throw settlementError
      }
      return authority(url, ...args)
    })
    await expect(
      f.service.cancel(context, id, 'cancel-generation')
    ).rejects.toBe(settlementError)
    expect(f.jobs.get(id)?.state).toBe('cancel_requested')
    expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledTimes(1)
    expect(activityAtSettlement).toBe(false)
    expect(f.operations.size).toBe(0)
    const cancellation =
      f.media.mcpMediaCancellation.create.mock.calls[0][0].data
    f.media.mcpMediaCancellation.findUnique.mockResolvedValue(
      cancellation as never
    )
    vi.mocked(postJson).mockImplementation(authority)
    await expect(
      f.service.cancel(context, id, 'cancel-generation')
    ).resolves.toEqual(cancellation.outcome)
    expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    'clears committed cancellation when the outer Journeys commit fails, settlement failure: %s',
    async (settlementFails) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      await f.service.dispatch(context, id)
      expect(f.operations.has('media-generation:' + id)).toBe(true)
      const journeysCommitError = new Error('Journeys commit unavailable')
      f.journeys.$transaction.mockImplementation((callback) =>
        resolved(
          (async () => {
            await (typeof callback === 'function'
              ? callback(f.journeys)
              : Promise.all(callback))
            throw journeysCommitError
          })()
        )
      )
      const authority = vi.mocked(postJson).getMockImplementation()!
      const activityAtSettlement: boolean[] = []
      vi.mocked(postJson).mockImplementation(async (url, ...args) => {
        if (url.endsWith('/settle')) {
          activityAtSettlement.push(f.operations.has('media-generation:' + id))
          if (settlementFails) throw new Error('Settlement unavailable')
        }
        return authority(url, ...args)
      })

      await expect(
        f.service.cancel(context, id, 'cancel-generation')
      ).rejects.toBe(journeysCommitError)

      expect(f.jobs.get(id)?.state).toBe('cancel_requested')
      expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledTimes(1)
      expect(activityAtSettlement).toEqual([false])
      expect(f.operations.size).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
      const receipt = [...f.receipts.values()].at(-1)!
      expect(receipt.status).toBe('settled')
      expect(Boolean(receipt.reportedAt)).toBe(!settlementFails)

      const cancellation =
        f.media.mcpMediaCancellation.create.mock.calls[0][0].data
      f.media.mcpMediaCancellation.findUnique.mockResolvedValue(
        cancellation as never
      )
      f.journeys.$transaction.mockImplementation((callback) =>
        resolved(
          typeof callback === 'function'
            ? callback(f.journeys)
            : Promise.all(callback)
        )
      )
      vi.mocked(postJson).mockImplementation(authority)
      await expect(
        f.service.cancel(context, id, 'cancel-generation')
      ).resolves.toEqual(cancellation.outcome)
      expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledTimes(1)
      expect(f.operations.size).toBe(0)
    }
  )

  it.each([false, true])(
    'releases the Journey guard before slow cancellation cleanup, outer commit failure: %s',
    async (commitFails) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      await f.service.dispatch(context, id)
      const journeysCommitError = new Error('Journeys commit unavailable')
      let guardActive = false
      f.journeys.$transaction.mockImplementation((callback) =>
        resolved(
          (async () => {
            guardActive = true
            const deadline = Date.now() + 65_000
            try {
              await vi.advanceTimersByTimeAsync(62_000)
              const value = await (typeof callback === 'function'
                ? callback(f.journeys)
                : Promise.all(callback))
              if (Date.now() >= deadline)
                throw new Error('Journeys transaction expired')
              if (commitFails) throw journeysCommitError
              return value
            } finally {
              guardActive = false
            }
          })()
        )
      )
      const deleteActivity =
        f.journeys.mcpJourneyActivityOperation.deleteMany.getMockImplementation()!
      const cleanupUnderGuard: boolean[] = []
      f.journeys.mcpJourneyActivityOperation.deleteMany.mockImplementation(
        (args) =>
          resolved(
            (async () => {
              if (args?.where?.OR) {
                cleanupUnderGuard.push(guardActive)
                await vi.advanceTimersByTimeAsync(4_000)
              }
              return deleteActivity(args)
            })()
          )
      )
      const authority = vi.mocked(postJson).getMockImplementation()!
      const activityAtSettlement: boolean[] = []
      vi.mocked(postJson).mockImplementation(async (url, ...args) => {
        if (url.endsWith('/settle'))
          activityAtSettlement.push(f.operations.has('media-generation:' + id))
        return authority(url, ...args)
      })

      const cancellation = f.service.cancel(context, id, 'cancel-generation')
      if (commitFails)
        await expect(cancellation).rejects.toBe(journeysCommitError)
      else
        await expect(cancellation).resolves.toMatchObject({
          state: 'cancel_requested'
        })

      expect(cleanupUnderGuard).toEqual([false])
      expect(activityAtSettlement).toEqual([false])
      expect(f.jobs.get(id)?.state).toBe('cancel_requested')
      expect(f.media.mcpMediaCancellation.create).toHaveBeenCalledTimes(1)
      expect([...f.receipts.values()].at(-1)).toMatchObject({
        status: 'settled',
        reportedAt: new Date()
      })
      expect(f.operations.size).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
      expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
    }
  )

  it.each(['before initialization', 'during provider wait'])(
    'keeps cancellation activity cleared %s when dispatch settlement fails',
    async (timing) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      f.media.mcpMediaJob.findUniqueOrThrow.mockImplementation((args) =>
        resolved({ ...f.jobs.get(args.where.id!)! })
      )
      let reached!: () => void
      let release!: () => void
      const waiting = new Promise<void>((resolve) => {
        reached = resolve
      })
      const resume = new Promise<void>((resolve) => {
        release = resolve
      })
      if (timing === 'before initialization') {
        let paused = false
        f.media.$transaction.mockImplementation((callback) =>
          resolved(
            (async () => {
              const result = await (typeof callback === 'function'
                ? callback(f.media)
                : Promise.all(callback))
              if (
                !paused &&
                [...f.receipts.values()].some(
                  ({ status }) => status === 'sending'
                )
              ) {
                paused = true
                reached()
                await resume
              }
              return result
            })()
          )
        )
      } else {
        f.generation.dispatch.mockImplementation(async () => {
          reached()
          await resume
          return 'processing'
        })
      }
      const authority = vi.mocked(postJson).getMockImplementation()!
      const settlementError = new Error('Dispatch settlement unavailable')
      vi.mocked(postJson).mockImplementation(async (url, body, ...args) => {
        if (
          url.endsWith('/settle') &&
          (body as { permitId: string }).permitId ===
            f.jobs.get(id)?.dispatchReceiptId
        )
          throw settlementError
        return authority(url, body, ...args)
      })
      const pending = f.service.dispatch(context, id)
      const failedDispatch = expect(pending).rejects.toBe(settlementError)
      await waiting
      try {
        await f.service.cancel(context, id, 'cancel-generation')
        expect(f.jobs.get(id)?.state).toBe('cancel_requested')
        expect(f.operations.size).toBe(0)
        await vi.advanceTimersByTimeAsync(120_000)
        expect(f.operations.size).toBe(0)
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        release()
        await failedDispatch
      }
      expect(f.operations.size).toBe(0)
      expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
      expect(f.generation.status).not.toHaveBeenCalled()
      const receipt = f.receipts.get(f.jobs.get(id)!.dispatchReceiptId!)!
      expect(receipt.reportedAt).toBeUndefined()
      vi.mocked(postJson).mockImplementation(authority)
      await f.service.reconcileJob(id, true)
      expect(receipt.reportedAt).toEqual(new Date())
      expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
      expect(f.operations.size).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('serializes cancellation with a provider lease write already in progress', async () => {
    const f = fixture()
    const id = await f.admit()
    f.media.mcpMediaJob.findUniqueOrThrow.mockImplementation((args) =>
      resolved({ ...f.jobs.get(args.where.id!)! })
    )
    let transactions: Promise<unknown> = Promise.resolve()
    let cancellationStarted = false
    let queued!: () => void
    const cancellationQueued = new Promise<void>((resolve) => {
      queued = resolve
    })
    f.media.$transaction.mockImplementation((callback) => {
      const result = transactions.then(() =>
        typeof callback === 'function'
          ? callback(f.media)
          : Promise.all(callback)
      )
      transactions = result.catch(() => undefined)
      if (cancellationStarted) queued()
      return resolved(result)
    })
    let reached!: () => void
    let release!: () => void
    const writing = new Promise<void>((resolve) => {
      reached = resolve
    })
    const resume = new Promise<void>((resolve) => {
      release = resolve
    })
    const upsert =
      f.journeys.mcpJourneyActivityOperation.upsert.getMockImplementation()!
    f.journeys.mcpJourneyActivityOperation.upsert.mockImplementation((args) =>
      resolved(
        (async () => {
          reached()
          await resume
          return upsert(args)
        })()
      )
    )
    const authority = vi.mocked(postJson).getMockImplementation()!
    const settlementError = new Error('Dispatch settlement unavailable')
    vi.mocked(postJson).mockImplementation(async (url, body, ...args) => {
      if (
        url.endsWith('/settle') &&
        (body as { permitId: string }).permitId ===
          f.jobs.get(id)?.dispatchReceiptId
      )
        throw settlementError
      return authority(url, body, ...args)
    })
    let cancellation: Promise<unknown> = Promise.resolve()
    f.generation.dispatch.mockImplementation(async () => {
      await cancellation
      return 'processing'
    })
    const failedDispatch = expect(f.service.dispatch(context, id)).rejects.toBe(
      settlementError
    )
    await writing
    cancellationStarted = true
    cancellation = f.service.cancel(context, id, 'cancel-generation')
    try {
      await cancellationQueued
      await new Promise<void>((resolve) => setImmediate(resolve))
    } finally {
      release()
      await cancellation
      await failedDispatch
    }
    expect(f.jobs.get(id)?.state).toBe('cancel_requested')
    expect(f.operations.size).toBe(0)
    expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
  })

  it('retains provider activity when cancellation is denied before commit', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
    const f = fixture()
    const id = await f.admit()
    await f.service.dispatch(context, id)
    f.deny()
    await expect(
      f.service.cancel(context, id, 'cancel-generation')
    ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    expect(f.jobs.get(id)?.state).toBe('processing')
    expect(f.operations.has('media-generation:' + id)).toBe(true)
  })

  it.each(['before polling lease creation', 'during provider polling'])(
    'keeps cancelled polling activity cleared %s while reconciliation continues',
    async (timing) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      await f.service.dispatch(context, id)
      f.media.mcpMediaJob.findUniqueOrThrow.mockImplementation((args) =>
        resolved({ ...f.jobs.get(args.where.id!)! })
      )
      let identityRead!: () => void
      let releaseIdentity!: () => void
      const reading = new Promise<void>((resolve) => {
        identityRead = resolve
      })
      const identityReady = new Promise<void>((resolve) => {
        releaseIdentity = resolve
      })
      if (timing === 'before polling lease creation') {
        f.journeys.mcpJourneyActivityOperation.findUnique.mockImplementationOnce(
          ({ where }) => {
            const identity = { ...f.operations.get(where.id!)! }
            identityRead()
            return resolved(identityReady.then(() => identity))
          }
        )
      }
      let polling!: () => void
      let releaseProvider!: (status: 'processing') => void
      const waiting = new Promise<void>((resolve) => {
        polling = resolve
      })
      f.generation.status.mockImplementationOnce(() => {
        polling()
        return new Promise((resolve) => {
          releaseProvider = resolve
        })
      })
      const pending = f.service.reconcileJob(id, true)
      if (timing === 'before polling lease creation') await reading
      else await waiting
      try {
        if (timing === 'during provider polling')
          expect(f.operations.size).toBe(2)
        await f.service.cancel(context, id, 'cancel-generation')
        releaseIdentity()
        await waiting
        expect(f.jobs.get(id)?.state).toBe('cancel_requested')
        expect(f.operations.size).toBe(0)
        await vi.advanceTimersByTimeAsync(120_000)
        expect(f.operations.size).toBe(0)
      } finally {
        releaseIdentity()
        await waiting
        releaseProvider('processing')
        await pending
      }
      expect(f.operations.size).toBe(0)
      expect(f.jobs.get(id)?.state).toBe('cancel_requested')
      const receipt = f.receipts.get(f.jobs.get(id)!.dispatchReceiptId!)!
      expect(receipt.reportedAt).toEqual(new Date())
      expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
      f.generation.status.mockResolvedValue({
        state: 'ready',
        metadata: { width: 4, height: 3, blurhash: 'controlled-blurhash' }
      })
      await f.service.reconcileJob(id, true)
      expect(f.jobs.get(id)).toMatchObject({ state: 'ready', active: false })
      expect(f.media.cloudflareImage.upsert).toHaveBeenCalledTimes(1)
      expect(f.operations.size).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it.each([
    { kind: 'poll', phase: 'creation' },
    { kind: 'poll', phase: 'renewal' },
    { kind: 'dispatch', phase: 'creation' },
    { kind: 'dispatch', phase: 'renewal' }
  ])(
    'serializes cancellation with $kind lease $phase already in progress',
    async ({ kind, phase }) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      if (kind === 'poll') await f.service.dispatch(context, id)
      f.media.mcpMediaJob.findUniqueOrThrow.mockImplementation((args) =>
        resolved({ ...f.jobs.get(args.where.id!)! })
      )
      let transactions: Promise<unknown> = Promise.resolve()
      let cancellationStarted = false
      let queued!: () => void
      const cancellationQueued = new Promise<void>((resolve) => {
        queued = resolve
      })
      f.media.$transaction.mockImplementation((callback) => {
        const result = transactions.then(() =>
          typeof callback === 'function'
            ? callback(f.media)
            : Promise.all(callback)
        )
        transactions = result.catch(() => undefined)
        if (cancellationStarted) queued()
        return resolved(result)
      })
      let reached!: () => void
      let release!: () => void
      const writing = new Promise<void>((resolve) => {
        reached = resolve
      })
      const resume = new Promise<void>((resolve) => {
        release = resolve
      })
      const store = f.journeys.mcpJourneyActivityOperation
      if (phase === 'creation') {
        const create = store.create.getMockImplementation()!
        store.create.mockImplementation((args) =>
          resolved(
            (async () => {
              if (args.data.id?.startsWith(`media-generation-${kind}:`)) {
                reached()
                await resume
              }
              return create(args)
            })()
          )
        )
      } else {
        const update = store.updateMany.getMockImplementation()!
        store.updateMany.mockImplementation((args) =>
          resolved(
            (async () => {
              if (
                typeof args.where?.id === 'string' &&
                args.where.id.startsWith(`media-generation-${kind}:`)
              ) {
                reached()
                await resume
              }
              return update(args)
            })()
          )
        )
      }
      let polling!: () => void
      let releaseProvider!: (status: 'processing') => void
      const waiting = new Promise<void>((resolve) => {
        polling = resolve
      })
      const provider =
        kind === 'poll' ? f.generation.status : f.generation.dispatch
      provider.mockImplementationOnce(() => {
        polling()
        return new Promise<'processing'>((resolve) => {
          releaseProvider = resolve
        })
      })
      const pending =
        kind === 'poll'
          ? f.service.reconcileJob(id, true)
          : f.service.dispatch(context, id)
      const cancelledBeforeSend = kind === 'dispatch' && phase === 'creation'
      const completion = cancelledBeforeSend
        ? expect(pending).rejects.toThrow('VALIDATION_FAILED')
        : pending
      let advance: Promise<unknown> = Promise.resolve()
      if (phase === 'renewal') {
        await waiting
        advance = vi.advanceTimersByTimeAsync(30_000)
      }
      await writing
      cancellationStarted = true
      const cancellation = f.service.cancel(context, id, 'cancel-generation')
      try {
        await cancellationQueued
      } finally {
        release()
        await cancellation
        await advance
        if (!cancelledBeforeSend) {
          await waiting
          releaseProvider('processing')
        }
        await completion
      }
      expect(f.jobs.get(id)?.state).toBe(
        cancelledBeforeSend ? 'cancelled' : 'cancel_requested'
      )
      expect(f.generation.dispatch).toHaveBeenCalledTimes(
        cancelledBeforeSend ? 0 : 1
      )
      expect(f.operations.size).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it.each([
    { kind: 'dispatch', transactionIndex: 1 },
    { kind: 'dispatch', transactionIndex: 2 },
    { kind: 'poll', transactionIndex: 2 }
  ])(
    'removes a late $kind insert after its guarding transaction times out and cancellation commits',
    async ({ kind, transactionIndex }) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      if (kind === 'poll') await f.service.dispatch(context, id)
      f.media.mcpMediaJob.findUniqueOrThrow.mockImplementation((args) =>
        resolved({ ...f.jobs.get(args.where.id!)! })
      )
      let expire!: () => void
      const timeout = new Promise<never>((_, reject) => {
        expire = () => reject(new Error('Transaction already closed'))
      })
      let transactionCount = 0
      let outstanding: Promise<unknown> = Promise.resolve()
      f.media.$transaction.mockImplementation((callback) => {
        const pending = Promise.resolve(
          typeof callback === 'function'
            ? callback(f.media)
            : Promise.all(callback)
        )
        if (++transactionCount !== transactionIndex) return resolved(pending)
        outstanding = pending
        return resolved(Promise.race([pending, timeout]))
      })
      let reached!: () => void
      let release!: () => void
      const writing = new Promise<void>((resolve) => {
        reached = resolve
      })
      const resume = new Promise<void>((resolve) => {
        release = resolve
      })
      const store = f.journeys.mcpJourneyActivityOperation
      const create = store.create.getMockImplementation()!
      let delayedId: string | undefined
      store.create.mockImplementation((args) =>
        resolved(
          (async () => {
            if (
              !delayedId &&
              transactionCount === transactionIndex &&
              args.data.id?.startsWith(`media-generation-${kind}:`)
            ) {
              delayedId = args.data.id
              reached()
              await resume
            }
            return create(args)
          })()
        )
      )
      let started!: () => void
      let releaseProvider!: (status: 'processing') => void
      const waiting = new Promise<void>((resolve) => {
        started = resolve
      })
      const provider =
        kind === 'dispatch' ? f.generation.dispatch : f.generation.status
      provider.mockImplementationOnce(() => {
        started()
        return new Promise<'processing'>((resolve) => {
          releaseProvider = resolve
        })
      })
      const pending =
        kind === 'dispatch'
          ? f.service.dispatch(context, id)
          : f.service.reconcileJob(id, true)
      await writing
      expire()
      await waiting
      try {
        await f.service.cancel(context, id, 'cancel-generation')
        expect(f.jobs.get(id)?.state).toBe('cancel_requested')
        expect(f.operations.size).toBe(0)
        release()
        await outstanding
        expect(f.operations.has(delayedId!)).toBe(false)
        expect(f.operations.size).toBe(0)
        await vi.advanceTimersByTimeAsync(120_000)
        expect(f.operations.size).toBe(0)
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        release()
        await outstanding
        releaseProvider('processing')
        await pending
      }
      expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
      const receipt = f.receipts.get(f.jobs.get(id)!.dispatchReceiptId!)!
      expect(receipt.reportedAt).toEqual(new Date())
      f.generation.status.mockResolvedValue({
        state: 'ready',
        metadata: { width: 4, height: 3, blurhash: 'controlled-blurhash' }
      })
      await f.service.reconcileJob(id, true)
      expect(f.jobs.get(id)).toMatchObject({ state: 'ready', active: false })
      expect(f.media.cloudflareImage.upsert).toHaveBeenCalledTimes(1)
      expect(f.operations.size).toBe(0)
    }
  )

  it('removes only its unique lease when the Media commit fails after the insert succeeds', async () => {
    const f = fixture()
    const id = await f.admit()
    const otherContext = { ...context, journeyId: 'other-journey' }
    const otherId = await f.service.admit(otherContext, {
      kind: 'image_generation',
      idempotencyKey: 'other',
      prompt: 'Another explicit request'
    })
    await f.service.dispatch(otherContext, otherId)
    let failedLeaseId: string | undefined
    f.media.$transaction.mockImplementationOnce((callback) =>
      resolved(
        (async () => {
          await (typeof callback === 'function'
            ? callback(f.media)
            : Promise.all(callback))
          failedLeaseId = [...f.operations.keys()].find((key) =>
            key.startsWith(`media-generation-dispatch:${id}:`)
          )
          expect(failedLeaseId).toBeDefined()
          throw new Error('Media commit failed')
        })()
      )
    )
    f.generation.dispatch.mockImplementationOnce(async () => {
      expect(f.operations.has(failedLeaseId!)).toBe(false)
      expect(f.operations.has('media-generation:' + otherId)).toBe(true)
      return 'processing'
    })
    await f.service.dispatch(context, id)
    expect(f.operations.has(failedLeaseId!)).toBe(false)
    expect([...f.operations.keys()].sort()).toEqual(
      ['media-generation:' + id, 'media-generation:' + otherId].sort()
    )
    expect(f.generation.dispatch).toHaveBeenCalledTimes(2)
  })

  it('renews independent dispatches and clears only the cancelled job during provider waits', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
    const f = fixture()
    const id = await f.admit()
    const otherContext = { ...context, journeyId: 'other-journey' }
    const otherId = await f.service.admit(otherContext, {
      kind: 'image_generation',
      idempotencyKey: 'other',
      prompt: 'Other'
    })
    const releases: Array<(status: 'processing') => void> = []
    let started!: () => void
    const waiting = new Promise<void>((resolve) => {
      started = resolve
    })
    f.generation.dispatch.mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
          if (releases.length === 2) started()
        })
    )
    const first = f.service.dispatch(context, id)
    const other = f.service.dispatch(otherContext, otherId)
    await waiting
    try {
      expect(f.operations.size).toBe(4)
      await f.service.cancel(context, id, 'cancel-generation')
      expect([...f.operations.values()]).toHaveLength(2)
      expect(
        [...f.operations.values()].every(
          (row) => row.journeyId === 'other-journey'
        )
      ).toBe(true)
      await vi.advanceTimersByTimeAsync(120_000)
      expect([...f.operations.values()]).toHaveLength(2)
      expect(
        [...f.operations.values()].filter((row) => row.expiresAt > new Date())
      ).toMatchObject([
        {
          journeyId: 'other-journey',
          id: expect.stringContaining('media-generation-dispatch:' + otherId)
        }
      ])
    } finally {
      releases.forEach((release) => release('processing'))
      await Promise.all([first, other])
    }
    expect([...f.operations.keys()]).toEqual(['media-generation:' + otherId])
    expect(f.generation.dispatch).toHaveBeenCalledTimes(2)
    for (const job of f.jobs.values())
      expect(f.receipts.get(job.dispatchReceiptId!)?.reportedAt).toEqual(
        new Date()
      )
    expect(vi.getTimerCount()).toBe(0)
  })

  it('renews independent polls and clears only the cancelled job during provider waits', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
    const f = fixture()
    const id = await f.admit()
    const otherId = await f.service.admit(
      { ...context, journeyId: 'other-journey' },
      { kind: 'image_generation', idempotencyKey: 'other', prompt: 'Other' }
    )
    await f.service.dispatch(context, id)
    await f.service.dispatch(
      { ...context, journeyId: 'other-journey' },
      otherId
    )
    const releases: Array<(status: 'processing') => void> = []
    let started!: () => void
    const waiting = new Promise<void>((resolve) => {
      started = resolve
    })
    f.generation.status.mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
          if (releases.length === 3) started()
        })
    )
    const first = f.service.reconcileJob(id, true)
    const second = f.service.reconcileJob(id, true)
    const other = f.service.reconcileJob(otherId, true)
    await waiting
    try {
      expect(f.operations.size).toBe(5)
      await vi.advanceTimersByTimeAsync(120_000)
      expect(
        [...f.operations.values()].every((row) => row.expiresAt > new Date())
      ).toBe(true)
      releases[0]('processing')
      await first
      expect(f.operations.size).toBe(4)
      await f.service.cancel(context, id, 'cancel-generation')
      expect([...f.operations.values()]).toHaveLength(2)
      expect(
        [...f.operations.values()].every(
          (row) => row.journeyId === 'other-journey'
        )
      ).toBe(true)
      await vi.advanceTimersByTimeAsync(120_000)
      expect([...f.operations.values()]).toHaveLength(2)
      expect(
        [...f.operations.values()].every((row) => row.expiresAt > new Date())
      ).toBe(true)
    } finally {
      releases.forEach((release) => release('processing'))
      await Promise.all([first, second, other])
    }
    expect([...f.operations.keys()]).toEqual(['media-generation:' + otherId])
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['creation', 'renewal'])(
    'preserves reconciliation when polling lease %s fails',
    async (phase) => {
      vi.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') })
      const f = fixture()
      const id = await f.admit()
      await f.service.dispatch(context, id)
      const store = f.journeys.mcpJourneyActivityOperation
      if (phase === 'creation')
        store.create.mockRejectedValueOnce(new Error('Lease unavailable'))
      let polling!: () => void
      let releaseProvider!: (status: 'processing') => void
      const waiting = new Promise<void>((resolve) => {
        polling = resolve
      })
      f.generation.status.mockImplementationOnce(() => {
        polling()
        return new Promise((resolve) => {
          releaseProvider = resolve
        })
      })
      const pending = f.service.reconcileJob(id, true)
      await waiting
      try {
        if (phase === 'renewal') {
          store.updateMany.mockRejectedValueOnce(new Error('Lease unavailable'))
          await vi.advanceTimersByTimeAsync(120_000)
          expect(
            [...f.operations.values()].every(
              (row) => row.expiresAt > new Date()
            )
          ).toBe(true)
          expect(f.operations.size).toBe(2)
        } else expect(f.operations.size).toBe(1)
      } finally {
        releaseProvider('processing')
        await pending
      }
      expect(f.jobs.get(id)?.state).toBe('processing')
      expect([...f.operations.keys()]).toEqual(['media-generation:' + id])
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('expires uncertain generation activity, preserves its original generation on verification and clears cancellation', async () => {
    const f = fixture()
    f.generation.dispatch.mockRejectedValue(new Error('Provider response lost'))
    f.generation.status.mockResolvedValue('unknown')
    const id = await f.admit()
    await f.service.resume(context, id)
    expect([...f.operations.values()]).toHaveLength(1)
    expect(
      [...f.operations.values()].every((row) => row.expiresAt <= new Date())
    ).toBe(true)
    f.journeys.journey.findFirst.mockResolvedValue({
      teamId: 'team',
      status: 'published',
      aiEditingGeneration: 2n
    } as never)
    f.generation.status.mockResolvedValue('processing')
    await f.service.reconcileJob(id, true)
    expect([...f.operations.values()]).toMatchObject([
      { aiEditingGeneration: 1n }
    ])
    expect(
      [...f.operations.values()].every((row) => row.expiresAt > new Date())
    ).toBe(true)
    await f.service.cancel(context, id, 'cancel-generation')
    expect(f.operations.size).toBe(0)
  })

  it('counts a failed dispatched generation and never dispatches it twice', async () => {
    const f = fixture()
    f.generation.dispatch.mockResolvedValue('rejected')
    const id = await f.service.admit(context, {
      kind: 'image_generation',
      idempotencyKey: 'generate',
      prompt: 'Explicit request'
    })
    await f.service.resume(context, id)
    await f.service.resume(context, id)
    expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
    expect(f.jobs.get(id)).toMatchObject({
      state: 'failed',
      active: false,
      dispatchedAt: expect.any(Date)
    })
  })

  it('reconciles a legacy bare UUID without replacing it or dispatching again', async () => {
    const f = fixture()
    const providerId = randomUUID()
    f.generation.dispatch.mockRejectedValueOnce(
      new Error('Generation handoff unresolved')
    )
    f.generation.status.mockResolvedValue('unknown')
    const id = await f.admit()
    f.jobs.get(id)!.providerId = providerId
    await f.service.resume(context, id)

    expect(await f.admit()).toBe(id)
    await f.service.resume(context, id)
    expect(f.jobs.get(id)).toMatchObject({
      state: 'reconciling',
      active: true,
      providerId
    })
    expect(f.generation.dispatch).toHaveBeenCalledExactlyOnceWith(
      providerId,
      'Explicit generation request'
    )
    expect(f.generation.status).toHaveBeenLastCalledWith(providerId)
  })

  it('keeps an ambiguous generation on the same job and recovers its library asset without redispatch or attachment', async () => {
    const f = fixture()
    const input = {
      kind: 'image_generation' as const,
      idempotencyKey: 'generate',
      prompt: 'Explicit request'
    }
    f.generation.dispatch.mockRejectedValue(
      new Error('Generation handoff unresolved')
    )
    f.generation.status.mockResolvedValue('unknown')
    const id = await f.service.admit(context, input)
    const providerId = f.jobs.get(id)!.providerId
    await f.service.resume(context, id)
    expect(f.jobs.get(id)).toMatchObject({
      state: 'reconciling',
      active: true,
      generationPrompt: null,
      dispatchedAt: expect.any(Date)
    })
    expect(await f.service.admit(context, input)).toBe(id)
    await expect(f.start('image_upload')).rejects.toThrow(
      'IDEMPOTENCY_KEY_REUSED'
    )
    await expect(f.start('video_upload')).rejects.toThrow(
      'IDEMPOTENCY_KEY_REUSED'
    )
    await f.service.resume(context, id)
    expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
    expect(f.media.cloudflareImage.upsert).not.toHaveBeenCalled()

    f.generation.status.mockResolvedValue({
      state: 'ready',
      metadata: { width: 4, height: 3, blurhash: 'controlled-blurhash' }
    })
    await f.service.resume(context, id)
    expect(f.jobs.get(id)).toMatchObject({
      state: 'ready',
      active: false,
      providerId
    })
    expect(f.media.cloudflareImage.upsert).toHaveBeenCalledWith({
      where: { id: providerId },
      create: {
        id: providerId,
        userId: 'alice',
        teamId: 'team',
        uploaded: true,
        blurhash: 'controlled-blurhash',
        isAi: true
      },
      update: { uploaded: true, blurhash: 'controlled-blurhash' }
    })
    expect(await f.service.admit(context, input)).toBe(id)
    await f.service.resume(context, id)
    expect(f.generation.dispatch).toHaveBeenCalledTimes(1)
    expect(f.journeys.journey.update).not.toHaveBeenCalled()
    expect(f.journeys.block.update).not.toHaveBeenCalled()
  })
})
