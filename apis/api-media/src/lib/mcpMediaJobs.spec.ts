import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient as JourneysDatabase } from '@core/prisma/journeys/client'
import type {
  McpMediaExecution,
  McpMediaJob,
  PrismaClient
} from '@core/prisma/media/client'
import { postJson } from '@core/yoga/mcp/readContract'
import { mockJourneyActivityOperations } from '../../../../libs/yoga/test/journeyActivity'

import type { ImageGenerationProvider } from './mcpImageGenerationProvider'
import { mediaExecutorStopped } from './mcpMediaExecutor'
import { createMediaJobs } from './mcpMediaJobs'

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
  const media = mockDeep<PrismaClient>()
  const journeys = mockDeep<JourneysDatabase>()
  const operations = mockJourneyActivityOperations(journeys)
  const generation = mockDeep<ImageGenerationProvider>()
  const jobs = new Map<string, McpMediaJob>()
  const receipts = new Map<string, McpMediaExecution>()
  let allow = true
  let permissionHash = 'b'.repeat(64)
  let usage = 0
  let active = 0
  let now = new Date('2026-12-02T00:00:00Z')
  media.$transaction.mockImplementation((callback) =>
    resolved(
      typeof callback === 'function' ? callback(media) : Promise.all(callback)
    )
  )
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
            (job) => job.key === args.where.connectionId_key?.key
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
  media.mcpMediaExecution.update.mockImplementation((args) => {
    const receipt = receipts.get(args.where.id!)!
    Object.assign(receipt, args.data)
    return resolved(receipt)
  })
  journeys.journey.findUnique.mockResolvedValue({ teamId: 'team' } as never)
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
  return {
    service,
    operations,
    media,
    journeys,
    generation,
    jobs,
    receipts,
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
    advance: () => {
      now = new Date(now.getTime() + 3600001)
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

  it('enforces generation concurrency and dispatched usage before effects', async () => {
    const f = fixture()
    f.active(1)
    await expect(
      f.service.admit(context, {
        kind: 'image_generation',
        idempotencyKey: 'generate',
        prompt: 'Explicit request'
      })
    ).rejects.toThrow('LIMIT_EXCEEDED')
    f.active(0)
    f.usage(10)
    await expect(
      f.service.admit(context, {
        kind: 'image_generation',
        idempotencyKey: 'generate',
        prompt: 'Explicit request'
      })
    ).rejects.toThrow('LIMIT_EXCEEDED')
    expect(f.media.mcpMediaJob.create).not.toHaveBeenCalled()
    expect(f.generation.dispatch).not.toHaveBeenCalled()
  })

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
