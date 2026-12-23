import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient as JourneysDatabase } from '@core/prisma/journeys/client'
import type {
  McpMediaExecution,
  McpMediaJob,
  PrismaClient
} from '@core/prisma/media/client'
import { mockJourneyActivityOperations } from '@core/yoga/mcp/journeyActivity.mock'
import { postJson } from '@core/yoga/mcp/readContract'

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
  journeys.mcpJourneyActivityOperation.findUnique.mockImplementation(
    ({ where }) => resolved(operations.get(where.id!) ?? null)
  )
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
