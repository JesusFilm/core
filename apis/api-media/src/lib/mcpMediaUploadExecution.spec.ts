import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import type { McpMediaExecution, PrismaClient } from '@core/prisma/media/client'
import { postJson, readRequest } from '@core/yoga/mcp/readContract'

import { mediaExecutorStopped } from './mcpMediaExecutor'
import type { McpUploadContext } from './mcpMediaUpload'
import { retainUndispatchedUpload } from './mcpMediaUploadEvidence'
import { createUploadExecutor } from './mcpMediaUploadExecution'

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
    () =>
      Promise.resolve(
        [...receipts.values()].filter((receipt) => !receipt.reportedAt)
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
})
