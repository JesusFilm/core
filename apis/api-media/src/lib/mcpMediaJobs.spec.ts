import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient as JourneysDatabase } from '@core/prisma/journeys/client'
import type {
  McpMediaExecution,
  McpMediaJob,
  PrismaClient
} from '@core/prisma/media/client'
import { postJson } from '@core/yoga/mcp/readContract'

import { resolveJourneyUploadTeamId } from './journeysAccess/journeysAccess'
import type { ImageGenerationProvider } from './mcpImageGenerationProvider'
import type { ImageUploadProvider } from './mcpImageProvider'
import { mediaExecutorStopped } from './mcpMediaExecutor'
import { createMediaJobs } from './mcpMediaJobs'
import type { VideoUploadProvider } from './mcpVideoProvider'

vi.mock('./journeysAccess/journeysAccess', () => ({
  resolveJourneyUploadTeamId: vi.fn()
}))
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
const file = {
  name: 'one.png',
  mime: 'image/png' as const,
  size: 20,
  sha256: 'a'.repeat(64)
}
const upload = {
  provider: 'cloudflare-images' as const,
  url: 'https://upload.imagedelivery.net/private-capability',
  method: 'POST' as const,
  encoding: 'multipart/form-data' as const
}
function resolved(value: unknown): never {
  return Promise.resolve(value) as never
}

function fixture(hooks: Parameters<typeof createMediaJobs>[4] = {}) {
  vi.mocked(resolveJourneyUploadTeamId).mockResolvedValue('team')
  const media = mockDeep<PrismaClient>()
  const journeys = mockDeep<JourneysDatabase>()
  const provider = mockDeep<ImageUploadProvider>()
  const video = mockDeep<VideoUploadProvider>()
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
  provider.allocate.mockResolvedValue(upload)
  provider.status.mockResolvedValue('processing')
  video.allocate.mockResolvedValue({
    ...upload,
    provider: 'mux',
    method: 'PUT',
    encoding: 'application/octet-stream'
  })
  video.status.mockResolvedValue({ state: 'allocated' })
  generation.dispatch.mockResolvedValue('processing')
  generation.status.mockResolvedValue('processing')
  const service = createMediaJobs(
    {
      authorityUrl: 'https://auth.example',
      authoritySecret: 'synthetic-authority-secret-at-least-32',
      adminOrigin: 'https://admin.example',
      uploadLimit: 2
    },
    media,
    journeys,
    provider,
    hooks,
    video,
    generation
  )
  return {
    service,
    media,
    journeys,
    provider,
    video,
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
        kind: 'image_upload',
        idempotencyKey: 'original',
        file
      })
  }
}

describe('media job owner with controlled database and authority', () => {
  it('allocates once for a published journey, returns a capability only under current authority, and reuses exact admission', async () => {
    const f = fixture()
    const id = await f.admit()
    expect(await f.admit()).toBe(id)
    await f.service.resume(context, id)
    expect(f.provider.allocate).toHaveBeenCalledWith(
      expect.stringMatching(/^mcp-[0-9a-f-]{36}$/)
    )
    expect(f.provider.allocate).toHaveBeenCalledTimes(1)
    expect(await f.service.result(context, id)).toMatchObject({
      state: 'provider_allocated',
      upload,
      adminLink: `https://admin.example/mcp/uploads/${id}`
    })
    expect(f.journeys.journey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          aiEditingEnabled: true,
          teamId: 'team',
          deletedAt: null
        })
      })
    )
    await f.service.resume(context, id)
    expect(f.provider.allocate).toHaveBeenCalledTimes(1)
    f.deny()
    await expect(f.service.result(context, id)).rejects.toThrow('ACCESS_DENIED')
    await expect(f.service.resume(context, id)).rejects.toThrow('ACCESS_DENIED')
  })

  it('keeps Admin personal ownership for a delegated journey editor through late provider completion', async () => {
    const f = fixture()
    vi.mocked(resolveJourneyUploadTeamId).mockResolvedValue(null)
    const id = await f.admit()
    await f.service.start(context, id)
    expect(resolveJourneyUploadTeamId).toHaveBeenCalledWith({
      userId: 'alice',
      journeyId: 'journey'
    })
    expect(f.media.cloudflareImage.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'alice',
          teamId: null,
          uploaded: false
        })
      })
    )
    f.deny()
    f.provider.status.mockResolvedValue('ready')
    await f.service.reconcileJob(id)
    expect(f.media.cloudflareImage.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'alice',
          teamId: null,
          uploaded: true
        })
      })
    )
    expect(f.jobs.get(id)?.teamId).toBe('team')
  })

  it('never repeats uncertain allocation and reconciles a late ready asset without granting output', async () => {
    const f = fixture()
    f.provider.allocate.mockRejectedValue(new Error('private provider details'))
    const id = await f.admit()
    await f.service.resume(context, id)
    await f.service.resume(context, id)
    expect(f.provider.allocate).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(await f.service.result(context, id))).not.toContain(
      'private provider'
    )
    f.deny()
    f.provider.status.mockResolvedValue('ready')
    await f.service.reconcileJob(id)
    expect(f.jobs.get(id)).toMatchObject({ state: 'ready', active: false })
    expect(f.media.cloudflareImage.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'alice',
          teamId: 'team',
          uploaded: true
        })
      })
    )
    await expect(f.service.result(context, id)).rejects.toThrow('ACCESS_DENIED')
  })

  it('rejects changed manifests with the same key or job without another allocation', async () => {
    const f = fixture()
    const id = await f.admit()
    await expect(
      f.service.admit(context, {
        kind: 'image_upload',
        idempotencyKey: 'original',
        file: { ...file, size: 21 }
      })
    ).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
    await expect(
      f.service.bind(context, id, { ...file, size: 21 })
    ).rejects.toThrow('IDEMPOTENCY_KEY_REUSED')
    expect(f.media.mcpMediaJob.create).toHaveBeenCalledTimes(1)
    expect(f.provider.allocate).not.toHaveBeenCalled()
  })

  it('expires a fenced image transfer without retrying an unknown allocation', async () => {
    const f = fixture()
    f.provider.allocate.mockRejectedValue(new Error('lost response'))
    f.provider.status.mockResolvedValue('unknown')
    const jobId = await f.admit()
    await f.service.start(context, jobId)
    const receiptId = f.jobs.get(jobId)!.dispatchReceiptId!
    f.advance()

    await f.service.recoverExecution(receiptId)
    expect(f.receipts.get(receiptId)?.status).toBe('sending')

    vi.mocked(mediaExecutorStopped).mockResolvedValueOnce(true)
    await f.service.recoverExecution(receiptId)
    expect(f.jobs.get(jobId)).toMatchObject({
      state: 'transfer_expired',
      active: false,
      dispatchReceiptId: receiptId
    })
    expect(f.receipts.get(receiptId)?.status).toBe('fenced')
    expect(postJson).toHaveBeenCalledWith(
      expect.stringMatching(/\/settle$/),
      { permitId: receiptId },
      expect.any(String),
      undefined
    )
    expect(f.provider.allocate).toHaveBeenCalledTimes(1)
  })

  it('settles definite image allocation refusals without another send', async () => {
    const f = fixture()
    f.provider.allocate.mockResolvedValue('rejected')
    const id = await f.admit()
    await f.service.start(context, id)
    expect(f.jobs.get(id)).toMatchObject({ state: 'failed', active: false })
    await f.service.resume(context, id)
    await f.service.reconcileJob(id)
    expect(await f.admit()).toBe(id)
    expect(await f.service.result(context, id)).not.toHaveProperty('upload')
    expect(f.provider.allocate).toHaveBeenCalledTimes(1)
  })

  it('recovers a waiting Mux capability for the same job without reallocating', async () => {
    const f = fixture()
    f.video.allocate.mockRejectedValue(new Error('lost response'))
    const id = await f.service.admit(context, {
      kind: 'video_upload',
      idempotencyKey: 'recover-video',
      file: { ...file, name: 'one.mp4', mime: 'video/mp4' }
    })
    await f.service.start(context, id)
    expect(await f.service.result(context, id)).toMatchObject({
      state: 'reconciling'
    })
    const recovered = {
      provider: 'mux',
      url: 'https://uploads.mux.com/recovered-capability',
      method: 'PUT',
      encoding: 'application/octet-stream'
    } as const
    f.video.status.mockResolvedValue({ state: 'allocated', upload: recovered })
    await f.service.reconcileJob(id)
    expect(await f.service.result(context, id)).toMatchObject({
      state: 'provider_allocated',
      upload: recovered
    })
    expect(f.video.status).toHaveBeenCalledWith(
      f.jobs.get(id)?.providerId,
      false
    )
    expect(f.jobs.get(id)?.transferCompletedAt).toBeNull()
    expect(f.jobs.get(id)?.metadata).toMatchObject({ libraryTeamId: 'team' })
    await f.service.resume(context, id)
    expect(
      await f.service.admit(context, {
        kind: 'video_upload',
        idempotencyKey: 'recover-video',
        file: { ...file, name: 'one.mp4', mime: 'video/mp4' }
      })
    ).toBe(id)
    expect(f.video.allocate).toHaveBeenCalledTimes(1)
    await expect(
      f.service.result({ ...context, connectionId: 'other' }, id)
    ).rejects.toThrow('ACCESS_DENIED')
    f.deny()
    await expect(f.service.result(context, id)).rejects.toThrow('ACCESS_DENIED')
  })

  it.each(['expired', 'cancelled'] as const)(
    'does not recover an %s Mux capability or repeat allocation',
    async (condition) => {
      const f = fixture()
      f.video.allocate.mockRejectedValue(new Error('lost response'))
      const id = await f.service.admit(context, {
        kind: 'video_upload',
        idempotencyKey: 'unrecoverable-video',
        file: { ...file, name: 'one.mp4', mime: 'video/mp4' }
      })
      await f.service.start(context, id)
      if (condition === 'expired') f.advance()
      else await f.service.cancel(context, id, 'cancel-video')
      f.video.status.mockResolvedValue({
        state: 'allocated',
        upload: {
          provider: 'mux',
          url: 'https://uploads.mux.com/must-not-recover',
          method: 'PUT',
          encoding: 'application/octet-stream'
        }
      })
      await f.service.reconcileJob(id)
      const result = await f.service.result(context, id)
      expect(result).not.toHaveProperty('upload')
      expect(JSON.stringify(f.jobs.get(id)?.metadata)).not.toContain(
        'must-not-recover'
      )
      expect(f.jobs.get(id)).toMatchObject({
        state: condition === 'expired' ? 'reconciling' : 'cancel_requested',
        active: true
      })
      await f.service.resume(context, id)
      expect(f.video.allocate).toHaveBeenCalledTimes(1)
    }
  )

  it('resolves video readiness through its owning provider and retains the library record', async () => {
    const f = fixture()
    const id = await f.service.admit(context, {
      kind: 'video_upload',
      idempotencyKey: 'video',
      file: { ...file, name: 'one.mp4', mime: 'video/mp4' }
    })
    await f.service.start(context, id)
    expect(f.video.allocate).toHaveBeenCalledTimes(1)
    expect(await f.service.result(context, id)).toMatchObject({
      state: 'provider_allocated',
      upload: { provider: 'mux', method: 'PUT' }
    })
    f.video.status.mockResolvedValue({
      state: 'ready',
      assetId: 'asset',
      playbackId: 'playback',
      duration: 12
    })
    await f.service.reconcileJob(id)
    expect(f.jobs.get(id)).toMatchObject({ state: 'ready', active: false })
    expect(f.media.muxVideo.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          assetId: 'asset',
          playbackId: 'playback',
          duration: 12,
          readyToStream: true
        }
      })
    )
    await f.service.start(context, id)
    expect(f.video.allocate).toHaveBeenCalledTimes(1)
  })

  it('denies protected job state and allocation after a journey moves to another team', async () => {
    const f = fixture()
    const id = await f.admit()
    f.journeys.journey.findUnique.mockResolvedValue({
      teamId: 'other-team'
    } as never)
    f.journeys.journey.findFirst.mockResolvedValue({
      teamId: 'other-team',
      status: 'draft'
    } as never)
    await expect(f.service.result(context, id)).rejects.toThrow('ACCESS_DENIED')
    await expect(f.service.start(context, id)).rejects.toThrow('ACCESS_DENIED')
    expect(f.provider.allocate).not.toHaveBeenCalled()
  })

  it('requires explicit same-job resume after a permission-generation change', async () => {
    const f = fixture()
    const id = await f.admit()
    f.changePermission()
    await expect(f.service.start(context, id)).rejects.toThrow('ACCESS_DENIED')
    expect(f.provider.allocate).not.toHaveBeenCalled()
    await f.service.resume(context, id)
    expect(f.provider.allocate).toHaveBeenCalledTimes(1)
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'denies %s at final acceptance and does not contact the provider',
    async (kind) => {
      let deny: () => void = () => undefined
      const f = fixture({
        beforeAccept: async (action) => {
          if (action === 'dispatch') deny()
        }
      })
      deny = f.deny
      const inputFile =
        kind === 'video_upload'
          ? { ...file, name: 'one.mp4', mime: 'video/mp4' as const }
          : file
      const id = await f.service.admit(context, {
        kind,
        idempotencyKey: 'request',
        file: inputFile
      })
      await expect(f.service.resume(context, id)).rejects.toThrow(
        'ACCESS_DENIED'
      )
      expect(f.provider.allocate).not.toHaveBeenCalled()
      expect(f.video.allocate).not.toHaveBeenCalled()
    }
  )

  it('keeps cancellation and provider expiry distinct, retains capacity and hides the capability', async () => {
    const f = fixture()
    const id = await f.admit()
    await f.service.resume(context, id)
    await f.service.cancel(context, id, 'cancel')
    const data = await f.service.result(context, id)
    expect(data).toMatchObject({ state: 'cancel_requested', active: true })
    expect(data).not.toHaveProperty('upload')
    f.provider.status.mockResolvedValue('ready')
    await f.service.reconcileJob(id)
    expect(f.jobs.get(id)).toMatchObject({ state: 'ready', active: false })
  })

  it('hides an expired capability and does not allocate another', async () => {
    const f = fixture()
    const id = await f.admit()
    await f.service.resume(context, id)
    f.advance()
    expect(await f.service.result(context, id)).not.toHaveProperty('upload')
    await f.service.resume(context, id)
    expect(f.provider.allocate).toHaveBeenCalledTimes(1)
  })

  it('enforces shared upload capacity, generation concurrency and dispatched usage before effects', async () => {
    const f = fixture()
    f.active(2)
    await expect(f.admit()).rejects.toThrow('LIMIT_EXCEEDED')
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
    expect(f.provider.allocate).not.toHaveBeenCalled()
    expect(f.journeys.journey.update).not.toHaveBeenCalled()
    expect(f.journeys.block.update).not.toHaveBeenCalled()
  })

  it('refuses a legacy active staged job without deleting records or replaying provider work', async () => {
    const f = fixture()
    const id = await f.admit()
    f.jobs.get(id)!.metadata = null
    await expect(f.service.verifyCutover()).rejects.toThrow(
      'LEGACY_UPLOAD_CUTOVER_REQUIRED'
    )
    await expect(f.admit()).rejects.toThrow('LEGACY_UPLOAD_CUTOVER_REQUIRED')
    expect(f.provider.allocate).not.toHaveBeenCalled()
    expect(f.media.mcpMediaJob.deleteMany).not.toHaveBeenCalled()
  })
})
