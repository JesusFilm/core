import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import type { McpMediaExecution, PrismaClient } from '@core/prisma/media/client'
import { postJson, readRequest } from '@core/yoga/mcp/readContract'

import { logger } from '../logger'

import { mediaExecutorStopped } from './mcpMediaExecutor'
import type { McpUploadContext } from './mcpMediaUpload'
import { retainUndispatchedUpload } from './mcpMediaUploadEvidence'
import { createUploadExecutor } from './mcpMediaUploadExecution'

vi.mock('../logger', () => ({ logger: { error: vi.fn() } }))

vi.mock('./mcpMediaUploadEvidence', () => ({
  retainUndispatchedUpload: vi.fn(async () => undefined)
}))

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))
vi.mock('./mcpMediaExecutor', () => ({
  mediaExecutorIdentity: () => Promise.resolve({ controlled: true }),
  mediaExecutorStopped: vi.fn(() => Promise.resolve(false))
}))
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}
function fixture() {
  const db = mockDeep<PrismaClient>(),
    receipts = new Map<string, McpMediaExecution>(),
    permits = new Map<string, string>()
  const sending = deferred(),
    resume = deferred()
  let paused = false,
    revoked = false
  const config = {
    authorityUrl: 'https://auth.example',
    authoritySecret: 'controlled-media-secret-32-characters'
  }
  db.mcpMediaExecution.create.mockImplementation(({ data }) => {
    const receipt = {
      createdAt: new Date(),
      reportedAt: null,
      ...data
    } as McpMediaExecution
    receipts.set(receipt.id, receipt)
    return Promise.resolve(receipt) as never
  })
  db.mcpMediaExecution.findUniqueOrThrow.mockImplementation(
    ({ where }) => Promise.resolve(receipts.get(where.id!)) as never
  )
  db.mcpMediaExecution.findMany.mockImplementation(
    ({ where, take } = {}) =>
      Promise.resolve(
        [...receipts.values()]
          .filter(
            (receipt) =>
              !receipt.reportedAt &&
              (!where?.id || receipt.id > (where.id as { gt: string }).gt)
          )
          .sort((left, right) => left.id.localeCompare(right.id))
          .slice(0, take ?? undefined)
      ) as never
  )
  db.mcpMediaExecution.update.mockImplementation(({ where, data }) => {
    const receipt = receipts.get(where.id!)!
    Object.assign(receipt, data)
    return Promise.resolve(receipt) as never
  })
  db.mcpMediaExecution.updateMany.mockImplementation(({ where, data }) => {
    const receipt = receipts.get(where?.id as string)
    if (!receipt || receipt.status !== where?.status)
      return Promise.resolve({ count: 0 }) as never
    Object.assign(receipt, data)
    if (paused && data.status === 'upload_sending') {
      sending.resolve()
      return resume.promise.then(() => ({ count: 1 })) as never
    }
    return Promise.resolve({ count: 1 }) as never
  })
  vi.mocked(postJson).mockImplementation(async (url, body) => {
    const input = body as { permitId: string }
    if (url.endsWith('/prepare')) {
      const permitId = randomUUID()
      permits.set(permitId, 'prepared')
      return { permitId, grantVersion: 1 }
    }
    if (url.endsWith('/accept')) {
      if (revoked || permits.get(input.permitId) !== 'prepared')
        throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      permits.set(input.permitId, 'accepted')
      return { accepted: true }
    }
    if (url.endsWith('/settle')) {
      if (!permits.has(input.permitId)) throw new Error('Permit not found')
      permits.set(input.permitId, 'settled')
      return { settled: true }
    }
    throw new Error('Unexpected authority operation')
  })
  const context: McpUploadContext = {
    userId: 'alice',
    connectionId: 'connection',
    journeyId: 'journey',
    teamId: 'team',
    grantVersion: 1,
    input: readRequest.parse({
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
    }),
    stage: 'read',
    check: () => Promise.resolve(),
    allocate: (operation) => operation()
  }
  db.mcpMediaAllocation.findUnique.mockResolvedValue({
    connectionId: 'connection',
    key: 'file',
    userId: 'alice',
    journeyId: 'journey',
    kind: 'image_upload',
    resourceId: 'mcp-original',
    payloadHash: 'original-hash'
  } as never)
  const executor = createUploadExecutor(config, db)
  return {
    db,
    receipts,
    permits,
    context,
    executor,
    sending,
    resume,
    pause: () => {
      paused = true
    },
    revoke: () => {
      revoked = true
    }
  }
}

describe('file provider allocation execution', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(mediaExecutorStopped).mockResolvedValue(false)
  })

  it('keeps withdrawal pending when allocation pauses after its final check and before provider dispatch', async () => {
    const f = fixture(),
      provider = vi.fn(() => Promise.resolve('allocated'))
    f.pause()
    const run = f.executor.run(f.context, provider)
    await f.sending.promise
    f.revoke()
    // Existing withdrawal drains accepted permits; it cannot complete here.
    expect([...f.permits.values()]).toEqual(['accepted'])
    expect(provider).not.toHaveBeenCalled()
    f.resume.resolve()
    expect(await run).toBe('allocated')
    expect([...f.permits.values()]).toEqual(['settled'])
    expect(provider).toHaveBeenCalledOnce()
  })

  it('does not dispatch when withdrawal wins acceptance', async () => {
    const f = fixture(),
      provider = vi.fn(() => Promise.resolve('allocated'))
    f.revoke()
    await expect(f.executor.run(f.context, provider)).rejects.toThrow(
      'ACCESS_DENIED_OR_NOT_FOUND'
    )
    expect(provider).not.toHaveBeenCalled()
    expect([...f.receipts.values()][0].status).toBe('upload_fenced')
    expect(retainUndispatchedUpload).toHaveBeenCalledWith(
      f.db,
      expect.objectContaining({ resourceId: 'mcp-original', key: 'file' })
    )
  })

  it('does not fence a live provider executor merely because recovery runs', async () => {
    const f = fixture(),
      entered = deferred(),
      release = deferred()
    const run = f.executor.run(f.context, () => {
      entered.resolve()
      return release.promise
    })
    await entered.promise
    await f.executor.recover()
    expect([...f.permits.values()]).toEqual(['accepted'])
    expect([...f.receipts.values()][0].status).toBe('upload_sending')
    release.resolve()
    await run
    expect([...f.permits.values()]).toEqual(['settled'])
  })

  it('recovers a stopped provider executor using positive termination evidence', async () => {
    const f = fixture(),
      id = randomUUID()
    f.receipts.set(id, {
      id,
      jobId: null,
      staging: null,
      completedAt: null,
      status: 'upload_sending',
      executor: { controlled: true },
      reportedAt: null,
      createdAt: new Date(0)
    })
    f.permits.set(id, 'accepted')
    vi.mocked(mediaExecutorStopped).mockResolvedValue(true)
    await f.executor.recover()
    expect(f.receipts.get(id)?.status).toBe('upload_fenced')
    expect(f.permits.get(id)).toBe('settled')
    expect(retainUndispatchedUpload).not.toHaveBeenCalled()
  })

  it('keeps a sending failure ambiguous when completion journaling fails', async () => {
    const f = fixture(),
      provider = vi.fn(async () => {
        f.db.mcpMediaExecution.updateMany.mockRejectedValueOnce(
          new Error('Journal unavailable')
        )
        throw new Error('Provider response lost')
      })
    await expect(f.executor.run(f.context, provider)).rejects.toThrow(
      'Journal unavailable'
    )
    await f.executor.recover()
    expect([...f.receipts.values()][0].status).toBe('upload_sending')
    vi.mocked(mediaExecutorStopped).mockResolvedValue(true)
    await f.executor.recover()
    expect([...f.receipts.values()][0].status).toBe('upload_fenced')
    expect(retainUndispatchedUpload).not.toHaveBeenCalled()
    expect(provider).toHaveBeenCalledOnce()
  })

  it('retries a positively undispatched evidence write before settling the original permit', async () => {
    const f = fixture()
    f.revoke()
    vi.mocked(retainUndispatchedUpload).mockRejectedValueOnce(
      new Error('Evidence write unavailable')
    )
    await expect(f.executor.run(f.context, vi.fn())).rejects.toThrow(
      'Evidence write unavailable'
    )
    expect([...f.receipts.values()][0]).toMatchObject({
      status: 'upload_fenced',
      reportedAt: null,
      staging: { undispatched: true }
    })
    await f.executor.recover()
    expect(retainUndispatchedUpload).toHaveBeenCalledTimes(2)
    expect([...f.permits.values()]).toEqual(['settled'])
  })

  it.each(['evidence', 'settlement', 'journal'] as const)(
    'logs a failed %s once per pass, settles the later receipt immediately and retries the failure',
    async (failureStage) => {
      const f = fixture()
      const firstId = 'a-private-receipt'
      const laterId = 'b-private-receipt'
      for (const id of [firstId, laterId]) {
        f.receipts.set(id, {
          id,
          jobId: null,
          executor: null,
          completedAt: new Date(0),
          reportedAt: null,
          createdAt: new Date(0),
          status: 'upload_fenced',
          staging: {
            undispatched: true,
            uploadClaim: {
              connectionId: 'private-connection',
              key: `private-key-${id}`,
              userId: 'private-actor',
              kind: 'image_upload',
              resourceId: `private-resource-${id}`,
              payloadHash: 'private-payload'
            }
          }
        })
        f.permits.set(id, 'accepted')
      }
      const failure = new Error(
        'private-actor a-private-receipt private-key private-resource https://upload.example/?secret=synthetic private-payload raw-error'
      )
      for (let pass = 1; pass <= 3; pass++) {
        if (failureStage === 'evidence')
          vi.mocked(retainUndispatchedUpload).mockRejectedValueOnce(failure)
        if (failureStage === 'settlement')
          vi.mocked(postJson).mockRejectedValueOnce(failure)
        if (failureStage === 'journal')
          f.db.mcpMediaExecution.update.mockRejectedValueOnce(failure)

        await expect(f.executor.recover()).resolves.toBeUndefined()

        expect(f.receipts.get(firstId)?.reportedAt).toBeNull()
        expect(f.receipts.get(laterId)?.reportedAt).toEqual(expect.any(Date))
        expect(f.permits.get(laterId)).toBe('settled')
        expect(retainUndispatchedUpload).toHaveBeenCalledWith(
          f.db,
          expect.objectContaining({ resourceId: `private-resource-${laterId}` })
        )
        expect(logger.error).toHaveBeenCalledTimes(pass)
        expect(logger.error).toHaveBeenLastCalledWith({
          event: 'mcp_media_upload_execution_reconciliation_failed',
          phase: 'receipt'
        })
      }

      await f.executor.recover()

      expect(f.receipts.get(firstId)?.reportedAt).toEqual(expect.any(Date))
      expect(f.permits.get(firstId)).toBe('settled')
      expect(retainUndispatchedUpload).toHaveBeenCalledWith(
        f.db,
        expect.objectContaining({ resourceId: `private-resource-${firstId}` })
      )
      expect(
        f.db.mcpMediaExecution.findUniqueOrThrow.mock.calls.map(
          ([query]) => query.where.id
        )
      ).toEqual([firstId, laterId, firstId, firstId, firstId])
      expect(logger.error).toHaveBeenCalledTimes(3)
    }
  )

  it('propagates a sweep query failure for the runtime to log and retries on the next pass', async () => {
    const f = fixture()
    const failure = new Error(
      'private-actor private-record private-key https://upload.example/?secret=synthetic private-payload raw-error'
    )
    f.db.mcpMediaExecution.findMany.mockRejectedValueOnce(failure)

    await expect(f.executor.recover()).rejects.toBe(failure)
    expect(logger.error).not.toHaveBeenCalled()

    await expect(f.executor.recover()).resolves.toBeUndefined()
    expect(f.db.mcpMediaExecution.findMany).toHaveBeenCalledTimes(2)
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('positively fences an old unsent callback before reporting settlement', async () => {
    const f = fixture(),
      id = randomUUID()
    f.receipts.set(id, {
      id,
      jobId: null,
      staging: {
        uploadClaim: {
          connectionId: 'connection',
          key: 'file',
          userId: 'alice',
          kind: 'image_upload',
          resourceId: 'mcp-original',
          payloadHash: 'original-hash'
        }
      },
      executor: null,
      completedAt: null,
      status: 'upload_prepared',
      reportedAt: null,
      createdAt: new Date(0)
    })
    f.permits.set(id, 'accepted')
    await f.executor.recover()
    expect(f.receipts.get(id)?.status).toBe('upload_fenced')
    expect(f.permits.get(id)).toBe('settled')
    expect(retainUndispatchedUpload).toHaveBeenCalledWith(
      f.db,
      expect.objectContaining({ resourceId: 'mcp-original' })
    )
    expect(
      await f.db.mcpMediaExecution.updateMany({
        where: { id, status: 'upload_prepared' },
        data: { status: 'upload_sending' }
      })
    ).toEqual({ count: 0 })
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'recovers a %s reservation lost before executor creation without an authority permit',
    async (kind) => {
      const f = fixture()
      const id = 'upload-reservation:original'
      f.receipts.set(id, {
        id,
        jobId: null,
        staging: {
          uploadClaim: {
            connectionId: 'connection',
            key: 'file',
            userId: 'alice',
            kind,
            resourceId: 'original',
            payloadHash: 'original-hash'
          }
        },
        executor: null,
        completedAt: null,
        status: 'upload_reserved',
        reportedAt: null,
        createdAt: new Date(0)
      })
      await f.executor.recover()
      expect(f.receipts.get(id)).toMatchObject({
        status: 'upload_abandoned',
        reportedAt: expect.any(Date),
        staging: { undispatched: true }
      })
      expect(retainUndispatchedUpload).toHaveBeenCalledWith(
        f.db,
        expect.objectContaining({ resourceId: 'original', kind })
      )
      expect(postJson).not.toHaveBeenCalled()
      expect(mediaExecutorStopped).not.toHaveBeenCalled()
    }
  )

  it('retries reservation evidence after recovery loses the first write', async () => {
    const f = fixture()
    const id = 'upload-reservation:original'
    f.receipts.set(id, {
      id,
      jobId: null,
      executor: null,
      completedAt: null,
      reportedAt: null,
      createdAt: new Date(0),
      status: 'upload_reserved',
      staging: {
        uploadClaim: {
          connectionId: 'connection',
          key: 'file',
          userId: 'alice',
          kind: 'video_upload',
          resourceId: 'original',
          payloadHash: 'original-hash'
        }
      }
    })
    vi.mocked(retainUndispatchedUpload).mockRejectedValueOnce(
      new Error('Evidence write unavailable')
    )
    await expect(f.executor.recover()).resolves.toBeUndefined()
    expect(f.receipts.get(id)).toMatchObject({
      status: 'upload_abandoned',
      reportedAt: null
    })
    await f.executor.recover()
    expect(f.receipts.get(id)?.reportedAt).toEqual(expect.any(Date))
    expect(retainUndispatchedUpload).toHaveBeenCalledTimes(2)
    expect(postJson).not.toHaveBeenCalled()
  })

  it.each([1, 100])(
    'recovers both unsent reservations after %i receipts with pruned permits and retries failed settlements',
    async (failedCount) => {
      const f = fixture()
      const expiredIds = Array.from({ length: failedCount }, () => randomUUID())
      for (const id of expiredIds)
        f.receipts.set(id, {
          id,
          jobId: null,
          executor: null,
          staging: null,
          completedAt: null,
          reportedAt: null,
          createdAt: new Date(0),
          status: 'upload_prepared'
        })
      for (const kind of ['image_upload', 'video_upload']) {
        const id = `upload-reservation:${kind}`
        f.receipts.set(id, {
          id,
          jobId: null,
          executor: null,
          completedAt: null,
          reportedAt: null,
          createdAt: new Date(0),
          status: 'upload_reserved',
          staging: {
            uploadClaim: {
              connectionId: 'connection',
              key: kind,
              userId: 'alice',
              kind,
              resourceId: kind,
              payloadHash: 'original-hash'
            }
          }
        })
      }

      await expect(f.executor.recover()).resolves.toBeUndefined()

      for (const id of expiredIds)
        expect(f.receipts.get(id)).toMatchObject({
          status: 'upload_fenced',
          reportedAt: null
        })
      for (const kind of ['image_upload', 'video_upload']) {
        expect(f.receipts.get(`upload-reservation:${kind}`)).toMatchObject({
          status: 'upload_abandoned',
          reportedAt: expect.any(Date),
          staging: { undispatched: true }
        })
        expect(retainUndispatchedUpload).toHaveBeenCalledWith(
          f.db,
          expect.objectContaining({ userId: 'alice', resourceId: kind, kind })
        )
      }
      expect(retainUndispatchedUpload).toHaveBeenCalledTimes(2)
      expect(postJson).toHaveBeenCalledTimes(failedCount)

      for (const id of expiredIds) f.permits.set(id, 'prepared')
      await f.executor.recover()
      for (const id of expiredIds) {
        expect(f.receipts.get(id)?.reportedAt).toEqual(expect.any(Date))
        expect(f.permits.get(id)).toBe('settled')
      }
      expect(postJson).toHaveBeenCalledTimes(failedCount * 2)
      expect(retainUndispatchedUpload).toHaveBeenCalledTimes(2)
    }
  )

  it('keeps a recent reservation and loses a stale fence when dispatch wins the CAS', async () => {
    const f = fixture()
    const id = 'upload-reservation:original'
    const receipt: McpMediaExecution = {
      id,
      jobId: null,
      executor: null,
      staging: null,
      completedAt: null,
      reportedAt: null,
      createdAt: new Date(),
      status: 'upload_reserved'
    }
    f.receipts.set(id, receipt)
    await f.executor.recover()
    expect(receipt.status).toBe('upload_reserved')
    expect(retainUndispatchedUpload).not.toHaveBeenCalled()
    receipt.createdAt = new Date(0)
    f.db.mcpMediaExecution.updateMany.mockImplementationOnce(() => {
      receipt.status = 'upload_dispatched'
      receipt.reportedAt = new Date()
      return Promise.resolve({ count: 0 }) as never
    })
    await f.executor.recover()
    expect(receipt.status).toBe('upload_dispatched')
    expect(retainUndispatchedUpload).not.toHaveBeenCalled()
    expect(postJson).not.toHaveBeenCalled()
  })

  it('prevents a late original executor from sending after prepared recovery', async () => {
    const f = fixture(),
      entered = deferred(),
      resume = deferred()
    const provider = vi.fn(async () => 'allocated')
    let checks = 0
    f.context.check = async () => {
      if (++checks !== 2) return
      entered.resolve()
      await resume.promise
    }
    const original = f.executor.run(f.context, provider)
    await entered.promise
    const receipt = [...f.receipts.values()][0]
    receipt.createdAt = new Date(0)
    await f.executor.recover()
    expect(receipt.status).toBe('upload_fenced')
    resume.resolve()
    await expect(original).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    expect(provider).not.toHaveBeenCalled()
    expect([...f.permits.values()]).toEqual(['settled'])
  })
})
