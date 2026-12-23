import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import type { McpMediaExecution, McpMediaJob } from '@core/prisma/media/client'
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
    status: 'published'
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
